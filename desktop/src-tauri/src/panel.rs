//! Turns the uploader into a panel, which can open over other apps' full screen.
//!
//! macOS keeps the ordinary windows of an app with a Dock icon out of another
//! app's full-screen Space. A non-activating panel is let in, and it takes clicks
//! and drops without pulling the user out of what they were doing.

use std::ffi::CString;

use objc2::{
    runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel},
    sel, ClassType,
};
use objc2_app_kit::{NSPanel, NSWindowCollectionBehavior, NSWindowStyleMask};
use tauri::WebviewWindow;

extern "C-unwind" fn yes(_: &AnyObject, _: Sel) -> Bool {
    Bool::YES
}

extern "C-unwind" fn no(_: &AnyObject, _: Sel) -> Bool {
    Bool::NO
}

/// A panel class whose instances are exactly `size` bytes.
fn panel_class(size: usize) -> Option<&'static AnyClass> {
    let mut class = ClassBuilder::new(c"HozzaUploaderPanel", NSPanel::class())?;
    // The window being converted carries state of its own behind NSWindow's.
    // Reserve those bytes, so that nothing else is ever put there.
    for i in 0..size.checked_sub(NSPanel::class().instance_size())? {
        class.add_ivar::<u8>(&CString::new(format!("_reserved{i}")).ok()?);
    }
    // SAFETY: both take no arguments and return BOOL.
    unsafe {
        // Typing into the page needs the keyboard.
        class.add_method(
            sel!(canBecomeKeyWindow),
            yes as extern "C-unwind" fn(_, _) -> _,
        );
        // The app's main window is the other one.
        class.add_method(
            sel!(canBecomeMainWindow),
            no as extern "C-unwind" fn(_, _) -> _,
        );
    }
    let class = class.register();
    (class.instance_size() == size).then_some(class)
}

/// Must run on the main thread, once, on a window that is never destroyed.
///
/// If the class cannot be made, the window stays an ordinary one. It then works
/// everywhere but over full screen.
pub fn convert(window: &WebviewWindow) -> tauri::Result<()> {
    let ptr = window.ns_window()?;
    // SAFETY: a live NSWindow, as Tauri just handed it out.
    let object = unsafe { &*ptr.cast::<AnyObject>() };
    let Some(class) = panel_class(object.class().instance_size()) else {
        return Ok(());
    };
    // SAFETY: Tauri can only create an NSWindow, so the class is swapped after the
    // fact. The new one has the same size, and NSPanel is an NSWindow with nothing
    // added. The old class's state stays where it was; only its destructor is
    // lost, and this window lives as long as the app.
    let panel = unsafe {
        AnyObject::set_class(object, class);
        &*ptr.cast::<NSPanel>()
    };
    panel.setStyleMask(panel.styleMask() | NSWindowStyleMask::NonactivatingPanel);
    panel.setFloatingPanel(true);
    // Panels hide with their app by default, and Finder has to be usable meanwhile.
    panel.setHidesOnDeactivate(false);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    Ok(())
}
