use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use image::{imageops, ImageEncoder, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::clipboard;
use crate::overlay::OverlayMode;

pub(crate) const OVERLAY_LABEL: &str = "overlay";
const MIN_SELECTION_PX: u32 = 2;
/// A shortcut has no tray menu to dismiss; a tray click needs a little longer
/// for the menu fade. Both sleeps run on the background capture thread.
const SHORTCUT_SETTLE_MS: u64 = 32;
const TRAY_SETTLE_MS: u64 = 120;
/// Windows 10 before 2004 cannot exclude a window from BitBlt, so the overlay
/// is hidden instead. Give the compositor a frame (plus `DwmFlush`) to drop it
/// before reading the desktop.
const HIDE_SETTLE_MS: u64 = 48;
/// FE PNG export + IPC can exceed a couple frames on large canvases. Wall-clock
/// cost is overlapped with BitBlt (`desktop_join`), so this can stay generous
/// without blocking the freeze (and therefore Alt+D) longer than needed.
const INK_WAIT_MS: u64 = 450;
/// Extra window after BitBlt joins in case submit lands just after the first wait.
const INK_GRACE_MS: u64 = 150;
/// Magnified static-zoom frames transfer a full-monitor raw RGBA buffer (20-33MB on
/// 2.8K/4K displays) after GPU readback; allow enough time so Alt+S never times out
/// and replaces the magnified view with the unzoomed desktop.
const ZOOM_FRAME_WAIT_MS: u64 = 3000;
const CAPTURE_WAIT_TIMEOUT: Duration = Duration::from_secs(10);

pub(crate) type MonitorRect = (i32, i32, u32, u32);

/// Filled by a background thread so the overlay can appear before the full
/// monitor bitmap is ready.
struct CaptureResult {
    /// Shared so we can publish for Alt+D immediately and still encode the
    /// freeze preview without waiting on another full-frame copy.
    image: Arc<RgbaImage>,
    /// Temporary PNG shown by the overlay for the frozen screen preview.
    preview_path: Option<String>,
}

struct CaptureImage {
    data: Mutex<Option<Result<CaptureResult, String>>>,
    ready: Condvar,
    pin_in_flight: AtomicBool,
}

struct PinClaim<'a> {
    flag: &'a AtomicBool,
    presented: bool,
}

impl Drop for PinClaim<'_> {
    fn drop(&mut self) {
        if !self.presented {
            self.flag.store(false, Ordering::Release);
        }
    }
}

impl CaptureImage {
    fn new() -> Self {
        Self {
            data: Mutex::new(None),
            ready: Condvar::new(),
            pin_in_flight: AtomicBool::new(false),
        }
    }

    fn claim_pin(&self) -> Option<PinClaim<'_>> {
        self.pin_in_flight
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .ok()
            .map(|_| PinClaim {
                flag: &self.pin_in_flight,
                presented: false,
            })
    }

    fn publish(&self, result: Result<CaptureResult, String>) {
        if let Ok(mut guard) = self.data.lock() {
            *guard = Some(result);
            self.ready.notify_all();
        }
    }

    fn preview_path(&self) -> Option<String> {
        let guard = self.data.lock().ok()?;
        let result = guard.as_ref()?.as_ref().ok()?;
        result.preview_path.clone()
    }

    fn set_preview_path(&self, path: String) {
        if let Ok(mut guard) = self.data.lock() {
            if let Some(Ok(result)) = guard.as_mut() {
                result.preview_path = Some(path);
            }
        }
    }

    fn wait(&self) -> Result<MutexGuard<'_, Option<Result<CaptureResult, String>>>, String> {
        let mut guard = self
            .data
            .lock()
            .map_err(|_| "Screen capture lock poisoned".to_string())?;
        let deadline = Instant::now() + CAPTURE_WAIT_TIMEOUT;
        while guard.is_none() {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err("Screen capture timed out".into());
            }
            let (next, timeout) = self
                .ready
                .wait_timeout(guard, remaining)
                .map_err(|_| "Screen capture lock poisoned".to_string())?;
            guard = next;
            if timeout.timed_out() && guard.is_none() {
                return Err("Screen capture timed out".into());
            }
        }
        Ok(guard)
    }
}

struct CaptureSession {
    generation: u64,
    resume_overlay: Option<ResumeOverlay>,
    image: Arc<CaptureImage>,
    /// Physical top-left of the overlay window (Tauri `outer_position`).
    window_origin: (i32, i32),
    window_scale: f64,
    /// Settings stays on screen during a capture so it can itself be captured;
    /// only remember whether it owned focus to hand focus back afterwards.
    settings_was_focused: bool,
    toolbar_was_visible: bool,
    /// Resting selection (monitor work area, in overlay CSS pixels).
    default_selection: SelectionRect,
    /// Top-level windows that were on screen when the freeze began, front to
    /// back, in overlay CSS pixels. Hit tests must use this snapshot: the crop
    /// always comes from the frozen bitmap, so a window that moves or closes
    /// afterwards must not change which region gets copied.
    window_bounds: Vec<SelectionRect>,
    /// Keyboard owner before the overlay took focus (click-through captures).
    focus_target: Option<FocusTarget>,
    /// Freeze includes composited drawing ink — keep FE holdDrawing until preview paints.
    bake_ink: bool,
}

/// App/window to hand keyboard focus back to when a click-through capture ends.
#[derive(Debug, Clone, Copy)]
enum FocusTarget {
    #[cfg(target_os = "windows")]
    Window(isize),
    #[cfg(target_os = "macos")]
    App(i32),
}

/// Drawing pixels submitted by the overlay for the current capture generation.
struct PendingInk {
    generation: u64,
    /// `None` means the frontend reported "no pixels" (empty canvas).
    layer: Option<InkLayer>,
}

/// Result of waiting for the drawing overlay to submit its ink or zoom frame.
#[derive(Debug)]
enum InkWaitOutcome {
    Layer(InkLayer),
    /// Frontend explicitly reported an empty drawing canvas.
    Empty,
    /// Deadline elapsed or the capture session ended / was replaced.
    TimedOut,
}

/// Cropped (or full) ink layer placed at a physical-pixel offset on the desktop.
#[derive(Debug)]
struct InkLayer {
    image: RgbaImage,
    offset_x: u32,
    offset_y: u32,
    /// Fully opaque full-frame layer (static zoom): it replaces the desktop outright.
    opaque: bool,
}

/// Session state is shared with the overlay-window event handlers.
#[derive(Clone, Default)]
pub struct CaptureState {
    inner: Arc<Mutex<Option<CaptureSession>>>,
    output: Arc<Mutex<OutputState>>,
    active: Arc<AtomicBool>,
    generation: Arc<AtomicU64>,
    // Cache on the UI thread so timeout recovery never needs to dispatch hwnd().
    #[cfg(windows)]
    overlay_hwnd: Arc<std::sync::atomic::AtomicIsize>,
    /// Set once the capture UI is shown and focused.
    overlay_ready: Arc<AtomicBool>,
    /// Showing the native window wakes its webview; it does not mean Vue
    /// received capture-started. Only the frontend can acknowledge that.
    ui_ack_generation: Arc<AtomicU64>,
    /// Generation for which a warm pin webview was already scheduled. Stops the
    /// UI watchdog from spawning multiple WebView2 instances per Alt+S.
    prewarm_generation: Arc<AtomicU64>,
    /// Frontend-exported drawing layer to composite onto the desktop freeze.
    /// BitBlt/xcap cannot reliably capture WebView2 ink, so we bake it in software.
    ink_overlay: Arc<(Mutex<Option<PendingInk>>, Condvar)>,
}

impl CaptureState {
    fn set(&self, session: CaptureSession) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some(session);
        }
    }

    fn clear(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = None;
        }
    }

    fn with<R>(&self, f: impl FnOnce(&CaptureSession) -> R) -> Option<R> {
        self.inner.lock().ok()?.as_ref().map(f)
    }

    /// A zoom frame replaces the whole desktop view, so the frozen window rectangles no
    /// longer line up with what the user sees. Drop them before the capture UI can use
    /// hover-select and outline a window at the wrong place in the magnified image.
    fn clear_window_bounds(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(session) = guard.as_mut() {
                session.window_bounds.clear();
            }
        }
    }

    fn take_for_finish(&self, generation: u64) -> Option<CaptureSession> {
        let mut slot = self.inner.lock().ok()?;
        if slot.as_ref()?.generation != generation {
            return None;
        }
        slot.take()
    }

    fn snapshot(&self) -> Option<(Arc<CaptureImage>, (i32, i32), f64)> {
        self.with(|session| {
            (
                session.image.clone(),
                session.window_origin,
                session.window_scale,
            )
        })
    }

    fn set_active(&self, active: bool) {
        self.active.store(active, Ordering::SeqCst);
    }

    pub fn is_active(&self) -> bool {
        self.active.load(Ordering::SeqCst)
    }

    fn next_generation(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn generation(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    fn set_overlay_ready(&self, ready: bool) {
        self.overlay_ready.store(ready, Ordering::SeqCst);
    }

    /// Returns true the first time prewarm is requested for `generation`.
    fn claim_prewarm(&self, generation: u64) -> bool {
        loop {
            let current = self.prewarm_generation.load(Ordering::SeqCst);
            if current == generation {
                return false;
            }
            if self
                .prewarm_generation
                .compare_exchange(current, generation, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                return true;
            }
        }
    }

    pub(crate) fn matches_generation(&self, generation: u64) -> bool {
        self.is_active() && self.generation() == generation
    }

    pub(crate) fn can_prewarm(&self, generation: u64) -> bool {
        self.matches_generation(generation)
            && self.with(|session| {
                session.generation == generation
                    && !session.image.pin_in_flight.load(Ordering::Acquire)
            }) == Some(true)
    }

    fn clear_ink_overlay(&self) {
        if let Ok(mut slot) = self.ink_overlay.0.lock() {
            *slot = None;
        }
        self.ink_overlay.1.notify_all();
    }

    fn submit_ink_overlay(&self, generation: u64, layer: Option<InkLayer>) {
        if let Ok(mut slot) = self.ink_overlay.0.lock() {
            *slot = Some(PendingInk { generation, layer });
        }
        self.ink_overlay.1.notify_all();
    }

    /// Wait until the drawing overlay submits ink for `generation`, or timeout.
    fn wait_ink_overlay(&self, generation: u64, timeout: Duration) -> InkWaitOutcome {
        let Ok(mut slot) = self.ink_overlay.0.lock() else {
            return InkWaitOutcome::TimedOut;
        };
        let deadline = Instant::now() + timeout;
        loop {
            match slot.as_ref() {
                Some(pending) if pending.generation == generation => {
                    return match slot.take().and_then(|p| p.layer) {
                        Some(layer) => InkWaitOutcome::Layer(layer),
                        None => InkWaitOutcome::Empty,
                    };
                }
                Some(pending) if pending.generation > generation => {
                    return InkWaitOutcome::TimedOut;
                }
                _ => {}
            }
            if !self.matches_generation(generation) {
                return InkWaitOutcome::TimedOut;
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return InkWaitOutcome::TimedOut;
            }
            match self.ink_overlay.1.wait_timeout(slot, remaining) {
                Ok((guard, wait)) => {
                    slot = guard;
                    if wait.timed_out() {
                        break;
                    }
                }
                Err(_) => return InkWaitOutcome::TimedOut,
            }
        }
        match slot.as_ref() {
            Some(pending) if pending.generation == generation => {
                match slot.take().and_then(|p| p.layer) {
                    Some(layer) => InkWaitOutcome::Layer(layer),
                    None => InkWaitOutcome::Empty,
                }
            }
            _ => InkWaitOutcome::TimedOut,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStartedPayload {
    pub generation: u64,
    /// When true the freeze includes composited drawing ink; the frontend should
    /// keep the drawing surface visible until the freeze preview has painted.
    pub bake_ink: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CapturePreviewPayload {
    path: String,
    generation: u64,
}

/// True while MarkerOn's overlay is acting as the capture surface.
pub fn is_capture_active(app: &AppHandle) -> bool {
    app.try_state::<CaptureState>()
        .is_some_and(|state| state.is_active())
}

/// Generation of the active capture session, if any.
pub fn active_generation(app: &AppHandle) -> Option<u64> {
    let state = app.try_state::<CaptureState>()?;
    state.is_active().then(|| state.generation())
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct SelectionRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl SelectionRect {
    fn normalized(self) -> Self {
        let left = self.x.min(self.x + self.width);
        let top = self.y.min(self.y + self.height);
        Self {
            x: left,
            y: top,
            width: self.width.abs(),
            height: self.height.abs(),
        }
    }
}

/// Capture the monitor under the cursor and show the selection overlay.
///
/// The overlay appears immediately; the full bitmap is captured on a background
/// thread so the shortcut does not wait for GDI/JPEG/IPC work.
pub fn start_capture(app: &AppHandle) -> Result<(), String> {
    start_capture_with_settle(app, SHORTCUT_SETTLE_MS)
}

/// Tray clicks need a little extra time for the menu fade before the background
/// capture reads the desktop.
pub fn start_capture_from_tray(app: &AppHandle) -> Result<(), String> {
    start_capture_with_settle(app, TRAY_SETTLE_MS)
}

fn start_capture_with_settle(app: &AppHandle, settle_ms: u64) -> Result<(), String> {
    let result = start_capture_inner(app, settle_ms);
    if let Err(err) = &result {
        tracing::warn!("screenshot failed: {err}");
        let state = app.state::<crate::config::AppState>();
        crate::diagnostics::log_backend_event(
            &state,
            "capture",
            "screenshot failed",
            Some(serde_json::json!({ "error": err })),
            "error",
        );
        let s = crate::i18n::strings();
        // Non-blocking: this runs on the main thread (global shortcut handler), and
        // a modal loop there would freeze the tray and delay app.exit on quit.
        app.dialog()
            .message(err)
            .title(s.capture_failed)
            .show(|_| {});
    }
    result
}

/// Monitor work area under the cursor, in physical pixels.
fn cursor_work_area(app: &AppHandle) -> Option<(i32, i32, u32, u32)> {
    let (monitor, _) = crate::monitor::cursor_monitor(app)?;
    let area = monitor.work_area();
    Some((
        area.position.x,
        area.position.y,
        area.size.width,
        area.size.height,
    ))
}

/// Convert the monitor work area (physical) into the overlay's CSS selection.
///
/// The overlay still covers the whole monitor; only the resting selection
/// excludes the taskbar/Dock so the default capture does not include it.
fn work_area_selection(
    origin: (i32, i32),
    scale: f64,
    full: (f64, f64),
    work: Option<(i32, i32, u32, u32)>,
) -> SelectionRect {
    let scale = scale.max(1.0);
    let (full_width, full_height) = full;
    let full_rect = SelectionRect {
        x: 0.0,
        y: 0.0,
        width: full_width,
        height: full_height,
    };
    let Some((wx, wy, ww, wh)) = work else {
        return full_rect;
    };
    let x = ((wx - origin.0) as f64 / scale).clamp(0.0, full_width);
    let y = ((wy - origin.1) as f64 / scale).clamp(0.0, full_height);
    let width = (ww as f64 / scale).min(full_width - x);
    let height = (wh as f64 / scale).min(full_height - y);
    if width < 1.0 || height < 1.0 {
        return full_rect;
    }
    SelectionRect {
        x,
        y,
        width,
        height,
    }
}

/// Overlay CSS size for a monitor rect.
///
/// Windows monitor rects are physical pixels (divide by `scale_factor`). macOS
/// xcap rects are already logical points — the same units `LogicalSize` uses —
/// so dividing again shrinks the default selection on Retina.
fn overlay_css_size(rect: MonitorRect, window_scale: f64) -> (f64, f64) {
    #[cfg(target_os = "macos")]
    {
        let _ = window_scale;
        (rect.2 as f64, rect.3 as f64)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let scale = window_scale.max(1.0);
        (rect.2 as f64 / scale, rect.3 as f64 / scale)
    }
}

/// Snapshot top-level window bounds in overlay CSS pixels.
///
/// Taken when the freeze begins so hover/click hit testing matches the frozen
/// bitmap even if a window moves or closes while the user is selecting.
fn frozen_window_bounds(origin: (i32, i32), scale: f64) -> Vec<SelectionRect> {
    let scale = scale.max(1.0);
    #[cfg(target_os = "windows")]
    {
        crate::win32::window_rects_topmost_first(std::process::id())
            .into_iter()
            .map(|(x, y, width, height)| SelectionRect {
                x: (x - origin.0) as f64 / scale,
                y: (y - origin.1) as f64 / scale,
                width: width as f64 / scale,
                height: height as f64 / scale,
            })
            .collect()
    }
    #[cfg(target_os = "macos")]
    {
        let origin_x = origin.0 as f64 / scale;
        let origin_y = origin.1 as f64 / scale;
        crate::macos::window_rects_topmost_first(std::process::id() as i32)
            .into_iter()
            .map(|(x, y, width, height)| SelectionRect {
                x: x - origin_x,
                y: y - origin_y,
                width,
                height,
            })
            .collect()
    }
}

fn capture_focus_target() -> Option<FocusTarget> {
    #[cfg(target_os = "windows")]
    {
        crate::win32::foreground_window_excluding_own_process().map(FocusTarget::Window)
    }
    #[cfg(target_os = "macos")]
    {
        crate::macos::frontmost_app_pid().map(FocusTarget::App)
    }
}

/// Native drawing window state borrowed until the capture ends.
struct ResumeOverlay {
    mode: OverlayMode,
    bounds: Option<OverlayBounds>,
}

/// Bounds use the platform's natural coordinate space so moving a mixed-DPI
/// window back does not round through the wrong scale factor.
enum OverlayBounds {
    // Constructed on non-macOS only; macOS always resumes in logical points.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Physical(tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>),
    #[cfg(target_os = "macos")]
    Logical(tauri::LogicalPosition<f64>, tauri::LogicalSize<f64>),
}

/// Withhold the overlay from screen capture and report whether that worked.
///
/// On Windows builds before 2004 the exclusion API degrades to a black box, so
/// `win32` refuses it and this returns false — the caller must hide the window
/// around the BitBlt instead. macOS always reports true (sharingType).
pub(crate) fn set_overlay_excluded_from_capture(
    overlay: &tauri::WebviewWindow,
    exclude: bool,
) -> bool {
    #[cfg(target_os = "windows")]
    {
        overlay.hwnd().ok().is_some_and(|hwnd| {
            crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, exclude)
        })
    }
    #[cfg(target_os = "macos")]
    {
        if exclude {
            crate::macos::exclude_window_ns_from_capture(overlay);
        } else {
            crate::macos::include_window_ns_in_capture(overlay);
        }
        true
    }
}

/// Withhold the overlay from the next desktop read when that is safe.
///
/// Returns false when the overlay must be hidden instead: pre-2004 Windows 10
/// turns the affinity into `WDA_MONITOR` (a black box), and Windows 10 up to
/// 22H2 can still return the excluded area as a black rectangle to GDI BitBlt
/// even when the API reports success (#103). Windows 11 removes it cleanly.
pub(crate) fn exclude_overlay_from_capture(overlay: &tauri::WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    if !crate::win32::gdi_capture_honors_exclusion() {
        return false;
    }
    set_overlay_excluded_from_capture(overlay, true)
}

fn start_capture_inner(app: &AppHandle, settle_ms: u64) -> Result<(), String> {
    let state = app.state::<CaptureState>();

    // The hotkey callback runs to completion before the next press is delivered,
    // so a second screenshot shortcut (or tray click) sees the session the first
    // press opened and dismisses it, the same as Esc.
    if state.is_active() {
        cancel_capture(app, &state);
        return Ok(());
    }
    // Gather the rollback snapshot before changing visibility or hit-testing.
    let rect = cursor_monitor_rect()?;
    let overlay = app
        .get_webview_window(OVERLAY_LABEL)
        .ok_or_else(|| "Overlay window is missing".to_string())?;
    let mode = crate::overlay::current_mode(&app.state::<crate::config::AppState>());
    let include_ink = mode != OverlayMode::Hidden;
    let expect_zoom_frame = include_ink && crate::zoom::zoom_view_up();
    #[cfg(target_os = "macos")]
    let resume_bounds_scale = overlay.scale_factor().unwrap_or(1.0).max(1.0);
    let resume_overlay = if include_ink {
        let position = overlay.outer_position().map_err(|e| e.to_string())?;
        let size = overlay.inner_size().map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        let bounds = OverlayBounds::Logical(
            position.to_logical(resume_bounds_scale),
            size.to_logical(resume_bounds_scale),
        );
        #[cfg(not(target_os = "macos"))]
        let bounds = OverlayBounds::Physical(position, size);
        Some(ResumeOverlay {
            mode,
            bounds: Some(bounds),
        })
    } else {
        None
    };
    // Remember the keyboard owner before the capture overlay takes focus. Only
    // relevant when we will return to click-through (penetration / preserved)
    // or fully hide; drawing mode already owned focus.
    let focus_target = capture_focus_target();
    state.clear();

    // Bump before suppress so pin hide/restore is keyed to this session and a
    // late restore from the previous generation cannot steal the list.
    let generation = state.next_generation();
    #[cfg(windows)]
    state.overlay_hwnd.store(
        overlay.hwnd().map_or(0, |handle| handle.0 as isize),
        Ordering::SeqCst,
    );
    state.set_overlay_ready(false);
    // Mark active before chrome teardown so Alt+D routes to the capture UI
    // instead of pin-from-clipboard during the startup gap.
    state.set_active(true);

    // Keep existing pins visible above the freeze and temporarily capturable so
    // Alt+S includes them, but click-through so they do not steal selection.
    crate::pin::suppress_pins_for_capture(app, generation);

    // Sample chrome state before hiding the toolbar / raising the overlay. The
    // settings window is deliberately left on screen: it is a normal app window
    // the user may want to capture, and hiding it made "open Settings, press
    // Alt+S" look like the window had vanished. Only the toolbar is transient
    // annotation chrome.
    let settings_was_focused = app
        .get_webview_window("settings")
        .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
    let toolbar_was_visible = app
        .get_webview_window("toolbar")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);

    // When ink is on screen, keep the drawing overlay visually painted (no flash)
    // but exclude it from BitBlt/xcap — WebView2 ink is composited from a PNG the
    // frontend exports. Without ink, tuck the overlay away like a clean desktop
    // capture.
    state.clear_ink_overlay();
    if !include_ink {
        if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
            let _ = overlay.set_ignore_cursor_events(true);
            let _ = overlay.hide();
        }
        let app_state = app.state::<crate::config::AppState>();
        crate::deactivate_drawing(app, &app_state);
    } else if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        // Block further drawing input while we freeze, but keep the ink painted
        // so the user does not see a blank gap before the freeze preview lands.
        let _ = overlay.set_ignore_cursor_events(true);
        let _ = overlay.show();
        // Tauri listen can drop after Vite HMR; also poke the DOM so ink export
        // still runs and Alt+D does not pin a bare desktop buffer.
        let _ = overlay.eval("window.dispatchEvent(new CustomEvent('marketon-capture-prepare'))");
        let _ = app.emit_to(OVERLAY_LABEL, "capture-prepare", ());
    }

    // Settings is left visible (see the comment where its state is sampled above);
    // only the floating annotation toolbar is chrome that must stay out of the freeze.
    if toolbar_was_visible {
        crate::set_toolbar_window_visible(app, false);
    }
    let geometry = (|| {
        apply_overlay_rect(&overlay, rect)?;
        crate::overlay::reassert_overlay_transparency(app);
        let scale = overlay
            .scale_factor()
            .map_err(|e| format!("Failed to read overlay scale: {e}"))?;
        let origin = overlay
            .outer_position()
            .map_err(|e| format!("Failed to read overlay position: {e}"))?;
        Ok((scale, origin))
    })();
    let (window_scale, origin) = match geometry {
        Ok(geometry) => geometry,
        Err(err) => {
            restore_capture_ui(
                app,
                generation,
                resume_overlay.as_ref(),
                focus_target,
                settings_was_focused,
                toolbar_was_visible,
            );
            return Err(err);
        }
    };
    // Re-sizing the topmost overlay to the monitor can make Explorer raise its
    // taskbar for a frame. Re-assert topmost before the selection UI is revealed.
    #[cfg(windows)]
    if let Ok(hwnd) = overlay.hwnd() {
        crate::win32::raise_window_topmost_no_activate(hwnd.0 as isize);
    }

    // Withhold the overlay from GDI/xcap: selection chrome must stay out of
    // the freeze, and drawing ink is baked in via submit_capture_ink instead.
    // Pre-2004 Windows 10 downgrades the exclusion to a black box, and Windows 10
    // 2004-22H2 can still return the excluded area as black to BitBlt (#103), so
    // there the overlay is hidden for the read and the selection UI is revealed
    // only after the desktop bitmap is in hand. Pins stay visible and capturable.
    // Static zoom submits an opaque full frame directly, so never flash-hide it.
    let exclusion_applied = exclude_overlay_from_capture(&overlay);
    let defer_reveal = !expect_zoom_frame && !exclusion_applied;

    let (full_width, full_height) = overlay_css_size(rect, window_scale);
    let default_selection = work_area_selection(
        (origin.x, origin.y),
        window_scale,
        (full_width, full_height),
        cursor_work_area(app),
    );

    let image = Arc::new(CaptureImage::new());
    let mut window_bounds = frozen_window_bounds((origin.x, origin.y), window_scale);
    // The settings window is part of the freeze now, but the snapshot skips this
    // process's windows (overlay/toolbar/pins). Put the focused settings rect back
    // at the front so hover-select snaps to the window the user was working in.
    if settings_was_focused {
        if let Some(settings) = app.get_webview_window("settings") {
            if let (Ok(position), Ok(size)) = (settings.outer_position(), settings.outer_size()) {
                let scale = window_scale.max(1.0);
                window_bounds.insert(
                    0,
                    SelectionRect {
                        x: (position.x - origin.x) as f64 / scale,
                        y: (position.y - origin.y) as f64 / scale,
                        width: size.width as f64 / scale,
                        height: size.height as f64 / scale,
                    },
                );
            }
        }
    }
    state.set(CaptureSession {
        generation,
        resume_overlay,
        image: image.clone(),
        window_origin: (origin.x, origin.y),
        window_scale,
        settings_was_focused,
        toolbar_was_visible,
        default_selection,
        window_bounds,
        focus_target,
        bake_ink: include_ink,
    });

    if defer_reveal {
        // Windows 10 before 2004: the overlay cannot be excluded from BitBlt,
        // so take it off screen while pins stay visible and part of the freeze.
        // The capture thread reads the desktop and then brings the selection UI back.
        let _ = overlay.set_ignore_cursor_events(true);
        let _ = overlay.hide();
    }

    let capture_image = image.clone();
    let app_for_capture = app.clone();
    let overlay_ready = state.overlay_ready.clone();
    let capture_generation = generation;
    let ink_state: CaptureState = (*state).clone();
    let spawn = std::thread::Builder::new()
        .name("markeron-capture".into())
        .spawn(move || {
            // Overlap desktop BitBlt with the FE ink export so bake-ink Alt+S
            // is not "wait for PNG, then capture" end-to-end. Static zoom submits an
            // opaque full frame that replaces the desktop, so skip speculative BitBlt.
            let desktop_join = if include_ink && !defer_reveal && !expect_zoom_frame {
                Some(std::thread::spawn(move || capture_monitor_image(rect)))
            } else {
                None
            };

            // Hide fallback: the overlay was hidden on the UI thread just before
            // this thread started. Read the desktop first, then put the selection
            // UI back while the ink export finishes.
            let early_capture = if defer_reveal {
                std::thread::sleep(Duration::from_millis(settle_ms.max(HIDE_SETTLE_MS)));
                if !capture_session_still_live(&app_for_capture, capture_generation) {
                    return;
                }
                // `hide()` dispatches through the event loop; only read the
                // desktop once Win32 agrees the overlay is off screen.
                let hide_deadline = Instant::now() + Duration::from_millis(400);
                if let Some(overlay) = app_for_capture.get_webview_window(OVERLAY_LABEL) {
                    while overlay.is_visible().unwrap_or(false) && Instant::now() < hide_deadline {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                }
                // Flyouts/tooltips are not ours to hide via display affinity.
                #[cfg(target_os = "windows")]
                crate::win32::hide_shell_popups();
                #[cfg(target_os = "windows")]
                crate::win32::flush_dwm();
                let captured = capture_monitor_image(rect);
                let app_for_reveal = app_for_capture.clone();
                let bake_ink = include_ink;
                let _ = app_for_capture.run_on_main_thread(move || {
                    if !capture_session_still_live(&app_for_reveal, capture_generation) {
                        return;
                    }
                    if let Err(err) = reveal_capture_window(&app_for_reveal, capture_generation) {
                        tracing::warn!(
                            "Deferred capture reveal failed (gen={capture_generation}): {err}"
                        );
                    }
                    dispatch_capture_started(&app_for_reveal, capture_generation, bake_ink);
                    schedule_capture_ui_watchdog(app_for_reveal.clone(), capture_generation);
                });
                Some(captured)
            } else {
                None
            };

            let initial_wait_ms = if expect_zoom_frame {
                ZOOM_FRAME_WAIT_MS
            } else {
                INK_WAIT_MS
            };
            let mut ink_outcome = if include_ink {
                ink_state.wait_ink_overlay(
                    capture_generation,
                    Duration::from_millis(initial_wait_ms),
                )
            } else {
                InkWaitOutcome::Empty
            };

            if expect_zoom_frame {
                if !capture_session_still_live(&app_for_capture, capture_generation) {
                    return;
                }
                match ink_outcome {
                    InkWaitOutcome::Layer(layer) if layer.opaque => {
                        let image = fit_opaque_frame(layer.image, (rect.2, rect.3));
                        publish_capture_frame(
                            &app_for_capture,
                            &capture_image,
                            capture_generation,
                            image,
                        );
                        return;
                    }
                    InkWaitOutcome::TimedOut => {
                        // Never fall back to the unzoomed desktop while static zoom
                        // is active: publishing it replaces the magnified preview with
                        // a 1x desktop and exports the wrong image.
                        tracing::warn!(
                            "zoom capture gen={capture_generation} timed out waiting for magnified frame"
                        );
                        capture_image.publish(Err("Zoom capture timed out".into()));
                        let app_for_cancel = app_for_capture.clone();
                        let _ = app_for_capture.run_on_main_thread(move || {
                            finish_capture(&app_for_cancel, capture_generation, true);
                        });
                        return;
                    }
                    InkWaitOutcome::Empty | InkWaitOutcome::Layer(_) => {
                        // Rare race: zoom exited on the frontend just before
                        // `zoom_release_pins` landed, so it submitted regular ink.
                        // Fall through to the normal desktop + ink capture path.
                    }
                }
            }

            if defer_reveal {
                // `show_capture_window` acks only after Vue mounted the capture
                // UI and armed its buffer/preview listeners. Publishing before
                // that would drop the events during the mount.
                let deadline = Instant::now() + Duration::from_millis(1000);
                while ink_state.ui_ack_generation.load(Ordering::SeqCst) < capture_generation
                    && capture_session_still_live(&app_for_capture, capture_generation)
                    && Instant::now() < deadline
                {
                    std::thread::sleep(Duration::from_millis(5));
                }
            }

            if !defer_reveal {
                if !include_ink {
                    if settle_ms > 0 {
                        std::thread::sleep(Duration::from_millis(settle_ms));
                    }
                    // Freeze only after the capture UI is on screen and focused. Taking
                    // focus dismisses open shell popups (tray menu / overflow flyout),
                    // which would otherwise be captured as extra UI in the screenshot.
                    let deadline = Instant::now() + Duration::from_millis(1200);
                    while !overlay_ready.load(Ordering::SeqCst) && Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    // Give the shell a moment to finish its close animation.
                    std::thread::sleep(Duration::from_millis(40));
                } else if settle_ms > 0 {
                    // Toolbar already hidden on the UI thread; only a short settle if
                    // the ink export finished faster than compositor teardown.
                    std::thread::sleep(Duration::from_millis(settle_ms.min(24)));
                }
            }

            // A newer Alt+S replaced this session while we waited.
            if !capture_session_still_live(&app_for_capture, capture_generation) {
                return;
            }
            if !defer_reveal {
                // The tray flyout and tooltips ignore focus changes; hide them so
                // they are not part of the frozen screenshot.
                #[cfg(target_os = "windows")]
                crate::win32::hide_shell_popups();
            }

            let captured = if let Some(captured) = early_capture {
                captured
            } else if let Some(join) = desktop_join {
                match join.join() {
                    Ok(result) => result,
                    Err(_) => Err("Desktop capture thread panicked".into()),
                }
            } else {
                capture_monitor_image(rect)
            };

            // Late FE submit often lands during BitBlt; give it one more chance
            // before publishing a pin/copy buffer without ink. Skip the grace wait
            // when the frontend already confirmed an empty canvas.
            if include_ink && matches!(ink_outcome, InkWaitOutcome::TimedOut) {
                ink_outcome = ink_state.wait_ink_overlay(
                    capture_generation,
                    Duration::from_millis(INK_GRACE_MS),
                );
            }
            if include_ink && matches!(ink_outcome, InkWaitOutcome::TimedOut) {
                tracing::warn!(
                    "bake-ink capture gen={capture_generation} published without drawing pixels"
                );
            }
            let ink = match ink_outcome {
                InkWaitOutcome::Layer(layer) => Some(layer),
                InkWaitOutcome::Empty | InkWaitOutcome::TimedOut => None,
            };

            match captured {
                Ok(mut image) => {
                    if is_uniformly_black(&image) {
                        if defer_reveal {
                            // The overlay was hidden for this read, so a black
                            // frame means the environment's GDI capture path is
                            // failing (HDR / hardware overlay / remote session).
                            tracing::warn!(
                                "capture gen={capture_generation} is uniformly black even with the overlay hidden"
                            );
                        } else {
                            // Display affinity was supposedly applied, yet the whole
                            // frame is black: the capture path ignored the exclusion
                            // (HDR / hardware overlay / driver). Keep the frame but
                            // leave a trail for diagnostics.
                            tracing::warn!(
                                "capture gen={capture_generation} returned a uniformly black frame"
                            );
                        }
                    }
                    if !capture_session_still_live(&app_for_capture, capture_generation) {
                        return;
                    }
                    if let Some(ink) = ink {
                        image = bake_ink_layer(image, ink);
                    }
                    if !capture_session_still_live(&app_for_capture, capture_generation) {
                        return;
                    }
                    publish_capture_frame(
                        &app_for_capture,
                        &capture_image,
                        capture_generation,
                        image,
                    );
                }
                Err(err) => {
                    if capture_session_still_live(&app_for_capture, capture_generation) {
                        capture_image.publish(Err(err));
                    }
                }
            }
        });
    if let Err(err) = spawn {
        finish_capture(app, generation, false);
        return Err(format!("Failed to start capture thread: {err}"));
    }

    // Show selection UI immediately. Bake-ink keeps drawing painted until the
    // freeze preview loads (see App.vue holdDrawingForCapture).
    // Hidden webviews may defer JS until activation. Wake the native window
    // before asking Vue to mount, not after a round trip through that webview.
    // Hide fallbacks are the exception: the capture thread reveals the window
    // once it has read the desktop, so it never appears in the bitmap.
    if !defer_reveal {
        if let Err(err) = reveal_capture_window(app, generation) {
            tracing::warn!("Initial capture window show failed (gen={generation}): {err}");
        }
        dispatch_capture_started(app, generation, include_ink);
        // Vite HMR / a late-loading overlay can drop Tauri `listen` callbacks
        // (`handlerId` errors). Keep redelivering until the frontend acknowledges,
        // even if the native window was already shown successfully.
        schedule_capture_ui_watchdog(app.clone(), generation);
    }
    Ok(())
}

fn capture_session_still_live(app: &AppHandle, generation: u64) -> bool {
    app.try_state::<CaptureState>()
        .is_some_and(|state| state.matches_generation(generation))
}

fn schedule_capture_ui_watchdog(app: AppHandle, generation: u64) {
    std::thread::Builder::new()
        .name("markeron-capture-ui".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_millis(100));
            let Some(state) = app.try_state::<CaptureState>() else {
                return;
            };
            if !state.is_active() || state.generation() != generation {
                return;
            }
            if state.ui_ack_generation.load(Ordering::SeqCst) == generation {
                return;
            }
            let bake_ink = state.with(|session| session.bake_ink).unwrap_or(false);
            tracing::debug!("capture UI has not acknowledged gen={generation}; resending start");
            // Preserve bakeInk so the FE does not drop the drawing hold mid-freeze.
            dispatch_capture_started(&app, generation, bake_ink);
            if !state.overlay_ready.load(Ordering::SeqCst) {
                let _ = reveal_capture_window(&app, generation);
            }

            for delay_ms in [270_u64, 450] {
                std::thread::sleep(Duration::from_millis(delay_ms));
                let Some(state) = app.try_state::<CaptureState>() else {
                    return;
                };
                if !state.is_active() || state.generation() != generation {
                    return;
                }
                if state.ui_ack_generation.load(Ordering::SeqCst) == generation {
                    return;
                }
                let bake_ink = state.with(|session| session.bake_ink).unwrap_or(false);
                dispatch_capture_started(&app, generation, bake_ink);
            }
        })
        .ok();
}

fn dispatch_capture_started(app: &AppHandle, generation: u64, bake_ink: bool) {
    let payload = CaptureStartedPayload {
        generation,
        bake_ink,
    };
    if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        let bake = if bake_ink { "true" } else { "false" };
        let _ = overlay.eval(format!(
            "window.dispatchEvent(new CustomEvent('marketon-capture-started', {{ detail: {{ generation: {generation}, bakeInk: {bake} }} }}))"
        ));
    }
    let _ = app.emit_to(OVERLAY_LABEL, "capture-started", payload);
}

/// Publish the final capture frame for copy/save/pin and write the display PNG.
fn publish_capture_frame(
    app: &AppHandle,
    capture_image: &CaptureImage,
    capture_generation: u64,
    image: RgbaImage,
) {
    // Publish before encoding the CSS preview so Alt+D can crop
    // as soon as ink is baked — preview encoding is display-only.
    let image = Arc::new(image);
    capture_image.publish(Ok(CaptureResult {
        image: image.clone(),
        preview_path: None,
    }));
    if capture_session_still_live(app, capture_generation) {
        if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
            let _ = overlay.eval(format!(
                "window.dispatchEvent(new CustomEvent('marketon-capture-buffer-ready', {{ detail: {{ generation: {capture_generation} }} }}))"
            ));
        }
        let _ = app.emit_to(OVERLAY_LABEL, "capture-buffer-ready", capture_generation);
    }
    if capture_session_still_live(app, capture_generation) {
        match write_preview_png(&image) {
            Ok(path) => {
                if capture_session_still_live(app, capture_generation) {
                    capture_image.set_preview_path(path.clone());
                    let _ = app.emit_to(
                        OVERLAY_LABEL,
                        "capture-preview-ready",
                        CapturePreviewPayload {
                            path,
                            generation: capture_generation,
                        },
                    );
                }
            }
            Err(err) => {
                tracing::warn!("capture preview write failed: {err}");
                let state = app.state::<crate::config::AppState>();
                crate::diagnostics::log_backend_event(
                    &state,
                    "capture",
                    "capture preview write failed",
                    Some(serde_json::json!({ "error": err })),
                    "error",
                );
            }
        }
    }
}

/// Fit an opaque full-frame layer (static zoom) to the monitor's capture dimensions
/// without alpha-blending over the desktop.
fn fit_opaque_frame(image: RgbaImage, target: (u32, u32)) -> RgbaImage {
    if image.dimensions() == target || target.0 == 0 || target.1 == 0 {
        return image;
    }
    imageops::resize(&image, target.0, target.1, imageops::FilterType::Triangle)
}

/// Bake a drawing layer into the desktop freeze frame.
///
/// An opaque full-frame layer (static zoom) covers every desktop pixel, so it simply
/// becomes the frame: blending 8M+ pixels of a 4K frame only to discard the desktop
/// was the slowest step between Alt+S and the freeze preview.
fn bake_ink_layer(mut desktop: RgbaImage, layer: InkLayer) -> RgbaImage {
    if layer.opaque {
        return fit_opaque_frame(layer.image, desktop.dimensions());
    }
    composite_ink_layer_onto_desktop(&mut desktop, &layer);
    desktop
}

/// Alpha-composite a drawing layer onto the desktop freeze frame.
fn composite_ink_layer_onto_desktop(desktop: &mut RgbaImage, layer: &InkLayer) {
    if layer.offset_x == 0
        && layer.offset_y == 0
        && layer.image.dimensions() != desktop.dimensions()
    {
        // Legacy full-frame export at the wrong DPI — scale to the desktop.
        let resized = imageops::resize(
            &layer.image,
            desktop.width(),
            desktop.height(),
            imageops::FilterType::Triangle,
        );
        composite_ink_rect(desktop, &resized, 0, 0);
        return;
    }
    composite_ink_rect(desktop, &layer.image, layer.offset_x, layer.offset_y);
}

/// Composite only the non-transparent ink bounds (strokes are usually sparse).
#[cfg(test)]
fn composite_ink_onto_desktop(desktop: &mut RgbaImage, ink: &RgbaImage) {
    composite_ink_rect(desktop, ink, 0, 0);
}

fn alpha_bounds(ink: &RgbaImage) -> Option<(u32, u32, u32, u32)> {
    let (w, h) = ink.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0_u32;
    let mut max_y = 0_u32;
    let mut found = false;
    for y in 0..h {
        for x in 0..w {
            if ink.get_pixel(x, y).0[3] == 0 {
                continue;
            }
            found = true;
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
    }
    found.then_some((min_x, min_y, max_x, max_y))
}

fn blend_ink_pixel(dst: &mut Rgba<u8>, src: Rgba<u8>) {
    let src_a = src.0[3] as u32;
    if src_a == 0 {
        return;
    }
    if src_a == 255 {
        *dst = src;
        return;
    }
    // Use u32: u16 overflows on `dst_c * (255 - src_a) * dst_a` (up to ~16.5M).
    let dst_a = dst.0[3] as u32;
    let out_a = src_a + ((255 - src_a) * dst_a + 127) / 255;
    if out_a == 0 {
        *dst = Rgba([0, 0, 0, 0]);
        return;
    }
    let mut out = [0u8; 4];
    for (i, channel) in out.iter_mut().enumerate().take(3) {
        let src_c = src.0[i] as u32;
        let dst_c = dst.0[i] as u32;
        *channel =
            ((src_c * src_a + dst_c * (255 - src_a) * dst_a / 255 + out_a / 2) / out_a) as u8;
    }
    out[3] = out_a as u8;
    *dst = Rgba(out);
}

fn composite_ink_rect(desktop: &mut RgbaImage, ink: &RgbaImage, offset_x: u32, offset_y: u32) {
    let Some((ix0, iy0, ix1, iy1)) = alpha_bounds(ink) else {
        return;
    };
    let dw = desktop.width();
    let dh = desktop.height();
    let x0 = offset_x.saturating_add(ix0);
    let y0 = offset_y.saturating_add(iy0);
    if x0 >= dw || y0 >= dh {
        return;
    }
    let x1 = offset_x.saturating_add(ix1).min(dw.saturating_sub(1));
    let y1 = offset_y.saturating_add(iy1).min(dh.saturating_sub(1));
    if x1 < x0 || y1 < y0 {
        return;
    }

    for y in y0..=y1 {
        let iy = y - offset_y;
        for x in x0..=x1 {
            let ix = x - offset_x;
            let src = *ink.get_pixel(ix, iy);
            if src.0[3] == 0 {
                continue;
            }
            let dst = desktop.get_pixel_mut(x, y);
            blend_ink_pixel(dst, src);
        }
    }
}

/// Decode an ink layer sent from the frontend as either raw RGBA8 or PNG base64.
fn decode_ink_image(
    png_base64: Option<String>,
    rgba_base64: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<Option<RgbaImage>, String> {
    if let (Some(b64), Some(w), Some(h)) = (rgba_base64, width, height) {
        if b64.is_empty() || w == 0 || h == 0 {
            return Ok(None);
        }
        use base64::Engine;
        let raw = base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .map_err(|e| format!("Invalid ink RGBA: {e}"))?;
        let expected = (w as usize).saturating_mul(h as usize).saturating_mul(4);
        if raw.len() != expected {
            return Err(format!(
                "Ink RGBA size mismatch: got {} bytes, expected {expected}",
                raw.len()
            ));
        }
        return Ok(RgbaImage::from_raw(w, h, raw));
    }
    match png_base64 {
        None => Ok(None),
        Some(b64) if b64.is_empty() => Ok(None),
        Some(b64) => {
            use base64::Engine;
            let raw = base64::engine::general_purpose::STANDARD
                .decode(b64.trim())
                .map_err(|e| format!("Invalid ink PNG: {e}"))?;
            let img = image::load_from_memory(&raw)
                .map_err(|e| format!("Failed to decode ink PNG: {e}"))?
                .to_rgba8();
            if img.width() == 0 || img.height() == 0 {
                Ok(None)
            } else {
                Ok(Some(img))
            }
        }
    }
}

/// Optional in-capture annotation layer exported by the capture overlay canvas.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureAnnotationPayload {
    pub rgba_base64: Option<String>,
    pub png_base64: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub offset_x: Option<u32>,
    pub offset_y: Option<u32>,
    pub canvas_width: Option<u32>,
    pub canvas_height: Option<u32>,
}

/// Drawing overlay pushes ink after `capture-prepare` so Alt+S can bake
/// annotations into the freeze without relying on BitBlt of WebView2.
#[tauri::command]
pub fn submit_capture_ink(
    state: tauri::State<'_, CaptureState>,
    png_base64: Option<String>,
    rgba_base64: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    offset_x: Option<u32>,
    offset_y: Option<u32>,
) -> Result<(), String> {
    if !state.is_active() {
        return Ok(());
    }
    let generation = state.generation();
    let ox = offset_x.unwrap_or(0);
    let oy = offset_y.unwrap_or(0);
    let layer = decode_ink_image(png_base64, rgba_base64, width, height)?.map(|image| InkLayer {
        image,
        offset_x: ox,
        offset_y: oy,
        opaque: false,
    });
    state.submit_ink_overlay(generation, layer);
    Ok(())
}

/// Alt+S during static zoom (issue #92): the overlay shows an opaque magnified view, so it
/// submits that whole frame (view + ink) as the layer to bake over the desktop.
///
/// The body is the bare RGBA8 buffer, sized by the `x-frame-width` / `x-frame-height`
/// headers, rather than base64 / PNG: a 4K frame would not encode inside the ink wait
/// window. The layer is marked opaque so the bake replaces the desktop instead of
/// blending every pixel.
#[tauri::command]
pub fn submit_capture_frame(
    state: tauri::State<'_, CaptureState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    if !state.is_active() {
        return Ok(());
    }
    let generation = state.generation();
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else {
        return Err("Capture frame must be sent as raw bytes".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok());
    let (width, height) = crate::zoom::frame_dimensions(
        header(crate::zoom::CAPTURE_FRAME_WIDTH_HEADER),
        header(crate::zoom::CAPTURE_FRAME_HEIGHT_HEADER),
        body.len(),
    )
    .ok_or_else(|| "Malformed capture frame".to_string())?;
    let image = RgbaImage::from_raw(width, height, body.clone())
        .ok_or_else(|| "Capture frame size mismatch".to_string())?;
    // The magnified frame is not the desktop, so window hover-select rectangles from
    // the freeze would highlight the wrong region; hover-snap is off for this capture.
    state.clear_window_bounds();
    state.submit_ink_overlay(
        generation,
        Some(InkLayer {
            image,
            offset_x: 0,
            offset_y: 0,
            opaque: true,
        }),
    );
    Ok(())
}

/// True when the frame is uniformly black within a small tolerance.
///
/// Only used to flag capture paths that ignored the overlay exclusion: a real
/// desktop almost never returns black across every sampled point (HDR and
/// hardware-overlay blackouts do).
fn is_uniformly_black(image: &RgbaImage) -> bool {
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 {
        return false;
    }
    // Sample roughly 64x64 points so even an 8K frame costs microseconds.
    let step_x = (width / 64).max(1) as usize;
    let step_y = (height / 64).max(1) as usize;
    for y in (0..height).step_by(step_y) {
        for x in (0..width).step_by(step_x) {
            let [r, g, b, _] = image.get_pixel(x, y).0;
            if r > 8 || g > 8 || b > 8 {
                return false;
            }
        }
    }
    true
}

pub(crate) fn capture_monitor_image(rect: MonitorRect) -> Result<RgbaImage, String> {
    #[cfg(target_os = "windows")]
    {
        crate::win32::capture_monitor_rgba(rect.0, rect.1, rect.2, rect.3)
            .ok_or_else(|| "Screen capture failed".to_string())
    }
    #[cfg(target_os = "macos")]
    {
        let (x, y, width, height) = rect;
        let monitor = xcap::Monitor::from_point(x + (width as i32) / 2, y + (height as i32) / 2)
            .map_err(|e| format!("No monitor under cursor: {e}"))?;
        monitor
            .capture_image()
            .map_err(|e| format!("Screen capture failed: {e}"))
    }
}

#[cfg(target_os = "macos")]
fn apply_overlay_rect(
    overlay: &tauri::WebviewWindow,
    (x, y, width, height): MonitorRect,
) -> Result<(), String> {
    overlay
        .set_position(tauri::LogicalPosition::new(x as f64, y as f64))
        .map_err(|e| e.to_string())?;
    overlay
        .set_size(tauri::LogicalSize::new(width as f64, height as f64))
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn apply_overlay_rect(
    overlay: &tauri::WebviewWindow,
    (x, y, width, height): MonitorRect,
) -> Result<(), String> {
    overlay
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    overlay
        .set_size(tauri::PhysicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn cursor_monitor_rect() -> Result<MonitorRect, String> {
    let (cx, cy) = crate::monitor::get_cursor_screen_pos()
        .ok_or_else(|| "Failed to read cursor position".to_string())?;
    let monitor =
        xcap::Monitor::from_point(cx, cy).map_err(|e| format!("No monitor under cursor: {e}"))?;
    Ok((
        monitor.x().map_err(|e| e.to_string())?,
        monitor.y().map_err(|e| e.to_string())?,
        monitor.width().map_err(|e| e.to_string())?,
        monitor.height().map_err(|e| e.to_string())?,
    ))
}

pub(crate) fn encode_png(image: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    image::codecs::png::PngEncoder::new(&mut bytes)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("Failed to encode PNG: {e}"))?;
    Ok(bytes)
}

pub(crate) fn write_fast_png(image: &RgbaImage, writer: impl std::io::Write) -> Result<(), String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    // Adjacent rows in desktop screenshots often share most of their pixels.
    // Up turns those runs into zeros without an adaptive filter search.
    PngEncoder::new_with_quality(writer, CompressionType::Fast, FilterType::Up)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("Failed to encode PNG: {e}"))
}

/// Display-only freeze frame. Fast PNG: WebView2 paints it; 32-bit BMP shows
/// the broken-image icon in the overlay's top-left corner.
pub(crate) fn encode_preview_png(image: &RgbaImage) -> Result<Vec<u8>, String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};

    let mut bytes = Vec::new();
    PngEncoder::new_with_quality(&mut bytes, CompressionType::Fast, FilterType::NoFilter)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|e| format!("Failed to encode preview PNG: {e}"))?;
    Ok(bytes)
}

struct CroppedSelection {
    image: RgbaImage,
    left: u32,
    top: u32,
    source_width: u32,
    source_height: u32,
}

fn crop_selection_bounds(
    image: &RgbaImage,
    rect: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<CroppedSelection, String> {
    if viewport_width <= 0.0 || viewport_height <= 0.0 {
        return Err("Invalid capture viewport".into());
    }
    let rect = rect.normalized();
    if rect.width < 1.0 || rect.height < 1.0 {
        return Err("Selection is empty".into());
    }

    let scale_x = image.width() as f64 / viewport_width;
    let scale_y = image.height() as f64 / viewport_height;
    let max_x = image.width() as i64;
    let max_y = image.height() as i64;

    let left = (rect.x * scale_x).floor().clamp(0.0, max_x as f64) as i64;
    let top = (rect.y * scale_y).floor().clamp(0.0, max_y as f64) as i64;
    let right = ((rect.x + rect.width) * scale_x)
        .ceil()
        .clamp(0.0, max_x as f64) as i64;
    let bottom = ((rect.y + rect.height) * scale_y)
        .ceil()
        .clamp(0.0, max_y as f64) as i64;

    let width = (right - left).max(0) as u32;
    let height = (bottom - top).max(0) as u32;
    if width < MIN_SELECTION_PX || height < MIN_SELECTION_PX {
        return Err("Selection is too small".into());
    }

    Ok(CroppedSelection {
        image: imageops::crop_imm(image, left as u32, top as u32, width, height).to_image(),
        left: left as u32,
        top: top as u32,
        source_width: image.width(),
        source_height: image.height(),
    })
}

/// Map the CSS selection to source pixels. The viewport dimensions come from the
/// webview, which keeps the mapping correct even if the window is one pixel off
/// the monitor size or the webview has a different devicePixelRatio.
fn crop_selection(
    image: &RgbaImage,
    rect: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<RgbaImage, String> {
    Ok(crop_selection_bounds(image, rect, viewport_width, viewport_height)?.image)
}

/// Blend an ink bitmap onto a cropped selection image at a signed relative offset.
fn composite_ink_onto_cropped(dst: &mut RgbaImage, ink: &RgbaImage, rel_x: i64, rel_y: i64) {
    let dw = dst.width() as i64;
    let dh = dst.height() as i64;
    let iw = ink.width() as i64;
    let ih = ink.height() as i64;
    let x0 = rel_x.max(0);
    let y0 = rel_y.max(0);
    let x1 = (rel_x + iw).min(dw);
    let y1 = (rel_y + ih).min(dh);
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    for y in y0..y1 {
        let iy = (y - rel_y) as u32;
        let dy = y as u32;
        for x in x0..x1 {
            let ix = (x - rel_x) as u32;
            let src = *ink.get_pixel(ix, iy);
            if src.0[3] == 0 {
                continue;
            }
            let target = dst.get_pixel_mut(x as u32, dy);
            blend_ink_pixel(target, src);
        }
    }
}

fn crop_selection_with_annotation(
    image: &RgbaImage,
    rect: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
    annotation: Option<CaptureAnnotationPayload>,
) -> Result<RgbaImage, String> {
    let mut cropped = crop_selection_bounds(image, rect, viewport_width, viewport_height)?;
    let Some(payload) = annotation else {
        return Ok(cropped.image);
    };
    let Some(ink) = decode_ink_image(
        payload.png_base64,
        payload.rgba_base64,
        payload.width,
        payload.height,
    )?
    else {
        return Ok(cropped.image);
    };
    let ox = payload.offset_x.unwrap_or(0);
    let oy = payload.offset_y.unwrap_or(0);
    let cw = payload.canvas_width.unwrap_or(cropped.source_width).max(1);
    let ch = payload
        .canvas_height
        .unwrap_or(cropped.source_height)
        .max(1);
    if cw == cropped.source_width && ch == cropped.source_height {
        composite_ink_onto_cropped(
            &mut cropped.image,
            &ink,
            ox as i64 - cropped.left as i64,
            oy as i64 - cropped.top as i64,
        );
    } else {
        let sx = cropped.source_width as f64 / cw as f64;
        let sy = cropped.source_height as f64 / ch as f64;
        let scaled_ox = (ox as f64 * sx).round() as i64;
        let scaled_oy = (oy as f64 * sy).round() as i64;
        let scaled_w = (ink.width() as f64 * sx).round().max(1.0) as u32;
        let scaled_h = (ink.height() as f64 * sy).round().max(1.0) as u32;
        let resized = imageops::resize(&ink, scaled_w, scaled_h, imageops::FilterType::Triangle);
        composite_ink_onto_cropped(
            &mut cropped.image,
            &resized,
            scaled_ox - cropped.left as i64,
            scaled_oy - cropped.top as i64,
        );
    }
    Ok(cropped.image)
}

fn pin_screen_origin(
    window_origin: (i32, i32),
    window_scale: f64,
    selection: SelectionRect,
) -> (i32, i32) {
    let selection = selection.normalized();
    (
        window_origin.0 + (selection.x * window_scale).round() as i32,
        window_origin.1 + (selection.y * window_scale).round() as i32,
    )
}

/// The capture only grew the overlay's height to cover the whole monitor.
///
/// The drawing overlay normally stays 1px short of the monitor (see
/// `win32::position_window_on_monitor`); Alt+S stretches it over the full monitor.
/// Same origin and width means the capture stayed on the overlay's monitor.
#[cfg_attr(not(windows), allow(dead_code))]
fn capture_only_grew_height(
    current: (tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>),
    resume: (tauri::PhysicalPosition<i32>, tauri::PhysicalSize<u32>),
) -> bool {
    current.0 == resume.0 && current.1.width == resume.1.width && current.1.height > resume.1.height
}

/// Keep the overlay covering the full monitor while the zoom view is still up.
///
/// Shrinking it back to the 1px-short drawing size turns it from a fullscreen window
/// into a normal one, and Explorer answers by raising its topmost taskbar above it.
/// Over the opaque magnified frame that showed as a taskbar flash on Alt+D / Esc.
/// The zoom exit applies the stored bounds (`zoom::zoom_release_pins`), when the
/// view underneath matches the live screen again.
fn defer_resume_bounds_for_zoom(
    overlay: &tauri::WebviewWindow,
    mode: OverlayMode,
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> bool {
    #[cfg(windows)]
    {
        if mode != OverlayMode::Drawing || !crate::zoom::zoom_view_up() {
            return false;
        }
        let (Ok(current_position), Ok(current_size)) =
            (overlay.outer_position(), overlay.inner_size())
        else {
            return false;
        };
        if !capture_only_grew_height((current_position, current_size), (position, size)) {
            return false;
        }
        crate::zoom::defer_overlay_refit(position, size);
        true
    }
    #[cfg(not(windows))]
    {
        let _ = (overlay, mode, position, size);
        false
    }
}

/// Hide the capture overlay once the pinned image is on screen.
///
/// The generation guard keeps a slow pin from closing a newer capture session.
pub fn finish_pin_capture(app: &AppHandle, generation: u64) {
    finish_capture(app, generation, false);
}

fn finish_capture(app: &AppHandle, ending_generation: u64, cancelled: bool) {
    let started = Instant::now();
    let state = app.state::<CaptureState>();
    let Some(session) = state.take_for_finish(ending_generation) else {
        return;
    };
    if cancelled {
        // Stop late pin/show work before restoring pins, but keep the generation
        // stable until the restore list has been consumed. Bumping first let a
        // new pin merge its label under the *next* generation, so the old pins
        // were never clickable again.
        state.set_active(false);
        state.clear_ink_overlay();
    }
    let ended = restore_capture_ui(
        app,
        ending_generation,
        session.resume_overlay.as_ref(),
        session.focus_target,
        session.settings_was_focused,
        session.toolbar_was_visible,
    );
    if cancelled {
        state.next_generation();
        crate::diagnostics::log_backend_event(
            &app.state::<crate::config::AppState>(),
            "capture",
            "capture cancelled",
            Some(serde_json::json!({
                "generation": ending_generation,
                "resumeOverlay": session.resume_overlay.is_some(),
                "endDispatchMs": ended.duration_since(started).as_millis(),
                "cleanupMs": ended.elapsed().as_millis()
            })),
            "info",
        );
    }
}

fn restore_capture_ui(
    app: &AppHandle,
    ending_generation: u64,
    resume: Option<&ResumeOverlay>,
    focus_target: Option<FocusTarget>,
    settings_was_focused: bool,
    toolbar_was_visible: bool,
) -> Instant {
    if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        #[cfg(windows)]
        if overlay.is_minimized().unwrap_or(false) {
            // Reset the minimized state before reusing the overlay for drawing.
            let _ = overlay.hide();
            let _ = overlay.unminimize();
        }
        if let Some(resume) = resume {
            // The drawing component is still mounted. Never cycle through
            // Hidden/activate_drawing: that can clear ink, undo and tool state.
            if let Some(bounds) = &resume.bounds {
                match bounds {
                    OverlayBounds::Physical(position, size) => {
                        if !defer_resume_bounds_for_zoom(&overlay, resume.mode, *position, *size) {
                            let _ = overlay.set_position(*position);
                            let _ = overlay.set_size(*size);
                        }
                    }
                    #[cfg(target_os = "macos")]
                    OverlayBounds::Logical(position, size) => {
                        let _ = overlay.set_position(*position);
                        let _ = overlay.set_size(*size);
                    }
                }
            }
            let drawing = resume.mode == OverlayMode::Drawing;
            let _ = overlay.set_ignore_cursor_events(!drawing);
            // The pre-2004 hide fallback may have taken the overlay off screen;
            // every non-hidden resume mode owns a visible drawing surface.
            // Only call `show()` when it is actually hidden: on Windows `ShowWindow`
            // activates the window, and that focus change is what makes Explorer
            // raise its taskbar above the overlay/pin for a moment (zoom resume).
            if !overlay.is_visible().unwrap_or(false) {
                let _ = overlay.show();
            }
            crate::overlay::notify_overlay_geometry_changed(app);
        } else {
            let _ = overlay.hide();
            let _ = overlay.set_ignore_cursor_events(true);
        }
        let _ = set_overlay_excluded_from_capture(&overlay, false);
    }
    // Desktop captures must not leave a phantom drawing session.
    if resume.is_none() {
        if let Some(app_state) = app.try_state::<crate::config::AppState>() {
            crate::overlay::sync_hidden_after_capture(app, &app_state);
        }
    }
    let _ = app.emit_to(OVERLAY_LABEL, "capture-ended", ());
    let ended = Instant::now();
    crate::pin::finish_warm_pin(app);
    restore_chrome(app, settings_was_focused, toolbar_was_visible);
    let returns_to_drawing = resume.is_some_and(|s| s.mode == OverlayMode::Drawing);
    let returns_to_click_through =
        resume.is_some_and(|s| matches!(s.mode, OverlayMode::Penetration | OverlayMode::Preserved));
    // restore_chrome already gave keyboard ownership back to the settings window
    // that owned it before the freeze; never steal it for the overlay.
    if !settings_was_focused {
        if returns_to_drawing {
            // Restoring the toolbar may activate it. Hand keyboard ownership back to
            // the drawing surface before re-stacking pins.
            crate::overlay::suppress_penetration_for(&app.state::<crate::config::AppState>(), 600);
            // The capture UI / pin may have pushed the taskbar above the overlay.
            crate::overlay::raise_drawing_overlay_above_chrome(app);
            if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
                // The capture UI is this same window; it usually still owns focus.
                // `set_focus` can let Explorer raise its taskbar, so only refocus
                // when focus actually moved away.
                if !overlay.is_focused().unwrap_or(false) {
                    let _ = crate::overlay::focus_overlay(&overlay);
                }
            }
            crate::overlay::raise_toolbar_above_overlay(app);
            // Re-assert after the focus/toolbar calls for the hidden-toolbar case.
            crate::overlay::raise_drawing_overlay_above_chrome(app);
            // The overlay raise above also buries the pin that was just shown over
            // the (still zoomed) capture UI; put every pin back on top before the
            // taskbar can re-appear from the focus change.
            crate::pin::raise_visible_pins(app);
        } else if returns_to_click_through {
            // Penetration / preserved captures are click-through: the keyboard owner
            // must go back to the app the user was working in, or typing after Esc
            // goes nowhere. The next Esc then returns to drawing.
            restore_external_focus(app, focus_target);
        }
    }
    let state = app.state::<CaptureState>();
    #[cfg(windows)]
    state.overlay_hwnd.store(0, Ordering::SeqCst);
    state.set_active(false);
    crate::pin::restore_pins_after_capture(app, ending_generation);
    ended
}

/// Hand keyboard focus back to the app that owned it before the overlay rose.
fn restore_external_focus(_app: &AppHandle, target: Option<FocusTarget>) {
    let Some(target) = target else {
        return;
    };
    #[cfg(target_os = "windows")]
    {
        let FocusTarget::Window(hwnd) = target;
        let holders: Vec<isize> = [OVERLAY_LABEL, "toolbar"]
            .iter()
            .filter_map(|label| _app.get_webview_window(label))
            .filter_map(|window| window.hwnd().ok().map(|h| h.0 as isize))
            .collect();
        // Only take focus while our own window still has it; never steal from
        // an app the user switched to while cancelling.
        let _ = crate::win32::restore_foreground_window(hwnd, &holders);
    }
    #[cfg(target_os = "macos")]
    {
        let FocusTarget::App(pid) = target;
        crate::macos::activate_app(pid);
    }
}

#[tauri::command]
pub fn hide_capture_window(app: AppHandle, generation: u64) {
    finish_capture(&app, generation, false);
}

fn restore_chrome(app: &AppHandle, settings_was_focused: bool, toolbar_was_visible: bool) {
    if toolbar_was_visible {
        crate::set_toolbar_window_visible(app, true);
    }
    if settings_was_focused {
        // Settings never left the screen, but the overlay took keyboard focus for
        // the freeze. Hand it back last: showing the toolbar above can activate it,
        // and typing must continue where the user left off.
        crate::focus_settings_window(app, None);
    }
}

#[tauri::command]
pub fn capture_is_active(state: tauri::State<'_, CaptureState>) -> bool {
    state.is_active()
}

#[tauri::command]
pub fn get_capture_generation(state: tauri::State<'_, CaptureState>) -> u64 {
    state.generation()
}

/// Resting selection for the capture UI (monitor work area, overlay CSS px).
#[tauri::command]
pub fn get_capture_default_rect(state: tauri::State<'_, CaptureState>) -> Option<SelectionRect> {
    state.with(|session| session.default_selection)
}

/// Frozen top-level window bounds (front to back) in overlay CSS pixels.
///
/// The frontend keeps this snapshot for local hover hit testing, so a click
/// locks the window actually under the pointer instead of the last throttled
/// hover result. It also keeps the selection stable when a window closes or
/// moves after the freeze.
#[tauri::command]
pub fn get_capture_window_rects(
    state: tauri::State<'_, CaptureState>,
) -> Option<Vec<SelectionRect>> {
    state.with(|session| session.window_bounds.clone())
}

/// Window under the pointer as the resting selection, in overlay CSS pixels.
///
/// The frontend calls this while the pointer moves (throttled) until the user
/// presses the mouse. A miss means desktop chrome, so the caller keeps the
/// work-area default. Bake-ink sessions return `None`: their default must cover
/// the annotations instead of cropping to one window.
#[tauri::command]
pub fn capture_hover_rect(
    state: tauri::State<'_, CaptureState>,
    x: f64,
    y: f64,
) -> Option<SelectionRect> {
    if !state.is_active() || !x.is_finite() || !y.is_finite() {
        return None;
    }
    state
        .with(|session| hover_selection_at(session, x, y))
        .flatten()
}

/// Initial hover selection for the cursor position, used before the overlay is
/// shown so the first painted selection is already the window under the mouse.
#[tauri::command]
pub fn capture_hover_rect_at_cursor(
    state: tauri::State<'_, CaptureState>,
) -> Option<SelectionRect> {
    if !state.is_active() {
        return None;
    }
    state.with(hover_selection_at_cursor).flatten()
}

fn hover_selection_at(session: &CaptureSession, css_x: f64, css_y: f64) -> Option<SelectionRect> {
    if session.bake_ink {
        return None;
    }
    frozen_rect_at(&session.window_bounds, css_x, css_y)
}

fn hover_selection_at_cursor(session: &CaptureSession) -> Option<SelectionRect> {
    if session.bake_ink {
        return None;
    }
    let (screen_x, screen_y) = crate::monitor::get_cursor_screen_pos()?;
    let scale = session.window_scale.max(1.0);
    #[cfg(target_os = "windows")]
    let (css_x, css_y) = (
        (screen_x - session.window_origin.0) as f64 / scale,
        (screen_y - session.window_origin.1) as f64 / scale,
    );
    #[cfg(target_os = "macos")]
    let (css_x, css_y) = (
        screen_x as f64 - session.window_origin.0 as f64 / scale,
        screen_y as f64 - session.window_origin.1 as f64 / scale,
    );
    frozen_rect_at(&session.window_bounds, css_x, css_y)
}

/// First frozen window (front to back) containing the point.
fn frozen_rect_at(bounds: &[SelectionRect], x: f64, y: f64) -> Option<SelectionRect> {
    bounds.iter().copied().find(|rect| {
        x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height
    })
}

#[tauri::command]
pub fn get_capture_preview(state: tauri::State<'_, CaptureState>) -> Option<String> {
    let (image, _, _) = state.snapshot()?;
    image.preview_path()
}

/// PNG data URL for the freeze `<img>`. Bypasses `markeron:` BMP loads, which
/// WebView2 paints as a broken-image icon in the top-left of the overlay.
#[tauri::command]
pub fn capture_preview_data_url(path: String) -> Result<String, String> {
    preview_file_data_url(std::path::Path::new(&path))
}

fn preview_file_data_url(path: &std::path::Path) -> Result<String, String> {
    use base64::Engine;

    let dir = std::env::temp_dir().join("MarkerOn");
    let preview_png = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with("capture-preview-") && name.ends_with(".png"));
    if !preview_png || !crate::is_marketon_temp_bmp(path, &dir) {
        return Err("Invalid capture preview path".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Failed to read capture preview: {e}"))?;
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

#[tauri::command]
pub fn show_capture_window(app: AppHandle, generation: u64) -> Result<(), String> {
    let state = app.state::<CaptureState>();
    if !state.matches_generation(generation) {
        return Ok(());
    }
    if !state.overlay_ready.load(Ordering::SeqCst) {
        reveal_capture_window(&app, generation)?;
    }
    state
        .ui_ack_generation
        .fetch_max(generation, Ordering::SeqCst);
    Ok(())
}

fn reveal_capture_window(app: &AppHandle, generation: u64) -> Result<(), String> {
    let Some(state) = app.try_state::<CaptureState>() else {
        return Ok(());
    };
    // Stale invokes from a previous Alt+S must not raise overlay_ready on a newer session.
    if !state.matches_generation(generation) {
        return Ok(());
    }
    let overlay = app
        .get_webview_window(OVERLAY_LABEL)
        .ok_or_else(|| "Overlay window is missing".to_string())?;
    overlay
        .set_ignore_cursor_events(false)
        .map_err(|e| e.to_string())?;
    overlay.show().map_err(|e| e.to_string())?;
    // Focus can fail when another always-on-top webview is fighting for the
    // foreground; the overlay must still become visible and interactive.
    let _ = overlay.set_always_on_top(true);
    // Raise *before* focusing: a focus change lets Explorer pull its topmost
    // taskbar above the overlay, which reads as a one-frame taskbar flash.
    #[cfg(windows)]
    if let Ok(hwnd) = overlay.hwnd() {
        crate::win32::raise_window_topmost_no_activate(hwnd.0 as isize);
    }
    // The capture UI is this same window and usually still focused. Avoid a
    // redundant `set_focus`, which can make Explorer raise its taskbar for a frame.
    if !overlay.is_focused().unwrap_or(false) {
        let _ = crate::overlay::focus_overlay(&overlay);
    }
    #[cfg(windows)]
    if let Ok(hwnd) = overlay.hwnd() {
        // Re-assert after the focus call (other windows may be in the topmost band).
        crate::win32::raise_window_topmost_no_activate(hwnd.0 as isize);
    }
    #[cfg(target_os = "macos")]
    crate::macos::activate_capture_window(&overlay);
    // Re-check after the show round-trips — a newer Alt+S may have started.
    if !state.matches_generation(generation) {
        return Ok(());
    }
    state.set_overlay_ready(true);
    // Overlay just raised itself — put prepared pins back on top so they stay
    // visible through the freeze (they remain click-through until restore).
    crate::pin::raise_pins_above_capture(app);
    // Do not make waking the selection window compete with creating a pin webview.
    if state.claim_prewarm(generation) && !app.state::<crate::pin::PinManager>().has_warm_pin() {
        let app_for_warm = app.clone();
        std::thread::Builder::new()
            .name("markeron-pin-prewarm".into())
            .spawn(move || {
                crate::pin::prewarm_capture_pin(&app_for_warm, generation);
            })
            .ok();
    }
    Ok(())
}

/// Dismiss the open capture session: hide the overlay, restore pins and chrome,
/// and bump the generation so a late pin or show cannot revive it.
pub(crate) fn cancel_capture(app: &AppHandle, state: &CaptureState) {
    if !state.is_active() {
        return;
    }
    finish_capture(app, state.generation(), true);
}

#[tauri::command]
pub fn capture_cancel(app: AppHandle, generation: u64) {
    finish_capture(&app, generation, true);
}

fn capture_save_file_name(suggested: Option<String>) -> String {
    const FALLBACK: &str = "MarkerOn-capture.png";
    let Some(name) = suggested else {
        return FALLBACK.to_string();
    };
    let has_valid_shape = name.starts_with("MarkerOn-")
        && name.ends_with(".png")
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'));
    if has_valid_shape {
        name
    } else {
        FALLBACK.to_string()
    }
}

fn output_event(app: &AppHandle, generation: u64, stage: &str, level: &str) {
    crate::diagnostics::log_backend_event(
        &app.state::<crate::config::AppState>(),
        "capture",
        stage,
        Some(serde_json::json!({ "generation": generation })),
        level,
    );
}

const OUTPUT_TIMEOUT: Duration = Duration::from_secs(8);

/// Dropping the sender wakes the thread immediately on success or failure.
/// Do not share this timer with the blocking pool that runs clipboard calls.
fn arm_deadline(
    timeout: Duration,
    expire: impl FnOnce() + Send + 'static,
) -> Result<std::sync::mpsc::Sender<()>, String> {
    let (guard, receiver) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("markeron-capture-output".into())
        .spawn(move || {
            if receiver.recv_timeout(timeout) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                expire();
            }
        })
        .map_err(|err| format!("Cannot protect capture output: {err}"))?;
    Ok(guard)
}

// A generation may contain several attempts after a timeout. Keep the high
// water mark even when recovery arrives before the original IPC command.
type OutputKey = (u64, u64);

#[derive(Default, Clone, Copy, PartialEq)]
enum OutputPhase {
    #[default]
    Retired,
    Preparing,
    Picker,
    Writing(Instant),
    Committing,
}

#[derive(Default)]
struct OutputState {
    key: OutputKey,
    phase: OutputPhase,
}

impl OutputState {
    fn begin(&mut self, key: OutputKey) -> bool {
        if key <= self.key || (key.0 == self.key.0 && self.phase != OutputPhase::Retired) {
            return false;
        }
        self.key = key;
        self.phase = OutputPhase::Preparing;
        true
    }

    fn recover(&mut self, key: OutputKey) -> bool {
        if key < self.key {
            return true;
        }
        if self.key.0 == key.0 {
            match self.phase {
                OutputPhase::Picker | OutputPhase::Committing => return false,
                OutputPhase::Writing(until) if Instant::now() < until => return false,
                _ => {}
            }
        }
        self.key = key;
        self.phase = OutputPhase::Retired;
        true
    }
}

impl CaptureState {
    fn output_state(&self) -> std::sync::MutexGuard<'_, OutputState> {
        self.output.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn transition(&self, key: OutputKey, phase: OutputPhase) -> bool {
        let mut out = self.output_state();
        if !self.matches_generation(key.0) || out.key != key || out.phase == OutputPhase::Retired {
            return false;
        }
        out.phase = phase;
        true
    }

    fn output_live(&self, key: OutputKey) -> bool {
        let out = self.output_state();
        out.key == key && out.phase != OutputPhase::Retired && self.matches_generation(key.0)
    }

    fn begin_output(&self, key: OutputKey) -> Result<OutputGuard, String> {
        if !self.matches_generation(key.0) || !self.output_state().begin(key) {
            return Err("Capture was cancelled or another output is active".into());
        }
        Ok(OutputGuard(self.clone(), key))
    }
}

struct OutputGuard(CaptureState, OutputKey);
impl Drop for OutputGuard {
    fn drop(&mut self) {
        self.0.transition(self.1, OutputPhase::Retired);
    }
}

#[tauri::command]
pub fn capture_recover_output(
    state: tauri::State<'_, CaptureState>,
    generation: u64,
    request_id: u64,
) -> bool {
    state.matches_generation(generation) && state.output_state().recover((generation, request_id))
}

fn output_watchdog(app: &AppHandle, key: OutputKey) -> Result<std::sync::mpsc::Sender<()>, String> {
    let generation = key.0;
    let state = app.state::<CaptureState>().inner().clone();
    if !state.output_live(key) {
        return Err("Capture was cancelled".into());
    }
    let app = app.clone();
    // Give the 10s frontend recovery probe time to retire this attempt
    // without discarding edits. A stalled webview still has a native exit.
    arm_deadline(OUTPUT_TIMEOUT + Duration::from_secs(5), move || {
        {
            let out = state.output_state();
            if out.key != key || matches!(out.phase, OutputPhase::Retired | OutputPhase::Picker) {
                return;
            }
        }
        // Cancellation clears active before it restores the UI. Keep emergency
        // recovery available until restoration actually relinquishes the HWND.
        #[cfg(windows)]
        {
            let hwnd = state.overlay_hwnd.load(Ordering::SeqCst);
            if state.generation() == generation {
                crate::win32::minimize_hung_capture(hwnd);
            }
        }
        let release = move |app: &AppHandle| {
            let state = app.state::<CaptureState>();
            let mut out = state.output_state();
            if out.key != key || matches!(out.phase, OutputPhase::Retired | OutputPhase::Picker) {
                return;
            }
            out.phase = OutputPhase::Retired;
            drop(out);
            finish_capture(app, generation, true);
        };
        let handle = app.clone();
        if app.run_on_main_thread(move || release(&handle)).is_err() {
            release(&app);
        }
        output_event(&app, generation, "capture output timed out", "error");
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn capture_copy(
    request_id: u64,
    app: AppHandle,
    state: tauri::State<'_, CaptureState>,
    generation: u64,
    selection: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
    annotation: Option<CaptureAnnotationPayload>,
) -> Result<(), String> {
    let Some((image, _, _)) = state.snapshot() else {
        return Err("No active capture".into());
    };
    if !state.matches_generation(generation) {
        return Err("Capture was cancelled".into());
    }
    let deadline = Instant::now() + OUTPUT_TIMEOUT;
    let key = (generation, request_id);
    let _attempt = state.begin_output(key)?;
    let watchdog = output_watchdog(&app, key)?;
    let worker = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        output_event(&worker, generation, "capture copy started", "info");
        // Release the frame mutex before cropping or calling the OS clipboard.
        let frame = {
            let guard = image.wait()?;
            let result = guard.as_ref().ok_or("Screen capture is not ready")?;
            result.as_ref().map_err(Clone::clone)?.image.clone()
        };
        let cropped = crop_selection_with_annotation(
            &frame,
            selection,
            viewport_width,
            viewport_height,
            annotation,
        )?;
        output_event(&worker, generation, "capture clipboard started", "info");
        let state = worker.state::<CaptureState>();
        if !state.output_live(key) || Instant::now() >= deadline {
            return Err("Capture was cancelled".into());
        }
        clipboard::copy_capture(cropped, || {
            Instant::now() < deadline && state.transition(key, OutputPhase::Committing)
        })
    })
    .await
    .unwrap_or_else(|err| Err(format!("Capture copy task failed: {err}")));
    if let Err(err) = result {
        output_event(&app, generation, "capture copy failed", "error");
        return Err(err);
    }
    if !state.output_live(key) {
        return Err("Capture was cancelled".into());
    }
    finish_capture(&app, generation, false);
    drop(watchdog);
    output_event(&app, generation, "capture copy finished", "info");
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn capture_save(
    app: AppHandle,
    state: tauri::State<'_, CaptureState>,
    generation: u64,
    selection: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
    annotation: Option<CaptureAnnotationPayload>,
    file_name: Option<String>,
    request_id: u64,
) -> Result<bool, String> {
    let Some((image, _, _)) = state.snapshot() else {
        return Err("No active capture".into());
    };
    let deadline = Instant::now() + OUTPUT_TIMEOUT;
    let key = (generation, request_id);
    let _attempt = state.begin_output(key)?;
    let watchdog = output_watchdog(&app, key)?;
    let png = tauri::async_runtime::spawn_blocking(move || {
        let frame = {
            let guard = image.wait()?;
            let result = guard.as_ref().ok_or("Screen capture is not ready")?;
            result.as_ref().map_err(Clone::clone)?.image.clone()
        };
        let cropped = crop_selection_with_annotation(
            &frame,
            selection,
            viewport_width,
            viewport_height,
            annotation,
        )?;
        encode_png(&cropped)
    })
    .await
    .map_err(|e| format!("Capture save task failed: {e}"))??;
    if Instant::now() >= deadline || !state.output_live(key) {
        return Err("Capture was cancelled".into());
    }
    let overlay = app.get_webview_window(OVERLAY_LABEL);
    let s = crate::i18n::strings();
    let app_for_dialog = app.clone();
    let suggested = capture_save_file_name(file_name);
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_for_dialog
            .dialog()
            .file()
            .set_title(s.save_image)
            .set_file_name(suggested)
            .add_filter(s.png_image, &["png"]);
        if let Some(win) = app_for_dialog.get_webview_window(OVERLAY_LABEL) {
            builder = builder.set_parent(&win);
        }
        let state = app_for_dialog.state::<CaptureState>();
        if Instant::now() >= deadline || !state.transition(key, OutputPhase::Picker) {
            return None;
        }
        drop(watchdog);
        if let Some(win) = app_for_dialog.get_webview_window(OVERLAY_LABEL) {
            let _ = win.set_always_on_top(false);
        }
        if !state.output_live(key) {
            return None;
        }
        builder.blocking_save_file()
    })
    .await;

    if !state.output_live(key) {
        return Err("Capture was cancelled".into());
    }
    let restore = |err: String| {
        if state.output_live(key) {
            restore_capture_overlay_after_dialog(&overlay);
        }
        err
    };
    let Some(path) = picked.map_err(|e| restore(format!("Save dialog task failed: {e}")))? else {
        restore_capture_overlay_after_dialog(&overlay);
        return Ok(false);
    };
    let path = path
        .into_path()
        .map_err(|e| restore(format!("Invalid save path: {e}")))?;
    let until = Instant::now() + OUTPUT_TIMEOUT;
    if !state.transition(key, OutputPhase::Writing(until)) {
        return Err("Capture was cancelled".into());
    }
    let _write_watchdog = output_watchdog(&app, key).map_err(restore)?;
    // The picker is gone. Restore topmost before a slow write can time out.
    if let Some(ref win) = overlay {
        let _ = win.set_always_on_top(true);
    }
    let writer = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = writer.state::<CaptureState>();
        save_png_atomic(&path, &png, || {
            Instant::now() < until && state.transition(key, OutputPhase::Committing)
        })
    })
    .await
    .map_err(|e| restore(format!("Save write task failed: {e}")))?
    .map_err(restore)?;
    if !state.output_live(key) {
        return Err("Capture was cancelled".into());
    }
    finish_capture(&app, generation, false);
    Ok(true)
}

fn save_png_atomic(
    path: &std::path::Path,
    png: &[u8],
    commit: impl FnOnce() -> bool,
) -> Result<(), String> {
    use std::io::Write;
    let parent = path.parent().ok_or("Invalid save path")?;
    let failed = |e| format!("Failed to save image: {e}");
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(failed)?;
    temp.write_all(png).map_err(failed)?;
    if !commit() {
        return Err("Capture was cancelled".into());
    }
    temp.persist(path).map_err(|e| failed(e.error))?;
    Ok(())
}

fn restore_capture_overlay_after_dialog(overlay: &Option<tauri::WebviewWindow>) {
    if let Some(win) = overlay {
        let _ = win.set_always_on_top(true);
        #[cfg(windows)]
        if let Ok(hwnd) = win.hwnd() {
            crate::win32::raise_window_topmost_no_activate(hwnd.0 as isize);
        }
        let _ = crate::overlay::focus_overlay(win);
        #[cfg(target_os = "macos")]
        crate::macos::activate_capture_window(win);
    }
}

/// Crop a region from the frozen capture frame for mosaic fills during Alt+S.
///
/// Uses the same `[width u32 LE][height u32 LE][RGBA8]` body as `sample_region`.
#[tauri::command]
pub async fn capture_sample_region(
    state: tauri::State<'_, CaptureState>,
    selection: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<tauri::ipc::Response, String> {
    let Some((image, _, _)) = state.snapshot() else {
        return Err("No active capture".into());
    };
    let frame = tauri::async_runtime::spawn_blocking(move || {
        let guard = image.wait()?;
        let result = guard
            .as_ref()
            .ok_or_else(|| "Screen capture is not ready".to_string())?;
        let captured = result.as_ref().map_err(|e| e.clone())?;
        let cropped = crop_selection(&captured.image, selection, viewport_width, viewport_height)?;
        let (w, h) = cropped.dimensions();
        let raw = cropped.as_raw();
        let mut out = Vec::with_capacity(8 + raw.len());
        out.extend_from_slice(&w.to_le_bytes());
        out.extend_from_slice(&h.to_le_bytes());
        out.extend_from_slice(raw);
        Ok::<Vec<u8>, String>(out)
    })
    .await
    .map_err(|e| format!("Capture sample task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(frame))
}

/// If the pin webview never reports in, release the frozen overlay from a
/// backend thread. Frontend `invoke('hide_capture_window')` can sit behind a
/// blocked `capture_pin` IPC and never run.
fn schedule_pin_overlay_release(app: AppHandle, generation: u64) -> Arc<AtomicBool> {
    let armed = Arc::new(AtomicBool::new(true));
    let timer = Arc::clone(&armed);
    std::thread::Builder::new()
        .name("markeron-pin-release".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_millis(4000));
            if timer.swap(false, Ordering::AcqRel) {
                finish_pin_capture(&app, generation);
            }
        })
        .ok();
    armed
}

#[tauri::command]
pub async fn capture_pin(
    app: AppHandle,
    state: tauri::State<'_, CaptureState>,
    generation: u64,
    selection: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
    annotation: Option<CaptureAnnotationPayload>,
) -> Result<(), String> {
    let (image, window_origin, window_scale) = state
        .snapshot()
        .ok_or_else(|| "No active capture".to_string())?;
    let Some(mut claim) = image.claim_pin() else {
        return Ok(());
    };
    // Revalidate after acquiring the claim: another request may have already
    // presented the pin and taken the session while this one held a snapshot.
    if !state.matches_generation(generation)
        || state.with(|session| Arc::ptr_eq(&session.image, &image)) != Some(true)
    {
        return Err("Capture was cancelled".into());
    }
    let image = image.clone();
    // Condvar wait must not block the async IPC worker: the overlay's safety
    // hide and Esc cancel are themselves invokes on the same webview.
    // Crop + warm wait + PNG encode on a blocking pool so the async IPC worker
    // stays free (and the overlay can keep painting「处理中…」).
    let app_for_stage = app.clone();
    let staged = tauri::async_runtime::spawn_blocking(move || {
        // Don't hold the shared preview lock while encoding or waiting for the window.
        let frame = {
            let guard = image.wait()?;
            let result = guard.as_ref().ok_or("Screen capture is not ready")?;
            result.as_ref().map_err(Clone::clone)?.image.clone()
        };
        let cropped = crop_selection_with_annotation(
            &frame,
            selection,
            viewport_width,
            viewport_height,
            annotation,
        )?;
        let background = pin_background_color(&cropped);
        let (screen_x, screen_y) = pin_screen_origin(window_origin, window_scale, selection);
        crate::pin::stage_pin(
            &app_for_stage,
            cropped,
            crate::pin::PinPlacement {
                screen_x,
                screen_y,
                scale: window_scale,
            },
            background,
            generation,
            Duration::from_millis(100),
        )
    })
    .await
    .map_err(|e| format!("Capture pin task failed: {e}"))??;

    if !state.is_active() || state.generation() != generation {
        let _ = std::fs::remove_file(&staged.bmp_path);
        app.state::<crate::pin::PinManager>().remove(&staged.label);
        // A cancellation just after the warm slot was claimed can no longer
        // find that hidden window in the warm slot.
        if staged.used_warm {
            if let Some(window) = app.get_webview_window(&staged.label) {
                let _ = window.destroy();
            }
        }
        return Err("Capture was cancelled".into());
    }

    let watchdog = schedule_pin_overlay_release(app.clone(), generation);
    let pin_label = crate::pin::present_staged_pin(&app, staged).inspect_err(|_| {
        watchdog.store(false, Ordering::Release);
    })?;
    if state.generation() != generation {
        // Esc won the race after the pin window was created — drop it.
        if let Some(window) = app.get_webview_window(&pin_label) {
            crate::pin::pin_close(app.clone(), window);
        }
        return Err("Capture was cancelled".into());
    }

    claim.presented = true;
    crate::pin::schedule_ensure_pin_visible(app.clone(), pin_label, generation);
    Ok(())
}

/// Average colour of the pinned region.
///
/// A pin window uses this as its webview background so the first composited
/// frame (before the decoded image is shown) blends into the image instead of
/// flashing white or dark.
pub(crate) fn pin_background_color(image: &RgbaImage) -> tauri::window::Color {
    const MAX_SAMPLES: usize = 8192;

    let raw = image.as_raw();
    let pixels = raw.len() / 4;
    let step = (pixels / MAX_SAMPLES).max(1);
    let mut sums = [0u64; 3];
    let mut count = 0u64;
    let mut index = 0usize;
    while index < pixels {
        let offset = index * 4;
        sums[0] += raw[offset] as u64;
        sums[1] += raw[offset + 1] as u64;
        sums[2] += raw[offset + 2] as u64;
        count += 1;
        index += step;
    }
    if count == 0 {
        return tauri::window::Color(17, 17, 17, 255);
    }
    tauri::window::Color(
        (sums[0] / count) as u8,
        (sums[1] / count) as u8,
        (sums[2] / count) as u8,
        255,
    )
}

fn new_preview_path() -> Result<std::path::PathBuf, String> {
    let dir = std::env::temp_dir().join("MarkerOn");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create capture preview dir: {e}"))?;

    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let is_preview = path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    name.starts_with("capture-preview-")
                        && (name.ends_with(".png") || name.ends_with(".bmp"))
                });
            if is_preview {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    Ok(dir.join(format!("capture-preview-{stamp}.png")))
}

/// Display-only freeze frame at the capture's native pixel resolution.
///
/// Do not resize to CSS pixels: the overlay draws the image over the monitor in
/// device pixels, so a downscaled preview is resampled back up and looks soft on
/// scaled displays. Pin/copy still use the untouched `CaptureResult` image.
fn write_preview_png(image: &RgbaImage) -> Result<String, String> {
    let path = new_preview_path()?;
    let bytes = encode_preview_png(image)?;
    std::fs::write(&path, bytes).map_err(|e| format!("Failed to write preview: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;

    fn solid(width: u32, height: u32) -> RgbaImage {
        RgbaImage::from_pixel(width, height, Rgba([12, 34, 56, 255]))
    }

    #[test]
    fn recovery_blocks_late_dispatch_and_old_attempts() {
        let state = CaptureState::default();
        state.set_active(true);
        let generation = state.next_generation();
        let key = (generation, 1);
        assert!(state.output_state().recover(key));
        assert!(state.begin_output(key).is_err());
        let second = (generation, 2);
        let old = state.begin_output(second).unwrap();
        assert!(state.output_state().recover(second));
        let third = (generation, 3);
        let _current = state.begin_output(third).unwrap();
        drop(old);
        assert!(state.output_state().recover(second));
        assert!(!state.transition(second, OutputPhase::Committing));
        assert!(state.output_live(third));
    }

    #[test]
    fn picker_and_commit_are_exempt_but_stalled_writes_can_be_retired() {
        let key = (1, 1);
        let mut out = OutputState::default();
        assert!(out.begin(key));
        for phase in [
            OutputPhase::Picker,
            OutputPhase::Writing(Instant::now() + OUTPUT_TIMEOUT),
            OutputPhase::Committing,
        ] {
            out.phase = phase;
            assert!(!out.recover(key));
            assert!(!out.begin((1, 2)));
        }
        out.phase = OutputPhase::Writing(Instant::now());
        assert!(out.recover(key));
        assert!(out.begin((1, 2)));
        assert!(out.begin((2, 1)));
        assert!(out.recover((1, 2)));
        assert_eq!(out.key, (2, 1));
    }

    #[test]
    fn cancelled_save_preserves_existing_file_and_removes_partial_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("existing.png");
        std::fs::write(&path, b"original").unwrap();
        assert!(save_png_atomic(&path, b"partial", || false).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        save_png_atomic(&path, b"updated", || true).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"updated");
    }

    #[test]
    fn stalled_output_expires_without_a_webview_response() {
        let (tx, rx) = std::sync::mpsc::channel();
        let _guard = arm_deadline(Duration::from_millis(5), move || tx.send(()).unwrap()).unwrap();
        rx.recv_timeout(Duration::from_secs(2)).unwrap();
    }

    #[test]
    fn completed_output_disarms_recovery_immediately() {
        let (tx, rx) = std::sync::mpsc::channel();
        let guard = arm_deadline(Duration::from_secs(10), move || tx.send(()).unwrap()).unwrap();
        drop(guard);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(2)),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
    }

    #[test]
    fn duplicate_pin_is_excluded_but_a_failed_attempt_can_retry() {
        let frame = CaptureImage::new();
        let first = frame.claim_pin().unwrap();
        assert!(frame.claim_pin().is_none());
        drop(first);
        let mut retry = frame.claim_pin().unwrap();
        retry.presented = true;
        drop(retry);
        assert!(frame.claim_pin().is_none());
    }

    #[test]
    fn only_the_matching_completion_can_consume_the_original_overlay() {
        let state = CaptureState::default();
        for mode in [
            OverlayMode::Hidden,
            OverlayMode::Drawing,
            OverlayMode::Penetration,
            OverlayMode::Preserved,
        ] {
            let generation = state.next_generation();
            state.set(CaptureSession {
                generation,
                resume_overlay: (mode != OverlayMode::Hidden)
                    .then_some(ResumeOverlay { mode, bounds: None }),
                image: Arc::new(CaptureImage::new()),
                window_origin: (0, 0),
                window_scale: 1.0,
                settings_was_focused: false,
                toolbar_was_visible: true,
                default_selection: SelectionRect {
                    x: 0.0,
                    y: 0.0,
                    width: 100.0,
                    height: 100.0,
                },
                window_bounds: Vec::new(),
                focus_target: None,
                bake_ink: mode != OverlayMode::Hidden,
            });
            assert!(state.take_for_finish(generation - 1).is_none());
            let session = state.take_for_finish(generation).unwrap();
            assert_eq!(
                session
                    .resume_overlay
                    .map(|s| s.mode)
                    .unwrap_or(OverlayMode::Hidden),
                mode
            );
            assert!(session.toolbar_was_visible);
            assert!(state.take_for_finish(generation).is_none());
        }
    }

    fn active_capture_with_window_bounds() -> CaptureState {
        let state = CaptureState::default();
        let generation = state.next_generation();
        state.set(CaptureSession {
            generation,
            resume_overlay: None,
            image: Arc::new(CaptureImage::new()),
            window_origin: (0, 0),
            window_scale: 1.0,
            settings_was_focused: false,
            toolbar_was_visible: true,
            default_selection: SelectionRect {
                x: 0.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            window_bounds: vec![SelectionRect {
                x: 0.0,
                y: 0.0,
                width: 400.0,
                height: 300.0,
            }],
            focus_target: None,
            bake_ink: true,
        });

        state.set_active(true);
        state
    }

    #[test]
    fn delayed_prewarm_skips_cancelled_and_replaced_captures() {
        let state = active_capture_with_window_bounds();
        let generation = state.generation();
        assert!(state.can_prewarm(generation));
        state.set_active(false);
        assert!(!state.can_prewarm(generation));
        let next = state.next_generation();
        state.set_active(true);
        assert!(!state.can_prewarm(generation));
        // The next capture has not installed its session yet.
        assert!(!state.can_prewarm(next));
    }

    #[test]
    fn delayed_prewarm_skips_a_pin_already_in_progress_or_a_finished_session() {
        let state = active_capture_with_window_bounds();
        let generation = state.generation();
        let (image, _, _) = state.snapshot().unwrap();
        let claim = image.claim_pin().unwrap();
        assert!(!state.can_prewarm(generation));
        drop(claim);
        assert!(state.can_prewarm(generation));
        state.take_for_finish(generation).unwrap();
        assert!(!state.can_prewarm(generation));
    }

    #[test]
    fn zoom_frame_drops_frozen_window_hover_bounds() {
        let state = active_capture_with_window_bounds();
        state.clear_window_bounds();
        let bounds = state.with(|session| session.window_bounds.clone()).unwrap();
        assert!(bounds.is_empty());
    }

    #[test]
    fn frozen_window_hit_test_prefers_the_frontmost_rect() {
        let bounds = vec![
            SelectionRect {
                x: 0.0,
                y: 0.0,
                width: 400.0,
                height: 300.0,
            },
            SelectionRect {
                x: 200.0,
                y: 100.0,
                width: 400.0,
                height: 300.0,
            },
        ];
        let front = frozen_rect_at(&bounds, 250.0, 150.0).unwrap();
        assert_eq!((front.x, front.width), (0.0, 400.0));
        let back_only = frozen_rect_at(&bounds, 450.0, 350.0).unwrap();
        assert_eq!((back_only.x, back_only.width), (200.0, 400.0));
        assert!(frozen_rect_at(&bounds, 900.0, 700.0).is_none());
    }

    #[test]
    fn work_area_selection_excludes_a_bottom_taskbar() {
        let rect = work_area_selection((0, 0), 1.0, (1440.0, 900.0), Some((0, 0, 1440, 852)));
        assert_eq!(
            (rect.x, rect.y, rect.width, rect.height),
            (0.0, 0.0, 1440.0, 852.0)
        );
    }

    #[test]
    fn overlay_css_size_matches_platform_coordinate_space() {
        let rect = (0, 0, 2880, 1800);
        let (width, height) = overlay_css_size(rect, 2.0);
        #[cfg(target_os = "macos")]
        assert_eq!((width, height), (2880.0, 1800.0));
        #[cfg(not(target_os = "macos"))]
        assert_eq!((width, height), (1440.0, 900.0));
    }

    #[test]
    fn work_area_selection_handles_side_and_negative_origins() {
        let rect = work_area_selection((0, 0), 1.0, (1440.0, 900.0), Some((0, 0, 1400, 900)));
        assert_eq!((rect.x, rect.width), (0.0, 1400.0));

        let rect = work_area_selection(
            (-1920, 0),
            1.0,
            (1920.0, 1080.0),
            Some((-1920, 0, 1920, 1040)),
        );
        assert_eq!((rect.width, rect.height), (1920.0, 1040.0));
    }

    #[test]
    fn degenerate_work_area_falls_back_to_full_monitor() {
        let rect = work_area_selection((0, 0), 1.0, (1440.0, 900.0), Some((0, 0, 1440, 0)));
        assert_eq!((rect.width, rect.height), (1440.0, 900.0));

        let rect = work_area_selection((0, 0), 1.0, (1440.0, 900.0), None);
        assert_eq!((rect.width, rect.height), (1440.0, 900.0));
    }

    #[test]
    fn pin_background_is_the_image_average() {
        let mut image = RgbaImage::from_pixel(4, 4, Rgba([0, 0, 0, 255]));
        image.put_pixel(0, 0, Rgba([255, 255, 255, 255]));

        let color = pin_background_color(&image);

        assert_eq!((color.0, color.1, color.2, color.3), (15, 15, 15, 255));
    }

    #[test]
    fn selection_maps_css_pixels_to_image_pixels() {
        let image = solid(200, 100);
        let out = crop_selection(
            &image,
            SelectionRect {
                x: 10.0,
                y: 10.0,
                width: 50.0,
                height: 20.0,
            },
            100.0,
            50.0,
        )
        .unwrap();
        assert_eq!(out.dimensions(), (100, 40));
    }

    #[test]
    fn selection_is_normalized_when_dragged_backwards() {
        let image = solid(100, 100);
        let out = crop_selection(
            &image,
            SelectionRect {
                x: 80.0,
                y: 70.0,
                width: -40.0,
                height: -30.0,
            },
            100.0,
            100.0,
        )
        .unwrap();
        assert_eq!(out.dimensions(), (40, 30));
    }

    #[test]
    fn selection_is_clamped_to_the_image() {
        let image = solid(100, 100);
        let out = crop_selection(
            &image,
            SelectionRect {
                x: 90.0,
                y: 90.0,
                width: 40.0,
                height: 40.0,
            },
            100.0,
            100.0,
        )
        .unwrap();
        assert_eq!(out.dimensions(), (10, 10));
    }

    #[test]
    fn tiny_selection_is_rejected() {
        let image = solid(100, 100);
        let err = crop_selection(
            &image,
            SelectionRect {
                x: 10.0,
                y: 10.0,
                width: 1.0,
                height: 1.0,
            },
            100.0,
            100.0,
        )
        .unwrap_err();
        assert!(err.contains("too small"));
    }

    #[test]
    fn pin_origin_scales_css_selection_to_physical_screen() {
        let origin = pin_screen_origin(
            (100, 200),
            2.0,
            SelectionRect {
                x: 10.0,
                y: 20.0,
                width: 30.0,
                height: 40.0,
            },
        );
        assert_eq!(origin, (120, 240));
    }

    #[test]
    fn pin_origin_normalizes_a_backwards_selection() {
        let origin = pin_screen_origin(
            (-50, 10),
            1.5,
            SelectionRect {
                x: 40.0,
                y: 50.0,
                width: -20.0,
                height: -30.0,
            },
        );
        assert_eq!(origin, (-20, 40));
    }

    #[test]
    fn only_a_same_monitor_height_grow_counts_as_the_capture_stretch() {
        use tauri::{PhysicalPosition as P, PhysicalSize as S};
        let full = (P::new(0, 0), S::new(1920, 1080));
        // Drawing overlay is 1px short; the capture stretched it to the monitor.
        assert!(capture_only_grew_height(
            full,
            (P::new(0, 0), S::new(1920, 1079))
        ));
        // Already full height (overlay covered a fullscreen app): nothing to defer.
        assert!(!capture_only_grew_height(full, full));
        // Capture opened on another monitor: the overlay must move back now.
        assert!(!capture_only_grew_height(
            full,
            (P::new(1920, 0), S::new(1920, 1079))
        ));
        assert!(!capture_only_grew_height(
            full,
            (P::new(0, 0), S::new(2560, 1079))
        ));
    }

    #[test]
    fn empty_viewport_is_rejected() {
        let image = solid(100, 100);
        let err = crop_selection(
            &image,
            SelectionRect {
                x: 0.0,
                y: 0.0,
                width: 10.0,
                height: 10.0,
            },
            0.0,
            100.0,
        )
        .unwrap_err();
        assert!(err.contains("viewport"));
    }

    #[test]
    fn composite_ink_handles_partial_alpha_without_overflow() {
        // Intermediate `dst_c * (255 - src_a) * dst_a` exceeds u16; must use u32.
        let mut desktop = RgbaImage::from_pixel(2, 2, Rgba([255, 255, 255, 255]));
        let ink = RgbaImage::from_pixel(2, 2, Rgba([200, 40, 40, 180]));
        composite_ink_onto_desktop(&mut desktop, &ink);
        let px = *desktop.get_pixel(0, 0);
        assert_eq!(px.0[3], 255);
        assert!(
            px.0[0] > 180,
            "red channel should lean toward ink: {:?}",
            px.0
        );
        assert!(px.0[1] < 120, "green should drop under red ink: {:?}", px.0);
    }

    #[test]
    fn composite_ink_opaque_overwrites_desktop() {
        let mut desktop = RgbaImage::from_pixel(1, 1, Rgba([10, 20, 30, 255]));
        let ink = RgbaImage::from_pixel(1, 1, Rgba([240, 10, 10, 255]));
        composite_ink_onto_desktop(&mut desktop, &ink);
        assert_eq!(*desktop.get_pixel(0, 0), Rgba([240, 10, 10, 255]));
    }

    #[test]
    fn uniform_black_requires_every_sample_to_be_dark() {
        let black = RgbaImage::from_pixel(256, 256, Rgba([0, 0, 0, 255]));
        assert!(is_uniformly_black(&black));

        // Near-black is still black after compression/scaling.
        let near_black = RgbaImage::from_pixel(64, 64, Rgba([5, 5, 5, 255]));
        assert!(is_uniformly_black(&near_black));

        // The origin is always sampled.
        let mut with_content = black.clone();
        with_content.put_pixel(0, 0, Rgba([200, 200, 200, 255]));
        assert!(!is_uniformly_black(&with_content));

        let gray = RgbaImage::from_pixel(64, 64, Rgba([128, 128, 128, 255]));
        assert!(!is_uniformly_black(&gray));
    }

    #[test]
    fn preview_png_data_url_round_trips_and_rejects_other_paths() {
        let dir = std::env::temp_dir().join("MarkerOn");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("capture-preview-unittest.png");
        let bytes = encode_preview_png(&solid(2, 2)).unwrap();
        assert!(bytes.starts_with(b"\x89PNG\r\n\x1a\n"));
        std::fs::write(&path, &bytes).unwrap();
        let url = preview_file_data_url(&path).unwrap();
        assert!(url.starts_with("data:image/png;base64,"));
        let decoded = image::load_from_memory(&bytes).unwrap().to_rgba8();
        assert_eq!(decoded.dimensions(), (2, 2));
        assert_eq!(decoded.get_pixel(0, 0).0[3], 255);
        assert!(preview_file_data_url(&dir.join("notes.txt")).is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn opaque_full_frame_layer_replaces_the_desktop() {
        let desktop = RgbaImage::from_pixel(3, 2, Rgba([0, 0, 0, 255]));
        let zoom = RgbaImage::from_pixel(3, 2, Rgba([10, 20, 30, 255]));
        let baked = bake_ink_layer(
            desktop,
            InkLayer {
                image: zoom.clone(),
                offset_x: 0,
                offset_y: 0,
                opaque: true,
            },
        );
        assert_eq!(baked, zoom);
    }

    #[test]
    fn opaque_layer_of_another_size_is_still_scaled_and_blended() {
        let desktop = RgbaImage::from_pixel(4, 4, Rgba([0, 0, 0, 255]));
        let zoom = RgbaImage::from_pixel(2, 2, Rgba([200, 0, 0, 255]));
        let baked = bake_ink_layer(
            desktop,
            InkLayer {
                image: zoom,
                offset_x: 0,
                offset_y: 0,
                opaque: true,
            },
        );
        assert_eq!(baked.dimensions(), (4, 4));
        assert_eq!(*baked.get_pixel(3, 3), Rgba([200, 0, 0, 255]));
    }

    #[test]
    fn wait_ink_overlay_distinguishes_empty_submit_from_timeout() {
        let state = CaptureState::default();
        let gen = state.next_generation();
        state.set_active(true);

        // Explicit empty submit must resolve as Empty rather than TimedOut.
        state.submit_ink_overlay(gen, None);
        assert!(matches!(
            state.wait_ink_overlay(gen, Duration::from_millis(50)),
            InkWaitOutcome::Empty
        ));

        // No submission before deadline resolves as TimedOut.
        assert!(matches!(
            state.wait_ink_overlay(gen, Duration::from_millis(10)),
            InkWaitOutcome::TimedOut
        ));

        // Opaque zoom frame resolves as Layer with opaque=true.
        state.submit_ink_overlay(
            gen,
            Some(InkLayer {
                image: RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255])),
                offset_x: 0,
                offset_y: 0,
                opaque: true,
            }),
        );
        match state.wait_ink_overlay(gen, Duration::from_millis(50)) {
            InkWaitOutcome::Layer(layer) => {
                assert!(layer.opaque);
                assert_eq!(layer.image.dimensions(), (2, 2));
            }
            other => panic!("expected opaque layer, got {other:?}"),
        }
    }

    #[test]
    fn wait_ink_overlay_wakes_immediately_when_capture_is_cancelled() {
        let state = CaptureState::default();
        let gen = state.next_generation();
        state.set_active(true);

        let canceller = state.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            canceller.set_active(false);
            canceller.clear_ink_overlay();
        });

        let started = Instant::now();
        let outcome = state.wait_ink_overlay(gen, Duration::from_secs(3));
        assert!(matches!(outcome, InkWaitOutcome::TimedOut));
        assert!(
            started.elapsed() < Duration::from_millis(500),
            "cancel should wake wait_ink_overlay without waiting for full timeout"
        );
    }

    #[test]
    fn fit_opaque_frame_resizes_drawing_height_shortfall_to_monitor_size() {
        // Windows drawing overlay sits 1px short of the monitor height (H-1).
        let zoom = RgbaImage::from_pixel(4, 3, Rgba([40, 80, 120, 255]));
        let fitted = fit_opaque_frame(zoom, (4, 4));
        assert_eq!(fitted.dimensions(), (4, 4));
        assert_eq!(*fitted.get_pixel(0, 3), Rgba([40, 80, 120, 255]));
    }

    #[test]
    fn sparse_ink_layer_is_blended_over_the_desktop() {
        let desktop = RgbaImage::from_pixel(2, 2, Rgba([0, 0, 0, 255]));
        let mut ink = RgbaImage::from_pixel(2, 2, Rgba([0, 0, 0, 0]));
        ink.put_pixel(1, 1, Rgba([0, 255, 0, 255]));
        let baked = bake_ink_layer(
            desktop,
            InkLayer {
                image: ink,
                offset_x: 0,
                offset_y: 0,
                opaque: false,
            },
        );
        assert_eq!(*baked.get_pixel(1, 1), Rgba([0, 255, 0, 255]));
        assert_eq!(*baked.get_pixel(0, 0), Rgba([0, 0, 0, 255]));
    }

    #[test]
    fn composite_ink_layer_respects_offset_and_skips_empty_margins() {
        let mut desktop = RgbaImage::from_pixel(4, 4, Rgba([0, 0, 0, 255]));
        let mut ink = RgbaImage::from_pixel(2, 2, Rgba([0, 0, 0, 0]));
        ink.put_pixel(0, 0, Rgba([255, 0, 0, 255]));
        composite_ink_layer_onto_desktop(
            &mut desktop,
            &InkLayer {
                image: ink,
                offset_x: 1,
                offset_y: 2,
                opaque: false,
            },
        );
        assert_eq!(*desktop.get_pixel(1, 2), Rgba([255, 0, 0, 255]));
        assert_eq!(*desktop.get_pixel(0, 0), Rgba([0, 0, 0, 255]));
        assert_eq!(*desktop.get_pixel(2, 2), Rgba([0, 0, 0, 255]));
    }

    #[test]
    fn crop_selection_with_annotation_blends_overlapping_ink_and_clips_outside() {
        use base64::Engine;

        let desktop = RgbaImage::from_pixel(10, 10, Rgba([10, 20, 30, 255]));
        // 4x4 annotation patch at (2, 2) on a 10x10 canvas; selection is (4, 4, 4, 4).
        let mut ink = RgbaImage::from_pixel(4, 4, Rgba([0, 0, 0, 0]));
        ink.put_pixel(0, 0, Rgba([255, 0, 0, 255])); // (2,2) -> outside selection
        ink.put_pixel(3, 3, Rgba([0, 255, 0, 255])); // (5,5) -> (1,1) inside selection
        let payload = CaptureAnnotationPayload {
            rgba_base64: Some(base64::engine::general_purpose::STANDARD.encode(ink.as_raw())),
            png_base64: None,
            width: Some(4),
            height: Some(4),
            offset_x: Some(2),
            offset_y: Some(2),
            canvas_width: Some(10),
            canvas_height: Some(10),
        };
        let cropped = crop_selection_with_annotation(
            &desktop,
            SelectionRect {
                x: 4.0,
                y: 4.0,
                width: 4.0,
                height: 4.0,
            },
            10.0,
            10.0,
            Some(payload),
        )
        .unwrap();
        assert_eq!(cropped.dimensions(), (4, 4));
        assert_eq!(*cropped.get_pixel(1, 1), Rgba([0, 255, 0, 255]));
        assert_eq!(*cropped.get_pixel(0, 0), Rgba([10, 20, 30, 255]));
    }

    #[test]
    fn crop_selection_with_annotation_scales_when_canvas_differs_from_source() {
        use base64::Engine;

        let desktop = RgbaImage::from_pixel(8, 8, Rgba([0, 0, 0, 255]));
        let ink = RgbaImage::from_pixel(2, 2, Rgba([0, 128, 255, 255]));
        let payload = CaptureAnnotationPayload {
            rgba_base64: Some(base64::engine::general_purpose::STANDARD.encode(ink.as_raw())),
            png_base64: None,
            width: Some(2),
            height: Some(2),
            offset_x: Some(2),
            offset_y: Some(2),
            canvas_width: Some(4),
            canvas_height: Some(4),
        };
        let cropped = crop_selection_with_annotation(
            &desktop,
            SelectionRect {
                x: 4.0,
                y: 4.0,
                width: 4.0,
                height: 4.0,
            },
            8.0,
            8.0,
            Some(payload),
        )
        .unwrap();
        assert_eq!(cropped.dimensions(), (4, 4));
        assert_eq!(*cropped.get_pixel(2, 2), Rgba([0, 128, 255, 255]));
    }

    #[test]
    fn capture_save_file_name_sanitizes_invalid_input() {
        assert_eq!(
            capture_save_file_name(Some("MarkerOn-20261214-110200.png".into())),
            "MarkerOn-20261214-110200.png"
        );
        assert_eq!(
            capture_save_file_name(Some("../evil.png".into())),
            "MarkerOn-capture.png"
        );
        assert_eq!(capture_save_file_name(None), "MarkerOn-capture.png");
    }
}
