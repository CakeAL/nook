use objc2_core_foundation::{CFRetained, CFString, CFType};
use objc2_io_kit::{
    IOHIDDevice, IOIteratorNext, IOObjectRelease, IORegistryEntryCreateCFProperty,
    IOServiceGetMatchingServices, IOServiceMatching, io_object_t,
};
use std::ffi::CStr;

pub(crate) struct Service(io_object_t);

impl Service {
    pub(crate) fn matching(class: &CStr) -> impl Iterator<Item = Self> {
        let iterator = unsafe {
            let mut iterator = 0;
            IOServiceMatching(class.as_ptr()).and_then(|matching| {
                let status =
                    IOServiceGetMatchingServices(0, Some((&matching).into()), &mut iterator);
                (status == 0 && iterator != 0).then_some(Self(iterator))
            })
        };
        std::iter::from_fn(move || {
            let handle = IOIteratorNext(iterator.as_ref()?.0);
            (handle != 0).then_some(Self(handle))
        })
    }

    pub(crate) fn handle(&self) -> io_object_t {
        self.0
    }

    pub(crate) fn property(&self, key: &str) -> Option<CFRetained<CFType>> {
        unsafe { IORegistryEntryCreateCFProperty(self.0, Some(&CFString::from_str(key)), None, 0) }
    }

    pub(crate) fn device(&self) -> Option<CFRetained<IOHIDDevice>> {
        IOHIDDevice::new(None, self.0)
    }
}

impl Drop for Service {
    fn drop(&mut self) {
        IOObjectRelease(self.0);
    }
}

pub(crate) struct OpenDevice {
    pub(crate) device: CFRetained<IOHIDDevice>,
    options: u32,
}

impl OpenDevice {
    pub(crate) fn open(device: CFRetained<IOHIDDevice>, options: u32) -> Result<Self, i32> {
        let result = device.open(options);
        if result == 0 {
            Ok(Self { device, options })
        } else {
            Err(result)
        }
    }
}

impl Drop for OpenDevice {
    fn drop(&mut self) {
        self.device.close(self.options);
    }
}
