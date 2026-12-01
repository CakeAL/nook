use std::{cell::Cell, rc::Rc};

use nsh_core::JsonValue;
use nsh_platform_macos::{ComponentContext, Components, NativeComponent};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, rc::Retained};
use objc2_app_kit::{
    NSTitlebarSeparatorStyle, NSToolbar, NSView, NSWindowButton, NSWindowStyleMask,
};
use objc2_foundation::NSString;
use serde_json::json;

pub(crate) fn register(components: &Components) {
    components.register(
        "nook.toolbar",
        Rc::new(|context| Box::new(Toolbar::new(context))),
    );
}

struct ToolbarState {
    context: ComponentContext,
    button_center: Cell<f64>,
}

define_class!(
    #[unsafe(super(NSView))]
    #[thread_kind = MainThreadOnly]
    #[ivars = ToolbarState]
    #[name = "NookToolbarView"]
    struct ToolbarView;

    impl ToolbarView {
        #[unsafe(method(viewDidMoveToWindow))]
        fn did_move_to_window(&self) {
            // NSView's implementation runs first so the view has its window.
            unsafe { let _: () = msg_send![super(self), viewDidMoveToWindow]; }
            let Some(window) = self.window() else { return };
            if window.toolbar().is_none() {
                let toolbar = NSToolbar::initWithIdentifier(
                    NSToolbar::alloc(self.mtm()),
                    &NSString::from_str("com.cakeal.nook.toolbar"),
                );
                window.setTitlebarSeparatorStyle(NSTitlebarSeparatorStyle::None);
                window.setToolbar(Some(&toolbar));
            }
            self.report_button_center();
        }

        #[unsafe(method(layout))]
        fn layout(&self) {
            // NSView lays out its bounds before the AppKit coordinates are read.
            unsafe { let _: () = msg_send![super(self), layout]; }
            self.report_button_center();
        }
    }
);

impl ToolbarView {
    fn report_button_center(&self) {
        let Some(window) = self.window() else { return };
        if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
            return;
        }
        let Some(button) = window.standardWindowButton(NSWindowButton::CloseButton) else {
            return;
        };
        let rect = button.convertRect_toView(button.bounds(), None);
        let center = window.frame().size.height - rect.origin.y - rect.size.height / 2.0;
        if center.is_finite()
            && center > 0.0
            && self.ivars().button_center.replace(center) != center
        {
            self.ivars()
                .context
                .emit("measure", json!({ "center": center }));
        }
    }
}

struct Toolbar(Retained<ToolbarView>);

impl Toolbar {
    fn new(context: ComponentContext) -> Self {
        let main =
            MainThreadMarker::new().expect("NSH creates macOS components on the main thread");
        let view = ToolbarView::alloc(main).set_ivars(ToolbarState {
            context,
            button_center: Cell::new(0.0),
        });
        // NSView's initializer initializes the allocated subclass.
        Self(unsafe { msg_send![super(view), init] })
    }
}

impl NativeComponent for Toolbar {
    fn view(&self) -> Retained<NSView> {
        self.0.clone().into_super()
    }

    fn set_prop(&mut self, _: &str, _: Option<&JsonValue>) {}
}
