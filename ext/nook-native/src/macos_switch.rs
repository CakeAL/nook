use std::rc::Rc;

use nsh_core::JsonValue;
use nsh_platform_macos::{ComponentContext, Components, NativeComponent};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, rc::Retained, sel};
use objc2_app_kit::{
    NSAccessibility, NSControlStateValueOff, NSControlStateValueOn, NSSwitch, NSView,
};
use objc2_foundation::{NSObject, NSString};
use serde_json::json;

pub(crate) fn register(components: &Components) {
    components.register(
        "nook.switch",
        Rc::new(|context| Box::new(MacSwitch::new(context))),
    );
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ComponentContext]
    #[name = "NookSwitchTarget"]
    struct SwitchTarget;

    impl SwitchTarget {
        #[unsafe(method(toggle:))]
        fn toggle(&self, sender: &NSSwitch) {
            self.ivars().emit("toggle", json!({ "checked": sender.state() == NSControlStateValueOn }));
        }
    }
);

struct MacSwitch {
    control: Retained<NSSwitch>,
    _target: Retained<SwitchTarget>,
}

impl MacSwitch {
    fn new(context: ComponentContext) -> Self {
        let mtm = MainThreadMarker::new().expect("NSH creates macOS components on the main thread");
        let control = NSSwitch::new(mtm);
        let size = control.fittingSize();
        context.set_size(size.width as _, size.height as _);
        // SAFETY: NSObject's initializer initializes the allocated subclass.
        let target: Retained<SwitchTarget> = unsafe {
            objc2::msg_send![super(mtm.alloc::<SwitchTarget>().set_ivars(context)), init]
        };
        // SAFETY: The component retains the target until the action is disconnected in Drop.
        // The selector accepts the NSSwitch that sends the action.
        unsafe {
            control.setTarget(Some(&target));
            control.setAction(Some(sel!(toggle:)));
        }
        Self {
            control,
            _target: target,
        }
    }

    fn set_checked(&self, checked: bool) {
        let state = if checked {
            NSControlStateValueOn
        } else {
            NSControlStateValueOff
        };
        if self.control.state() != state {
            self.control.setState(state);
        }
    }
}

impl Drop for MacSwitch {
    fn drop(&mut self) {
        // SAFETY: Clearing the target and action removes the callback before the target is released.
        unsafe {
            self.control.setAction(None);
            self.control.setTarget(None);
        }
    }
}

impl NativeComponent for MacSwitch {
    fn view(&self) -> Retained<NSView> {
        self.control.clone().into_super().into_super()
    }

    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        match name {
            "checked" => self.set_checked(value.and_then(JsonValue::as_bool).unwrap_or(false)),
            "enabled" => self
                .control
                .setEnabled(value.and_then(JsonValue::as_bool).unwrap_or(true)),
            "label" => {
                let label = value.and_then(JsonValue::as_str).map(NSString::from_str);
                self.control.setAccessibilityLabel(label.as_deref());
            }
            _ => {}
        }
    }

    fn command(&mut self, name: &str, value: &JsonValue) {
        if name == "syncState"
            && let Some(checked) = value.as_bool()
        {
            self.set_checked(checked);
        }
    }
}
