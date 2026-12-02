use crate::{
    api::entity::{CleaningIssue, CleaningStart},
    macos_hid::{OpenDevice, Service},
};
use objc2::rc::autoreleasepool;
use objc2_app_kit::{NSEvent, NSEventType};
use objc2_core_foundation::{
    CFBoolean, CFMachPort, CFNumber, CFRetained, CFRunLoop, CFRunLoopSource, CFString,
    kCFRunLoopCommonModes,
};
use objc2_core_graphics::{
    CGEvent, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy,
    CGEventType, CGRequestPostEventAccess,
};
use objc2_io_kit::{
    IOHIDAccessType, IOHIDCheckAccess, IOHIDRequestAccess, IOHIDRequestType,
    kIOHIDOptionsTypeSeizeDevice, kIOReturnNotPermitted, kIOReturnNotPrivileged,
};
use std::{
    ffi::c_void,
    process::Command,
    ptr::{self, NonNull},
    sync::{Mutex, OnceLock, mpsc},
    thread,
    time::Duration,
};

const WAKE_CHECK: Duration = Duration::from_millis(250);
const SYSTEM_DEFINED: CGEventType = CGEventType(NSEventType::SystemDefined.0 as u32);
// IOKit/hidsystem/IOLLEvent.h: NX_SUBTYPE_AUX_CONTROL_BUTTONS & NX_SUBTYPE_EJECT_KEY.
const AUX_CONTROL_BUTTONS: i16 = 8;
const EJECT_KEY: i16 = 10;
const TAP_LOCATIONS: [CGEventTapLocation; 2] = [
    CGEventTapLocation::HIDEventTap,
    CGEventTapLocation::SessionEventTap,
];

struct ActiveTap(CFRetained<CFMachPort>);

// SAFETY: CFMachPort supports cross-thread enable/invalidation, and
// KeyboardFilter::drop clears the slot before invalidating its port.
unsafe impl Send for ActiveTap {}

static ACTIVE_TAP: Mutex<Option<ActiveTap>> = Mutex::new(None);

enum Operation {
    Start(Duration),
    Status,
    Stop,
}

type Reply = Result<u32, CleaningIssue>;
type Request = (Operation, mpsc::Sender<Reply>);

pub(crate) fn start(seconds: u32) -> Result<CleaningStart, String> {
    if !(15..=300).contains(&seconds) {
        return Err("Cleaning duration must be between 15 and 300 seconds.".into());
    }
    let reply = request(Operation::Start(Duration::from_secs(u64::from(seconds))))?;
    Ok(match reply {
        Ok(remaining_seconds) => CleaningStart {
            remaining_seconds,
            issue: None,
        },
        Err(issue) => CleaningStart {
            remaining_seconds: 0,
            issue: Some(issue),
        },
    })
}

pub(crate) fn remaining() -> Result<u32, String> {
    request(Operation::Status)?.map_err(|_| "Could not read the cleaning session.".into())
}

pub(crate) fn stop() -> Result<(), String> {
    request(Operation::Stop)?
        .map(|_| ())
        .map_err(|_| "Could not end the cleaning session.".into())
}

pub(crate) fn open_permissions(accessibility: bool) -> Result<(), String> {
    let pane = if accessibility {
        CGRequestPostEventAccess();
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
    } else {
        IOHIDRequestAccess(IOHIDRequestType::ListenEvent);
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
    };
    let status = Command::new("/usr/bin/open")
        .arg(pane)
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("Could not open Privacy & Security settings.".into())
    }
}

fn request(operation: Operation) -> Result<Reply, String> {
    static WORKER: OnceLock<Result<mpsc::Sender<Request>, String>> = OnceLock::new();
    let worker = WORKER.get_or_init(|| {
        let (sender, receiver) = mpsc::channel();
        thread::Builder::new()
            .name("nook-cleaning".into())
            .spawn(move || run(receiver, seize_builtin_inputs))
            .map_err(|error| error.to_string())?;
        Ok(sender)
    });
    let (reply, result) = mpsc::channel();
    worker
        .as_ref()
        .map_err(Clone::clone)?
        .send((operation, reply))
        .map_err(|err| err.to_string())?;
    result
        .recv_timeout(Duration::from_secs(5))
        .map_err(|err| err.to_string())
}

struct Session<T> {
    deadline: Duration,
    _devices: T,
}

impl<T> Session<T> {
    fn remaining(&self) -> Duration {
        elapsed_since_boot().map_or(Duration::ZERO, |now| self.deadline.saturating_sub(now))
    }
}

fn run<T>(receiver: mpsc::Receiver<Request>, acquire: impl Fn() -> Result<T, CleaningIssue>) {
    let mut active: Option<Session<T>> = None;
    loop {
        let remaining = active.as_ref().map_or(Duration::ZERO, Session::remaining);
        let next = if remaining.is_zero() {
            active = None;
            receiver.recv().ok()
        } else {
            match receiver.recv_timeout(remaining.min(WAKE_CHECK)) {
                Ok(request) => Some(request),
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => None,
            }
        };
        let Some((operation, reply)) = next else {
            break;
        };
        if active
            .as_ref()
            .is_some_and(|session| session.remaining().is_zero())
        {
            active = None;
        }
        let seconds = |time: Duration| time.as_secs() as u32 + u32::from(time.subsec_nanos() > 0);

        match operation {
            Operation::Start(duration) if active.is_none() => {
                let started = acquire().and_then(|devices| {
                    let now = elapsed_since_boot().ok_or(CleaningIssue::DeviceBusy)?;
                    active = Some(Session {
                        deadline: now + duration,
                        _devices: devices,
                    });
                    Ok(seconds(duration))
                });
                if reply.send(started).is_err() {
                    // The caller timed out while opening input devices.
                    active = None;
                }
            }
            Operation::Stop => {
                active = None;
                let _ = reply.send(Ok(0));
            }
            Operation::Start(_) | Operation::Status => {
                let remaining = active.as_ref().map_or(Duration::ZERO, Session::remaining);
                let _ = reply.send(Ok(seconds(remaining)));
            }
        }
    }
}

fn elapsed_since_boot() -> Option<Duration> {
    let mut time = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: time is a valid output buffer, and Darwin's monotonic raw clock includes sleep.
    let status = unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC_RAW, &mut time) };
    (status == 0).then(|| Duration::new(time.tv_sec as u64, time.tv_nsec as u32))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Input {
    Keyboard,
    Trackpad,
    Auxiliary,
}

fn input_kind(service: &Service) -> Option<Input> {
    let built_in = service.property("Built-In")?;
    if !built_in
        .downcast_ref::<CFBoolean>()
        .is_some_and(CFBoolean::as_bool)
        && built_in
            .downcast_ref::<CFNumber>()
            .and_then(CFNumber::as_i64)
            != Some(1)
    {
        return None;
    }

    let numeric = |key| service.property(key)?.downcast::<CFNumber>().ok()?.as_i64();
    match (numeric("PrimaryUsagePage")?, numeric("PrimaryUsage")?) {
        (1, 6) => Some(Input::Keyboard),
        (1, 1 | 2) | (0x0d, 5 | 8 | 0x22) => Some(Input::Trackpad),
        (0x0c, 1) | (0xff00, 3 | 11 | 13) if numeric("VendorID") == Some(0x05ac) => {
            let product = service
                .property("Product")?
                .downcast::<CFString>()
                .ok()?
                .to_string();
            (product.contains("Internal Keyboard") || product.contains("Built-in Keyboard"))
                .then_some(Input::Auxiliary)
        }
        _ => None,
    }
}

struct CleaningInputs {
    _keyboard: KeyboardFilter,
    _devices: Vec<OpenDevice>,
}

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

fn has_accessibility_access() -> bool {
    // SAFETY: this parameterless query checks the calling process.
    unsafe { AXIsProcessTrusted() }
}

struct KeyboardFilter {
    tap: CFRetained<CFMachPort>,
    source: CFRetained<CFRunLoopSource>,
}

impl KeyboardFilter {
    fn try_location(location: CGEventTapLocation, event_mask: u64) -> Option<Self> {
        // SAFETY: the callback uses no borrowed context and never retains the event.
        let tap = unsafe {
            CGEvent::tap_create(
                location,
                CGEventTapPlacement::HeadInsertEventTap,
                CGEventTapOptions::Default,
                event_mask,
                Some(discard_keyboard_event),
                ptr::null_mut(),
            )
        }?;
        let source = CFMachPort::new_run_loop_source(None, Some(&tap), 0)?;
        let run_loop = CFRunLoop::main()?;
        *ACTIVE_TAP.lock().unwrap_or_else(|err| err.into_inner()) = Some(ActiveTap(tap.clone()));
        // SAFETY: Core Foundation provides an immutable, process-lifetime run loop mode.
        run_loop.add_source(Some(&source), unsafe { kCFRunLoopCommonModes });
        CGEvent::tap_enable(&tap, true);
        let filter = Self { tap, source };
        CGEvent::tap_is_enabled(&filter.tap).then_some(filter)
    }

    fn start() -> Result<Self, CleaningIssue> {
        let event_mask = [
            CGEventType::KeyDown,
            CGEventType::KeyUp,
            CGEventType::FlagsChanged,
            SYSTEM_DEFINED,
        ]
        .into_iter()
        .fold(0, |mask, event| mask | (1 << event.0));
        TAP_LOCATIONS
            .into_iter()
            .find_map(|location| Self::try_location(location, event_mask))
            .ok_or(CleaningIssue::DeviceBusy)
    }
}

impl Drop for KeyboardFilter {
    fn drop(&mut self) {
        *ACTIVE_TAP.lock().unwrap_or_else(|err| err.into_inner()) = None;
        CGEvent::tap_enable(&self.tap, false);
        self.source.invalidate();
        self.tap.invalidate();
    }
}

extern "C-unwind" fn discard_keyboard_event(
    _proxy: CGEventTapProxy,
    kind: CGEventType,
    event: NonNull<CGEvent>,
    _context: *mut c_void,
) -> *mut CGEvent {
    match kind {
        CGEventType::TapDisabledByTimeout | CGEventType::TapDisabledByUserInput => {
            if let Ok(guard) = ACTIVE_TAP.try_lock()
                && let Some(active) = guard.as_ref()
            {
                CGEvent::tap_enable(&active.0, true);
            }
            event.as_ptr()
        }
        CGEventType::KeyDown | CGEventType::KeyUp | CGEventType::FlagsChanged => ptr::null_mut(),
        SYSTEM_DEFINED
            if autoreleasepool(|_| {
                // SAFETY: Quartz lends a live CGEvent for the duration of this callback.
                let event = unsafe { event.as_ref() };
                NSEvent::eventWithCGEvent(event).is_some_and(|event| {
                    event.r#type() == NSEventType::SystemDefined
                        && matches!(event.subtype().0, AUX_CONTROL_BUTTONS | EJECT_KEY)
                })
            }) =>
        {
            ptr::null_mut()
        }
        _ => event.as_ptr(),
    }
}

fn seize_builtin_inputs() -> Result<CleaningInputs, CleaningIssue> {
    let targets: Vec<_> = Service::matching(c"IOHIDDevice")
        .filter_map(|service| Some((input_kind(&service)?, service.device()?)))
        .collect();
    if !targets.iter().any(|(kind, _)| *kind == Input::Keyboard)
        || !targets.iter().any(|(kind, _)| *kind == Input::Trackpad)
    {
        return Err(CleaningIssue::Unsupported);
    }
    let can_listen = || IOHIDCheckAccess(IOHIDRequestType::ListenEvent) == IOHIDAccessType::Granted;
    if !can_listen() {
        return Err(CleaningIssue::Permission);
    }
    if !has_accessibility_access() {
        return Err(CleaningIssue::Accessibility);
    }

    // macOS reserves exclusive keyboard access for privileged clients. Filter
    // key events in the session and seize only built-in pointer and auxiliary HID devices.
    let mut devices = Vec::new();
    for (kind, device) in targets {
        if kind == Input::Keyboard {
            continue;
        }
        match OpenDevice::open(device, kIOHIDOptionsTypeSeizeDevice) {
            Ok(device) => devices.push(device),
            // Auxiliary interfaces are optional. The trackpad and key filter
            // must both succeed before a session may be reported as active.
            Err(_) if kind == Input::Auxiliary => {}
            Err(status) if status as u32 == kIOReturnNotPermitted && !can_listen() => {
                return Err(CleaningIssue::Permission);
            }
            Err(status) if status as u32 == kIOReturnNotPrivileged => {
                return Err(CleaningIssue::DeviceRestricted);
            }
            Err(_) => return Err(CleaningIssue::DeviceBusy),
        }
    }
    Ok(CleaningInputs {
        _keyboard: KeyboardFilter::start()?,
        _devices: devices,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discards_media_events_but_preserves_unrelated_system_events() {
        use objc2_app_kit::NSEventModifierFlags;
        use objc2_foundation::NSPoint;

        assert_eq!(TAP_LOCATIONS[0], CGEventTapLocation::HIDEventTap);
        assert_eq!(TAP_LOCATIONS[1], CGEventTapLocation::SessionEventTap);

        autoreleasepool(|_| {
            // Volume up, play/pause, and eject share SystemDefined with mouse
            // and power notifications, which have their own subtype in IOLLEvent.h.
            for (subtype, data, discarded) in [
                (8, 0x00000a00, true),
                (8, 0x00100a00, true),
                (10, 0, true),
                (7, 0, false),
                (1, 0, false),
            ] {
                let ns_event = NSEvent::otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2(
                    NSEventType::SystemDefined, NSPoint::new(0.0, 0.0), NSEventModifierFlags::empty(),
                    0.0, 0, None, subtype, data, 0,
                ).unwrap();
                let event = ns_event.CGEvent().unwrap();
                let event = NonNull::from(&*event);
                let result =
                    discard_keyboard_event(ptr::null_mut(), SYSTEM_DEFINED, event, ptr::null_mut());
                assert_eq!(
                    result,
                    if discarded {
                        ptr::null_mut()
                    } else {
                        event.as_ptr()
                    }
                );
            }

            let ns_event = NSEvent::otherEventWithType_location_modifierFlags_timestamp_windowNumber_context_subtype_data1_data2(
                NSEventType::SystemDefined, NSPoint::new(0.0, 0.0), NSEventModifierFlags::empty(),
                0.0, 0, None, 8, 0, 0,
            ).unwrap();
            let event = ns_event.CGEvent().unwrap();
            let event = NonNull::from(&*event);
            for disabled_kind in [
                CGEventType::TapDisabledByTimeout,
                CGEventType::TapDisabledByUserInput,
            ] {
                assert_eq!(
                    discard_keyboard_event(ptr::null_mut(), disabled_kind, event, ptr::null_mut()),
                    event.as_ptr()
                );
            }
        });
    }

    #[test]
    fn worker_releases_inputs_without_a_ui_poll_and_on_manual_stop() {
        struct Lease(mpsc::Sender<()>);
        impl Drop for Lease {
            fn drop(&mut self) {
                let _ = self.0.send(());
            }
        }

        let (requests, receiver) = mpsc::channel();
        let (released, observed) = mpsc::channel();
        let worker = thread::spawn(move || run(receiver, || Ok(Lease(released.clone()))));
        let send = |operation| {
            let (reply, result) = mpsc::channel();
            requests.send((operation, reply)).unwrap();
            result
                .recv_timeout(Duration::from_secs(1))
                .unwrap()
                .unwrap()
        };

        assert_eq!(send(Operation::Start(Duration::from_millis(60))), 1);
        observed.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(send(Operation::Status), 0);

        assert_eq!(send(Operation::Start(Duration::from_secs(60))), 60);
        assert_eq!(send(Operation::Stop), 0);
        observed.try_recv().unwrap();
        drop(requests);
        worker.join().unwrap();
    }
}
