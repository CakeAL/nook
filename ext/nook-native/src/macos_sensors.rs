// The SPU report layouts are model dependent. See samhenrigold/LidAngleSensor
// for the hinge feature report and junwatu/macimu for the motion input reports.
use crate::macos_hid::{OpenDevice, Service};
use objc2_core_foundation::{
    CFNumber, CFRetained, CFRunLoop, CFRunLoopMode, CFString, kCFRunLoopDefaultMode,
};
use objc2_io_kit::{IOHIDReportType, IORegistryEntrySetCFProperty};
use serde::Serialize;
use std::{
    cell::Cell,
    ffi::c_void,
    ptr::NonNull,
    sync::{OnceLock, mpsc},
    thread,
    time::Duration,
};

const MOTION_REPORT_SIZE: usize = 22;
const REPORT_INTERVAL_US: i64 = 20_000;
const IDLE_TIMEOUT: Duration = Duration::from_secs(2);
type Vector = [f64; 3];

#[derive(Default, Serialize)]
pub(crate) struct Snapshot {
    lid_degrees: Option<u16>,
    acceleration: Option<Vector>,
    gyroscope: Option<Vector>,
    ambient_lux: Option<f64>,
}

pub(crate) fn read() -> Result<Snapshot, String> {
    type Request = mpsc::Sender<Snapshot>;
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

    fn sample(&self) -> Snapshot {
        for input in [&self.acceleration, &self.gyroscope].into_iter().flatten() {
            input.sample.set(None);
        }
        if self.acceleration.is_some() || self.gyroscope.is_some() {
            CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 0.12, false);
        }

        Snapshot {
            lid_degrees: self.lid.as_ref().and_then(lid_angle),
            acceleration: self
                .acceleration
                .as_ref()
                .and_then(|input| input.sample.get()),
            gyroscope: self.gyroscope.as_ref().and_then(|input| input.sample.get()),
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
    device: OpenDevice,
    run_loop: CFRetained<CFRunLoop>,
    mode: &'static CFRunLoopMode,
    // Stable allocations owned for the entire time the callback is registered.
    _buffer: Box<[u8; MOTION_REPORT_SIZE]>,
    sample: Box<Cell<Option<Vector>>>,
}

impl MotionInput {
    fn open(service: &Service) -> Option<Self> {
        if number(service, "MaxInputReportSize") != Some(MOTION_REPORT_SIZE as i64) {
            return None;
        }
        let device = open(service)?;
        let run_loop = CFRunLoop::current()?;
        let mode = unsafe { kCFRunLoopDefaultMode }?;
        let mut buffer = Box::new([0; MOTION_REPORT_SIZE]);
        let sample = Box::new(Cell::new(None));
        // The callback runs on this thread's run loop. Drop unschedules before
        // closing the handle or releasing the callback context and buffer.
        unsafe {
            device.device.register_input_report_callback(
                NonNull::from(&mut buffer[0]),
                MOTION_REPORT_SIZE as isize,
                Some(motion_report),
                NonNull::from(sample.as_ref()).as_ptr().cast(),
            );
            device.device.schedule_with_run_loop(&run_loop, mode);
        }
        Some(Self {
            device,
            run_loop,
            mode,
            _buffer: buffer,
            sample,
        })
    }
}

impl Drop for MotionInput {
    fn drop(&mut self) {
        unsafe {
            self.device
                .device
                .unschedule_from_run_loop(&self.run_loop, self.mode)
        };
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
    if status == 0 && len == MOTION_REPORT_SIZE as isize {
        let bytes = unsafe { report.cast::<[u8; MOTION_REPORT_SIZE]>().as_ref() };
        let sample = unsafe { &*context.cast::<Cell<Option<Vector>>>() };
        sample.set(Some([6, 10, 14].map(|offset| {
            let raw = [
                bytes[offset],
                bytes[offset + 1],
                bytes[offset + 2],
                bytes[offset + 3],
            ];
            f64::from(i32::from_le_bytes(raw)) / 65_536.0
        })));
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
    unsafe { IORegistryEntrySetCFProperty(service.handle(), Some(&key), Some(&value)) == 0 }
}
