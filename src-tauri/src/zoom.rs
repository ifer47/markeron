//! ZoomIt-style static zoom (issue #92).
//!
//! The global shortcut makes sure an interactive drawing session is on screen, then
//! asks the overlay to toggle zoom. The overlay pulls one desktop frame through
//! [`zoom_capture`], magnifies it locally (wheel / arrows zoom, the pointer pans, a
//! click freezes the view for drawing), and calls [`zoom_finish`] on exit so the
//! session returns to the mode it was in before the shortcut.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use image::RgbaImage;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tracing::warn;

use crate::capture::{self, MonitorRect, OVERLAY_LABEL};
use crate::config::AppState;
use crate::overlay::{self, OverlayMode};

pub(crate) const ZOOM_TOGGLE_EVENT: &str = "zoom-toggle";

/// Header in front of the RGBA pixels returned by [`zoom_capture`]: width, height (u32 LE).
const FRAME_HEADER_LEN: usize = 8;

/// Keep focus-loss click-through away while the overlay / toolbar hide for the read.
const FOCUS_GUARD_MS: u64 = 800;

/// Tray menu fade-out before the desktop is read (matches the tray screenshot).
const TRAY_SETTLE: Duration = Duration::from_millis(120);

/// Upper bound for the pre-2004 hide fallback to take the overlay off screen.
const HIDE_DEADLINE: Duration = Duration::from_millis(400);

/// Serializes the desktop read. A rapid second zoom press can start another capture
/// while the first is still hiding / excluding the overlay, and the two reads would
/// interleave those window toggles.
static CAPTURE_BUSY: AtomicBool = AtomicBool::new(false);
/// A zoom frame was handed to the overlay and the view has not been released yet
/// (set by [`zoom_capture`], cleared by [`zoom_release_pins`]).
static ZOOM_VIEW_UP: AtomicBool = AtomicBool::new(false);
/// Drawing-overlay bounds an Alt+S inside the zoom could not restore yet (Windows).
/// See `capture::defer_resume_bounds_for_zoom`.
static DEFERRED_OVERLAY_BOUNDS: Mutex<
    Option<(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>)>,
> = Mutex::new(None);
/// Explorer raises its taskbar asynchronously after the overlay shrinks; re-stack
/// the overlay above it a few times after the zoom exit refit.
const REFIT_RESTACK_MS: [u64; 3] = [60, 200, 500];
/// Frames for the webview to drop the zoom view before the overlay shrinks back.
const REFIT_AFTER_VIEW_GONE: Duration = Duration::from_millis(50);

struct CaptureBusyGuard;

impl Drop for CaptureBusyGuard {
    fn drop(&mut self) {
        CAPTURE_BUSY.store(false, Ordering::Release);
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ZoomTogglePayload {
    /// Overlay mode before the shortcut; the overlay hands it back to `zoom_finish`.
    restore_mode: &'static str,
}

/// Global shortcut: enter zoom (starting a drawing session if needed) or leave it.
pub fn toggle(app: &AppHandle) {
    if capture::is_capture_active(app) {
        return;
    }
    let state = app.state::<AppState>();
    let previous = overlay::current_mode(&state);
    // Emit before activating: events reach the webview in order, so the overlay knows
    // this fresh session belongs to zoom and skips the default whiteboard entry.
    let payload = ZoomTogglePayload {
        restore_mode: previous.as_str(),
    };
    if let Err(e) = app.emit_to(OVERLAY_LABEL, ZOOM_TOGGLE_EVENT, payload) {
        warn!("Failed to emit {ZOOM_TOGGLE_EVENT}: {e}");
        crate::diagnostics::log_backend_event(
            &state,
            "zoom",
            "failed to emit zoom toggle event",
            Some(serde_json::json!({ "error": e.to_string() })),
            "error",
        );
        return;
    }
    match previous {
        OverlayMode::Hidden | OverlayMode::Preserved => {
            overlay::activate_drawing_for_zoom(app, &state)
        }
        OverlayMode::Penetration => overlay::exit_penetration_mode(app, &state),
        OverlayMode::Drawing => {}
    }
}

/// Toolbar zoom button: same entry as the global shortcut.
#[tauri::command]
pub fn toggle_zoom(app: AppHandle) {
    toggle(&app);
}

/// Tray menu entry. The menu is still fading out when the click lands; give it the
/// same settle time as the tray screenshot so it is not frozen into the zoom.
pub fn toggle_zoom_from_tray(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(TRAY_SETTLE);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || toggle(&handle));
    });
}

/// Session modes that stay on screen after a zoom, where a pinned panel belongs.
fn toolbar_returns_after_zoom(mode: OverlayMode) -> bool {
    matches!(mode, OverlayMode::Drawing | OverlayMode::Penetration)
}

fn parse_restore_mode(value: &str) -> Option<OverlayMode> {
    match value {
        "hidden" => Some(OverlayMode::Hidden),
        "drawing" => Some(OverlayMode::Drawing),
        "penetration" => Some(OverlayMode::Penetration),
        "preserved" => Some(OverlayMode::Preserved),
        _ => None,
    }
}

/// Leave zoom: put the session back in the mode it had before the zoom shortcut.
///
/// A no-op unless the overlay is still drawing, so a late call cannot undo a mode
/// change the user made in the meantime (Esc, click-through, another shortcut).
#[tauri::command]
pub fn zoom_finish(app: AppHandle, state: tauri::State<'_, AppState>, restore_mode: String) {
    if overlay::current_mode(&state) != OverlayMode::Drawing {
        return;
    }
    match parse_restore_mode(&restore_mode) {
        Some(OverlayMode::Hidden) => overlay::hide_overlay(&app, &state),
        Some(OverlayMode::Preserved) => overlay::preserve_drawing(&app, &state),
        Some(OverlayMode::Penetration) => overlay::enter_penetration_mode(&app, &state),
        Some(OverlayMode::Drawing) => {}
        None => {
            warn!("zoom_finish: unknown restore mode {restore_mode:?}");
            crate::diagnostics::log_backend_event(
                &state,
                "zoom",
                "unknown restore mode",
                Some(serde_json::json!({ "restoreMode": restore_mode })),
                "warn",
            );
        }
    }
    // The zoom hid the toolbar for the frozen frame. Hidden / preserved sessions keep it
    // away; drawing / click-through put a pinned panel back where it was.
    if toolbar_returns_after_zoom(overlay::current_mode(&state)) {
        overlay::ensure_toolbar_window(&app, &state);
    }
    // Zoom refocused the overlay, which lifted it over the pins. The real pins are
    // visible again now that the opaque zoom view is gone; give them hover and drag back.
    crate::pin::raise_visible_pins(&app);
}

/// The zoom ended (or never started): show the pins hidden by [`zoom_capture`] again.
#[tauri::command]
pub fn zoom_release_pins(app: AppHandle) {
    ZOOM_VIEW_UP.store(false, Ordering::Release);
    crate::pin::show_pins_after_zoom(&app);
    if !has_deferred_overlay_refit() {
        return;
    }
    // The IPC lands before the webview has painted the frame without the zoom view
    // (an Esc from a magnified drawing view skips the zoom-out animation). Wait a
    // couple of frames so the size change never happens under the magnified frame.
    std::thread::spawn(move || {
        std::thread::sleep(REFIT_AFTER_VIEW_GONE);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            // A new zoom started meanwhile: its exit applies the bounds instead.
            if zoom_view_up() {
                return;
            }
            if apply_deferred_overlay_refit(&handle) {
                restack_after_refit(&handle);
            }
        });
    });
}

/// Forget the zoom view and any pending refit (a new session sets fresh geometry).
pub(crate) fn reset_zoom_view_state() {
    ZOOM_VIEW_UP.store(false, Ordering::Release);
    DEFERRED_OVERLAY_BOUNDS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
}

fn has_deferred_overlay_refit() -> bool {
    DEFERRED_OVERLAY_BOUNDS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some()
}

/// Whether the opaque zoom view may be on screen.
pub(crate) fn zoom_view_up() -> bool {
    ZOOM_VIEW_UP.load(Ordering::Acquire)
}

/// Remember the drawing bounds for the zoom exit. The first deferral wins: a second
/// Alt+S inside the same zoom samples the already-stretched overlay.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn defer_overlay_refit(
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) {
    let mut pending = DEFERRED_OVERLAY_BOUNDS
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if pending.is_none() {
        *pending = Some((position, size));
    }
}

/// Put the overlay back to the drawing bounds an Alt+S inside the zoom left stretched.
///
/// Runs on the zoom exit, when the view is back at 1x (or already gone), so Explorer
/// raising its taskbar for the size change shows the same taskbar the frame holds.
fn apply_deferred_overlay_refit(app: &AppHandle) -> bool {
    let pending = DEFERRED_OVERLAY_BOUNDS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    let Some((position, size)) = pending else {
        return false;
    };
    let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) else {
        return false;
    };
    let _ = overlay.set_position(position);
    let _ = overlay.set_size(size);
    overlay::notify_overlay_geometry_changed(app);
    true
}

/// Keep overlay -> toolbar -> pins above the taskbar after the refit.
fn restack_after_refit(app: &AppHandle) {
    fn restack(app: &AppHandle) {
        overlay::raise_drawing_overlay_above_chrome(app);
        overlay::raise_toolbar_above_overlay(app);
        crate::pin::raise_visible_pins(app);
    }
    restack(app);
    let app = app.clone();
    std::thread::spawn(move || {
        let mut elapsed = 0;
        for at in REFIT_RESTACK_MS {
            std::thread::sleep(Duration::from_millis(at - elapsed));
            elapsed = at;
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || restack(&handle));
        }
    });
}

/// Read the desktop under the overlay (without the overlay or the toolbar).
///
/// Returns `[width u32 LE][height u32 LE][RGBA8 pixels]`, sent as a raw IPC body so a
/// 4K frame does not go through JSON or an image codec.
#[tauri::command]
pub async fn zoom_capture(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let frame = tauri::async_runtime::spawn_blocking(move || capture_desktop_frame(&app))
        .await
        .map_err(|e| format!("Zoom capture task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(frame))
}

fn capture_desktop_frame(app: &AppHandle) -> Result<Vec<u8>, String> {
    let frame = read_overlay_frame(app, ToolbarRead::Hide, true, None)?;
    // The frame now holds the pins; the overlay brings them back via
    // `zoom_release_pins` when the zoom ends (or fails to start).
    ZOOM_VIEW_UP.store(true, Ordering::Release);
    crate::pin::hide_pins_for_zoom(app);
    Ok(frame)
}

/// How the floating toolbar is kept out of a desktop read.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ToolbarRead {
    /// Zoom: take it off screen and leave it off; the overlay restores it on exit.
    Hide,
    /// One-off region sample: keep the panel on screen and only apply the capture
    /// exclusion, so a mosaic drop does not blink the toolbar.
    Exclude,
}

/// Read the desktop under the overlay, without the overlay itself.
///
/// Everything (busy gate, toolbar, overlay exclusion, pin inclusion, compositor settle,
/// re-stack) happens here so the zoom frame and a mosaic sample cannot disagree about
/// what "the screen" means.
///
/// `region` narrows the read to one viewport rectangle (mosaic sampling): Windows reads
/// just those pixels, every other platform reads the overlay and crops, and both return
/// the same `[width u32 LE][height u32 LE][RGBA8]` body.
fn read_overlay_frame(
    app: &AppHandle,
    toolbar: ToolbarRead,
    allow_hide: bool,
    region: Option<SampleRegionRequest>,
) -> Result<Vec<u8>, String> {
    if CAPTURE_BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("A screen read is already in progress".into());
    }
    let _busy = CaptureBusyGuard;
    if capture::is_capture_active(app) {
        return Err("A screenshot is in progress".into());
    }
    let state = app.state::<AppState>();
    if overlay::current_mode(&state) != OverlayMode::Drawing {
        return Err("No active drawing session".into());
    }
    let overlay_window = app
        .get_webview_window(OVERLAY_LABEL)
        .ok_or_else(|| "Overlay window is missing".to_string())?;
    let overlay_rect = overlay_screen_rect(&overlay_window)?;
    // Resolved before any window is touched: a bad region must not leave the overlay hidden.
    let rect = match region {
        Some(request) => capture_rect_for_region(overlay_rect, request)
            .ok_or_else(|| "The sampled region maps to no screen pixels".to_string())?,
        None => overlay_rect,
    };
    // Only the zoom read hides the overlay / toolbar and can move key focus; a region
    // sample keeps both on screen, so re-arming the guard on every drop would just delay
    // the click-through that follows.
    if toolbar == ToolbarRead::Hide {
        overlay::suppress_penetration_for(&state, FOCUS_GUARD_MS);
    }

    // The frame must never contain the panel. Do this unconditionally for the zoom
    // read: Tauri's hide() only posts a window message, so the frontend's hide may not
    // have reached the window procedure yet, and `is_visible()` already reports the
    // queued state. The capture exclusion removes the window from BitBlt even then.
    let toolbar_excluded = match toolbar {
        ToolbarRead::Hide => hide_toolbar_for_zoom_read(app),
        ToolbarRead::Exclude => exclude_toolbar_for_region_read(app),
    };

    // Windows 10 before 22H2 paints an excluded window black into GDI reads (#103);
    // there the overlay is hidden for the read instead.
    let excluded = capture::exclude_overlay_from_capture(&overlay_window);
    if !excluded {
        if !allow_hide {
            // Live preview sampling runs mid-gesture: hiding the overlay would cancel the
            // pointer capture and blink the whole annotation, so skip this read instead
            // and let the shape keep its flat preview until the drop reads for real.
            if toolbar_excluded {
                release_toolbar_capture_exclusion(app);
            }
            return Err("The screen cannot be read without hiding the overlay".into());
        }
        let _ = overlay_window.hide();
        let deadline = Instant::now() + HIDE_DEADLINE;
        while overlay_window.is_visible().unwrap_or(false) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    // Pins are part of the screen being read (as in Alt+S), but they are excluded
    // from capture by default; without this they vanished under the opaque zoom view.
    let pins = crate::pin::include_pins_in_capture(app);
    settle_compositor();

    let captured = capture::capture_monitor_image(rect);
    crate::pin::exclude_pins_from_capture(&pins);
    if toolbar_excluded {
        release_toolbar_capture_exclusion(app);
    }

    if excluded {
        // A screenshot session that started while this read was in flight owns the
        // overlay's exclusion now; clearing it would bake the annotation into its freeze.
        // That session restores the flag itself when it ends.
        if !capture::is_capture_active(app) {
            let _ = capture::set_overlay_excluded_from_capture(&overlay_window, false);
        }
    } else {
        let _ = overlay_window.show();
    }
    // Showing the overlay again (in the fallback) can move key focus; drawing keys
    // (Esc, arrows) must keep reaching the overlay. A read that left every window in
    // place (the normal exclusion path) restores nothing: re-focusing there would steal
    // the foreground back from whatever the user clicked right after dropping a shape.
    let needs_focus_restore = toolbar == ToolbarRead::Hide || !excluded;
    if needs_focus_restore && overlay::current_mode(&state) == OverlayMode::Drawing {
        // A pin shown earlier can leave Explorer's taskbar above the overlay; the
        // read must cover it, so re-stack before handing focus back.
        overlay::raise_drawing_overlay_above_chrome(app);
        let _ = overlay::focus_overlay(&overlay_window);
        overlay::raise_toolbar_above_overlay(app);
    }

    let image = captured?;
    match region {
        Some(request) => encode_region_frame(image, request),
        None => Ok(encode_frame(image.width(), image.height(), image.as_raw())),
    }
}

/// One mosaic sample: which region of the overlay viewport to read, in CSS pixels.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleRegionRequest {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// CSS size of the overlay viewport, so the frame maps onto it without a DPI guess.
    viewport_width: f64,
    viewport_height: f64,
    /// false for live previews, which must not hide the overlay mid-gesture.
    allow_hide: bool,
}

impl SampleRegionRequest {
    /// Only the platforms that crop after reading need the rect form.
    #[cfg(not(windows))]
    fn rect(self) -> SampleRect {
        SampleRect {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }

    fn viewport(self) -> (f64, f64) {
        (self.viewport_width, self.viewport_height)
    }
}

/// Read one region of the desktop under the overlay for a mosaic fill (M).
///
/// Returns the same `[width u32 LE][height u32 LE][RGBA8]` body as [`zoom_capture`],
/// limited to the requested region.
#[tauri::command]
pub async fn sample_region(
    app: AppHandle,
    request: SampleRegionRequest,
) -> Result<tauri::ipc::Response, String> {
    let frame = tauri::async_runtime::spawn_blocking(move || {
        read_overlay_frame(
            &app,
            ToolbarRead::Exclude,
            request.allow_hide,
            Some(request),
        )
    })
    .await
    .map_err(|e| format!("Region sample task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(frame))
}

/// Screen rectangle to read for `region`.
///
/// Windows BitBlts an arbitrary screen rectangle, so a live preview reads a few hundred
/// kilobytes instead of a whole 4K frame — that latency difference is what makes the
/// preview show up on the first pointer move instead of a few hundred milliseconds in.
#[cfg(windows)]
fn capture_rect_for_region(
    overlay: MonitorRect,
    request: SampleRegionRequest,
) -> Option<MonitorRect> {
    let (ox, oy, ow, oh) = overlay;
    let (viewport_w, viewport_h) = request.viewport();
    // A malformed request (NaN / infinities) would otherwise clamp to a whole-axis read,
    // because f64::max / min ignore NaN. The macOS crop helper rejects the same inputs.
    let finite = [
        request.x,
        request.y,
        request.width,
        request.height,
        viewport_w,
        viewport_h,
    ]
    .iter()
    .all(|value| value.is_finite());
    if !finite {
        return None;
    }
    if !(viewport_w > 0.0 && viewport_h > 0.0) {
        return None;
    }
    let scale_x = f64::from(ow) / viewport_w;
    let scale_y = f64::from(oh) / viewport_h;
    if !(scale_x > 0.0 && scale_y > 0.0) {
        return None;
    }
    let left = f64::from(ox) + request.x * scale_x;
    let top = f64::from(oy) + request.y * scale_y;
    let right = left + request.width * scale_x;
    let bottom = top + request.height * scale_y;
    // Clamp inside the overlay: BitBlt outside the monitor returns garbage.
    let x0 = left.floor().max(f64::from(ox));
    let y0 = top.floor().max(f64::from(oy));
    let x1 = right.ceil().min(f64::from(ox + ow as i32));
    let y1 = bottom.ceil().min(f64::from(oy + oh as i32));
    if !(x1 > x0 && y1 > y0) {
        return None;
    }
    Some((x0 as i32, y0 as i32, (x1 - x0) as u32, (y1 - y0) as u32))
}

/// macOS `capture_monitor_image` always returns the whole monitor for any rect, so the
/// overlay is read as usual and the region is cropped out afterwards.
#[cfg(not(windows))]
fn capture_rect_for_region(
    overlay: MonitorRect,
    _request: SampleRegionRequest,
) -> Option<MonitorRect> {
    Some(overlay)
}

/// Encoded body for a captured region.
#[cfg(windows)]
fn encode_region_frame(image: RgbaImage, _request: SampleRegionRequest) -> Result<Vec<u8>, String> {
    Ok(encode_frame(image.width(), image.height(), image.as_raw()))
}

#[cfg(not(windows))]
fn encode_region_frame(image: RgbaImage, request: SampleRegionRequest) -> Result<Vec<u8>, String> {
    crop_frame_to_region(
        image.as_raw(),
        image.width(),
        image.height(),
        request.rect(),
        request.viewport(),
    )
    .ok_or_else(|| "The sampled region has no visible pixels".to_string())
}

/// Region of the overlay viewport to sample, in CSS pixels.
///
/// Windows BitBlts the region directly; the crop helpers below are what macOS uses (and
/// what the unit tests can exercise without a screen).
#[cfg(any(not(windows), test))]
#[derive(Clone, Copy)]
struct SampleRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Crop an overlay frame to `rect`, scaling CSS pixels onto frame pixels.
///
/// `viewport` is the CSS size the frame corresponds to, so the scale comes from the
/// frame itself instead of a DPI assumption. Returns `[width u32 LE][height u32 LE]
/// [RGBA8]`; `None` when the frame or the rounded region is empty.
#[cfg(any(not(windows), test))]
fn crop_frame_to_region(
    raw: &[u8],
    frame_w: u32,
    frame_h: u32,
    rect: SampleRect,
    viewport: (f64, f64),
) -> Option<Vec<u8>> {
    let (viewport_w, viewport_h) = viewport;
    let finite = [
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        viewport_w,
        viewport_h,
    ]
    .iter()
    .all(|value| value.is_finite());
    if !finite || !(viewport_w > 0.0 && viewport_h > 0.0) {
        return None;
    }
    if !(rect.width > 0.0 && rect.height > 0.0) {
        return None;
    }
    let scale_x = f64::from(frame_w) / viewport_w;
    let scale_y = f64::from(frame_h) / viewport_h;
    if !(scale_x > 0.0 && scale_y > 0.0) {
        return None;
    }
    let stride = (frame_w as usize) * 4;
    if raw.len() < stride * frame_h as usize {
        return None;
    }
    let x0 = (rect.x * scale_x).floor().max(0.0);
    let y0 = (rect.y * scale_y).floor().max(0.0);
    let x1 = ((rect.x + rect.width) * scale_x)
        .ceil()
        .min(f64::from(frame_w));
    let y1 = ((rect.y + rect.height) * scale_y)
        .ceil()
        .min(f64::from(frame_h));
    if !(x1 > x0 && y1 > y0) {
        return None;
    }
    let (x0, y0, x1, y1) = (x0 as u32, y0 as u32, x1 as u32, y1 as u32);
    let (crop_w, crop_h) = (x1 - x0, y1 - y0);
    let row_len = (crop_w as usize) * 4;
    let mut out = Vec::with_capacity(FRAME_HEADER_LEN + row_len * crop_h as usize);
    out.extend_from_slice(&crop_w.to_le_bytes());
    out.extend_from_slice(&crop_h.to_le_bytes());
    for row in y0..y1 {
        let start = row as usize * stride + x0 as usize * 4;
        out.extend_from_slice(&raw[start..start + row_len]);
    }
    Some(out)
}

/// Keep the toolbar out of a one-off region read without hiding it.
///
/// Hiding would blink the panel on every mosaic shape; the exclusion alone is enough
/// wherever the compositor honors it. Windows 10 before 22H2 cannot exclude a window
/// from GDI reads (#103), so there an overlapping panel can end up in the sampled
/// pixels — cosmetic, and much cheaper than a flicker on every drop.
fn exclude_toolbar_for_region_read(app: &AppHandle) -> bool {
    #[cfg(windows)]
    {
        if !crate::win32::gdi_capture_honors_exclusion() {
            return false;
        }
        let Some(toolbar) = app.get_webview_window("toolbar") else {
            return false;
        };
        let Ok(hwnd) = toolbar.hwnd() else {
            return false;
        };
        crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, true)
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        false
    }
}

/// Take the toolbar off the desktop read and leave it off.
///
/// Runs on the capture thread for every zoom entry, whether or not the frontend already
/// hid the window. Returns whether a capture exclusion was applied that the caller must
/// clear after the read (`WDA_EXCLUDEFROMCAPTURE` on Windows, `NSWindowSharingNone` on
/// macOS).
fn hide_toolbar_for_zoom_read(app: &AppHandle) -> bool {
    let Some(toolbar) = app.get_webview_window("toolbar") else {
        return false;
    };
    #[cfg(windows)]
    {
        let Ok(hwnd) = toolbar.hwnd() else {
            return false;
        };
        let hwnd = hwnd.0 as isize;
        // Exclusion first: it covers the window even if the queued Tauri hide has not
        // been processed yet, so it cannot land in the frame.
        let excluded = crate::win32::set_window_exclude_from_capture(hwnd, true);
        // Hide synchronously; Window::hide() only posts a message to the event loop.
        crate::win32::hide_window_now(hwnd);
        // Still queue the Tauri hide: tao caches visibility, and a cached "visible"
        // turns the next `show()` (toolbar coming back after the zoom) into a no-op.
        let _ = toolbar.hide();
        // Let the compositor drop the window's last frame before the read.
        std::thread::sleep(Duration::from_millis(32));
        crate::win32::flush_dwm();
        excluded
    }
    #[cfg(target_os = "macos")]
    {
        // Synchronous detach + orderOut; Tauri hide() would race the screencapture.
        // It also pins sharingType to none, which the caller must restore.
        crate::macos::hide_toolbar_ns_window_for_capture(&toolbar);
        true
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = toolbar;
        false
    }
}

/// Undo the capture exclusion applied by [`hide_toolbar_for_zoom_read`].
fn release_toolbar_capture_exclusion(app: &AppHandle) {
    let Some(toolbar) = app.get_webview_window("toolbar") else {
        return;
    };
    #[cfg(windows)]
    if let Ok(hwnd) = toolbar.hwnd() {
        let _ = crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, false);
    }
    #[cfg(target_os = "macos")]
    crate::macos::include_window_ns_in_capture(&toolbar);
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = toolbar;
}

/// Wait for the compositor so the read cannot return a frame that still shows the overlay.
fn settle_compositor() {
    #[cfg(target_os = "windows")]
    crate::win32::flush_dwm();
    // sharingType is applied asynchronously on the AppKit main thread.
    #[cfg(target_os = "macos")]
    std::thread::sleep(Duration::from_millis(32));
}

/// The overlay's rectangle in the coordinate space `capture_monitor_image` expects:
/// physical pixels on Windows, logical points on macOS.
fn overlay_screen_rect(window: &tauri::WebviewWindow) -> Result<MonitorRect, String> {
    // Same window rect the screenshot path samples (`start_capture_inner`), so a future
    // decoration / shadow change cannot make the two reads disagree.
    let position = window
        .outer_position()
        .map_err(|e| format!("Failed to read overlay position: {e}"))?;
    let size = window
        .outer_size()
        .map_err(|e| format!("Failed to read overlay size: {e}"))?;
    #[cfg(target_os = "macos")]
    {
        let scale = window.scale_factor().unwrap_or(1.0).max(1.0);
        let position = position.to_logical::<f64>(scale);
        let size = size.to_logical::<f64>(scale);
        Ok((
            position.x.round() as i32,
            position.y.round() as i32,
            size.width.round().max(1.0) as u32,
            size.height.round().max(1.0) as u32,
        ))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok((position.x, position.y, size.width, size.height))
    }
}

/// Header names for the raw Alt+S zoom frame; must match `src/utils/staticZoom.ts`.
pub(crate) const CAPTURE_FRAME_WIDTH_HEADER: &str = "x-frame-width";
pub(crate) const CAPTURE_FRAME_HEIGHT_HEADER: &str = "x-frame-height";

/// Validate a raw RGBA body against the frame size sent in its headers.
///
/// The webview sends the `getImageData` buffer as the bare body (no size prefix), so a
/// 4K frame is not copied once more just to put eight bytes in front of it.
pub(crate) fn frame_dimensions(
    width: Option<&str>,
    height: Option<&str>,
    body_len: usize,
) -> Option<(u32, u32)> {
    let width: u32 = width?.trim().parse().ok()?;
    let height: u32 = height?.trim().parse().ok()?;
    if width == 0 || height == 0 {
        return None;
    }
    let expected = (width as usize)
        .checked_mul(height as usize)?
        .checked_mul(4)?;
    (body_len == expected).then_some((width, height))
}

fn encode_frame(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(FRAME_HEADER_LEN + rgba.len());
    frame.extend_from_slice(&width.to_le_bytes());
    frame.extend_from_slice(&height.to_le_bytes());
    frame.extend_from_slice(rgba);
    frame
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgba_frame(width: u32, height: u32) -> Vec<u8> {
        (0..width as usize * height as usize * 4)
            .map(|i| i as u8)
            .collect()
    }

    fn frame_width(frame: &[u8]) -> u32 {
        u32::from_le_bytes(frame[0..4].try_into().unwrap())
    }

    fn frame_height(frame: &[u8]) -> u32 {
        u32::from_le_bytes(frame[4..8].try_into().unwrap())
    }

    #[test]
    fn region_crop_scales_css_pixels_onto_frame_pixels() {
        let (frame_w, frame_h) = (8u32, 4u32);
        let raw = rgba_frame(frame_w, frame_h);
        // A 2x viewport scale: (1,1) 2x1 CSS px becomes 4x2 frame pixels at (2,2).
        let frame = crop_frame_to_region(
            &raw,
            frame_w,
            frame_h,
            SampleRect {
                x: 1.0,
                y: 1.0,
                width: 2.0,
                height: 1.0,
            },
            (4.0, 2.0),
        )
        .expect("region inside the frame is croppable");

        assert_eq!(frame_width(&frame), 4);
        assert_eq!(frame_height(&frame), 2);
        let stride = frame_w as usize * 4;
        let start = 2 * stride + 2 * 4;
        assert_eq!(
            &frame[FRAME_HEADER_LEN..FRAME_HEADER_LEN + 16],
            &raw[start..start + 16],
            "the first cropped row must start at the region origin"
        );
    }

    #[test]
    fn region_crop_clamps_a_region_that_overhangs_the_frame() {
        let (frame_w, frame_h) = (8u32, 4u32);
        let raw = rgba_frame(frame_w, frame_h);
        let frame = crop_frame_to_region(
            &raw,
            frame_w,
            frame_h,
            SampleRect {
                x: 3.0,
                y: 1.5,
                width: 10.0,
                height: 10.0,
            },
            (4.0, 2.0),
        )
        .expect("a region hanging off the frame is clamped");

        assert_eq!(frame_width(&frame), 2);
        assert_eq!(frame_height(&frame), 1);
    }

    #[test]
    fn region_crop_rejects_empty_and_invalid_inputs() {
        let (frame_w, frame_h) = (8u32, 4u32);
        let raw = rgba_frame(frame_w, frame_h);
        let rect = SampleRect {
            x: 1.0,
            y: 1.0,
            width: 2.0,
            height: 1.0,
        };
        // A zero-sized viewport has no scale to map CSS pixels with.
        assert!(crop_frame_to_region(&raw, frame_w, frame_h, rect, (0.0, 2.0)).is_none());
        // An empty or inverted rect paints nothing.
        let empty = SampleRect {
            x: 1.0,
            y: 1.0,
            width: 0.0,
            height: 1.0,
        };
        assert!(crop_frame_to_region(&raw, frame_w, frame_h, empty, (4.0, 2.0)).is_none());
        // A region entirely left of the frame has no pixels to return.
        let off_screen = SampleRect {
            x: -5.0,
            y: 1.0,
            width: 2.0,
            height: 1.0,
        };
        assert!(crop_frame_to_region(&raw, frame_w, frame_h, off_screen, (4.0, 2.0)).is_none());
        // A short buffer must not be read past its end.
        assert!(crop_frame_to_region(&raw[..8], frame_w, frame_h, rect, (4.0, 2.0)).is_none());
        // NaN coordinates come from a zero-size viewport on the webview side.
        let nan = SampleRect {
            x: f64::NAN,
            y: 1.0,
            width: 2.0,
            height: 1.0,
        };
        assert!(crop_frame_to_region(&raw, frame_w, frame_h, nan, (4.0, 2.0)).is_none());
    }

    fn region_request(
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        viewport_width: f64,
        viewport_height: f64,
    ) -> SampleRegionRequest {
        SampleRegionRequest {
            x,
            y,
            width,
            height,
            viewport_width,
            viewport_height,
            allow_hide: false,
        }
    }

    #[cfg(windows)]
    #[test]
    fn region_maps_css_pixels_onto_the_monitor_pixels() {
        // 100% scale: the CSS box and the BitBlt rect agree.
        assert_eq!(
            capture_rect_for_region(
                (0, 0, 1920, 1080),
                region_request(100.0, 100.0, 200.0, 100.0, 1920.0, 1080.0)
            ),
            Some((100, 100, 200, 100))
        );
        // 150% DPI: the window is 2880x1620 physical for a 1920x1080 CSS viewport.
        assert_eq!(
            capture_rect_for_region(
                (0, 0, 2880, 1620),
                region_request(100.0, 100.0, 200.0, 100.0, 1920.0, 1080.0)
            ),
            Some((150, 150, 300, 150))
        );
        // A monitor left of the primary one keeps its negative origin.
        assert_eq!(
            capture_rect_for_region(
                (-1920, 0, 1920, 1080),
                region_request(10.0, 10.0, 100.0, 50.0, 1920.0, 1080.0)
            ),
            Some((-1910, 10, 100, 50))
        );
    }

    #[cfg(windows)]
    #[test]
    fn region_rect_is_clamped_inside_the_overlay() {
        // BitBlt outside the monitor returns garbage, so the rect must never leave it.
        assert_eq!(
            capture_rect_for_region(
                (0, 0, 1920, 1080),
                region_request(-100.0, -100.0, 5000.0, 5000.0, 1920.0, 1080.0)
            ),
            Some((0, 0, 1920, 1080))
        );
        assert_eq!(
            capture_rect_for_region(
                (0, 0, 1920, 1080),
                region_request(1900.0, 1070.0, 100.0, 100.0, 1920.0, 1080.0)
            ),
            Some((1900, 1070, 20, 10))
        );
        // Fractional CSS pixels round outward to cover everything the shape touches.
        assert_eq!(
            capture_rect_for_region(
                (0, 0, 1920, 1080),
                region_request(0.5, 0.5, 1.0, 1.0, 1280.0, 720.0)
            ),
            Some((0, 0, 3, 3))
        );
    }

    #[cfg(windows)]
    #[test]
    fn region_rejects_empty_or_non_finite_requests() {
        let overlay = (0, 0, 1920, 1080);
        // Zero area paints nothing.
        assert_eq!(
            capture_rect_for_region(
                overlay,
                region_request(10.0, 10.0, 0.0, 10.0, 1920.0, 1080.0)
            ),
            None
        );
        // A zero-sized viewport has no scale to map CSS pixels with.
        assert_eq!(
            capture_rect_for_region(overlay, region_request(10.0, 10.0, 10.0, 10.0, 0.0, 1080.0)),
            None
        );
        // f64::max / min ignore NaN; without this guard the read spans a whole axis.
        assert_eq!(
            capture_rect_for_region(
                overlay,
                region_request(f64::NAN, 10.0, 10.0, 10.0, 1920.0, 1080.0)
            ),
            None
        );
        assert_eq!(
            capture_rect_for_region(
                overlay,
                region_request(10.0, 10.0, 10.0, f64::INFINITY, 1920.0, 1080.0)
            ),
            None
        );
        // A degenerate overlay cannot be sampled at all.
        assert_eq!(
            capture_rect_for_region(
                (0, 0, 0, 0),
                region_request(10.0, 10.0, 10.0, 10.0, 1920.0, 1080.0)
            ),
            None
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn region_read_uses_the_whole_overlay_off_windows() {
        // macOS always returns the whole monitor image for any rect and crops afterwards.
        let overlay = (10, 20, 800, 600);
        assert_eq!(
            capture_rect_for_region(overlay, region_request(1.0, 2.0, 30.0, 40.0, 800.0, 600.0)),
            Some(overlay)
        );
    }

    #[test]
    fn frame_header_carries_dimensions_before_the_pixels() {
        let pixels = [1u8, 2, 3, 4, 5, 6, 7, 8];
        let frame = encode_frame(2, 1, &pixels);
        assert_eq!(frame.len(), FRAME_HEADER_LEN + pixels.len());
        assert_eq!(u32::from_le_bytes(frame[0..4].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(frame[4..8].try_into().unwrap()), 1);
        assert_eq!(&frame[FRAME_HEADER_LEN..], &pixels);
    }

    #[test]
    fn frame_dimensions_accept_a_body_that_matches_the_headers() {
        assert_eq!(frame_dimensions(Some("2"), Some("3"), 24), Some((2, 3)));
        assert_eq!(
            frame_dimensions(Some(" 3840 "), Some("2160"), 3840 * 2160 * 4),
            Some((3840, 2160))
        );
    }

    #[test]
    fn frame_dimensions_reject_missing_garbage_zero_mismatched_and_overflowing_sizes() {
        assert_eq!(frame_dimensions(None, Some("2"), 16), None);
        assert_eq!(frame_dimensions(Some("2"), None, 16), None);
        assert_eq!(frame_dimensions(Some("two"), Some("2"), 16), None);
        assert_eq!(frame_dimensions(Some("-2"), Some("2"), 16), None);
        assert_eq!(frame_dimensions(Some("0"), Some("2"), 0), None);
        assert_eq!(frame_dimensions(Some("2"), Some("2"), 15), None);
        // u32::MAX x u32::MAX x 4 must not overflow into a "valid" size.
        let max = u32::MAX.to_string();
        assert_eq!(frame_dimensions(Some(&max), Some(&max), 4), None);
    }

    #[test]
    fn restore_mode_round_trips_every_overlay_mode() {
        for mode in [
            OverlayMode::Hidden,
            OverlayMode::Drawing,
            OverlayMode::Penetration,
            OverlayMode::Preserved,
        ] {
            assert_eq!(parse_restore_mode(mode.as_str()), Some(mode));
        }
    }

    #[test]
    fn only_on_screen_modes_bring_the_toolbar_back() {
        assert!(toolbar_returns_after_zoom(OverlayMode::Drawing));
        assert!(toolbar_returns_after_zoom(OverlayMode::Penetration));
        assert!(!toolbar_returns_after_zoom(OverlayMode::Hidden));
        assert!(!toolbar_returns_after_zoom(OverlayMode::Preserved));
    }

    #[test]
    fn unknown_restore_mode_is_rejected() {
        assert_eq!(parse_restore_mode(""), None);
        assert_eq!(parse_restore_mode("whiteboard"), None);
        assert_eq!(parse_restore_mode("Hidden"), None);
    }

    #[test]
    fn capture_busy_guard_releases_the_slot() {
        assert!(CAPTURE_BUSY
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok());
        {
            let _guard = CaptureBusyGuard;
        }
        assert!(!CAPTURE_BUSY.load(Ordering::Acquire));
        // A second read can take the slot again after the guard dropped.
        assert!(CAPTURE_BUSY
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_ok());
        CAPTURE_BUSY.store(false, Ordering::Release);
    }
}
