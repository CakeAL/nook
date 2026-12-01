use std::{cell::Cell, rc::Rc};

use block2::{RcBlock, StackBlock};
use nsh_core::JsonValue;
use nsh_platform_macos::{ComponentContext, Components, NativeComponent};
use objc2::{MainThreadMarker, rc::Retained, runtime::ProtocolObject};
use objc2_app_kit::{
    NSAppearance, NSAppearanceName, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSColor,
    NSColorSpace, NSSystemColorsDidChangeNotification, NSView,
};
use objc2_foundation::{NSNotificationCenter, NSObjectProtocol, NSOperationQueue};
use serde_json::json;

pub(crate) fn register(components: &Components) {
    components.register(
        "nook.systemAppearance",
        Rc::new(|context| Box::new(SystemAppearance::new(context))),
    );
}

fn accent(appearance: &NSAppearanceName) -> Option<[u8; 3]> {
    let appearance = NSAppearance::appearanceNamed(appearance)?;
    let result = Cell::new(None);
    let resolve = StackBlock::new(|| {
        if let Some(color) =
            NSColor::controlAccentColor().colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())
        {
            let rgb = [
                color.redComponent(),
                color.greenComponent(),
                color.blueComponent(),
            ];
            result.set(Some(
                rgb.map(|channel| (channel.clamp(0.0, 1.0) * 255.0).round() as u8),
            ));
        }
    });
    appearance.performAsCurrentDrawingAppearance(&resolve);
    result.get()
}

fn emit_accent(context: &ComponentContext) {
    // AppKit owns these appearance names for the process lifetime.
    let (light, dark) = unsafe { (NSAppearanceNameAqua, NSAppearanceNameDarkAqua) };
    if let (Some(light), Some(dark)) = (accent(light), accent(dark)) {
        context.emit("change", json!({ "light": light, "dark": dark }));
    }
}

struct SystemAppearance {
    view: Retained<NSView>,
    context: ComponentContext,
    center: Retained<NSNotificationCenter>,
    observer: Retained<ProtocolObject<dyn NSObjectProtocol>>,
}

impl SystemAppearance {
    fn new(context: ComponentContext) -> Self {
        let main =
            MainThreadMarker::new().expect("NSH creates macOS components on the main thread");
        let center = NSNotificationCenter::defaultCenter();
        let target = context.clone();
        let changed = RcBlock::new(move |_| emit_accent(&target));
        // The block captures a thread-safe ComponentContext. The main queue
        // ensures appearance-dependent AppKit APIs always run on the UI thread.
        let observer = unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(NSSystemColorsDidChangeNotification),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &changed,
            )
        };
        Self {
            view: NSView::new(main),
            context,
            center,
            observer,
        }
    }
}

impl Drop for SystemAppearance {
    fn drop(&mut self) {
        // This is the registration token returned by this same center.
        unsafe { self.center.removeObserver(self.observer.as_ref()) };
    }
}

impl NativeComponent for SystemAppearance {
    fn view(&self) -> Retained<NSView> {
        self.view.clone()
    }

    fn set_prop(&mut self, _: &str, _: Option<&JsonValue>) {}

    fn command(&mut self, name: &str, _: &JsonValue) {
        if name == "read" {
            emit_accent(&self.context);
        }
    }
}
