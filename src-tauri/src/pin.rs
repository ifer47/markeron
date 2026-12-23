use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use image::RgbaImage;
use serde::{Deserialize, Serialize};
use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder};
use tauri::window::Color;
use tauri::Emitter;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

use crate::clipboard;

struct PinImage {
    /// On-disk image for the pin webview / copy-save (PNG).
    bmp_path: String,
    width: u32,
    height: u32,
    background: Color,
    /// Transparent margin around the image, in CSS pixels.
    pad: f64,
    /// Capture session that produced this pin; used to end only that session.
    generation: u64,
}

struct WarmPin {
    label: String,
    built: bool,
    ready: bool,
    started: Instant,
}

#[derive(Default)]
struct PinInner {
    next_id: AtomicU64,
    images: Mutex<HashMap<String, Arc<PinImage>>>,
    /// Hidden pin webview created when a capture starts.
    warm: Mutex<Option<WarmPin>>,
    /// Wakes `take_ready_warm_within` when the warm Vue shell arms its listener.
    warm_cv: Condvar,
    /// Existing pin labels prepared for the active capture: kept visible above
    /// the freeze overlay, but click-through so they do not steal selection.
    ///
    /// Tied to a capture `generation` so a late `restore` from an older session
    /// cannot clobber pins a newer capture already prepared.
    suppressed_for_capture: Mutex<Option<SuppressedPins>>,
}

struct SuppressedPins {
    generation: u64,
    labels: Vec<String>,
}

/// Pinned-image windows are independent of capture; closing a capture never
/// touches them, and multiple pins can coexist.
#[derive(Clone, Default)]
pub struct PinManager {
    inner: Arc<PinInner>,
}

impl PinManager {
    fn next_label(&self) -> String {
        let id = self.inner.next_id.fetch_add(1, Ordering::SeqCst) + 1;
        format!("pin-{id}")
    }

    fn insert(&self, label: String, image: Arc<PinImage>) {
        if let Ok(mut images) = self.inner.images.lock() {
            images.insert(label, image);
        }
    }

    fn get(&self, label: &str) -> Option<Arc<PinImage>> {
        self.inner.images.lock().ok()?.get(label).cloned()
    }

    pub(crate) fn remove(&self, label: &str) {
        if let Ok(mut images) = self.inner.images.lock() {
            images.remove(label);
        }
    }

    fn begin_warm(&self, label: &str) -> bool {
        let Ok(mut warm) = self.inner.warm.lock() else {
            return false;
        };
        if warm.is_some() {
            return false;
        }
        *warm = Some(WarmPin {
            label: label.to_string(),
            built: false,
            ready: false,
            started: Instant::now(),
        });
        true
    }

    // The frontend can signal readiness before the native setup finishes.
    // Publish the shell only once both sides are ready for a handoff.
    fn finish_warm_build(&self, label: &str) -> bool {
        let Ok(mut warm) = self.inner.warm.lock() else {
            return false;
        };
        let Some(slot) = warm.as_mut().filter(|slot| slot.label == label) else {
            return false;
        };
        slot.built = true;
        self.inner.warm_cv.notify_all();
        true
    }

    fn mark_warm_ready(&self, label: &str) {
        if let Ok(mut warm) = self.inner.warm.lock() {
            if let Some(w) = warm.as_mut() {
                if w.label == label {
                    w.ready = true;
                }
            }
        }
        self.inner.warm_cv.notify_all();
    }

    /// Prefer a ready warm window; if one is still booting, wait briefly instead
    /// of falling through to a cold `create_pin` (the expensive Alt+D path).
    fn take_ready_warm_within(
        &self,
        expected: &str,
        timeout: Duration,
        still_active: impl Fn() -> bool,
    ) -> Option<String> {
        let Ok(mut warm) = self.inner.warm.lock() else {
            return None;
        };
        let deadline = Instant::now() + timeout;
        loop {
            let slot = warm.as_ref()?;
            // A later Windows capture may reuse this very same empty shell.
            // Recheck ownership after every wake, while holding the slot lock.
            if slot.label != expected || !still_active() {
                return None;
            }
            // Even if encoding consumed the budget, take a window that is
            // already ready without incurring another wait.
            if slot.built && slot.ready {
                return warm.take().map(|slot| slot.label);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return None;
            }
            warm = self.inner.warm_cv.wait_timeout(warm, remaining).ok()?.0;
        }
    }

    fn warm_label(&self) -> Option<String> {
        self.inner
            .warm
            .lock()
            .ok()?
            .as_ref()
            .map(|w| w.label.clone())
    }

    pub(crate) fn has_warm_pin(&self) -> bool {
        self.inner.warm.lock().is_ok_and(|slot| slot.is_some())
    }

    fn retire_warm(&self, reuse: bool, now: Instant) -> Option<String> {
        let mut warm = self.inner.warm.lock().ok()?;
        let slot = warm.as_ref()?;
        // Keep just one unused WebView2, including while it is starting.
        // Discard a shell that never armed its listener so the next capture
        // does not repeatedly wait for an unusable window.
        if reuse
            && ((slot.built && slot.ready)
                || now.duration_since(slot.started) < Duration::from_secs(5))
        {
            return None;
        }
        let retired = warm.take().map(|slot| slot.label);
        self.inner.warm_cv.notify_all();
        retired
    }

    fn clear_warm(&self, label: &str) {
        if let Ok(mut warm) = self.inner.warm.lock() {
            if warm.as_ref().is_some_and(|w| w.label == label) {
                *warm = None;
            }
        }
    }

    fn all_image_labels(&self) -> Vec<String> {
        self.inner
            .images
            .lock()
            .ok()
            .map(|images| images.keys().cloned().collect())
            .unwrap_or_default()
    }

    fn take_suppressed_for_generation(&self, generation: u64) -> Vec<String> {
        let Ok(mut slot) = self.inner.suppressed_for_capture.lock() else {
            return Vec::new();
        };
        match slot.as_ref() {
            Some(current) if current.generation == generation => {
                slot.take().map(|s| s.labels).unwrap_or_default()
            }
            _ => Vec::new(),
        }
    }

    /// Take whatever suppress list is pending, regardless of generation.
    ///
    /// Used when a new capture starts so an interrupted session's prepared pins
    /// are carried forward instead of being orphaned forever.
    fn take_any_suppressed(&self) -> Vec<String> {
        self.inner
            .suppressed_for_capture
            .lock()
            .ok()
            .and_then(|mut slot| slot.take().map(|s| s.labels))
            .unwrap_or_default()
    }

    fn replace_suppressed(&self, generation: u64, labels: Vec<String>) {
        if let Ok(mut slot) = self.inner.suppressed_for_capture.lock() {
            *slot = Some(SuppressedPins { generation, labels });
        }
    }

    /// Merge labels into the suppress slot for `generation`, creating it if needed.
    fn merge_suppressed(&self, generation: u64, labels: Vec<String>) {
        if labels.is_empty() {
            return;
        }
        let Ok(mut slot) = self.inner.suppressed_for_capture.lock() else {
            return;
        };
        match slot.as_mut() {
            // Never replace a pending list. Cancelling a capture bumps the
            // generation slightly after restoring; a pin that appears in that
            // window must join the list still being restored, or it would
            // orphan the older pins in click-through mode forever.
            Some(current) => {
                for label in labels {
                    if !current.labels.iter().any(|existing| existing == &label) {
                        current.labels.push(label);
                    }
                }
            }
            None => {
                *slot = Some(SuppressedPins { generation, labels });
            }
        }
    }

    fn suppressed_snapshot(&self) -> Option<(u64, Vec<String>)> {
        self.inner
            .suppressed_for_capture
            .lock()
            .ok()?
            .as_ref()
            .map(|s| (s.generation, s.labels.clone()))
    }
}

fn iter_existing_pin_labels(
    app: &AppHandle,
    manager: &PinManager,
) -> std::collections::HashSet<String> {
    let mut labels: std::collections::HashSet<String> = app
        .webview_windows()
        .into_keys()
        .filter(|label| label.starts_with("pin-"))
        .collect();
    for label in manager.all_image_labels() {
        labels.insert(label);
    }
    labels
}

fn raise_pin_window(window: &WebviewWindow) {
    let _ = window.set_always_on_top(true);
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        crate::win32::raise_window_topmost_no_activate(hwnd.0 as isize);
    }
}

/// A pin is a passive result until the user clicks it. Showing a hidden webview
/// can activate it even though its builder used focused(false).
///
/// Showing/creating the pin can also push Explorer's topmost taskbar above the
/// drawing overlay. The overlay is the keyboard owner while drawing, so take focus
/// back and explicitly re-stack toolbar → pins after every show.
/// OS-level pin visibility (`IsWindowVisible`), right after a Win32 show or hide.
fn pin_window_visible(window: &WebviewWindow) -> bool {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        return crate::win32::is_window_visible(hwnd.0 as isize);
    }
    window.is_visible().unwrap_or(false)
}

/// Show a pin without making it the foreground window.
///
/// `WebviewWindow::show()` activates the window; Explorer then sees the app leave
/// fullscreen and raises the taskbar for a frame. `SW_SHOWNOACTIVATE` keeps the
/// overlay focused, so the taskbar never moves.
///
/// The Tauri `show()` afterwards is required: tao caches visibility in its window
/// flags and applies every later flag change as a diff against that cache. With a
/// stale "hidden" flag, `hide()` became a no-op (zoom showed each pin twice) and
/// `set_ignore_cursor_events` / `set_always_on_top` re-applied the cached state with
/// `SW_HIDE`, so Alt+S made every pin vanish. On a window that is already visible
/// tao's show issues another no-activate show (pins are built `focused(false)`),
/// which changes nothing on screen.
fn show_pin_now(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        crate::win32::show_window_no_activate(hwnd.0 as isize);
    }
    window.show().map_err(|e| e.to_string())
}

fn show_capture_pin(app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
    // A late image-ready callback must respect the zoom snapshot too.
    if is_zoom_hidden(window.label()) {
        return Ok(());
    }
    let drawing = crate::overlay::current_mode(&app.state::<crate::config::AppState>())
        == crate::overlay::OverlayMode::Drawing;
    // Only take focus back when the drawing surface already owned it. A clipboard
    // pin while Settings is focused must not pull focus away from Settings.
    let overlay_was_focused = app
        .get_webview_window(crate::capture::OVERLAY_LABEL)
        .filter(|overlay| {
            drawing
                && overlay.is_visible().unwrap_or(false)
                && overlay.is_focused().unwrap_or(false)
        });
    if !pin_window_visible(window) {
        // Put the overlay above Explorer's taskbar first, then mark the still-hidden
        // pin topmost **before** showing it. `SetWindowPos(HWND_TOPMOST)` after the
        // show would leave the pin below the taskbar for the first composited
        // frames — the one-frame taskbar flash this used to show.
        crate::overlay::raise_drawing_overlay_above_chrome(app);
        raise_pin_window(window);
        show_pin_now(window)?;
    }
    if let Some(overlay) = overlay_was_focused {
        // Only hand focus back if the pin actually took it. `set_focus` itself can
        // make Explorer pull its topmost taskbar above the overlay, so never call
        // it when the no-activate show kept the drawing surface focused.
        if window.is_focused().unwrap_or(false) {
            crate::overlay::focus_overlay(&overlay).map_err(|e| e.to_string())?;
        }
    }
    // A capture that started inside the zoom view finishes with the opaque magnified
    // overlay still on screen. Re-assert the toolbar and every visible pin above the
    // overlay (zoom hides the toolbar; the overlay must stay above the taskbar and
    // below the pins). Do not raise the overlay itself here: that would bury the pin
    // that was just shown until `raise_visible_pins` runs.
    crate::overlay::raise_toolbar_above_overlay(app);
    raise_visible_pins(app);
    // `raise_visible_pins` skips windows that still report hidden while `show()` is
    // queued; raise the pin being handed off explicitly (and keep it topmost).
    raise_pin_window(window);
    #[cfg(target_os = "macos")]
    crate::macos::order_pin_front_without_focus(window);
    schedule_pin_restack(app, window.label().to_string());
    Ok(())
}

/// Re-stack overlay → toolbar → pins once the pin's queued `show()` has applied.
///
/// Window show/hide go through the event loop, so the immediate raises above can run
/// while the pin is still hidden and a later overlay raise then buries it. A few
/// short pulses settle the final order: pins above the overlay, overlay above the
/// Windows taskbar.
fn schedule_pin_restack(app: &AppHandle, label: String) {
    let app = app.clone();
    std::thread::Builder::new()
        .name("markeron-pin-restack".into())
        .spawn(move || {
            for delay_ms in [40_u64, 90, 150, 240, 400, 700] {
                std::thread::sleep(Duration::from_millis(delay_ms));
                let app_for_thread = app.clone();
                let label = label.clone();
                let _ = app.run_on_main_thread(move || {
                    let Some(window) = app_for_thread.get_webview_window(&label) else {
                        return;
                    };
                    if !pin_window_visible(&window) {
                        return;
                    }
                    crate::overlay::raise_drawing_overlay_above_chrome(&app_for_thread);
                    crate::overlay::raise_toolbar_above_overlay(&app_for_thread);
                    raise_visible_pins(&app_for_thread);
                    raise_pin_window(&window);
                });
            }
        })
        .ok();
}

/// Prepare existing pins for a capture selection session.
///
/// Pins stay visible (and above the freeze overlay) so Alt+S does not make them
/// vanish. They are also temporarily re-included in screen capture so the freeze
/// frame contains what the user actually sees, pins included. They become
/// click-through for the session so selection still works. Warm prewarm windows
/// stay hidden.
pub fn suppress_pins_for_capture(app: &AppHandle, generation: u64) {
    let manager = app.state::<PinManager>();
    let warm = manager.warm_label();
    // Carry forward anything still prepared from a previous generation so a
    // restore→suppress race (or a mid-pin Alt+S) cannot drop labels forever.
    let mut suppressed = manager.take_any_suppressed();
    for label in iter_existing_pin_labels(app, &manager) {
        if warm.as_ref() == Some(&label) {
            continue;
        }
        // Alt+S during zoom: the pin is already in the magnified frame; showing the
        // real window would put a second, unmagnified copy over the capture UI.
        if is_zoom_hidden(&label) {
            continue;
        }
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        // Keep on screen and capturable; clicks fall through to the overlay.
        set_pin_capturable(&window, true);
        if !pin_window_visible(&window) {
            let _ = show_pin_now(&window);
        }
        let _ = window.set_ignore_cursor_events(true);
        raise_pin_window(&window);
        if !suppressed.iter().any(|existing| existing == &label) {
            suppressed.push(label);
        }
    }
    manager.replace_suppressed(generation, suppressed);
}

/// Pins are excluded from screen capture by default so they do not leak into
/// recordings. Alt+S is an explicit "capture everything on screen" action, so a
/// capture session re-includes them for the desktop read and excludes them again
/// when the session ends.
fn set_pin_capturable(window: &WebviewWindow, capturable: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        let _ = crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, !capturable);
    }
    #[cfg(target_os = "macos")]
    if capturable {
        crate::macos::include_window_ns_in_capture(window);
    } else {
        crate::macos::exclude_window_ns_from_capture(window);
    }
}

/// Keep zoom changes made while the OS drags a pin (#105). Call once per new
/// pin window. The cause is Windows' modal move loop; macOS drags through
/// AppKit instead.
fn configure_pin_drag(window: &WebviewWindow) {
    #[cfg(windows)]
    crate::pin_drag::configure_pin(window);
    #[cfg(not(windows))]
    let _ = window;
}

/// Visible pin windows (the hidden prewarm window excluded).
fn visible_pin_windows(app: &AppHandle) -> Vec<WebviewWindow> {
    let manager = app.state::<PinManager>();
    let warm = manager.warm_label();
    iter_existing_pin_labels(app, &manager)
        .into_iter()
        .filter(|label| warm.as_ref() != Some(label))
        .filter_map(|label| app.get_webview_window(&label))
        .filter(pin_window_visible)
        .collect()
}

/// Static zoom (issue #92) freezes what is on screen, pins included, the same way
/// Alt+S does. Pins are excluded from capture by default, so let the visible ones into
/// the desktop read; hand the result to [`exclude_pins_from_capture`] afterwards.
pub(crate) fn include_pins_in_capture(app: &AppHandle) -> Vec<WebviewWindow> {
    let pins = visible_pin_windows(app);
    for window in &pins {
        set_pin_capturable(window, true);
    }
    pins
}

/// Restore the default capture exclusion after [`include_pins_in_capture`].
pub(crate) fn exclude_pins_from_capture(pins: &[WebviewWindow]) {
    for window in pins {
        set_pin_capturable(window, false);
    }
}

/// Pins hidden while a zoom view is on screen (labels). The magnified frame already
/// contains them; leaving the real windows up showed every pin twice, once magnified
/// and once at its original size on top.
static ZOOM_HIDDEN_PINS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn zoom_hidden_pins() -> std::sync::MutexGuard<'static, Vec<String>> {
    ZOOM_HIDDEN_PINS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn is_zoom_hidden(label: &str) -> bool {
    zoom_hidden_pins().iter().any(|hidden| hidden == label)
}

/// Hide the visible pins for the zoom that just froze them into its frame.
pub(crate) fn hide_pins_for_zoom(app: &AppHandle) {
    let windows = visible_pin_windows(app);
    let mut hidden = zoom_hidden_pins();
    for window in windows {
        let _ = window.hide();
        let label = window.label().to_string();
        if !hidden.contains(&label) {
            hidden.push(label);
        }
    }
}

/// Show the pins [`hide_pins_for_zoom`] took away, without taking focus. Idempotent.
pub(crate) fn show_pins_after_zoom(app: &AppHandle) {
    let labels = std::mem::take(&mut *zoom_hidden_pins());
    for label in labels {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = show_capture_pin(app, &window);
        }
    }
}

/// Put visible pins back above the drawing overlay without taking focus.
///
/// Zoom refocuses the overlay, which lifts it over the pins; after zoom they must be
/// on top again so hover and drag reach them.
pub(crate) fn raise_visible_pins(app: &AppHandle) {
    for window in visible_pin_windows(app) {
        raise_pin_window(&window);
        #[cfg(target_os = "macos")]
        crate::macos::order_pin_front_without_focus(&window);
    }
}

/// Re-assert prepared pins above the capture overlay after it raises itself.
pub fn raise_pins_above_capture(app: &AppHandle) {
    let manager = app.state::<PinManager>().inner().clone();
    let warm = manager.warm_label();
    let Some((_, labels)) = manager.suppressed_snapshot() else {
        return;
    };
    for label in labels {
        if warm.as_ref() == Some(&label) || is_zoom_hidden(&label) {
            continue;
        }
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        if !pin_window_visible(&window) {
            let _ = show_pin_now(&window);
        }
        let _ = window.set_ignore_cursor_events(true);
        raise_pin_window(&window);
    }
}

/// Restore pointer hit-testing on pins after capture ends and re-apply their
/// screen-capture exclusion.
///
/// `generation` must be the capture session that performed the matching
/// `suppress_pins_for_capture`. A newer session's list is left untouched.
pub fn restore_pins_after_capture(app: &AppHandle, generation: u64) {
    let manager = app.state::<PinManager>();
    let labels = manager.take_suppressed_for_generation(generation);
    if labels.is_empty() {
        return;
    }
    // A newer Alt+S may have started between take and restore; keep click-through
    // under that session instead of making pins steal selection again.
    if let Some(active_gen) = crate::capture::active_generation(app) {
        manager.merge_suppressed(active_gen, labels);
        return;
    }
    let mut pending = labels.into_iter();
    while let Some(label) = pending.next() {
        if let Some(active_gen) = crate::capture::active_generation(app) {
            let mut rest = vec![label];
            rest.extend(pending);
            manager.merge_suppressed(active_gen, rest);
            return;
        }
        let Some(window) = app.get_webview_window(&label) else {
            continue;
        };
        let _ = window.set_ignore_cursor_events(false);
        set_pin_capturable(&window, false);
        let _ = show_capture_pin(app, &window);
    }
}

/// Keep a brand-new pin tucked away when it would otherwise show above a live
/// capture UI (slow image decode racing with a later Alt+S). Existing pins stay
/// visible via `suppress_pins_for_capture`.
pub fn defer_pin_show_if_capture_active(app: &AppHandle, label: &str) -> bool {
    let Some(generation) = crate::capture::active_generation(app) else {
        return false;
    };
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.hide();
    }
    app.state::<PinManager>()
        .merge_suppressed(generation, vec![label.to_string()]);
    true
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[derive(Clone)]
pub struct PinPayload {
    /// Tauri window label (`pin-N`). Warm handoff uses this to seal the window
    /// so a later Alt+D cannot overwrite an earlier pin's image.
    label: String,
    /// Absolute path of the BMP the frontend loads through the `markeron:` scheme.
    path: String,
    width: u32,
    height: u32,
    background: String,
    /// Transparent margin around the image, in CSS pixels.
    pad: f64,
}

/// Where a pin's image belongs on screen, in physical pixels.
#[derive(Clone, Copy)]
pub struct PinPlacement {
    pub screen_x: i32,
    pub screen_y: i32,
    /// Backing scale of the monitor that owns the pin (1.0 on non-Retina).
    pub scale: f64,
}

pub struct PinRequest {
    pub image: RgbaImage,
    pub placement: PinPlacement,
    /// Average colour of the image, used as the pre-paint webview background.
    pub background: Color,
    pub generation: u64,
}

/// Cropped pin bitmap already on disk — window create / warm handoff only.
pub struct StagedPin {
    pub label: String,
    pub used_warm: bool,
    pub bmp_path: String,
    pub width: u32,
    pub height: u32,
    pub placement: PinPlacement,
    pub background: Color,
    pub pad_css: f64,
    pub pad_phys: i32,
}

/// Transparent margin around a pin for the outer glow, in CSS pixels.
const PIN_PAD_CSS: f64 = 12.0;

fn pin_padding(scale: f64) -> (i32, f64) {
    let scale = scale.max(1.0);
    let pad_phys = (PIN_PAD_CSS * scale).round() as i32;
    (pad_phys, pad_phys as f64 / scale)
}

/// Position and size a pin window.
///
/// macOS places windows in logical points, and tao re-converts `Physical*`
/// values with the window's *current* backing scale. A pin opened while the
/// window still lives on a display with a different scale (mixed Retina/non-
/// Retina setups) would be re-scaled and land in the wrong place, so macOS uses
/// logical units directly. The image keeps one bitmap pixel per device pixel.
///
/// Order matters on macOS: `setContentSize` anchors the bottom-left corner, so
/// resizing after positioning shifts the top edge (a smaller pin visibly slides
/// down). Size first, then set the top-left.
fn place_pin_window(
    window: &WebviewWindow,
    placement: PinPlacement,
    width: u32,
    height: u32,
    pad_phys: i32,
) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        let _ = pad_phys;
        let PinPlacement {
            screen_x,
            screen_y,
            scale,
        } = placement;
        let scale = scale.max(1.0);
        window.set_size(tauri::LogicalSize::new(
            width as f64 / scale + 2.0 * PIN_PAD_CSS,
            height as f64 / scale + 2.0 * PIN_PAD_CSS,
        ))?;
        window.set_position(tauri::LogicalPosition::new(
            screen_x as f64 / scale - PIN_PAD_CSS,
            screen_y as f64 / scale - PIN_PAD_CSS,
        ))?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let PinPlacement {
            screen_x, screen_y, ..
        } = placement;
        window.set_position(tauri::PhysicalPosition::new(
            screen_x - pad_phys,
            screen_y - pad_phys,
        ))?;
        window.set_size(tauri::PhysicalSize::new(
            width + (2 * pad_phys) as u32,
            height + (2 * pad_phys) as u32,
        ))?;
    }
    Ok(())
}

/// Create a frameless pin window at the exact physical screen rect.
///
/// The window is deliberately created *not* topmost: creating a new topmost window
/// while the fullscreen zoom overlay is up can make Explorer raise its taskbar for a
/// frame. [`raise_pin_window`] applies topmost together with the no-activate show.
pub fn create_pin(app: &AppHandle, request: PinRequest) -> Result<String, String> {
    let PinRequest {
        image,
        placement,
        background,
        generation,
    } = request;
    let width = image.width();
    let height = image.height();
    if width == 0 || height == 0 {
        return Err("Pinned image is empty".into());
    }

    let (pad_phys, pad_css) = pin_padding(placement.scale);
    let manager = app.state::<PinManager>();
    let label = manager.next_label();
    let bmp_path = write_pin_png(image, &label)?;
    let entry = Arc::new(PinImage {
        bmp_path: bmp_path.clone(),
        width,
        height,
        background,
        pad: pad_css,
        generation,
    });
    manager.insert(label.clone(), entry);

    let window = match WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("index.html#pin/{label}").into()),
    )
    .title("MarkerOn Pin")
    .decorations(false)
    .always_on_top(false)
    .skip_taskbar(true)
    .shadow(false)
    .resizable(false)
    .focused(false)
    .transparent(true)
    .visible(false)
    // Pin zoom is handled by the webview wheel handler, not Chromium page zoom
    // (Ctrl+wheel would otherwise zoom the whole pin UI).
    .zoom_hotkeys_enabled(false)
    .build()
    {
        Ok(window) => window,
        Err(err) => {
            manager.remove(&label);
            let _ = std::fs::remove_file(&bmp_path);
            return Err(format!("Failed to create pin window: {err}"));
        }
    };

    if let Err(err) = place_pin_window(&window, placement, width, height, pad_phys) {
        manager.remove(&label);
        let _ = std::fs::remove_file(&bmp_path);
        let _ = window.destroy();
        return Err(format!("Failed to position pin window: {err}"));
    }
    // Keep pins out of recordings / third-party captures by default. Alt+S
    // temporarily re-includes them so its freeze matches the visible desktop.
    set_pin_capturable(&window, false);
    configure_pin_drag(&window);
    // Creating the hidden webview can still nudge Explorer's taskbar over the
    // fullscreen overlay; re-assert the overlay immediately.
    crate::overlay::raise_drawing_overlay_above_chrome(app);

    let manager = app.state::<PinManager>().inner().clone();
    let label_for_event = label.clone();
    let path_for_event = bmp_path.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            manager.remove(&label_for_event);
            let _ = std::fs::remove_file(&path_for_event);
        }
    });

    // Stay hidden until the frontend has decoded the image; otherwise WebView2
    // paints its default white background before the screenshot appears.
    Ok(label)
}

/// Create a hidden pin webview when a capture starts, so Alt+D only has to load
/// the image instead of creating a window while the overlay is focused.
///
/// Each new window gets a fresh label (`pin-1`, `pin-2`, …). A fixed
/// `pin-warm` label is wrong: after the first Alt+D that window becomes a real
/// pin, and the next capture would see it still present and skip prewarm —
/// forcing a cold `create_pin` that leaves the overlay stuck on "processing".
pub fn prewarm_capture_pin(app: &AppHandle, generation: u64) {
    let capture = app.state::<crate::capture::CaptureState>();
    if !capture.can_prewarm(generation) {
        return;
    }
    let manager = app.state::<PinManager>();
    // An unused warm slot is already building / ready for this capture.
    if manager.has_warm_pin() {
        return;
    }
    let label = manager.next_label();
    if !manager.begin_warm(&label) {
        return;
    }
    // Cancellation can race the slot reservation. Only clear our own label.
    if !capture.can_prewarm(generation) {
        manager.clear_warm(&label);
        return;
    }

    let started = Instant::now();
    let window = WebviewWindowBuilder::new(
        app,
        &label,
        // Hash stays `#pin/warm` so the Vue shell enters handoff mode; the
        // Tauri window label is the unique `pin-N` id above.
        WebviewUrl::App("index.html#pin/warm".into()),
    )
    .title("MarkerOn Pin")
    .decorations(false)
    .always_on_top(false)
    .skip_taskbar(true)
    .shadow(false)
    .resizable(false)
    .focused(false)
    .inner_size(240.0, 160.0)
    .transparent(true)
    .visible(false)
    // Pin zoom is handled by the webview wheel handler, not Chromium page zoom
    // (Ctrl+wheel would otherwise zoom the whole pin UI).
    .zoom_hotkeys_enabled(false)
    .build();

    crate::diagnostics::log_backend_event(
        &app.state::<crate::config::AppState>(),
        "capture",
        "pin prewarm finished",
        Some(serde_json::json!({
            "generation": generation,
            "buildMs": started.elapsed().as_millis(),
            "success": window.is_ok()
        })),
        "info",
    );
    let window = match window {
        Ok(window) => window,
        Err(err) => {
            tracing::warn!("Failed to prewarm pin window: {err}");
            manager.clear_warm(&label);
            return;
        }
    };

    set_pin_capturable(&window, false);
    configure_pin_drag(&window);
    // A hidden webview creation can still nudge Explorer's taskbar over the
    // fullscreen capture UI; re-assert the overlay immediately.
    if crate::capture::active_generation(app) == Some(generation) {
        crate::overlay::raise_drawing_overlay_above_chrome(app);
    }

    let manager_for_event = app.state::<PinManager>().inner().clone();
    let label_for_event = label.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            manager_for_event.clear_warm(&label_for_event);
            if let Some(image) = manager_for_event.get(&label_for_event) {
                let _ = std::fs::remove_file(&image.bmp_path);
                manager_for_event.remove(&label_for_event);
            }
        }
    });

    // A cancelled session may have retired the slot before build returned.
    if !manager.finish_warm_build(&label) {
        let _ = window.destroy();
    }
}

/// Claimed windows have already left the slot and belong to their live pins.
pub fn finish_warm_pin(app: &AppHandle) {
    let manager = app.state::<PinManager>();
    let Some(label) = manager.retire_warm(cfg!(windows), Instant::now()) else {
        return;
    };
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.destroy();
    }
}

/// Prepare the PNG while the hidden webview is starting, then claim its label.
///
/// Safe to run on a blocking pool so Alt+D does not stall the async IPC worker
/// on disk I/O or a short warm-wait.
pub fn stage_pin(
    app: &AppHandle,
    image: RgbaImage,
    placement: PinPlacement,
    background: Color,
    generation: u64,
    warm_wait: Duration,
) -> Result<StagedPin, String> {
    let manager = app.state::<PinManager>();
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 {
        return Err("Pinned image is empty".into());
    }

    // Encoding and writing can consume the entire warm wait on a large pin.
    // Reserve a unique file name, but don't take the warm window until the
    // image is ready. An old capture must never take a later session's slot.
    let started = Instant::now();
    let candidate = manager.warm_label();
    if crate::capture::active_generation(app) != Some(generation) {
        return Err("Capture was cancelled".into());
    }
    let file_label = manager.next_label();
    let bmp_path = write_pin_png(image, &file_label)?;
    if crate::capture::active_generation(app) != Some(generation) {
        let _ = std::fs::remove_file(&bmp_path);
        return Err("Capture was cancelled".into());
    }
    let capture = app.state::<crate::capture::CaptureState>();
    let warm = candidate.and_then(|expected| {
        manager.take_ready_warm_within(
            &expected,
            warm_wait.saturating_sub(started.elapsed()),
            || capture.matches_generation(generation),
        )
    });
    let used_warm = warm.is_some();
    let label = warm.unwrap_or(file_label);
    let (pad_phys, pad_css) = pin_padding(placement.scale);
    manager.insert(
        label.clone(),
        Arc::new(PinImage {
            bmp_path: bmp_path.clone(),
            width,
            height,
            background,
            pad: pad_css,
            generation,
        }),
    );
    Ok(StagedPin {
        label,
        used_warm,
        bmp_path,
        width,
        height,
        placement,
        background,
        pad_css,
        pad_phys,
    })
}

/// Show a staged pin: hand off to the warm webview, or cold-create one.
pub fn present_staged_pin(app: &AppHandle, staged: StagedPin) -> Result<String, String> {
    let StagedPin {
        label,
        used_warm,
        bmp_path,
        width,
        height,
        placement,
        background,
        pad_css,
        pad_phys,
    } = staged;
    let manager = app.state::<PinManager>();

    if used_warm {
        if let Some(window) = app.get_webview_window(&label) {
            let positioned = place_pin_window(&window, placement, width, height, pad_phys);
            if let Err(err) = positioned {
                tracing::warn!("Warm pin window setup failed: {err}");
                let state = app.state::<crate::config::AppState>();
                crate::diagnostics::log_backend_event(
                    &state,
                    "pin",
                    "warm pin window setup failed",
                    Some(serde_json::json!({ "error": err.to_string() })),
                    "error",
                );
                manager.remove(&label);
                let _ = std::fs::remove_file(&bmp_path);
                let _ = window.destroy();
                return Err(format!("Warm pin window setup failed: {err}"));
            }
            let payload = PinPayload {
                label: label.clone(),
                path: bmp_path,
                width,
                height,
                background: format!(
                    "#{:02x}{:02x}{:02x}",
                    background.0, background.1, background.2
                ),
                pad: pad_css,
            };
            if let Err(err) = app.emit_to(&label, "pin-image", payload) {
                // Do not destroy the webview: recreating WebView2 under Alt+S
                // pressure has been observed to wipe every pin window.
                tracing::warn!(
                    "Warm pin handoff emit failed ({err}); keeping window for backend show"
                );
                request_pin_retry(&window);
            }
            return Ok(label);
        }
        tracing::warn!("Warm pin label {label} missing; falling back to cold window");
    }

    let window = match WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("index.html#pin/{label}").into()),
    )
    .title("MarkerOn Pin")
    .decorations(false)
    .always_on_top(false)
    .skip_taskbar(true)
    .shadow(false)
    .resizable(false)
    .focused(false)
    .transparent(true)
    .visible(false)
    // Pin zoom is handled by the webview wheel handler, not Chromium page zoom
    // (Ctrl+wheel would otherwise zoom the whole pin UI).
    .zoom_hotkeys_enabled(false)
    .build()
    {
        Ok(window) => window,
        Err(err) => {
            manager.remove(&label);
            let _ = std::fs::remove_file(&bmp_path);
            return Err(format!("Failed to create pin window: {err}"));
        }
    };

    if let Err(err) = place_pin_window(&window, placement, width, height, pad_phys) {
        manager.remove(&label);
        let _ = std::fs::remove_file(&bmp_path);
        let _ = window.destroy();
        return Err(format!("Failed to position pin window: {err}"));
    }
    set_pin_capturable(&window, false);
    configure_pin_drag(&window);
    // Warm fallback created a cold webview while the overlay may be fullscreen.
    crate::overlay::raise_drawing_overlay_above_chrome(app);

    let manager_for_event = app.state::<PinManager>().inner().clone();
    let label_for_event = label.clone();
    let path_for_event = bmp_path.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            manager_for_event.remove(&label_for_event);
            let _ = std::fs::remove_file(&path_for_event);
        }
    });
    Ok(label)
}

/// A capture other than `generation` is on screen (a later Alt+S raced this pin).
fn newer_capture_active(app: &AppHandle, generation: u64) -> bool {
    crate::capture::active_generation(app).is_some_and(|active| active != generation)
}

/// Show the pin while the frozen capture UI is still up, then release it.
///
/// Hiding the fullscreen overlay *before* the pin is visible exposes the
/// desktop — and lets Explorer raise/restore its taskbar — for a frame.
fn show_pin_then_release_capture(
    app: &AppHandle,
    window: &WebviewWindow,
    generation: u64,
) -> Result<(), String> {
    let shown = show_capture_pin(app, window);
    // Release the overlay even if the show failed, so it can never stay stuck.
    crate::capture::finish_pin_capture(app, generation);
    shown
}

/// If the pin webview never shows itself (dead IPC listeners / slow decode),
/// show it and finish the capture session from a backend thread.
pub fn schedule_ensure_pin_visible(app: AppHandle, label: String, generation: u64) {
    std::thread::Builder::new()
        .name("markeron-pin-show".into())
        .spawn(move || {
            let mut elapsed = 0_u64;
            // Give the webview time to decode and paint before forcing a hidden
            // pin onscreen. Keep the later retries at the same cumulative times.
            let delays = [300_u64, 700, 2000];
            for delay_ms in delays {
                std::thread::sleep(Duration::from_millis(delay_ms));
                elapsed += delay_ms;
                // Force the show on the main thread. From this thread every Tauri
                // window call is queued while the Win32 show applies at once, so tao
                // later replayed `set_always_on_top` against its stale "hidden" flag
                // (`SW_HIDE`) before the queued show: the pin blinked off and on.
                let (done_tx, done_rx) = std::sync::mpsc::channel();
                let app_for_main = app.clone();
                let label_for_main = label.clone();
                let posted = app.run_on_main_thread(move || {
                    let done = force_pin_show(&app_for_main, &label_for_main, generation, elapsed);
                    let _ = done_tx.send(done);
                });
                if posted.is_err() {
                    return;
                }
                // A dropped sender (main loop gone) also ends the watchdog.
                if done_rx.recv().unwrap_or(true) {
                    return;
                }
            }
        })
        .ok();
}

// Only an unconfigured warm shell listens for this fallback. A successful
// emit_to does not guarantee that the webview received the image.
fn request_pin_retry(window: &WebviewWindow) {
    if let Err(err) = window.eval("window.dispatchEvent(new CustomEvent('markeron-pin-retry'))") {
        tracing::warn!("Pin retry dispatch failed: {err}");
    }
}

fn needs_pin_recovery(label: &str, visible: bool) -> bool {
    !visible && !is_zoom_hidden(label)
}

/// One watchdog step for [`schedule_ensure_pin_visible`]; runs on the main thread.
///
/// Returns whether the watchdog is done (pin gone, visible, or shown now). `false`
/// keeps it retrying while a newer capture holds the pin back.
fn force_pin_show(app: &AppHandle, label: &str, generation: u64, elapsed: u64) -> bool {
    let Some(window) = app.get_webview_window(label) else {
        return true;
    };
    if !needs_pin_recovery(label, pin_window_visible(&window)) {
        return true;
    }
    tracing::warn!("pin {label} still hidden after {elapsed}ms; forcing show (gen={generation})");
    if newer_capture_active(app, generation) {
        // A later Alt+S owns the screen: keep this pin tucked away for that capture
        // to restore, but never leave a stale session up. Keep retrying in case that
        // capture ends without restoring it.
        crate::capture::finish_pin_capture(app, generation);
        defer_pin_show_if_capture_active(app, label);
        return false;
    }
    request_pin_retry(&window);
    let _ = show_pin_then_release_capture(app, &window, generation);
    true
}

#[tauri::command]
pub fn pin_warm_ready(app: AppHandle, window: WebviewWindow) {
    // Warm route (`#pin/warm`) calls this after listen() is armed; the label is
    // whatever unique `pin-N` prewarm allocated for this capture.
    app.state::<PinManager>().mark_warm_ready(window.label());
}

fn pin_image_path(label: &str) -> Result<std::path::PathBuf, String> {
    let dir = std::env::temp_dir().join("MarkerOn");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create pin temp dir: {e}"))?;
    // PNG: WebView2 reliably decodes it. 32/24-bit BMP has been a repeated
    // "broken image" source in pin webviews even when copy/save (Rust decode)
    // still worked.
    Ok(dir.join(format!("{label}.png")))
}

/// Write the pin image for the webview (and as the copy/save source).
///
/// Fast PNG — WebView2 paints this reliably; BMP via `markeron:` has regressed
/// to a broken-image icon across multiple encoder variants on this branch.
fn write_pin_png(image: RgbaImage, label: &str) -> Result<String, String> {
    use std::io::Write;

    let path = pin_image_path(label)?;
    let file =
        std::fs::File::create(&path).map_err(|e| format!("Failed to create pin image: {e}"))?;
    let mut writer = std::io::BufWriter::new(file);
    crate::capture::write_fast_png(&image, &mut writer)?;
    // The webview reads this temporary file through the OS cache; it needs all
    // bytes flushed from BufWriter, not a synchronous durable disk commit.
    writer
        .flush()
        .map_err(|e| format!("Failed to flush pin image: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Delete pin images left behind by a previous run.
pub fn cleanup_stale_pin_files() {
    let dir = std::env::temp_dir().join("MarkerOn");
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_pin = path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| {
                name.starts_with("pin-") && (name.ends_with(".png") || name.ends_with(".bmp"))
            });
        if is_pin {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Bytes for copy/save / data-URL display.
fn png_bytes(image: &PinImage) -> Result<Vec<u8>, String> {
    if image.bmp_path.ends_with(".png") {
        return std::fs::read(&image.bmp_path)
            .map_err(|e| format!("Failed to read pinned image: {e}"));
    }
    let decoded = image::open(&image.bmp_path)
        .map_err(|e| format!("Failed to read pinned image: {e}"))?
        .to_rgba8();
    crate::capture::encode_png(&decoded)
}

/// Pin the image currently on the clipboard near the cursor (Alt+D).
pub fn pin_from_clipboard(app: &AppHandle) -> Result<String, String> {
    let image = read_clipboard_image()?;
    let (width, height) = image.dimensions();
    let background = crate::capture::pin_background_color(&image);
    // Resolve the monitor/cursor in Tauri's physical pixels. On macOS the raw
    // cursor and monitor APIs disagree on units, so `cursor_monitor` normalises
    // them and returns the scale of the display actually under the cursor.
    let (monitor, cursor) =
        crate::monitor::cursor_monitor(app).ok_or_else(|| "No monitor under cursor".to_string())?;
    let area = monitor.work_area();
    let (screen_x, screen_y) = clamp_pin_position(
        (cursor.x, cursor.y),
        (width, height),
        (area.position.x, area.position.y),
        (area.size.width, area.size.height),
    );
    let label = create_pin(
        app,
        PinRequest {
            image,
            placement: PinPlacement {
                screen_x,
                screen_y,
                scale: monitor.scale_factor(),
            },
            background,
            // Not tied to a capture session: a clipboard pin must never end one.
            generation: 0,
        },
    )?;
    // Clipboard pins have no capture session to drive the show. If the pin webview
    // never signals image-ready (dead IPC listener, slow decode), force the show so
    // the pin cannot stay hidden forever.
    schedule_ensure_pin_visible(app.clone(), label.clone(), 0);
    Ok(label)
}

pub const NO_CLIPBOARD_IMAGE: &str = "clipboard has no image";

fn read_clipboard_image() -> Result<image::RgbaImage, String> {
    use std::time::Duration;

    let mut last_error = String::new();
    for _ in 0..4 {
        match arboard::Clipboard::new().and_then(|mut clipboard| clipboard.get_image()) {
            Ok(data) => {
                let expected = data.width.saturating_mul(data.height).saturating_mul(4);
                if data.bytes.len() < expected {
                    return Err("Invalid clipboard image".into());
                }
                return image::RgbaImage::from_raw(
                    data.width as u32,
                    data.height as u32,
                    data.bytes.into_owned(),
                )
                .ok_or_else(|| "Invalid clipboard image".to_string());
            }
            Err(err) => {
                last_error = err.to_string();
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
    tracing::debug!("clipboard image unavailable: {last_error}");
    Err(NO_CLIPBOARD_IMAGE.into())
}

/// Centre a pin on the cursor, then clamp it inside the monitor work area.
fn clamp_pin_position(
    cursor: (f64, f64),
    image: (u32, u32),
    origin: (i32, i32),
    area: (u32, u32),
) -> (i32, i32) {
    let width = image.0 as i32;
    let height = image.1 as i32;
    let max_x = origin.0 + area.0 as i32 - width;
    let max_y = origin.1 + area.1 as i32 - height;
    let x = if max_x < origin.0 {
        origin.0
    } else {
        (cursor.0.round() as i32 - width / 2).clamp(origin.0, max_x)
    };
    let y = if max_y < origin.1 {
        origin.1
    } else {
        (cursor.1.round() as i32 - height / 2).clamp(origin.1, max_y)
    };
    (x, y)
}

/// Called by the pin webview after its `<img>` has loaded.
#[tauri::command]
pub fn show_pin_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let label = window.label().to_string();
    if !label.starts_with("pin-") {
        return Err("Not a pin window".into());
    }
    let Some(image) = app.state::<PinManager>().get(&label) else {
        // Generation 0: clipboard pins never open a capture; a missing capture
        // pin image is stale enough that ending "whatever is active" is worse
        // than leaving a stuck overlay for the watchdog.
        return Err("Pinned image is missing".into());
    };
    // A later Alt+S may already own the screen; keep this pin suppressed until
    // that capture ends instead of covering the selection UI.
    if newer_capture_active(&app, image.generation) {
        crate::capture::finish_pin_capture(&app, image.generation);
        defer_pin_show_if_capture_active(&app, &label);
        return Ok(());
    }
    // The window was created hidden so the webview never paints its default
    // white background on screen. It is shown only after the image has decoded.
    // Show it while the frozen capture UI is still up, then release the capture:
    // hiding the fullscreen overlay first exposed the desktop (and let Explorer
    // raise its taskbar) for a frame before the pin landed. Generation 0
    // (clipboard pins) takes the same path so it also keeps the drawing overlay
    // above the taskbar and the keyboard focus on the overlay.
    show_pin_then_release_capture(&app, &window, image.generation)
}

fn window_image(app: &AppHandle, window: &WebviewWindow) -> Result<Arc<PinImage>, String> {
    app.state::<PinManager>()
        .get(window.label())
        .ok_or_else(|| "Pinned image is missing".to_string())
}

#[tauri::command]
pub fn get_pin_image(app: AppHandle, window: WebviewWindow) -> Result<PinPayload, String> {
    let image = window_image(&app, &window)?;
    Ok(PinPayload {
        label: window.label().to_string(),
        path: image.bmp_path.clone(),
        width: image.width,
        height: image.height,
        background: format!(
            "#{:02x}{:02x}{:02x}",
            image.background.0, image.background.1, image.background.2
        ),
        pad: image.pad,
    })
}

/// Compatibility fallback if the local PNG protocol cannot be decoded.
#[tauri::command(async)]
pub fn get_pin_data_url(app: AppHandle, window: WebviewWindow) -> Result<String, String> {
    use base64::Engine;

    let image = window_image(&app, &window)?;
    let png = png_bytes(&image)?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    ))
}

#[tauri::command]
pub async fn pin_copy(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let image = window_image(&app, &window)?;
    let png = png_bytes(&image)?;
    clipboard::copy_png_bytes(&png)
}

/// Save-dialog default name supplied by the pin webview (local-time stamp).
/// Reject path fragments or characters native dialogs cannot render so a bad
/// payload falls back to the neutral base name instead of confusing the user.
fn pin_save_file_name(suggested: Option<String>) -> String {
    const FALLBACK: &str = "MarkerOn-pin.png";
    let Some(name) = suggested else {
        return FALLBACK.to_string();
    };
    let name = name.trim();
    let has_valid_shape = name.ends_with(".png")
        && !name.chars().any(|c| {
            c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
        });
    if has_valid_shape {
        name.to_string()
    } else {
        FALLBACK.to_string()
    }
}

#[tauri::command]
pub async fn pin_save(
    app: AppHandle,
    window: WebviewWindow,
    file_name: Option<String>,
) -> Result<bool, String> {
    let image = window_image(&app, &window)?;
    let s = crate::i18n::strings();
    let Some(path) = app
        .dialog()
        .file()
        .set_title(s.save_image)
        .set_file_name(pin_save_file_name(file_name))
        .add_filter(s.png_image, &["png"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = path
        .into_path()
        .map_err(|e| format!("Invalid save path: {e}"))?;
    let png = png_bytes(&image)?;
    std::fs::write(&path, png).map_err(|e| format!("Failed to save image: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn pin_close(app: AppHandle, window: WebviewWindow) {
    app.state::<PinManager>().remove(window.label());
    let _ = window.destroy();
}

const PIN_MENU_PREFIX: &str = "pin-menu:";
const PIN_MENU_ACTION_EVENT: &str = "pin-menu-action";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinMenuLabels {
    copy: String,
    save: String,
    lock: String,
    glow: String,
    reset: String,
    close: String,
}

fn pin_menu_item_id(label: &str, action: &str) -> String {
    format!("{PIN_MENU_PREFIX}{label}:{action}")
}

fn parse_pin_menu_id(id: &str) -> Option<(&str, &str)> {
    id.strip_prefix(PIN_MENU_PREFIX)?.split_once(':')
}

/// App-level menu event hook: route a pin context-menu choice back to its webview.
pub fn handle_pin_menu_event(app: &AppHandle, id: &str) {
    let Some((label, action)) = parse_pin_menu_id(id) else {
        return;
    };
    if app.get_webview_window(label).is_none() {
        return;
    }
    let _ = app.emit_to(label, PIN_MENU_ACTION_EVENT, action);
}

/// Pop up the native context menu for a pin. Native menus escape the tiny pin
/// window bounds, so every action stays reachable however small the image is.
#[tauri::command]
pub async fn pin_show_menu(
    app: AppHandle,
    window: WebviewWindow,
    labels: PinMenuLabels,
    locked: bool,
    glow_visible: bool,
) -> Result<(), String> {
    // Reject warm or stale windows that no longer own a pin image.
    let _ = window_image(&app, &window)?;
    let label = window.label().to_string();
    let build_err = |err: tauri::Error| err.to_string();

    let copy = MenuItemBuilder::with_id(pin_menu_item_id(&label, "copy"), labels.copy)
        .build(&app)
        .map_err(build_err)?;
    let save = MenuItemBuilder::with_id(pin_menu_item_id(&label, "save"), labels.save)
        .build(&app)
        .map_err(build_err)?;
    let lock = CheckMenuItemBuilder::with_id(pin_menu_item_id(&label, "lock"), labels.lock)
        .checked(locked)
        .build(&app)
        .map_err(build_err)?;
    let glow = CheckMenuItemBuilder::with_id(pin_menu_item_id(&label, "glow"), labels.glow)
        .checked(glow_visible)
        .build(&app)
        .map_err(build_err)?;
    let reset = MenuItemBuilder::with_id(pin_menu_item_id(&label, "reset"), labels.reset)
        .build(&app)
        .map_err(build_err)?;
    let close = MenuItemBuilder::with_id(pin_menu_item_id(&label, "close"), labels.close)
        .build(&app)
        .map_err(build_err)?;

    let menu = MenuBuilder::new(&app)
        .item(&copy)
        .item(&save)
        .separator()
        .item(&lock)
        .item(&glow)
        .separator()
        .item(&reset)
        .item(&close)
        .build()
        .map_err(build_err)?;
    window.popup_menu(&menu).map_err(build_err)
}

#[cfg(test)]
mod tests {
    use super::{
        clamp_pin_position, parse_pin_menu_id, pin_menu_item_id, pin_padding, pin_save_file_name,
        write_pin_png, PinManager,
    };
    use image::{Rgba, RgbaImage};
    use std::time::{Duration, Instant};

    #[test]
    fn watchdog_respects_pins_hidden_for_zoom_until_release() {
        let label = "pin-zoom-watchdog";
        assert!(!super::needs_pin_recovery(label, true));
        super::zoom_hidden_pins().push(label.to_owned());
        let during_zoom = super::needs_pin_recovery(label, false);
        super::zoom_hidden_pins().retain(|hidden| hidden != label);
        assert!(!during_zoom);
        assert!(super::needs_pin_recovery(label, false));
    }

    #[test]
    fn pin_menu_ids_round_trip_label_and_action() {
        let id = pin_menu_item_id("pin-12", "lock");
        assert_eq!(parse_pin_menu_id(&id), Some(("pin-12", "lock")));
        assert_eq!(parse_pin_menu_id("toggle_drawing"), None);
        assert_eq!(parse_pin_menu_id("pin-menu:pin-12"), None);
    }

    #[test]
    fn pin_save_name_keeps_a_valid_timestamped_name() {
        assert_eq!(
            pin_save_file_name(Some("MarkerOn-pin-20261204-153012.png".into())),
            "MarkerOn-pin-20261204-153012.png"
        );
    }

    #[test]
    fn pin_save_name_falls_back_for_missing_or_unsafe_names() {
        // Older webviews may omit the argument; path fragments and Windows-
        // reserved characters must never reach the native save dialog.
        for bad in [
            None,
            Some("".into()),
            Some("   ".into()),
            Some("..\\evil.png".into()),
            Some("MarkerOn-pin-2026:12:04.png".into()),
        ] {
            assert_eq!(pin_save_file_name(bad), "MarkerOn-pin.png");
        }
    }

    #[test]
    fn warm_slot_can_be_rearmed_with_a_fresh_label_after_take() {
        // Second capture must be able to begin_warm again after the first pin
        // consumed the slot — otherwise Alt+D falls back to cold create_pin.
        let manager = PinManager::default();
        let first = manager.next_label();
        assert!(manager.begin_warm(&first));
        assert!(manager.finish_warm_build(&first));
        manager.mark_warm_ready(&first);
        assert_eq!(
            manager
                .take_ready_warm_within(&first, Duration::ZERO, || true)
                .as_deref(),
            Some(first.as_str())
        );
        assert!(manager.warm_label().is_none());

        let second = manager.next_label();
        assert_ne!(first, second);
        assert!(manager.begin_warm(&second));
        assert_eq!(manager.warm_label().as_deref(), Some(second.as_str()));
    }

    #[test]
    fn take_ready_warm_within_waits_for_ready_instead_of_bailing() {
        use std::thread;

        let manager = PinManager::default();
        assert!(manager.begin_warm("pin-wait"));
        assert!(manager.finish_warm_build("pin-wait"));
        let waiter = manager.clone();
        let handle = thread::spawn(move || {
            waiter.take_ready_warm_within("pin-wait", Duration::from_millis(500), || true)
        });
        thread::sleep(Duration::from_millis(30));
        manager.mark_warm_ready("pin-wait");
        assert_eq!(handle.join().unwrap().as_deref(), Some("pin-wait"));
        assert!(manager.warm_label().is_none());
    }

    #[test]
    fn stale_encoding_cannot_consume_a_replacement_warm_window() {
        let manager = PinManager::default();
        assert!(manager.begin_warm("pin-new"));
        assert!(manager.finish_warm_build("pin-new"));
        manager.mark_warm_ready("pin-new");
        assert!(manager
            .take_ready_warm_within("pin-old", Duration::ZERO, || true)
            .is_none());
        assert_eq!(
            manager
                .take_ready_warm_within("pin-new", Duration::ZERO, || true)
                .as_deref(),
            Some("pin-new")
        );
    }

    #[test]
    fn reused_shell_requires_native_setup_and_a_current_capture() {
        let manager = PinManager::default();
        let label = "pin-reuse";
        assert!(manager.begin_warm(label));
        manager.mark_warm_ready(label);
        assert!(manager.retire_warm(true, Instant::now()).is_none());
        assert!(manager
            .take_ready_warm_within(label, Duration::ZERO, || true)
            .is_none());
        assert!(manager.finish_warm_build(label));
        assert!(manager
            .retire_warm(true, Instant::now() + Duration::from_secs(10))
            .is_none());
        assert!(manager
            .take_ready_warm_within(label, Duration::ZERO, || false)
            .is_none());
        assert_eq!(
            manager
                .take_ready_warm_within(label, Duration::ZERO, || true)
                .as_deref(),
            Some(label)
        );
        assert!(!manager.has_warm_pin());
        assert!(manager.retire_warm(false, Instant::now()).is_none());
    }

    #[test]
    fn abandoned_or_non_reusable_shell_cannot_replace_its_successor() {
        let manager = PinManager::default();
        assert!(manager.begin_warm("old"));
        assert_eq!(
            manager
                .retire_warm(true, Instant::now() + Duration::from_secs(6))
                .as_deref(),
            Some("old")
        );
        assert!(manager.begin_warm("new"));
        assert!(!manager.finish_warm_build("old"));
        assert!(manager.finish_warm_build("new"));
        manager.mark_warm_ready("new");
        assert_eq!(
            manager.retire_warm(false, Instant::now()).as_deref(),
            Some("new")
        );
    }

    #[test]
    fn begin_warm_rejects_a_second_slot_while_one_is_pending() {
        let manager = PinManager::default();
        assert!(manager.begin_warm("pin-1"));
        assert!(!manager.begin_warm("pin-2"));
    }

    #[test]
    fn suppressed_pin_labels_are_generation_scoped() {
        let manager = PinManager::default();
        manager.replace_suppressed(1, vec!["pin-1".into(), "pin-2".into()]);
        assert!(manager.take_suppressed_for_generation(2).is_empty());
        assert_eq!(
            manager.suppressed_snapshot(),
            Some((1, vec!["pin-1".into(), "pin-2".into()]))
        );
        assert_eq!(
            manager.take_suppressed_for_generation(1),
            vec!["pin-1".to_string(), "pin-2".to_string()]
        );
        assert!(manager.suppressed_snapshot().is_none());
    }

    #[test]
    fn older_restore_merges_into_newer_suppress_slot() {
        let manager = PinManager::default();
        manager.replace_suppressed(2, vec!["pin-2".into()]);
        manager.merge_suppressed(1, vec!["pin-1".into()]);
        assert_eq!(
            manager.suppressed_snapshot(),
            Some((2, vec!["pin-2".into(), "pin-1".into()]))
        );
    }

    #[test]
    fn a_new_pin_joins_the_pending_restore_list_instead_of_orphaning_it() {
        // Cancel-restore keeps the old generation until its list is consumed.
        // A pin that appears during that window must not replace the list.
        let manager = PinManager::default();
        manager.replace_suppressed(1, vec!["pin-1".into()]);
        manager.merge_suppressed(2, vec!["pin-2".into()]);
        assert_eq!(
            manager.suppressed_snapshot(),
            Some((1, vec!["pin-1".into(), "pin-2".into()]))
        );
        assert_eq!(
            manager.take_suppressed_for_generation(1),
            vec!["pin-1".to_string(), "pin-2".to_string()]
        );
    }

    #[test]
    fn take_any_suppressed_carries_labels_across_generations() {
        let manager = PinManager::default();
        manager.replace_suppressed(3, vec!["pin-1".into(), "pin-2".into()]);
        assert_eq!(
            manager.take_any_suppressed(),
            vec!["pin-1".to_string(), "pin-2".to_string()]
        );
        assert!(manager.suppressed_snapshot().is_none());
        // A newer capture can re-home the carried labels under its generation.
        manager.replace_suppressed(4, vec!["pin-1".into(), "pin-2".into(), "pin-3".into()]);
        assert_eq!(
            manager.take_suppressed_for_generation(4),
            vec![
                "pin-1".to_string(),
                "pin-2".to_string(),
                "pin-3".to_string()
            ]
        );
    }

    #[test]
    fn pin_png_round_trips_through_the_image_decoder() {
        let mut image = RgbaImage::from_pixel(3, 2, Rgba([12, 34, 56, 255]));
        image.put_pixel(0, 0, Rgba([200, 100, 50, 255]));
        image.put_pixel(2, 1, Rgba([3, 200, 17, 65]));
        let expected = image.clone();

        let path = write_pin_png(image, "pin-test-roundtrip").unwrap();
        assert!(
            path.ends_with(".png"),
            "pin display file must be PNG: {path}"
        );
        let decoded = image::open(&path).unwrap().to_rgba8();
        let bytes = std::fs::read(&path).unwrap();

        assert_eq!(&bytes[0..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(decoded.dimensions(), (3, 2));
        assert_eq!(decoded, expected);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn pin_padding_keeps_the_glow_at_twelve_css_pixels() {
        // The window is sized in device pixels but the CSS pad is logical; a
        // mismatch shrinks the image on Retina displays.
        assert_eq!(pin_padding(1.0), (12, 12.0));
        assert_eq!(pin_padding(2.0), (24, 12.0));
        assert_eq!(pin_padding(1.5), (18, 12.0));
    }

    #[test]
    fn pin_is_centred_on_the_cursor() {
        assert_eq!(
            clamp_pin_position((500.0, 400.0), (100, 60), (0, 0), (1920, 1080)),
            (450, 370)
        );
    }

    #[test]
    fn pin_is_clamped_to_the_work_area() {
        assert_eq!(
            clamp_pin_position((1910.0, 1070.0), (100, 60), (0, 0), (1920, 1040)),
            (1820, 980)
        );
        assert_eq!(
            clamp_pin_position((5.0, 5.0), (100, 60), (0, 0), (1920, 1040)),
            (0, 0)
        );
    }

    #[test]
    fn oversized_pin_starts_at_the_work_area_origin() {
        assert_eq!(
            clamp_pin_position((900.0, 500.0), (3000, 2000), (0, 0), (1920, 1040)),
            (0, 0)
        );
    }

    #[test]
    fn negative_monitor_origin_is_respected() {
        assert_eq!(
            clamp_pin_position((-100.0, 50.0), (80, 40), (-1920, 0), (1920, 1040)),
            (-140, 30)
        );
    }
}
