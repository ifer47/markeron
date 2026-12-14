use std::ffi::c_void;

use dispatch2::DispatchQueue;
use tauri::window::Color;
use tauri::{ActivationPolicy, AppHandle, Manager, Theme, TitleBarStyle, WebviewWindow};
use tauri_nspanel::{tauri_panel, ManagerExt, StyleMask, WebviewWindowExt};
use tracing::{error, info};

use crate::theme::ResolvedTheme;

// Overlay and toolbar run as non-activating NSPanels. A plain NSWindow from another
// app cannot sit above a third-party fullscreen Space, and activating MarkerOn there
// makes macOS switch back to the desktop or hand focus straight back (issue #83).
tauri_panel! {
    panel!(MarkerOnPanel {
        config: {
            can_become_key_window: true,
            is_floating_panel: true,
            hides_on_deactivate: false
        }
    })
}

const SETTINGS_BG_DARK: Color = Color(30, 30, 32, 255); // #1e1e20
const SETTINGS_BG_LIGHT: Color = Color(245, 245, 247, 255); // #f5f5f7

/// Top-level normal window under a screen point, in global display points
/// (top-left origin), for the screenshot hover selection.
///
/// `CGWindowListCopyWindowInfo` returns front-to-back. Layer 0 keeps normal app
/// windows and skips the menu bar, Dock, panels and status items; MarkerOn's own
/// windows (overlay, toolbar, pins) are skipped by PID.
/// Snapshot the visible normal windows in front-to-back order.
///
/// The freeze frame is taken once; later hit tests must use the windows that
/// were on screen at that moment. Windows that move or close after the freeze
/// must not change the selection while the crop still comes from the old frame.
pub fn window_rects_topmost_first(exclude_pid: i32) -> Vec<(f64, f64, f64, f64)> {
    use objc2_core_foundation::{CFDictionary, CFNumber, CFString, CFType, CGRect};
    use objc2_core_graphics::{
        kCGNullWindowID, kCGWindowAlpha, kCGWindowBounds, kCGWindowLayer, kCGWindowOwnerPID,
        CGRectMakeWithDictionaryRepresentation, CGWindowListCopyWindowInfo, CGWindowListOption,
    };

    let Some(windows) = CGWindowListCopyWindowInfo(
        CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements,
        kCGNullWindowID,
    ) else {
        return Vec::new();
    };
    // Embedded `extern` statics require unsafe access to read.
    let (owner_pid_key, layer_key, alpha_key, bounds_key) = unsafe {
        (
            kCGWindowOwnerPID,
            kCGWindowLayer,
            kCGWindowAlpha,
            kCGWindowBounds,
        )
    };
    let mut rects = Vec::new();
    for index in 0..windows.count() {
        let dict_ptr =
            unsafe { windows.value_at_index(index) } as *const CFDictionary<CFString, CFType>;
        if dict_ptr.is_null() {
            continue;
        }
        let info = unsafe { &*dict_ptr };
        let owner_pid = info
            .get(owner_pid_key)
            .and_then(|value| value.downcast::<CFNumber>().ok())
            .and_then(|number| number.as_i32());
        if owner_pid == Some(exclude_pid) {
            continue;
        }
        let layer = info
            .get(layer_key)
            .and_then(|value| value.downcast::<CFNumber>().ok())
            .and_then(|number| number.as_i32())
            .unwrap_or(-1);
        if layer != 0 {
            continue;
        }
        let alpha = info
            .get(alpha_key)
            .and_then(|value| value.downcast::<CFNumber>().ok())
            .and_then(|number| number.as_f64())
            .unwrap_or(1.0);
        if alpha <= 0.01 {
            continue;
        }
        let Some(bounds) = info
            .get(bounds_key)
            .and_then(|value| value.downcast::<CFDictionary>().ok())
        else {
            continue;
        };
        let mut rect = CGRect::default();
        if unsafe { CGRectMakeWithDictionaryRepresentation(Some(&bounds), &mut rect) } {
            let width = rect.size.width;
            let height = rect.size.height;
            if width < 2.0 || height < 2.0 {
                continue;
            }
            rects.push((rect.origin.x, rect.origin.y, width, height));
        }
    }
    rects
}

/// `NSWindowAbove` — place the receiver above the other window / as an ordered child.
const NS_WINDOW_ABOVE: isize = 1;

/// AppKit `NSFloatingWindowLevel` — Tauri `always_on_top` uses this.
const NS_FLOATING_WINDOW_LEVEL: isize = 3;

/// `NSWindowSharingNone` — omit this window from screen capture / screencapture
/// (legacy window-list APIs; pairs with sync `orderOut` for in-app copy).
const NS_WINDOW_SHARING_NONE: isize = 0;
const NS_WINDOW_SHARING_READ_ONLY: isize = 1;

/// `NSWindowCollectionBehaviorCanJoinAllSpaces` — the window is shown on every
/// Space, including the Space of a fullscreen app.
const NS_COLLECTION_CAN_JOIN_ALL_SPACES: usize = 1 << 0;
/// `NSWindowCollectionBehaviorMoveToActiveSpace` — mutually exclusive with
/// `CanJoinAllSpaces` (AppKit raises if both are set).
const NS_COLLECTION_MOVE_TO_ACTIVE_SPACE: usize = 1 << 1;
/// `NSWindowCollectionBehaviorFullScreenAuxiliary` — may sit on top of a
/// fullscreen app's window instead of forcing a switch back to the desktop.
const NS_COLLECTION_FULL_SCREEN_AUXILIARY: usize = 1 << 8;

/// Collection behavior that lets the overlay and toolbar appear over a fullscreen
/// app (video, Keynote, browser fullscreen) on its own Space.
fn overlay_collection_behavior(current: usize) -> usize {
    (current & !NS_COLLECTION_MOVE_TO_ACTIVE_SPACE)
        | NS_COLLECTION_CAN_JOIN_ALL_SPACES
        | NS_COLLECTION_FULL_SCREEN_AUXILIARY
}

type Sel = *const c_void;

extern "C" {
    fn sel_registerName(name: *const std::ffi::c_char) -> Sel;
    fn objc_getClass(name: *const std::ffi::c_char) -> *mut c_void;
    fn objc_msgSend();
    fn pthread_main_np() -> i32;
}

unsafe fn msg_send_ptr(receiver: *mut c_void, sel: Sel) -> *mut c_void {
    let f: unsafe extern "C" fn(*mut c_void, Sel) -> *mut c_void =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel)
}

unsafe fn msg_send_void(receiver: *mut c_void, sel: Sel) {
    let f: unsafe extern "C" fn(*mut c_void, Sel) =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel);
}

unsafe fn msg_send_void_id(receiver: *mut c_void, sel: Sel, arg: *mut c_void) {
    let f: unsafe extern "C" fn(*mut c_void, Sel, *mut c_void) =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel, arg);
}

unsafe fn msg_send_iset(receiver: *mut c_void, sel: Sel, value: isize) {
    let f: unsafe extern "C" fn(*mut c_void, Sel, isize) =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel, value);
}

unsafe fn msg_send_usize(receiver: *mut c_void, sel: Sel) -> usize {
    let f: unsafe extern "C" fn(*mut c_void, Sel) -> usize =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel)
}

unsafe fn msg_send_uset(receiver: *mut c_void, sel: Sel, value: usize) {
    let f: unsafe extern "C" fn(*mut c_void, Sel, usize) =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel, value);
}

unsafe fn msg_send_isize(receiver: *mut c_void, sel: Sel) -> isize {
    let f: unsafe extern "C" fn(*mut c_void, Sel) -> isize =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel)
}

unsafe fn msg_send_bool(receiver: *mut c_void, sel: Sel) -> bool {
    // ObjC BOOL is a signed char on Apple platforms.
    let f: unsafe extern "C" fn(*mut c_void, Sel) -> i8 =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel) != 0
}

unsafe fn msg_send_bool_id(receiver: *mut c_void, sel: Sel, arg: *mut c_void) -> bool {
    let f: unsafe extern "C" fn(*mut c_void, Sel, *mut c_void) -> i8 =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel, arg) != 0
}

unsafe fn msg_send_add_child(receiver: *mut c_void, sel: Sel, child: *mut c_void, ordered: isize) {
    let f: unsafe extern "C" fn(*mut c_void, Sel, *mut c_void, isize) =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel, child, ordered);
}

unsafe fn msg_send_bool_arg(receiver: *mut c_void, sel: Sel, value: bool) {
    // ObjC BOOL is a signed char on Apple platforms.
    let f: unsafe extern "C" fn(*mut c_void, Sel, i8) =
        std::mem::transmute(objc_msgSend as *const c_void);
    f(receiver, sel, if value { 1 } else { 0 });
}

fn is_main_thread() -> bool {
    unsafe { pthread_main_np() != 0 }
}

/// Process id of the app that owned the screen before MarkerOn's overlay took
/// focus, or `None` when MarkerOn itself was frontmost.
pub fn frontmost_app_pid() -> Option<i32> {
    unsafe {
        let class = objc_getClass(c"NSWorkspace".as_ptr());
        if class.is_null() {
            return None;
        }
        let workspace = msg_send_ptr(class, sel_registerName(c"sharedWorkspace".as_ptr()));
        if workspace.is_null() {
            return None;
        }
        let app = msg_send_ptr(
            workspace,
            sel_registerName(c"frontmostApplication".as_ptr()),
        );
        if app.is_null() {
            return None;
        }
        let pid_sel = sel_registerName(c"processIdentifier".as_ptr());
        let pid_of: unsafe extern "C" fn(*mut c_void, Sel) -> i32 =
            std::mem::transmute(objc_msgSend as *const c_void);
        let pid = pid_of(app, pid_sel);
        (pid > 0 && pid != std::process::id() as i32).then_some(pid)
    }
}

/// Bring an app back to the foreground after a cancelled click-through capture.
pub fn activate_app(pid: i32) {
    if pid <= 0 || pid == std::process::id() as i32 {
        return;
    }
    run_on_appkit_main(move || unsafe {
        let class = objc_getClass(c"NSRunningApplication".as_ptr());
        if class.is_null() {
            return;
        }
        let lookup: unsafe extern "C" fn(*const c_void, Sel, i32) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const c_void);
        let app = lookup(
            class,
            sel_registerName(c"runningApplicationWithProcessIdentifier:".as_ptr()),
            pid,
        );
        if app.is_null() {
            return;
        }
        let activate: unsafe extern "C" fn(*mut c_void, Sel, usize) -> i8 =
            std::mem::transmute(objc_msgSend as *const c_void);
        // NSApplicationActivateIgnoringOtherApps
        let _ = activate(app, sel_registerName(c"activateWithOptions:".as_ptr()), 2);
    });
}

fn run_on_appkit_main(f: impl FnOnce() + Send + 'static) {
    if is_main_thread() {
        f();
    } else {
        // Same serial queue as tao's set_level_async / set_ignore_mouse_events.
        // exec_sync runs after any blocks already queued on that queue.
        DispatchQueue::main().exec_sync(f);
    }
}

/// Flip a Tauri top-left screen Y into AppKit's bottom-left origin.
///
/// tao's `util::window_position` does the same: Y counts down from the primary display's
/// top edge, so the AppKit Y is the primary display height minus it.
fn appkit_y_from_top_left(top: f64, screen_height: f64) -> f64 {
    screen_height - top
}

/// Move `window` to a top-left position in Tauri logical screen coordinates, synchronously.
///
/// tao dispatches `set_outer_position` with `exec_async` on macOS, but `show()` runs
/// synchronously. A caller that positions and then shows in one IPC call would therefore
/// display the window at its previous frame for a runloop turn and only then jump to the
/// target (the Space-triggered toolbar looked like it slid from its old spot to the
/// pointer). Applying the AppKit frame here keeps the move ahead of the show.
///
/// The Y flip matches tao's own conversion: the AppKit screen space starts at the
/// bottom-left of the primary display.
pub fn set_window_top_left_now(window: &WebviewWindow, x: f64, y: f64) {
    use objc2_core_graphics::{CGDisplayBounds, CGMainDisplayID};

    let window = window.clone();
    run_on_appkit_main(move || {
        let Ok(ns) = window.ns_window() else {
            return;
        };
        if ns.is_null() {
            return;
        }
        let screen_height = CGDisplayBounds(CGMainDisplayID()).size.height;
        // `setFrameTopLeftPoint:` takes one NSPoint (two CGFloat doubles); passing the
        // struct as two f64 arguments matches the ABI on both x86_64 and arm64.
        unsafe {
            let f: unsafe extern "C" fn(*mut c_void, Sel, f64, f64) =
                std::mem::transmute(objc_msgSend as *const c_void);
            f(
                ns,
                sel_registerName(c"setFrameTopLeftPoint:".as_ptr()),
                x,
                appkit_y_from_top_left(y, screen_height),
            );
        }
    });
}

pub fn order_pin_front_without_focus(window: &WebviewWindow) {
    let window = window.clone();
    run_on_appkit_main(move || {
        if let Ok(ns) = window.ns_window() {
            if !ns.is_null() {
                unsafe {
                    // A pin created while an overlay is focused can still be at the normal
                    // level until tao's async `always_on_top` lands. Ordering it front at
                    // that level leaves it under the floating overlay (the opaque zoom
                    // view hid it completely). Pin the floating level first so the order
                    // is decisive.
                    msg_send_iset(
                        ns,
                        sel_registerName(c"setLevel:".as_ptr()),
                        NS_FLOATING_WINDOW_LEVEL,
                    );
                    msg_send_void(ns, sel_registerName(c"orderFrontRegardless".as_ptr()));
                }
            }
        }
    });
}

fn detach_toolbar_from_parent_now(toolbar: &WebviewWindow) {
    let Ok(toolbar_ns) = toolbar.ns_window() else {
        return;
    };
    if toolbar_ns.is_null() {
        return;
    }
    unsafe {
        let parent_sel = sel_registerName(c"parentWindow".as_ptr());
        let parent = msg_send_ptr(toolbar_ns, parent_sel);
        if parent.is_null() {
            return;
        }
        let remove_sel = sel_registerName(c"removeChildWindow:".as_ptr());
        msg_send_void_id(parent, remove_sel, toolbar_ns);
    }
}

/// Detach the toolbar from its AppKit parent (usually the overlay).
///
/// Call before independently hiding the toolbar (screenshot) or before moving the
/// overlay, so the child is not ordered out with / dragged by the parent.
pub fn detach_toolbar_ns_window_from_overlay(toolbar: &WebviewWindow) {
    let toolbar = toolbar.clone();
    run_on_appkit_main(move || {
        detach_toolbar_from_parent_now(&toolbar);
    });
}

fn exclude_toolbar_from_capture_now(toolbar_ns: *mut c_void) {
    if toolbar_ns.is_null() {
        return;
    }
    unsafe {
        let sel = sel_registerName(c"setSharingType:".as_ptr());
        msg_send_iset(toolbar_ns, sel, NS_WINDOW_SHARING_NONE);
    }
}

fn hide_toolbar_for_capture_now(toolbar: &WebviewWindow) {
    detach_toolbar_from_parent_now(toolbar);
    let Ok(toolbar_ns) = toolbar.ns_window() else {
        let _ = toolbar.hide();
        return;
    };
    if toolbar_ns.is_null() {
        let _ = toolbar.hide();
        return;
    }
    unsafe {
        exclude_toolbar_from_capture_now(toolbar_ns);
        // `orderOut:` must run on the AppKit queue before `screencapture`; Tauri's
        // `hide()` is async via the event loop and often still visible mid-capture.
        let order_out = sel_registerName(c"orderOut:".as_ptr());
        msg_send_void_id(toolbar_ns, order_out, std::ptr::null_mut());
    }
}

/// Synchronously detach + `orderOut` the toolbar so in-app `screencapture` cannot
/// include it. Also pins `NSWindowSharingNone` (Windows `WDA_EXCLUDEFROMCAPTURE` analog).
pub fn hide_toolbar_ns_window_for_capture(toolbar: &WebviewWindow) {
    let toolbar = toolbar.clone();
    run_on_appkit_main(move || {
        hide_toolbar_for_capture_now(&toolbar);
    });
}

/// Mark any window so capture APIs that respect sharing type omit it.
pub fn exclude_window_ns_from_capture(window: &WebviewWindow) {
    let window = window.clone();
    run_on_appkit_main(move || {
        if let Ok(ns) = window.ns_window() {
            set_window_sharing_type(ns, NS_WINDOW_SHARING_NONE);
        }
    });
}

/// Restore normal sharing after a capture session.
pub fn include_window_ns_in_capture(window: &WebviewWindow) {
    let window = window.clone();
    run_on_appkit_main(move || {
        if let Ok(ns) = window.ns_window() {
            set_window_sharing_type(ns, NS_WINDOW_SHARING_READ_ONLY);
        }
    });
}

fn set_window_sharing_type(ns_window: *mut c_void, sharing_type: isize) {
    if ns_window.is_null() {
        return;
    }
    unsafe {
        let sel = sel_registerName(c"setSharingType:".as_ptr());
        msg_send_iset(ns_window, sel, sharing_type);
    }
}

/// Mark the toolbar so capture APIs that respect sharing type omit it.
pub fn exclude_toolbar_ns_window_from_capture(toolbar: &WebviewWindow) {
    exclude_window_ns_from_capture(toolbar);
}

/// The screenshot window is a borderless Accessory-app window; make it key so
/// Esc/Enter and mouse events work without a prior activating click.
pub fn activate_capture_window(window: &WebviewWindow) {
    let window = window.clone();
    run_on_appkit_main(move || {
        let Ok(ns) = window.ns_window() else {
            return;
        };
        set_accepts_mouse_moved_now(ns, true);
        make_key_window_now(ns);
    });
}

fn set_accepts_mouse_moved_now(ns_window: *mut c_void, accepts: bool) {
    if ns_window.is_null() {
        return;
    }
    unsafe {
        let sel = sel_registerName(c"setAcceptsMouseMovedEvents:".as_ptr());
        msg_send_bool_arg(ns_window, sel, accepts);
    }
}

fn make_key_window_now(ns_window: *mut c_void) {
    if ns_window.is_null() {
        return;
    }
    unsafe {
        // Key only — do not orderFront (would fight child stacking / z-order).
        let sel = sel_registerName(c"makeKeyWindow".as_ptr());
        msg_send_void(ns_window, sel);
    }
}

/// Toolbar is an AppKit child above the overlay: enable mouse-moved and make it
/// key so hover/buttons work without a prior activating click.
pub fn activate_toolbar_for_pointer_interaction(toolbar: &WebviewWindow) {
    let toolbar = toolbar.clone();
    run_on_appkit_main(move || {
        let Ok(ns) = toolbar.ns_window() else {
            return;
        };
        set_accepts_mouse_moved_now(ns, true);
        make_key_window_now(ns);
    });
}

/// Pointer left the panel — give the overlay key status again for drawing.
pub fn activate_overlay_for_drawing(overlay: &WebviewWindow) {
    let overlay = overlay.clone();
    run_on_appkit_main(move || {
        let Ok(ns) = overlay.ns_window() else {
            return;
        };
        set_accepts_mouse_moved_now(ns, true);
        make_key_window_now(ns);
    });
}

/// Attach the toolbar as an AppKit **child** of the overlay so it stays above ink.
///
/// Do **not** call Tauri `set_always_on_top` here: it `DispatchQueue::main().exec_async`
/// `setLevel(NSFloatingWindowLevel)` and races with any higher level we set. Child
/// windows are always ordered above their parent, so canvas click reorder and
/// panel enter/leave click-through cannot put ink over the panel.
fn order_toolbar_above_overlay_now(toolbar: &WebviewWindow, overlay: Option<&WebviewWindow>) {
    let Ok(toolbar_ns) = toolbar.ns_window() else {
        let _ = toolbar.show();
        return;
    };
    if toolbar_ns.is_null() {
        let _ = toolbar.show();
        return;
    }

    unsafe {
        let set_level_sel = sel_registerName(c"setLevel:".as_ptr());

        if let Some(overlay) = overlay {
            if let Ok(overlay_ns) = overlay.ns_window() {
                if !overlay_ns.is_null() {
                    // Keep both at floating; stacking comes from the child relationship.
                    msg_send_iset(overlay_ns, set_level_sel, NS_FLOATING_WINDOW_LEVEL);
                    msg_send_iset(toolbar_ns, set_level_sel, NS_FLOATING_WINDOW_LEVEL);

                    let parent_sel = sel_registerName(c"parentWindow".as_ptr());
                    let parent = msg_send_ptr(toolbar_ns, parent_sel);
                    if !parent.is_null() && parent != overlay_ns {
                        let remove_sel = sel_registerName(c"removeChildWindow:".as_ptr());
                        msg_send_void_id(parent, remove_sel, toolbar_ns);
                    }
                    if parent != overlay_ns {
                        let add_sel = sel_registerName(c"addChildWindow:ordered:".as_ptr());
                        msg_send_add_child(overlay_ns, add_sel, toolbar_ns, NS_WINDOW_ABOVE);
                    }
                    // Keep capture-exclusion across re-attach (tao may recreate state).
                    exclude_toolbar_from_capture_now(toolbar_ns);
                    set_accepts_mouse_moved_now(toolbar_ns, true);
                    return;
                }
            }
        }

        let regardless_sel = sel_registerName(c"orderFrontRegardless".as_ptr());
        msg_send_void(toolbar_ns, regardless_sel);
    }
}

/// Re-stack the toolbar **NSWindow** above the overlay without activating it.
///
/// macOS: make the toolbar a child of the overlay (`addChildWindow:ordered:`).
/// Same-level `always_on_top` + `orderWindow` is not enough — leaving the panel
/// toggles `ignoresMouseEvents` (GCD async) and canvas clicks reorder the overlay
/// above the panel. A child window cannot be covered by its parent.
///
/// Runs on the AppKit/GCD main queue (same as tao window ops). A follow-up
/// `exec_async` re-asserts after any blocks that were already queued when called
/// from the main thread (without blocking — that would deadlock).
///
/// Only NSWindow selectors are used — never WKWebView / WryWebView (those crash).
pub fn raise_toolbar_ns_window_above_overlay(
    toolbar: &WebviewWindow,
    overlay: Option<&WebviewWindow>,
) {
    let toolbar_sync = toolbar.clone();
    let overlay_sync = overlay.cloned();
    run_on_appkit_main(move || {
        order_toolbar_above_overlay_now(&toolbar_sync, overlay_sync.as_ref());
    });

    let toolbar_async = toolbar.clone();
    let overlay_async = overlay.cloned();
    DispatchQueue::main().exec_async(move || {
        order_toolbar_above_overlay_now(&toolbar_async, overlay_async.as_ref());
    });
}

/// Tray apps run as Accessory; a Regular policy is required to surface the settings window.
pub fn activate_for_settings(app: &AppHandle) {
    app.set_activation_policy(ActivationPolicy::Regular).ok();
}

pub fn restore_accessory_policy(app: &AppHandle) {
    app.set_activation_policy(ActivationPolicy::Accessory).ok();
}

pub fn style_settings_builder(
    builder: tauri::WebviewWindowBuilder<'_, tauri::Wry, AppHandle>,
) -> tauri::WebviewWindowBuilder<'_, tauri::Wry, AppHandle> {
    builder
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .theme(Some(Theme::Dark))
        .background_color(SETTINGS_BG_DARK)
}

/// Reads `AppleInterfaceStyle` via CFPreferences (`"Dark"` → dark).
pub fn system_appearance_is_dark() -> bool {
    unsafe {
        extern "C" {
            fn CFPreferencesCopyAppValue(key: *const c_void, app_id: *const c_void) -> *mut c_void;
            fn CFRelease(cf: *const c_void);
            fn CFStringCreateWithCString(
                alloc: *const c_void,
                c_str: *const std::ffi::c_char,
                encoding: u32,
            ) -> *mut c_void;
            fn CFStringCompare(
                the_string1: *const c_void,
                the_string2: *const c_void,
                compare_options: u64,
            ) -> i32;
        }
        const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
        let key = CFStringCreateWithCString(
            std::ptr::null(),
            c"AppleInterfaceStyle".as_ptr(),
            K_CF_STRING_ENCODING_UTF8,
        );
        let app = CFStringCreateWithCString(
            std::ptr::null(),
            c"Apple Global Domain".as_ptr(),
            K_CF_STRING_ENCODING_UTF8,
        );
        let value = CFPreferencesCopyAppValue(key, app);
        CFRelease(key);
        CFRelease(app);
        if value.is_null() {
            return false; // missing → light
        }
        let dark = CFStringCreateWithCString(
            std::ptr::null(),
            c"Dark".as_ptr(),
            K_CF_STRING_ENCODING_UTF8,
        );
        let cmp = CFStringCompare(value, dark, 0);
        CFRelease(dark);
        CFRelease(value);
        cmp == 0 // kCFCompareEqualTo
    }
}

pub fn configure_settings_window(window: &WebviewWindow, resolved: ResolvedTheme) {
    let (theme, bg) = match resolved {
        ResolvedTheme::Dark => (Theme::Dark, SETTINGS_BG_DARK),
        ResolvedTheme::Light => (Theme::Light, SETTINGS_BG_LIGHT),
    };
    window.set_theme(Some(theme)).ok();
    window.set_background_color(Some(bg)).ok();
}

/// Let the window join every Space as a fullscreen auxiliary.
///
/// Needed together with the non-activating panel conversion: the collection
/// behavior makes the window eligible for a fullscreen app's Space, and the panel
/// lets it take key there without activating MarkerOn (issue #45 / #83).
fn join_all_spaces_now(ns_window: *mut c_void) {
    if ns_window.is_null() {
        return;
    }
    unsafe {
        let get_sel = sel_registerName(c"collectionBehavior".as_ptr());
        let set_sel = sel_registerName(c"setCollectionBehavior:".as_ptr());
        let current = msg_send_usize(ns_window, get_sel);
        msg_send_uset(ns_window, set_sel, overlay_collection_behavior(current));
    }
}

pub fn configure_overlay_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("overlay") else {
        return;
    };

    // Use Tauri's API only. Wry already disables WKWebView's white background for
    // transparent windows; calling Objective-C selectors on WryWebView will crash.
    window.set_background_color(Some(Color(0, 0, 0, 0))).ok();
    run_on_appkit_main(move || {
        convert_to_nonactivating_panel_now(&window);
        if let Ok(ns) = window.ns_window() {
            join_all_spaces_now(ns);
        }
    });
}

pub fn configure_toolbar_window(window: &WebviewWindow) {
    window.set_background_color(Some(Color(0, 0, 0, 0))).ok();
    // Same intent as Windows WDA_EXCLUDEFROMCAPTURE: omit panel from screenshots.
    exclude_toolbar_ns_window_from_capture(window);
    // Hover styles / tooltips without requiring an activating click first.
    // Join all Spaces like the overlay so the panel follows it onto a fullscreen app.
    let window = window.clone();
    run_on_appkit_main(move || {
        convert_to_nonactivating_panel_now(&window);
        if let Ok(ns) = window.ns_window() {
            set_accepts_mouse_moved_now(ns, true);
            join_all_spaces_now(ns);
        }
    });
}

/// Swap the window's class to `MarkerOnPanel` and mark it non-activating.
///
/// Must run on the AppKit main thread. Idempotent per window label. Tauri keeps
/// owning the window: show/hide, level, click-through and focus events still go
/// through tao, and only the class and style mask change.
fn convert_to_nonactivating_panel_now(window: &WebviewWindow) {
    let label = window.label();
    if window.app_handle().get_webview_panel(label).is_ok() {
        return;
    }
    let ns = window.ns_window().unwrap_or(std::ptr::null_mut());
    if ns.is_null() {
        error!("Failed to convert {label} to an NSPanel: no NSWindow");
        return;
    }
    // wry made WKWebView the first responder so keys reach the page. tao re-asserts
    // a first responder after every `setStyleMask:` because AppKit can drop it;
    // tauri-nspanel does not, so put the original one back ourselves.
    let first_responder = unsafe { msg_send_ptr(ns, sel_registerName(c"firstResponder".as_ptr())) };
    match window.to_panel::<MarkerOnPanel>() {
        Ok(panel) => {
            if let Err(err) = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into())
            {
                // `focus_overlay_without_activation` sees the missing style bit and
                // falls back to the old activating `set_focus`.
                error!("Failed to make {label} a non-activating panel: {err}");
            }
        }
        Err(err) => {
            error!("Failed to convert {label} to an NSPanel: {err}");
            return;
        }
    }
    unsafe {
        let current = msg_send_ptr(ns, sel_registerName(c"firstResponder".as_ptr()));
        if !first_responder.is_null() && current != first_responder {
            msg_send_bool_id(
                ns,
                sel_registerName(c"makeFirstResponder:".as_ptr()),
                first_responder,
            );
        }
    }
}

/// Whether the window carries `NSWindowStyleMaskNonactivatingPanel`.
fn is_nonactivating_panel_now(ns_window: *mut c_void) -> bool {
    !ns_window.is_null()
        && unsafe { msg_send_usize(ns_window, sel_registerName(c"styleMask".as_ptr())) }
            & NS_STYLE_MASK_NONACTIVATING_PANEL
            != 0
}

/// Make the overlay key without activating MarkerOn.
///
/// Tauri's `set_focus` calls `activateIgnoringOtherApps:`, which pulls the user
/// out of a fullscreen app's Space or lets that app take focus straight back.
/// A non-activating panel can become key while the fullscreen app stays active.
/// Falls back to `set_focus` unless the window really is a non-activating panel:
/// `makeKeyWindow` on an activating window of an inactive app may not take key.
pub fn focus_overlay_without_activation(window: &WebviewWindow) {
    let window = window.clone();
    run_on_appkit_main(move || {
        let ns = window.ns_window().unwrap_or(std::ptr::null_mut());
        if !is_nonactivating_panel_now(ns) {
            let _ = window.set_focus();
            return;
        }
        unsafe {
            // Same ordering as `set_focus` (orderFront + key) minus app activation.
            // Do not change the first responder: keys must keep reaching WKWebView.
            msg_send_void(ns, sel_registerName(c"orderFrontRegardless".as_ptr()));
            msg_send_void(ns, sel_registerName(c"makeKeyWindow".as_ptr()));
        }
    });
}

/// `NSWindowStyleMaskNonactivatingPanel`.
const NS_STYLE_MASK_NONACTIVATING_PANEL: usize = 1 << 7;

/// Log the overlay's Space/focus state after activation settles.
///
/// Issue #83 diagnostics could not tell whether the overlay joined the
/// fullscreen Space; this line records it in the exported log tail.
pub fn log_overlay_space_state(window: &WebviewWindow) {
    let window = window.clone();
    DispatchQueue::main().exec_async(move || {
        let is_panel = window
            .app_handle()
            .get_webview_panel(window.label())
            .is_ok();
        let Ok(ns) = window.ns_window() else {
            return;
        };
        if ns.is_null() {
            return;
        }
        let nonactivating = is_nonactivating_panel_now(ns);
        unsafe {
            let behavior = msg_send_usize(ns, sel_registerName(c"collectionBehavior".as_ptr()));
            let level = msg_send_isize(ns, sel_registerName(c"level".as_ptr()));
            let on_active_space = msg_send_bool(ns, sel_registerName(c"isOnActiveSpace".as_ptr()));
            let visible = msg_send_bool(ns, sel_registerName(c"isVisible".as_ptr()));
            let key = msg_send_bool(ns, sel_registerName(c"isKeyWindow".as_ptr()));
            let ns_app_class = objc_getClass(c"NSApplication".as_ptr());
            let app_active = !ns_app_class.is_null() && {
                let ns_app = msg_send_ptr(
                    ns_app_class,
                    sel_registerName(c"sharedApplication".as_ptr()),
                );
                !ns_app.is_null() && msg_send_bool(ns_app, sel_registerName(c"isActive".as_ptr()))
            };
            info!(
                "Overlay space state: panel={is_panel} nonactivating={nonactivating} \
                 level={level} collectionBehavior={behavior:#x} \
                 onActiveSpace={on_active_space} visible={visible} key={key} \
                 appActive={app_active}"
            );
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collection_behavior_joins_all_spaces_over_fullscreen_apps() {
        let behavior = overlay_collection_behavior(0);
        assert_ne!(behavior & NS_COLLECTION_CAN_JOIN_ALL_SPACES, 0);
        assert_ne!(behavior & NS_COLLECTION_FULL_SCREEN_AUXILIARY, 0);
    }

    #[test]
    fn collection_behavior_drops_conflicting_move_to_active_space() {
        // AppKit throws when CanJoinAllSpaces and MoveToActiveSpace are both set.
        let behavior = overlay_collection_behavior(NS_COLLECTION_MOVE_TO_ACTIVE_SPACE | (1 << 6));
        assert_eq!(behavior & NS_COLLECTION_MOVE_TO_ACTIVE_SPACE, 0);
        assert_ne!(behavior & (1 << 6), 0, "unrelated bits are preserved");
    }

    #[test]
    fn top_left_y_flips_into_appkit_screen_space() {
        assert_eq!(appkit_y_from_top_left(0.0, 800.0), 800.0);
        assert_eq!(appkit_y_from_top_left(800.0, 800.0), 0.0);
        assert_eq!(appkit_y_from_top_left(120.0, 800.0), 680.0);
    }
}
