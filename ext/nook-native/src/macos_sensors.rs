// The SPU report layouts are model dependent. See samhenrigold/LidAngleSensor
// for the hinge feature report and junwatu/macimu for the motion input reports.
use crate::api::entity::{SensorSnapshot, Vector3};
use crate::macos_hid::{OpenDevice, Service};
use objc2_core_foundation::{
    CFNumber, CFRetained, CFRunLoop, CFRunLoopMode, CFString, kCFRunLoopDefaultMode,
};
use objc2_io_kit::{IOHIDReportType, IORegistryEntrySetCFProperty};
use std::{
    cell::Cell,
    ffi::c_void,
    ptr::NonNull,
    sync::{OnceLock, mpsc},
    thread,
    time::{Duration, Instant},
};

const MOTION_REPORT_SIZE: usize = 22;
const REPORT_INTERVAL_US: i64 = 20_000;
const IDLE_TIMEOUT: Duration = Duration::from_secs(2);
const SAMPLE_TIMEOUT: Duration = Duration::from_millis(120);

pub(crate) fn read() -> Result<SensorSnapshot, String> {
    type Request = mpsc::Sender<SensorSnapshot>;
    static READER: OnceLock<Result<mpsc::Sender<Request>, String>> = OnceLock::new();
    let reader = READER.get_or_init(|| {
        let (sender, receiver) = mpsc::channel::<Request>();
        thread::Builder::new()
            .name("nook-sensors".into())
            .spawn(move || {
                while let Ok(mut reply) = receiver.recv() {
                    let session = Session::open();
                    loop {
                        let _ = reply.send(session.sample());
                        match receiver.recv_timeout(IDLE_TIMEOUT) {
                            Ok(next) => reply = next,
                            Err(_) => break,
                        }
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(sender)
    });
    let (reply, snapshot) = mpsc::channel();
    reader
        .as_ref()
        .map_err(Clone::clone)?
        .send(reply)
        .map_err(|err| err.to_string())?;
    snapshot
        .recv_timeout(Duration::from_secs(2))
        .map_err(|err| err.to_string())
}

struct Session {
    lid: Option<OpenDevice>,
    acceleration: Option<MotionInput>,
    gyroscope: Option<MotionInput>,
    light: Option<Service>,
    _reporting: Vec<MotionReporting>,
}

impl Session {
    fn open() -> Self {
        let mut lid = None;
        let mut acceleration = None;
        let mut gyroscope = None;
        for service in Service::matching(c"AppleSPUHIDDevice") {
            match (
                number(&service, "PrimaryUsagePage"),
                number(&service, "PrimaryUsage"),
            ) {
                (Some(0x20), Some(0x8a)) if lid.is_none() => lid = open(&service),
                (Some(0xff00), Some(3)) if acceleration.is_none() => {
                    acceleration = MotionInput::open(&service);
                }
                (Some(0xff00), Some(9)) if gyroscope.is_none() => {
                    gyroscope = MotionInput::open(&service);
                }
                _ => {}
            }
        }

        let mut light = None;
        let mut reporting = Vec::new();
        for driver in Service::matching(c"AppleSPUHIDDriver") {
            let product = driver
                .property("Product")
                .and_then(|value| value.downcast::<CFString>().ok())
                .map(|value| value.to_string());
            match product.as_deref() {
                Some("accel") if acceleration.is_some() => {
                    reporting.extend(MotionReporting::start(driver))
                }
                Some("gyro") if gyroscope.is_some() => {
                    reporting.extend(MotionReporting::start(driver))
                }
                Some("als") => light = Some(driver),
                _ => {}
            }
        }
        Self {
            lid,
            acceleration,
            gyroscope,
            light,
            _reporting: reporting,
        }
    }

    fn sample(&self) -> SensorSnapshot {
        for input in [&self.acceleration, &self.gyroscope].into_iter().flatten() {
            input.clear();
        }
        if self.acceleration.is_some() || self.gyroscope.is_some() {
            // Core Foundation owns this default run loop mode constant.
            let mode = unsafe { kCFRunLoopDefaultMode };
            let deadline = Instant::now() + SAMPLE_TIMEOUT;
            while self.acceleration.as_ref().is_some_and(|i| i.get().is_none())
                || self.gyroscope.as_ref().is_some_and(|i| i.get().is_none())
            {
                let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
                    break;
                };
                if remaining.is_zero() {
                    break;
                }
                CFRunLoop::run_in_mode(mode, remaining.as_secs_f64(), true);
            }
        }

        SensorSnapshot {
            lid_degrees: self.lid.as_ref().and_then(lid_angle),
            acceleration: self.acceleration.as_ref().and_then(MotionInput::get),
            gyroscope: self.gyroscope.as_ref().and_then(MotionInput::get),
            ambient_lux: self
                .light
                .as_ref()
                .and_then(|service| {
                    service
                        .property("CurrentLux")?
                        .downcast::<CFNumber>()
                        .ok()?
                        .as_f64()
                })
                .filter(|lux| lux.is_finite() && *lux >= 0.0),
        }
    }
}

fn number(service: &Service, key: &str) -> Option<i64> {
    service.property(key)?.downcast::<CFNumber>().ok()?.as_i64()
}

fn open(service: &Service) -> Option<OpenDevice> {
    OpenDevice::open(service.device()?, 0).ok()
}

fn lid_angle(lid: &OpenDevice) -> Option<u16> {
    let mut bytes = [0u8; 8];
    let mut len = bytes.len() as isize;
    // SAFETY: `bytes` is a valid stack buffer of `len` bytes for the duration of the sync call.
    let status = unsafe {
        lid.device.report(
            IOHIDReportType::Feature,
            1,
            NonNull::from(&mut bytes[0]),
            NonNull::from(&mut len),
        )
    };
    let angle = u16::from_le_bytes([bytes[1], bytes[2]]);
    (status == 0 && len >= 3 && bytes[0] == 1 && angle <= 360).then_some(angle)
}

struct MotionInput {
    device: Option<OpenDevice>,
    run_loop: CFRetained<CFRunLoop>,
    mode: &'static CFRunLoopMode,
    // Managed via raw pointers from `Box::leak` so moving `MotionInput` never invalidates
    // the pointers registered with IOKit; reclaimed in `Drop` after closing `device`.
    buffer: NonNull<[u8; MOTION_REPORT_SIZE]>,
    sample: NonNull<Cell<Option<Vector3>>>,
}

impl MotionInput {
    fn open(service: &Service) -> Option<Self> {
        if number(service, "MaxInputReportSize") != Some(MOTION_REPORT_SIZE as i64) {
            return None;
        }
        let device = open(service)?;
        let run_loop = CFRunLoop::current()?;
        // Core Foundation owns this immutable run loop mode constant.
        let mode = unsafe { kCFRunLoopDefaultMode }?;
        let buffer = NonNull::from(Box::leak(Box::new([0u8; MOTION_REPORT_SIZE])));
        let sample = NonNull::from(Box::leak(Box::new(Cell::new(None))));
        // SAFETY: `buffer` and `sample` remain valid heap allocations until `Drop` unschedules,
        // unregisters the callback, closes `device`, and reclaims both boxes on this run-loop thread.
        unsafe {
            device.device.register_input_report_callback(
                buffer.cast::<u8>(),
                MOTION_REPORT_SIZE as isize,
                Some(motion_report),
                sample.as_ptr().cast(),
            );
            device.device.schedule_with_run_loop(&run_loop, mode);
        }
        Some(Self {
            device: Some(device),
            run_loop,
            mode,
            buffer,
            sample,
        })
    }

    fn clear(&self) {
        // SAFETY: `MotionInput` is `!Send` on the reader thread and `sample` is valid until `Drop`.
        unsafe { self.sample.as_ref().set(None) };
    }

    fn get(&self) -> Option<Vector3> {
        // SAFETY: `MotionInput` stays on the reader thread and `sample` is valid until `Drop`.
        unsafe { self.sample.as_ref().get() }
    }
}

impl Drop for MotionInput {
    fn drop(&mut self) {
        if let Some(device) = self.device.take() {
            // SAFETY: Unschedule and unregister the callback before closing the device handle,
            // guaranteeing IOKit can no longer invoke `motion_report` with our pointers.
            unsafe {
                device
                    .device
                    .unschedule_from_run_loop(&self.run_loop, self.mode);
                device.device.register_input_report_callback(
                    self.buffer.cast::<u8>(),
                    MOTION_REPORT_SIZE as isize,
                    None,
                    std::ptr::null_mut(),
                );
            }
            drop(device);
        }
        // SAFETY: Callback is unregistered and `device` is closed, so these leaked boxes have no
        // remaining aliases and can be safely reclaimed.
        unsafe {
            drop(Box::from_raw(self.buffer.as_ptr()));
            drop(Box::from_raw(self.sample.as_ptr()));
        }
    }
}

unsafe extern "C-unwind" fn motion_report(
    context: *mut c_void,
    status: i32,
    _sender: *mut c_void,
    _kind: IOHIDReportType,
    _id: u32,
    report: NonNull<u8>,
    len: isize,
) {
    if status == 0 && len == MOTION_REPORT_SIZE as isize && !context.is_null() {
        // SAFETY: IOKit guarantees `report` points to `len` valid bytes for this callback,
        // and `context` is the `sample` box kept alive until `MotionInput::drop`.
        let bytes = unsafe { std::slice::from_raw_parts(report.as_ptr(), MOTION_REPORT_SIZE) };
        let sample = unsafe { &*context.cast::<Cell<Option<Vector3>>>() };
        let axis = |offset: usize| {
            let raw = [
                bytes[offset],
                bytes[offset + 1],
                bytes[offset + 2],
                bytes[offset + 3],
            ];
            f64::from(i32::from_le_bytes(raw)) / 65_536.0
        };
        sample.set(Some(Vector3 {
            x: axis(6),
            y: axis(10),
            z: axis(14),
        }));
    }
}

struct MotionReporting {
    driver: Service,
    previous: Vec<(&'static str, i64, i64)>,
    active_interval: i64,
}

impl MotionReporting {
    fn start(driver: Service) -> Option<Self> {
        let interval = number(&driver, "ReportInterval")?;
        if interval > 0 {
            return None;
        }

        let mut previous = Vec::new();
        for (key, value) in [
            ("SensorPropertyReportingState", 1),
            ("SensorPropertyPowerState", 1),
            ("ReportInterval", REPORT_INTERVAL_US),
        ] {
            let old = number(&driver, key).unwrap_or(0);
            if old != value && set_number(&driver, key, value) {
                previous.push((key, old, value));
            }
        }
        let active_interval = if previous.iter().any(|(key, _, _)| *key == "ReportInterval") {
            REPORT_INTERVAL_US
        } else {
            interval
        };
        Some(Self {
            driver,
            previous,
            active_interval,
        })
    }
}

impl Drop for MotionReporting {
    fn drop(&mut self) {
        // Leave reporting alone if another reader changed the interval.
        if number(&self.driver, "ReportInterval") == Some(self.active_interval) {
            for (key, old, current) in self.previous.iter().rev() {
                if number(&self.driver, key).is_none_or(|value| value == *current) {
                    set_number(&self.driver, key, *old);
                }
            }
        }
    }
}

fn set_number(service: &Service, key: &str, value: i64) -> bool {
    let key = CFString::from_str(key);
    let value = CFNumber::new_i64(value);
    // SAFETY: `service` is an open IORegistry entry and `key`/`value` are retained CF objects.
    unsafe { IORegistryEntrySetCFProperty(service.handle(), Some(&key), Some(&value)) == 0 }
}
