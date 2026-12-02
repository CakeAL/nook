use crate::{
    api::entity::{CleaningIssue, CleaningStart},
    macos_hid::{OpenDevice, Service},
};
use objc2_core_foundation::{CFBoolean, CFNumber, CFString};
use objc2_io_kit::{
    IOHIDAccessType, IOHIDCheckAccess, IOHIDRequestAccess, IOHIDRequestType,
    kIOHIDOptionsTypeSeizeDevice, kIOReturnNotPermitted, kIOReturnNotPrivileged,
};
use std::{
    process::Command,
    sync::{OnceLock, mpsc},
    thread,
    time::Duration,
};

const WAKE_CHECK: Duration = Duration::from_millis(250);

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

pub(crate) fn open_permissions() -> Result<(), String> {
    IOHIDRequestAccess(IOHIDRequestType::ListenEvent);
    let status = Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("Could not open Input Monitoring settings.".into())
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

fn seize_builtin_inputs() -> Result<Vec<OpenDevice>, CleaningIssue> {
    let targets: Vec<_> = Service::matching(c"IOHIDDevice")
        .filter_map(|service| Some((input_kind(&service)?, service.device()?)))
        .collect();
    if !targets.iter().any(|(kind, _)| *kind == Input::Keyboard)
        || !targets.iter().any(|(kind, _)| *kind == Input::Trackpad)
    {
        return Err(CleaningIssue::Unsupported);
    }
    if IOHIDCheckAccess(IOHIDRequestType::ListenEvent) != IOHIDAccessType::Granted {
        return Err(CleaningIssue::Permission);
    }

    // Collect transactionally: the first failure closes all devices already seized.
    targets
        .into_iter()
        .map(|(_, device)| {
            OpenDevice::open(device, kIOHIDOptionsTypeSeizeDevice).map_err(|status| {
                let status = status as u32;
                if status == kIOReturnNotPermitted || status == kIOReturnNotPrivileged {
                    CleaningIssue::Permission
                } else {
                    CleaningIssue::DeviceBusy
                }
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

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
