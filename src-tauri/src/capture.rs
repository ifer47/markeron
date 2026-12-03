use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use image::{imageops, ImageEncoder, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::clipboard;

pub(crate) const OVERLAY_LABEL: &str = "overlay";
const MIN_SELECTION_PX: u32 = 2;
/// A shortcut has no tray menu to dismiss; a tray click needs a little longer
/// for the menu fade. Both sleeps run on the background capture thread.
const SHORTCUT_SETTLE_MS: u64 = 32;
const TRAY_SETTLE_MS: u64 = 120;
/// FE PNG export + IPC can exceed a couple frames on large canvases. Wall-clock
/// cost is overlapped with BitBlt (`desktop_join`), so this can stay generous
/// without blocking the freeze (and therefore Alt+D) longer than needed.
const INK_WAIT_MS: u64 = 450;
/// Extra window after BitBlt joins in case submit lands just after the first wait.
const INK_GRACE_MS: u64 = 150;
const CAPTURE_WAIT_TIMEOUT: Duration = Duration::from_secs(10);

type MonitorRect = (i32, i32, u32, u32);

struct ChromeGuard<'a> {
    app: &'a AppHandle,
    restore_settings: bool,
    restore_toolbar: bool,
}

impl Drop for ChromeGuard<'_> {
    fn drop(&mut self) {
        if self.restore_settings {
            if let Some(settings) = self.app.get_webview_window("settings") {
                let _ = settings.show();
            }
        }
        if self.restore_toolbar {
            crate::set_toolbar_window_visible(self.app, true);
        }
    }
}

/// Clears `active` if start_capture bails after marking the session live.
struct CaptureActiveGuard<'a> {
    state: &'a CaptureState,
    disarm: bool,
}

impl Drop for CaptureActiveGuard<'_> {
    fn drop(&mut self) {
        if !self.disarm {
            self.state.set_active(false);
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct PendingChrome {
    restore_settings: bool,
    restore_toolbar: bool,
}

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
}

impl CaptureImage {
    fn new() -> Self {
        Self {
            data: Mutex::new(None),
            ready: Condvar::new(),
        }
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
    image: Arc<CaptureImage>,
    /// Physical top-left of the overlay window (Tauri `outer_position`).
    window_origin: (i32, i32),
    window_scale: f64,
    settings_was_visible: bool,
    toolbar_was_visible: bool,
    /// Resting selection (monitor work area, in overlay CSS pixels).
    default_selection: SelectionRect,
    /// Freeze includes composited drawing ink — keep FE holdDrawing until preview paints.
    bake_ink: bool,
}

/// Drawing pixels submitted by the overlay for the current capture generation.
struct PendingInk {
    generation: u64,
    /// `None` means the frontend reported "no pixels" (empty canvas).
    layer: Option<InkLayer>,
}

/// Cropped (or full) ink layer placed at a physical-pixel offset on the desktop.
struct InkLayer {
    image: RgbaImage,
    offset_x: u32,
    offset_y: u32,
}

/// Session state is shared with the overlay-window event handlers.
#[derive(Clone, Default)]
pub struct CaptureState {
    inner: Arc<Mutex<Option<CaptureSession>>>,
    active: Arc<AtomicBool>,
    generation: Arc<AtomicU64>,
    /// Set once the capture UI is shown and focused.
    overlay_ready: Arc<AtomicBool>,
    /// Generation for which a warm pin webview was already scheduled. Stops the
    /// UI watchdog from spawning multiple WebView2 instances per Alt+S.
    prewarm_generation: Arc<AtomicU64>,
    /// Chrome to restore after pin/copy finishes (not while the overlay is up).
    pending_chrome: Arc<Mutex<Option<PendingChrome>>>,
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

    fn take(&self) -> Option<CaptureSession> {
        self.inner.lock().ok()?.take()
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

    fn defer_chrome_from(&self, session: &CaptureSession) {
        if !session.settings_was_visible && !session.toolbar_was_visible {
            return;
        }
        let Ok(mut slot) = self.pending_chrome.lock() else {
            return;
        };
        let existing = slot.take().unwrap_or_default();
        *slot = Some(PendingChrome {
            restore_settings: existing.restore_settings || session.settings_was_visible,
            restore_toolbar: existing.restore_toolbar || session.toolbar_was_visible,
        });
    }

    fn take_pending_chrome(&self) -> Option<PendingChrome> {
        self.pending_chrome.lock().ok()?.take()
    }

    /// Fold an interrupted pin/copy chrome restore into the next session flags.
    fn merge_pending_chrome(&self, settings: bool, toolbar: bool) -> (bool, bool) {
        let pending = self.take_pending_chrome().unwrap_or_default();
        (
            settings || pending.restore_settings,
            toolbar || pending.restore_toolbar,
        )
    }

    fn matches_generation(&self, generation: u64) -> bool {
        self.is_active() && self.generation() == generation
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
    fn wait_ink_overlay(&self, generation: u64, timeout: Duration) -> Option<InkLayer> {
        let Ok(mut slot) = self.ink_overlay.0.lock() else {
            return None;
        };
        let deadline = Instant::now() + timeout;
        loop {
            match slot.as_ref() {
                Some(pending) if pending.generation == generation => {
                    return slot.take().and_then(|p| p.layer);
                }
                Some(pending) if pending.generation > generation => return None,
                _ => {}
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return None;
            }
            match self.ink_overlay.1.wait_timeout(slot, remaining) {
                Ok((guard, wait)) => {
                    slot = guard;
                    if wait.timed_out() {
                        break;
                    }
                }
                Err(_) => return None,
            }
        }
        match slot.as_ref() {
            Some(pending) if pending.generation == generation => slot.take().and_then(|p| p.layer),
            _ => None,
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
        let s = crate::i18n::strings();
        let _ = app
            .dialog()
            .message(err)
            .title(s.capture_failed)
            .blocking_show();
    }
    result
}

/// Monitor work area under the cursor, in physical pixels.
fn cursor_work_area(app: &AppHandle) -> Option<(i32, i32, u32, u32)> {
    let cursor = app.cursor_position().ok()?;
    let monitor = app.monitor_from_point(cursor.x, cursor.y).ok()??;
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

/// True when the overlay is showing annotation ink that Alt+S should bake into
/// the freeze frame (drawing / penetration / preserved).
fn overlay_has_captureable_ink(app: &AppHandle) -> bool {
    let app_state = app.state::<crate::config::AppState>();
    matches!(
        crate::overlay::current_mode(&app_state),
        crate::overlay::OverlayMode::Drawing
            | crate::overlay::OverlayMode::Penetration
            | crate::overlay::OverlayMode::Preserved
    )
}

fn set_overlay_excluded_from_capture(overlay: &tauri::WebviewWindow, exclude: bool) {
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = overlay.hwnd() {
        let _ = crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, exclude);
    }
    #[cfg(target_os = "macos")]
    if exclude {
        crate::macos::exclude_window_ns_from_capture(overlay);
    } else {
        crate::macos::include_window_ns_in_capture(overlay);
    }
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
    state.clear();

    // Bump before suppress so pin hide/restore is keyed to this session and a
    // late restore from the previous generation cannot steal the list.
    let generation = state.next_generation();
    state.set_overlay_ready(false);
    // Mark active before chrome teardown so Alt+D routes to the capture UI
    // instead of pin-from-clipboard during the startup gap.
    state.set_active(true);
    let mut active_guard = CaptureActiveGuard {
        state: &state,
        disarm: false,
    };

    // Keep existing pins visible above the freeze, but click-through so they
    // do not steal selection (pins are already excluded from BitBlt/xcap).
    crate::pin::suppress_pins_for_capture(app, generation);

    // Sample chrome visibility before hiding the toolbar.
    let settings_was_visible = app
        .get_webview_window("settings")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let toolbar_was_visible = app
        .get_webview_window("toolbar")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let (settings_was_visible, toolbar_was_visible) =
        state.merge_pending_chrome(settings_was_visible, toolbar_was_visible);

    // When ink is on screen, keep the drawing overlay visually painted (no flash)
    // but exclude it from BitBlt/xcap — WebView2 ink is composited from a PNG the
    // frontend exports. Without ink, tuck the overlay away like a clean desktop
    // capture.
    let include_ink = overlay_has_captureable_ink(app);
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

    if settings_was_visible {
        if let Some(settings) = app.get_webview_window("settings") {
            settings.hide().ok();
        }
    }
    if toolbar_was_visible {
        crate::set_toolbar_window_visible(app, false);
    }
    // Restore MarkerOn chrome if any step below fails; the session owns the
    // responsibility once the overlay is up.
    let mut chrome_guard = ChromeGuard {
        app,
        restore_settings: settings_was_visible,
        restore_toolbar: toolbar_was_visible,
    };

    let rect = cursor_monitor_rect()?;
    let overlay = app
        .get_webview_window(OVERLAY_LABEL)
        .ok_or_else(|| "Overlay window is missing".to_string())?;
    apply_overlay_rect(&overlay, rect)?;
    crate::overlay::reassert_overlay_transparency(app);
    let window_scale = overlay
        .scale_factor()
        .map_err(|e| format!("Failed to read overlay scale: {e}"))?;
    let origin = overlay
        .outer_position()
        .map_err(|e| format!("Failed to read overlay position: {e}"))?;

    // Always exclude the overlay from GDI/xcap: selection chrome must stay out
    // of the freeze, and drawing ink is baked in via submit_capture_ink instead.
    set_overlay_excluded_from_capture(&overlay, true);

    let (full_width, full_height) = overlay_css_size(rect, window_scale);
    let default_selection = work_area_selection(
        (origin.x, origin.y),
        window_scale,
        (full_width, full_height),
        cursor_work_area(app),
    );

    let image = Arc::new(CaptureImage::new());
    state.set(CaptureSession {
        image: image.clone(),
        window_origin: (origin.x, origin.y),
        window_scale,
        settings_was_visible,
        toolbar_was_visible,
        default_selection,
        bake_ink: include_ink,
    });

    // Start the warm pin webview as soon as the session exists so Alt+D does not
    // wait on a cold WebView2 create after the user finishes selecting.
    if state.claim_prewarm(generation) {
        let app_for_warm = app.clone();
        std::thread::Builder::new()
            .name("markeron-pin-prewarm".into())
            .spawn(move || {
                crate::pin::prewarm_capture_pin(&app_for_warm);
            })
            .ok();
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
            // is not "wait for PNG, then capture" end-to-end.
            let desktop_join = if include_ink {
                Some(std::thread::spawn(move || capture_monitor_image(rect)))
            } else {
                None
            };

            let mut ink = if include_ink {
                ink_state.wait_ink_overlay(
                    capture_generation,
                    Duration::from_millis(INK_WAIT_MS),
                )
            } else {
                None
            };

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

            // A newer Alt+S replaced this session while we waited.
            if !capture_session_still_live(&app_for_capture, capture_generation) {
                return;
            }
            // The tray flyout and tooltips ignore focus changes; hide them so
            // they are not part of the frozen screenshot.
            #[cfg(target_os = "windows")]
            crate::win32::hide_shell_popups();

            // GDI preview skips ink compositing — only use it when we are not
            // baking drawing pixels into the freeze. Encode at the native
            // monitor resolution: downscaling to CSS pixels makes text soft on
            // 125% / 150% / Retina displays once the webview scales it back up.
            let mut preview_path: Option<String> = None;
            #[cfg(target_os = "windows")]
            if !include_ink {
                if let Ok(path) = new_preview_path() {
                    if crate::win32::capture_preview_png(
                        rect.0,
                        rect.1,
                        rect.2,
                        rect.3,
                        &path,
                    )
                    .is_some()
                    {
                        let path = path.to_string_lossy().into_owned();
                        preview_path = Some(path.clone());
                        if capture_session_still_live(&app_for_capture, capture_generation) {
                            let _ = app_for_capture.emit_to(
                                OVERLAY_LABEL,
                                "capture-preview-ready",
                                path,
                            );
                        }
                    }
                }
            }

            if !capture_session_still_live(&app_for_capture, capture_generation) {
                return;
            }

            let captured = if let Some(join) = desktop_join {
                match join.join() {
                    Ok(result) => result,
                    Err(_) => Err("Desktop capture thread panicked".into()),
                }
            } else {
                capture_monitor_image(rect)
            };

            // Late FE submit often lands during BitBlt; give it one more chance
            // before publishing a pin/copy buffer without ink.
            if include_ink && ink.is_none() {
                ink = ink_state.wait_ink_overlay(
                    capture_generation,
                    Duration::from_millis(INK_GRACE_MS),
                );
            }
            if include_ink && ink.is_none() {
                tracing::warn!(
                    "bake-ink capture gen={capture_generation} published without drawing pixels"
                );
            }

            match captured {
                Ok(mut image) => {
                    if !capture_session_still_live(&app_for_capture, capture_generation) {
                        return;
                    }
                    if let Some(ink) = ink {
                        composite_ink_layer_onto_desktop(&mut image, &ink);
                    }
                    if !capture_session_still_live(&app_for_capture, capture_generation) {
                        return;
                    }
                    // Publish before encoding the CSS preview so Alt+D can crop
                    // as soon as ink is baked — preview encoding is display-only.
                    let image = Arc::new(image);
                    capture_image.publish(Ok(CaptureResult {
                        image: image.clone(),
                        preview_path: preview_path.clone(),
                    }));
                    if capture_session_still_live(&app_for_capture, capture_generation) {
                        if let Some(overlay) =
                            app_for_capture.get_webview_window(OVERLAY_LABEL)
                        {
                            let _ = overlay.eval(format!(
                                "window.dispatchEvent(new CustomEvent('marketon-capture-buffer-ready', {{ detail: {{ generation: {capture_generation} }} }}))"
                            ));
                        }
                        let _ = app_for_capture.emit_to(
                            OVERLAY_LABEL,
                            "capture-buffer-ready",
                            capture_generation,
                        );
                    }
                    if preview_path.is_none() {
                        match write_preview_png(&image) {
                            Ok(path) => {
                                if capture_session_still_live(
                                    &app_for_capture,
                                    capture_generation,
                                ) {
                                    capture_image.set_preview_path(path.clone());
                                    let _ = app_for_capture.emit_to(
                                        OVERLAY_LABEL,
                                        "capture-preview-ready",
                                        path,
                                    );
                                }
                            }
                            Err(err) => {
                                tracing::warn!("capture preview write failed: {err}");
                            }
                        }
                    }
                }
                Err(err) => {
                    if capture_session_still_live(&app_for_capture, capture_generation) {
                        capture_image.publish(Err(err));
                    }
                }
            }
        });
    if let Err(err) = spawn {
        state.take();
        hide_capture_overlay(app);
        return Err(format!("Failed to start capture thread: {err}"));
    }

    chrome_guard.restore_settings = false;
    chrome_guard.restore_toolbar = false;
    active_guard.disarm = true;

    // Show selection UI immediately. Bake-ink keeps drawing painted until the
    // freeze preview loads (see App.vue holdDrawingForCapture).
    dispatch_capture_started(app, generation, include_ink);
    // Vite HMR / a late-loading overlay can drop Tauri `listen` callbacks
    // (`handlerId` errors). If the frontend never calls `show_capture_window`,
    // Alt+S looks like a no-op even though the session is active — nudge the
    // webview via DOM + a forced show when `overlay_ready` stays false.
    schedule_capture_ui_watchdog(app.clone(), generation);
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
            if state.overlay_ready.load(Ordering::SeqCst) {
                return;
            }
            let bake_ink = state.with(|session| session.bake_ink).unwrap_or(false);
            tracing::warn!("capture UI not ready after 100ms (gen={generation}); forcing show");
            // Preserve bakeInk so the FE does not drop the drawing hold mid-freeze.
            dispatch_capture_started(&app, generation, bake_ink);
            // Only one forced show: each call would otherwise schedule another
            // WebView2 prewarm and can crash the shared browser process.
            let _ = show_capture_window(app.clone(), generation);

            for delay_ms in [270_u64, 450] {
                std::thread::sleep(Duration::from_millis(delay_ms));
                let Some(state) = app.try_state::<CaptureState>() else {
                    return;
                };
                if !state.is_active() || state.generation() != generation {
                    return;
                }
                if state.overlay_ready.load(Ordering::SeqCst) {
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
    let layer = if let (Some(b64), Some(w), Some(h)) = (rgba_base64, width, height) {
        if b64.is_empty() || w == 0 || h == 0 {
            None
        } else {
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
            RgbaImage::from_raw(w, h, raw).map(|image| InkLayer {
                image,
                offset_x: ox,
                offset_y: oy,
            })
        }
    } else {
        match png_base64 {
            None => None,
            Some(b64) if b64.is_empty() => None,
            Some(b64) => {
                use base64::Engine;
                let raw = base64::engine::general_purpose::STANDARD
                    .decode(b64.trim())
                    .map_err(|e| format!("Invalid ink PNG: {e}"))?;
                let img = image::load_from_memory(&raw)
                    .map_err(|e| format!("Failed to decode ink PNG: {e}"))?
                    .to_rgba8();
                if img.width() == 0 || img.height() == 0 {
                    None
                } else {
                    Some(InkLayer {
                        image: img,
                        offset_x: ox,
                        offset_y: oy,
                    })
                }
            }
        }
    };
    state.submit_ink_overlay(generation, layer);
    Ok(())
}

fn capture_monitor_image(rect: MonitorRect) -> Result<RgbaImage, String> {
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

/// Map the CSS selection to source pixels. The viewport dimensions come from the
/// webview, which keeps the mapping correct even if the window is one pixel off
/// the monitor size or the webview has a different devicePixelRatio.
fn crop_selection(
    image: &RgbaImage,
    rect: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<RgbaImage, String> {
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

    Ok(imageops::crop_imm(image, left as u32, top as u32, width, height).to_image())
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

/// Hide the capture overlay once the pinned image is on screen.
///
/// The generation guard keeps a slow pin from closing a newer capture session.
pub fn finish_pin_capture(app: &AppHandle, generation: u64) {
    let Some(state) = app.try_state::<CaptureState>() else {
        return;
    };
    if !state.is_active() || state.generation() != generation {
        return;
    }
    hide_capture_overlay(app);
}

fn hide_capture_overlay(app: &AppHandle) {
    end_capture_ui(app, true);
}

fn end_capture_ui(app: &AppHandle, restore_pins: bool) {
    let ending_generation = app
        .try_state::<CaptureState>()
        .map(|state| state.generation())
        .unwrap_or(0);
    hide_capture_overlay_for(app, ending_generation, restore_pins);
}

fn hide_capture_overlay_for(app: &AppHandle, ending_generation: u64, restore_pins: bool) {
    crate::pin::destroy_unused_warm(app);
    if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        let _ = overlay.set_ignore_cursor_events(true);
        let _ = overlay.hide();
        #[cfg(target_os = "windows")]
        if let Ok(hwnd) = overlay.hwnd() {
            let _ = crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, false);
        }
        #[cfg(target_os = "macos")]
        crate::macos::include_window_ns_in_capture(&overlay);
    }
    let pending_chrome = app.try_state::<CaptureState>().and_then(|state| {
        state.set_active(false);
        // Bring back toolbar and settings that a pin or copy had deferred.
        if restore_pins {
            state.take_pending_chrome()
        } else {
            None
        }
    });
    // Bake-ink sessions leave Drawing mode on purpose while the freeze is up; once
    // the overlay is hidden, clear that phantom session or Ctrl+Shift+D's first
    // press only "exits" drawing and looks like a no-op.
    if let Some(app_state) = app.try_state::<crate::config::AppState>() {
        crate::overlay::sync_hidden_after_capture(app, &app_state);
    }
    let _ = app.emit_to(OVERLAY_LABEL, "capture-ended", ());
    if restore_pins {
        crate::pin::restore_pins_after_capture(app, ending_generation);
    }
    if let Some(chrome) = pending_chrome {
        flush_pending_chrome(app, chrome);
    }
}

fn flush_pending_chrome(app: &AppHandle, chrome: PendingChrome) {
    if chrome.restore_settings {
        if let Some(settings) = app.get_webview_window("settings") {
            let _ = settings.show();
        }
    }
    if chrome.restore_toolbar {
        crate::set_toolbar_window_visible(app, true);
    }
}

#[tauri::command]
pub fn hide_capture_window(app: AppHandle) {
    // Overlay safety timer / Esc helpers: ignore stale calls after the session
    // already ended so a late invoke cannot tear down a newer Alt+S capture.
    if !is_capture_active(&app) {
        return;
    }
    hide_capture_overlay(&app);
}

fn restore_chrome(app: &AppHandle, session: &CaptureSession) {
    if session.settings_was_visible {
        if let Some(settings) = app.get_webview_window("settings") {
            let _ = settings.show();
        }
    }
    if session.toolbar_was_visible {
        crate::set_toolbar_window_visible(app, true);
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
    hover_rect_at_css(session.window_origin, session.window_scale, css_x, css_y)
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
    hover_rect_at_css(session.window_origin, session.window_scale, css_x, css_y)
}

#[cfg(target_os = "windows")]
fn hover_rect_at_css(
    origin: (i32, i32),
    window_scale: f64,
    css_x: f64,
    css_y: f64,
) -> Option<SelectionRect> {
    let scale = window_scale.max(1.0);
    let screen_x = origin.0 + (css_x * scale).round() as i32;
    let screen_y = origin.1 + (css_y * scale).round() as i32;
    let (x, y, width, height) =
        crate::win32::window_rect_under_point(screen_x, screen_y, std::process::id())?;
    Some(SelectionRect {
        x: (x - origin.0) as f64 / scale,
        y: (y - origin.1) as f64 / scale,
        width: width as f64 / scale,
        height: height as f64 / scale,
    })
}

#[cfg(target_os = "macos")]
fn hover_rect_at_css(
    origin: (i32, i32),
    window_scale: f64,
    css_x: f64,
    css_y: f64,
) -> Option<SelectionRect> {
    let scale = window_scale.max(1.0);
    let origin_x = origin.0 as f64 / scale;
    let origin_y = origin.1 as f64 / scale;
    let (x, y, width, height) = crate::macos::window_rect_under_point(
        origin_x + css_x,
        origin_y + css_y,
        std::process::id() as i32,
    )?;
    Some(SelectionRect {
        x: x - origin_x,
        y: y - origin_y,
        width,
        height,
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
    let _ = overlay.set_focus();
    #[cfg(windows)]
    if let Ok(hwnd) = overlay.hwnd() {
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
    crate::pin::raise_pins_above_capture(&app);
    // Prewarm is claimed at capture start. If that thread lost the race (e.g.
    // capture ended before spawn ran), claim again here without the old 120ms
    // delay so a late show still arms a warm pin for Alt+D.
    if state.claim_prewarm(generation) {
        let app_for_warm = app.clone();
        std::thread::Builder::new()
            .name("markeron-pin-prewarm".into())
            .spawn(move || {
                crate::pin::prewarm_capture_pin(&app_for_warm);
            })
            .ok();
    }
    Ok(())
}

/// Dismiss the open capture session: hide the overlay, restore pins and chrome,
/// and bump the generation so a late pin or show cannot revive it.
fn cancel_capture(app: &AppHandle, state: &CaptureState) {
    let ending_generation = state.generation();
    let session = state.take();
    hide_capture_overlay_for(app, ending_generation, true);
    state.next_generation();
    if let Some(session) = session {
        restore_chrome(app, &session);
    }
}

#[tauri::command]
pub fn capture_cancel(app: AppHandle, state: tauri::State<'_, CaptureState>) {
    cancel_capture(&app, &state);
}

#[tauri::command]
pub async fn capture_copy(
    app: AppHandle,
    state: tauri::State<'_, CaptureState>,
    selection: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<(), String> {
    let Some((image, _, _)) = state.snapshot() else {
        return Err("No active capture".into());
    };
    let cropped = tauri::async_runtime::spawn_blocking(move || {
        let guard = image.wait()?;
        let result = guard
            .as_ref()
            .ok_or_else(|| "Screen capture is not ready".to_string())?;
        let captured = result.as_ref().map_err(|e| e.clone())?;
        crop_selection(&captured.image, selection, viewport_width, viewport_height)
    })
    .await
    .map_err(|e| format!("Capture copy task failed: {e}"))??;
    let png = tauri::async_runtime::spawn_blocking(move || encode_png(&cropped))
        .await
        .map_err(|e| format!("Capture encode task failed: {e}"))??;
    clipboard::copy_png_bytes(&png)?;

    let ending_generation = state.generation();
    if let Some(session) = state.take() {
        state.defer_chrome_from(&session);
    }
    // End the session here so a failed follow-up hide_capture_window cannot leave
    // pins suppressed and the overlay stuck active.
    hide_capture_overlay_for(&app, ending_generation, true);
    Ok(())
}

/// If the pin webview never reports in, release the frozen overlay from a
/// backend thread. Frontend `invoke('hide_capture_window')` can sit behind a
/// blocked `capture_pin` IPC and never run.
fn schedule_pin_overlay_release(app: AppHandle, generation: u64) {
    std::thread::Builder::new()
        .name("markeron-pin-release".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_millis(4000));
            finish_pin_capture(&app, generation);
        })
        .ok();
}

#[tauri::command]
pub async fn capture_pin(
    app: AppHandle,
    state: tauri::State<'_, CaptureState>,
    selection: SelectionRect,
    viewport_width: f64,
    viewport_height: f64,
) -> Result<(), String> {
    let (image, window_origin, window_scale) = state
        .snapshot()
        .ok_or_else(|| "No active capture".to_string())?;
    let generation = state.generation();
    // Condvar wait must not block the async IPC worker: the overlay's safety
    // hide and Esc cancel are themselves invokes on the same webview.
    // Crop + warm wait + BMP encode on a blocking pool so the async IPC worker
    // stays free (and the overlay can keep painting「处理中…」).
    let app_for_stage = app.clone();
    let staged = tauri::async_runtime::spawn_blocking(move || {
        let guard = image.wait()?;
        let result = guard
            .as_ref()
            .ok_or_else(|| "Screen capture is not ready".to_string())?;
        let captured = result.as_ref().map_err(|e| e.clone())?;
        let cropped = crop_selection(&captured.image, selection, viewport_width, viewport_height)?;
        let background = pin_background_color(&cropped);
        let (screen_x, screen_y) = pin_screen_origin(window_origin, window_scale, selection);
        crate::pin::stage_pin(
            &app_for_stage,
            cropped,
            screen_x,
            screen_y,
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
        return Err("Capture was cancelled".into());
    }

    schedule_pin_overlay_release(app.clone(), generation);
    let pin_label = crate::pin::present_staged_pin(&app, staged)?;
    if !state.is_active() || state.generation() != generation {
        // Esc won the race after the pin window was created — drop it.
        if let Some(window) = app.get_webview_window(&pin_label) {
            crate::pin::pin_close(app.clone(), window);
        }
        return Err("Capture was cancelled".into());
    }

    crate::pin::schedule_ensure_pin_visible(app.clone(), pin_label, generation);

    // Defer toolbar/settings restore until the overlay actually ends so chrome
    // cannot cover the frozen "processing" surface.
    if let Some(session) = state.take() {
        state.defer_chrome_from(&session);
    }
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
            },
        );
        assert_eq!(*desktop.get_pixel(1, 2), Rgba([255, 0, 0, 255]));
        assert_eq!(*desktop.get_pixel(0, 0), Rgba([0, 0, 0, 255]));
        assert_eq!(*desktop.get_pixel(2, 2), Rgba([0, 0, 0, 255]));
    }
}
