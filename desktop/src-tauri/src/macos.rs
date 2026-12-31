//! What Tauri has no setting for: windows without native buttons, and an uploader
//! that opens over other apps' full screen,
//! and that grows out of the notch.
//!
//! To open there it is turned into a panel. macOS keeps the ordinary windows of an
//! app with a Dock icon out of another app's full-screen Space. A non-activating
//! panel is let in, and it takes clicks and drops without pulling the user out of
//! what they were doing.

use std::ffi::CString;

use objc2::{
    runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Sel},
    sel, ClassType, MainThreadMarker,
};
use objc2_app_kit::{
    NSColor, NSPanel, NSScreen, NSStatusWindowLevel, NSWindow, NSWindowAnimationBehavior,
    NSWindowButton, NSWindowCollectionBehavior, NSWindowStyleMask, NSWorkspace,
};
use objc2_core_foundation::CFRetained;
use objc2_core_graphics::{CGColor, CGMutablePath};
use objc2_foundation::{ns_string, NSArray, NSNumber, NSRect, NSSize, NSString};
use objc2_quartz_core::{
    kCAFillModeForwards, CAKeyframeAnimation, CALayer, CAMediaTiming, CAMediaTimingFunction,
    CAShapeLayer,
};
use tauri::WebviewWindow;

/// Radius of the uploader's corners, and of the curves joining it to the notch.
const CORNER: f64 = 20.0;
const JOIN: f64 = 10.0;

const OPENING: f64 = 0.38;
pub const CLOSING: f64 = 0.32;

/// Width and height of the notch on the display at this place, if it has one.
pub fn notch(screen_x: f64, screen_w: f64) -> Option<(f64, f64)> {
    let screens = NSScreen::screens(MainThreadMarker::new()?);
    let screen = screens.iter().find(|screen| {
        let frame = screen.frame();
        frame.origin.x == screen_x && frame.size.width == screen_w
    })?;
    let height = screen.safeAreaInsets().top;
    let left = screen.auxiliaryTopLeftArea().size.width;
    let right = screen.auxiliaryTopRightArea().size.width;
    (height > 0.0).then_some((screen_w - left - right, height))
}

/// Grows the uploader out of the notch, or shrinks it back into it.
///
/// Only a mask moves. The page keeps its size, so nothing in it is laid out again.
/// Must run on the main thread.
pub fn morph(window: &WebviewWindow, notch: (f64, f64), open: bool) -> tauri::Result<()> {
    // SAFETY: a live NSWindow, as Tauri just handed it out.
    let window = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    let Some(view) = window.contentView() else {
        return Ok(());
    };
    view.setWantsLayer(true);
    let Some(layer) = view.layer() else {
        return Ok(());
    };

    let size = view.bounds().size;
    let shape = |width, height| outline(size, notch, (width, height), view.isFlipped());
    let end = if open { 1.0 } else { 0.0 };

    let mask = CAShapeLayer::new();
    mask.setFrame(view.bounds());
    mask.setPath(Some(&shape(end, end)));
    if !NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceMotion() {
        let animation = CAKeyframeAnimation::animationWithKeyPath(Some(ns_string!("path")));
        let steps = if open {
            // Fast out of the notch, then settling.
            let timing = CAMediaTimingFunction::functionWithControlPoints(0.2, 0.9, 0.25, 1.0);
            animation.setTimingFunction(Some(&timing));
            vec![shape(0.0, 0.0), shape(1.0, 1.0)]
        } else {
            // Down to the notch's width first and only then up, or the sides
            // would be seen sliding in under it.
            (0..=24)
                .map(|step| {
                    let t = f64::from(step) / 24.0;
                    shape(narrowing(t), 1.0 - ease((t - 0.35) / 0.65))
                })
                .collect()
        };
        let steps: Vec<&AnyObject> = steps.iter().map(|path| path.as_ref()).collect();
        // SAFETY: paths are what the "path" key takes.
        unsafe { animation.setValues(Some(&NSArray::from_slice(&steps))) };
        animation.setDuration(if open { OPENING } else { CLOSING });
        mask.addAnimation_forKey(&animation, Some(ns_string!("morph")));
    }
    if let Some(page) = view.subviews().firstObject().and_then(|page| page.layer()) {
        page.removeAllAnimations();
        if !open {
            recede(&page, size.width, notch, view.isFlipped());
        }
    }
    // Stays when the page fades.
    layer.setBackgroundColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
    // SAFETY: the mask is new, so it is in no other layer tree.
    unsafe { layer.setMask(Some(&mask)) };
    Ok(())
}

/// Shrinks the page along with the closing uploader and fades it out, so that the
/// narrowing sides do not cut it off. It stays that way until `morph` opens it.
fn recede(page: &CALayer, width: f64, (notch_width, notch_height): (f64, f64), flipped: bool) {
    // Scaling is around the anchor, but has to look like it is around the middle
    // of the notch's lower edge.
    let (bounds, anchor) = (page.bounds().size, page.anchorPoint());
    let edge = if flipped {
        notch_height
    } else {
        bounds.height - notch_height
    };
    let from_anchor = (
        bounds.width * (0.5 - anchor.x),
        edge - bounds.height * anchor.y,
    );
    let scale = |t| 1.0 - (1.0 - notch_width / width) * (1.0 - narrowing(t));
    let tracks: [(&NSString, &dyn Fn(f64) -> f64); 4] = [
        (ns_string!("opacity"), &|t| 1.0 - ease(t / 0.45)),
        (ns_string!("transform.scale"), &scale),
        (ns_string!("transform.translation.x"), &|t| {
            from_anchor.0 * (1.0 - scale(t))
        }),
        (ns_string!("transform.translation.y"), &|t| {
            from_anchor.1 * (1.0 - scale(t))
        }),
    ];
    for (key, value) in tracks {
        let steps: Vec<_> = (0..=24)
            .map(|step| NSNumber::new_f64(value(f64::from(step) / 24.0)))
            .collect();
        let steps: Vec<&AnyObject> = steps.iter().map(|step| step.as_ref()).collect();
        let animation = CAKeyframeAnimation::animationWithKeyPath(Some(key));
        // SAFETY: all of these keys take numbers.
        unsafe { animation.setValues(Some(&NSArray::from_slice(&steps))) };
        animation.setDuration(CLOSING);
        // SAFETY: a constant of the framework.
        animation.setFillMode(unsafe { kCAFillModeForwards });
        animation.setRemovedOnCompletion(false);
        page.addAnimation_forKey(&animation, Some(key));
    }
}

/// How wide the closing uploader still is, from 1 to 0, at this point in time.
fn narrowing(t: f64) -> f64 {
    1.0 - ease(t / 0.5)
}

fn ease(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// The notch, or the uploader hanging from it. Next to the notch it leaves the menu
/// bar free, as that is where the icon that closes it may be.
///
/// How far it is open is given for the width and the height, from 0 to 1. Always
/// made of the same segments, so that one shape can be animated into another.
fn outline(
    bounds: NSSize,
    (notch_width, notch_height): (f64, f64),
    (width, height): (f64, f64),
    flipped: bool,
) -> CFRetained<CGMutablePath> {
    let middle = bounds.width / 2.0;
    let between = |from: f64, to: f64, t: f64| from + (to - from) * t;
    // Half widths of the neck and the body, and the body's top and bottom.
    let neck = notch_width / 2.0;
    let body = between(neck, middle, width);
    let bottom = between(notch_height, bounds.height, height);
    // As narrow as the neck, the body has no top edge. Keep it clear of the bottom.
    let top = if width == 0.0 {
        notch_height / 2.0
    } else {
        notch_height
    };
    let corner = CORNER.min((body - neck) / 2.0);
    let join = JOIN.min((body - neck) / 2.0).min(notch_height);
    let foot = between(8.0_f64.min(notch_height / 2.0), CORNER, height);

    let path = CGMutablePath::new();
    let y = |y: f64| if flipped { y } else { bounds.height - y };
    // SAFETY: null stands for "no transform", here and below.
    let line = |x, at| unsafe {
        CGMutablePath::add_line_to_point(Some(&path), std::ptr::null(), x, y(at));
    };
    let curve = |cx, cy, x, at| unsafe {
        let none = std::ptr::null();
        CGMutablePath::add_quad_curve_to_point(Some(&path), none, cx, y(cy), x, y(at));
    };
    let (left, right) = (middle - body, middle + body);
    let (neck_left, neck_right) = (middle - neck, middle + neck);

    unsafe { CGMutablePath::move_to_point(Some(&path), std::ptr::null(), neck_left, y(0.0)) };
    line(neck_left, top - join);
    curve(neck_left, top, neck_left - join, top);
    line(left + corner, top);
    curve(left, top, left, top + corner);
    line(left, bottom - foot);
    curve(left, bottom, left + foot, bottom);
    line(right - foot, bottom);
    curve(right, bottom, right, bottom - foot);
    line(right, top + corner);
    curve(right, top, right - corner, top);
    line(neck_right + join, top);
    curve(neck_right, top, neck_right, top - join);
    line(neck_right, 0.0);
    CGMutablePath::close_subpath(Some(&path));
    path
}

/// Hides the traffic lights; the page has buttons of its own.
pub fn hide_buttons(window: &WebviewWindow) -> tauri::Result<()> {
    // SAFETY: a live NSWindow, as Tauri just handed it out.
    let window = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    for button in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        if let Some(button) = window.standardWindowButton(button) {
            button.setHidden(true);
        }
    }
    Ok(())
}

extern "C-unwind" fn yes(_: &AnyObject, _: Sel) -> Bool {
    Bool::YES
}

extern "C-unwind" fn no(_: &AnyObject, _: Sel) -> Bool {
    Bool::NO
}

/// macOS pushes windows down from under the menu bar. The uploader belongs there.
extern "C-unwind" fn unconstrained(
    _: &AnyObject,
    _: Sel,
    frame: NSRect,
    _: *const NSScreen,
) -> NSRect {
    frame
}

/// A panel class whose instances are exactly `size` bytes.
fn panel_class(size: usize) -> Option<&'static AnyClass> {
    let mut class = ClassBuilder::new(c"HozzaUploaderPanel", NSPanel::class())?;
    // The window being converted carries state of its own behind NSWindow's.
    // Reserve those bytes, so that nothing else is ever put there.
    for i in 0..size.checked_sub(NSPanel::class().instance_size())? {
        class.add_ivar::<u8>(&CString::new(format!("_reserved{i}")).ok()?);
    }
    // SAFETY: the signatures are those of the NSWindow methods they override.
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
        class.add_method(
            sel!(constrainFrameRect:toScreen:),
            unconstrained as extern "C-unwind" fn(_, _, _, _) -> _,
        );
    }
    let class = class.register();
    (class.instance_size() == size).then_some(class)
}

/// Must run on the main thread, once, on a window that is never destroyed.
///
/// If the class cannot be made, the window stays an ordinary one. It then works
/// everywhere but over full screen.
pub fn make_panel(window: &WebviewWindow) -> tauri::Result<()> {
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
    // `morph` gives it its shape, so nothing may show outside of that.
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(false);
    // Nor may macOS fade it in and out on top of that.
    panel.setAnimationBehavior(NSWindowAnimationBehavior::None);
    // Above the menu bar, to be one with the notch.
    panel.setLevel(NSStatusWindowLevel);
    // Panels hide with their app by default, and Finder has to be usable meanwhile.
    panel.setHidesOnDeactivate(false);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    Ok(())
}
