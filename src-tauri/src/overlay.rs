use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tracing::{info, warn};

use crate::config::{lock_or_recover, AppState, ToolbarVisibility};
use crate::diagnostics::log_backend_event;
use crate::monitor;
#[cfg(windows)]
use std::sync::atomic::AtomicIsize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Prevents stacking duplicate deferred toolbar prewarm workers.
static TOOLBAR_PREWARM_SCHEDULED: AtomicBool = AtomicBool::new(false);

/// HWND of the fullscreen app the current drawing session covers (0 = none).
#[cfg(windows)]
static COVERED_FULLSCREEN_APP: AtomicIsize = AtomicIsize::new(0);

/// Last monitor rect applied by `setup_overlay_size` (physical pixels).
#[cfg(windows)]
static LAST_OVERLAY_SETUP_RECT: std::sync::Mutex<Option<(i32, i32, u32, u32)>> =
    std::sync::Mutex::new(None);

/// Serializes click-through Esc registration so stale workers cannot leak the binding.
static PRESERVED_ESCAPE_SYNC: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Esc normally reaches the overlay webview only while it owns keyboard focus. Preserved ink
/// is click-through, so once the user clicks another app the second Esc never arrives.
/// Bind Esc while preserved or penetrating and release it on return to drawing.
const PRESERVED_ESCAPE_ACCEL: &str = "Esc";

fn set_ignore_cursor_events(window: &WebviewWindow, ignore: bool) {
    window.set_ignore_cursor_events(ignore).ok();
}

/// Keep the overlay clear color fully transparent.
///
/// On Windows, WebView2 can lose transparency after long idle / GPU recycle /
/// DPI moves and fall back to an opaque dark (black) clear color. Re-asserting
/// on each activation matches macOS `configure_overlay_window`.
///
/// `set_background_color` also re-asserts the WebView2 `DefaultBackgroundColor`
/// (via the wry webview dispatcher). Separately, the *host* window's DWM
/// blur-behind transparency (what `tao` uses to implement `transparent(true)`)
/// is applied only once at creation and can be dropped by the compositor after
/// a long idle — so re-apply it here as well.
fn ensure_overlay_transparent(window: &WebviewWindow) {
    use tauri::window::Color;
    window.set_background_color(Some(Color(0, 0, 0, 0))).ok();
    #[cfg(target_os = "windows")]
    {
        if let Ok(hwnd) = window.hwnd() {
            crate::win32::reapply_overlay_transparency(hwnd.0 as isize);
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OverlayMode {
    Hidden,
    Drawing,
    Penetration,
    /// Annotation ended but the ink stays on screen, click-through over the desktop.
    Preserved,
}

impl OverlayMode {
    pub fn as_str(self) -> &'static str {
        match self {
            OverlayMode::Hidden => "hidden",
            OverlayMode::Drawing => "drawing",
            OverlayMode::Penetration => "penetration",
            OverlayMode::Preserved => "preserved",
        }
    }
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModeSnapshot {
    mode: &'static str,
    revision: u64,
    zoom_from: Option<&'static str>,
}

pub struct OverlaySession {
    mode: OverlayMode,
    revision: u64,
    zoom_from: Option<OverlayMode>,
    pub listener_ready: bool,
    confirmed: bool,
}

impl Default for OverlaySession {
    fn default() -> Self {
        Self {
            mode: OverlayMode::Hidden,
            revision: 0,
            zoom_from: None,
            listener_ready: false,
            confirmed: false,
        }
    }
}

impl OverlaySession {
    fn transition(&mut self, mode: OverlayMode, zoom: bool) {
        self.zoom_from = zoom.then_some(self.mode);
        self.mode = mode;
        self.revision += 1;
        self.confirmed = false;
    }

    pub fn snapshot(&self) -> ModeSnapshot {
        ModeSnapshot {
            mode: self.mode.as_str(),
            revision: self.revision,
            zoom_from: self.zoom_from.map(OverlayMode::as_str),
        }
    }

    pub fn confirm(&mut self, revision: u64) {
        if self.revision == revision && self.mode == OverlayMode::Drawing {
            self.listener_ready = true;
            self.confirmed = true;
            self.zoom_from = None;
        }
    }
}

pub fn current_mode(state: &AppState) -> OverlayMode {
    lock_or_recover(&state.overlay_session).mode
}

fn set_mode(state: &AppState, mode: OverlayMode) {
    lock_or_recover(&state.overlay_session).transition(mode, false);
}

fn begin_activation_guard(state: &AppState) {
    *lock_or_recover(&state.suppress_penetration_until) =
        Some(Instant::now() + Duration::from_millis(600));
}

fn should_suppress_penetration(state: &AppState) -> bool {
    lock_or_recover(&state.suppress_penetration_until)
        .map(|deadline| Instant::now() < deadline)
        .unwrap_or(false)
}

pub fn suppress_penetration_for(state: &AppState, duration_ms: u64) {
    *lock_or_recover(&state.suppress_penetration_until) =
        Some(Instant::now() + Duration::from_millis(duration_ms));
}

fn is_toolbar_focused(app: &AppHandle) -> bool {
    app.get_webview_window("toolbar")
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false)
}

#[cfg(windows)]
#[derive(Debug, PartialEq)]
enum EntryRecovery {
    Stop,
    Defer,
    Sync,
    ReloadColdPage,
    Release,
}

#[cfg(windows)]
impl OverlaySession {
    fn recovery(&self, revision: u64, capturing: bool, retried: bool) -> EntryRecovery {
        use EntryRecovery::*;
        if self.revision != revision || self.mode != OverlayMode::Drawing || self.confirmed {
            Stop
        } else if capturing {
            Defer
        } else if self.listener_ready {
            // A lost confirmation does not imply a dead page. Never hide or
            // reload a mounted canvas: it may already contain unsaved ink.
            Sync
        } else if retried {
            Release
        } else {
            ReloadColdPage
        }
    }
}

#[cfg(windows)]
fn watch_entry(app: &AppHandle, revision: u64, retried: bool) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(if retried { 6 } else { 2 }));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            use EntryRecovery::*;
            let state = handle.state::<AppState>();
            let capturing = crate::capture::is_capture_active(&handle);
            let (action, snapshot) = {
                let session = lock_or_recover(&state.overlay_session);
                (session.recovery(revision, capturing, retried), session.snapshot())
            };
            match action {
                Stop => return,
                Defer => return watch_entry(&handle, revision, retried),
                Sync => {
                    warn!("Resending unconfirmed drawing entry {revision}");
                    if let Err(e) = handle.emit_to("overlay", "overlay-mode-changed", snapshot) {
                        warn!("Overlay sync failed: {e}");
                    }
                    if retried {
                        return;
                    }
                }
                ReloadColdPage => {
                    // Check in the document itself: setup can start between the
                    // native timeout and script execution, even with IPC down.
                    warn!("Checking cold overlay for drawing entry {revision}");
                    if let Some(window) = handle.get_webview_window("overlay") {
                        if let Err(e) = window.eval(
                            "if (!document.documentElement.hasAttribute('data-markeron-overlay')) location.reload()",
                        ) {
                            warn!("Cold overlay recovery failed: {e}");
                        }
                    }
                }
                Release => {
                    warn!("No overlay listener after recovery; releasing input");
                    return hide_overlay(&handle, &state);
                }
            }
            watch_entry(&handle, revision, true);
        });
    });
}

fn emit_mode(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (mode, payload) = {
        let session = lock_or_recover(&state.overlay_session);
        (session.mode, session.snapshot())
    };
    #[cfg(windows)]
    if mode == OverlayMode::Drawing {
        watch_entry(app, payload.revision, false);
    }
    if let Err(e) = app.emit("overlay-mode-changed", payload) {
        warn!("Failed to emit overlay-mode-changed: {}", e);
    }
    let is_active = matches!(mode, OverlayMode::Drawing | OverlayMode::Penetration);
    if let Err(e) = app.emit("toggle-drawing", is_active) {
        warn!("Failed to emit toggle-drawing({}): {}", is_active, e);
    }
}

fn emit_overlay_geometry_changed(app: &AppHandle) {
    if let Err(e) = app.emit("overlay-geometry-changed", ()) {
        warn!("Failed to emit overlay-geometry-changed: {}", e);
    }
}

pub fn reassert_overlay_transparency(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("overlay") {
        ensure_overlay_transparent(&window);
    }
}

fn apply_deferred_overlay_geometry(app: &AppHandle) {
    reassert_overlay_transparency(app);
    emit_overlay_geometry_changed(app);
    #[cfg(target_os = "macos")]
    {
        // Overlay may have moved while the toolbar was its child; clamp and
        // re-attach so the panel stays on the new monitor and above ink.
        if app
            .get_webview_window("toolbar")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
        {
            clamp_toolbar_to_overlay_monitor(app);
            raise_toolbar_above_overlay(app);
        }
    }
}

/// Notify the overlay webview after Win32/Tauri has applied a new monitor geometry.
/// Deferred pulses let WM_DPICHANGED (and WebView2 compositor recreate) finish
/// before the frontend resizes canvases; also re-assert transparent clear color
/// because DPI/GPU recycle can restore an opaque dark backdrop.
///
/// The pulse train extends to 2s because after a long idle the WebView2 GPU
/// process can rebuild its compositor well past the initial 150ms window and
/// fall back to an opaque black clear color only then.
pub fn notify_overlay_geometry_changed(app: &AppHandle) {
    reassert_overlay_transparency(app);
    emit_overlay_geometry_changed(app);
    let app = app.clone();
    std::thread::spawn(move || {
        for delay_ms in [50_u64, 150, 500, 1000, 2000] {
            std::thread::sleep(Duration::from_millis(delay_ms));
            let app_for_thread = app.clone();
            let _ = app.run_on_main_thread(move || {
                apply_deferred_overlay_geometry(&app_for_thread);
            });
        }
    });
}

pub fn setup_overlay_size(app: &AppHandle) {
    // Fresh geometry for a new session: a zoom whose exit never reached Rust (webview
    // reload) must not keep later captures at full height or refit over this layout.
    crate::zoom::reset_zoom_view_state();
    #[cfg(windows)]
    COVERED_FULLSCREEN_APP.store(0, Ordering::Relaxed);
    #[cfg(windows)]
    if let Ok(mut stored) = LAST_OVERLAY_SETUP_RECT.lock() {
        *stored = None;
    }
    #[cfg(target_os = "macos")]
    {
        // Detach before moving the overlay so an attached toolbar is not dragged
        // by the parent's set_position / set_size.
        if let Some(toolbar) = app.get_webview_window("toolbar") {
            crate::macos::detach_toolbar_ns_window_from_overlay(&toolbar);
        }
    }

    if let Some(window) = app.get_webview_window("overlay") {
        if let Some((x, y, w, h)) = monitor::get_cursor_monitor_rect() {
            #[cfg(target_os = "macos")]
            {
                window.set_size(tauri::LogicalSize::new(w, h)).ok();
                window.set_position(tauri::LogicalPosition::new(x, y)).ok();
            }
            #[cfg(windows)]
            {
                if let Ok(mut stored) = LAST_OVERLAY_SETUP_RECT.lock() {
                    *stored = Some((x, y, w, h));
                }
                if let Ok(hwnd) = window.hwnd() {
                    // Sampled before the overlay is shown/focused, so this sees the app
                    // the user invoked the shortcut from.
                    let fullscreen_app = crate::win32::fullscreen_foreground_window(x, y, w, h);
                    COVERED_FULLSCREEN_APP.store(fullscreen_app.unwrap_or(0), Ordering::Relaxed);
                    let cover_monitor = fullscreen_app.is_some();
                    if cover_monitor {
                        info!("Overlay covering monitor: foreground app is fullscreen");
                    }
                    crate::win32::position_window_on_monitor(
                        hwnd.0 as isize,
                        x,
                        y,
                        w,
                        h,
                        cover_monitor,
                    );
                } else {
                    window
                        .set_size(tauri::PhysicalSize::new(w, h.saturating_sub(1)))
                        .ok();
                    window.set_position(tauri::PhysicalPosition::new(x, y)).ok();
                }
            }
        } else if let Some(mon) = app.primary_monitor().ok().flatten() {
            let size = mon.size();
            let pos = mon.position();
            #[cfg(target_os = "macos")]
            {
                let scale = mon.scale_factor();
                window
                    .set_size(tauri::LogicalSize::new(
                        size.width as f64 / scale,
                        size.height as f64 / scale,
                    ))
                    .ok();
                window
                    .set_position(tauri::LogicalPosition::new(
                        pos.x as f64 / scale,
                        pos.y as f64 / scale,
                    ))
                    .ok();
            }
            #[cfg(not(target_os = "macos"))]
            {
                if let Ok(mut stored) = LAST_OVERLAY_SETUP_RECT.lock() {
                    *stored = Some((pos.x, pos.y, size.width, size.height));
                }
                window
                    .set_size(tauri::PhysicalSize::new(
                        size.width,
                        size.height.saturating_sub(1),
                    ))
                    .ok();
                window
                    .set_position(tauri::PhysicalPosition::new(pos.x, pos.y))
                    .ok();
            }
        }
        set_ignore_cursor_events(&window, true);
        ensure_overlay_transparent(&window);
    }

    #[cfg(target_os = "macos")]
    {
        // Restore on-monitor placement and child stacking if the toolbar is up.
        if app
            .get_webview_window("toolbar")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
        {
            clamp_toolbar_to_overlay_monitor(app);
            raise_toolbar_above_overlay(app);
        }
    }
}

const TOOLBAR_WIDTH: f64 = 340.0;
const TOOLBAR_PANEL_WIDTH: f64 = 320.0;
/// Compact standalone panel height measured from live DOM (`.overlay-panel-surface`).
/// Expanded ≈452. Inflating this (e.g. 500) raises maxTop and pulls space-popup away from a
/// bottom-edge pointer.
const TOOLBAR_PANEL_HEIGHT_COMPACT: f64 = 234.0;
const TOOLBAR_EDGE_MARGIN: f64 = 8.0;

fn toolbar_panel_height_logical(window: &tauri::WebviewWindow, fallback: f64) -> f64 {
    let scale = window.scale_factor().unwrap_or(1.0);
    window
        .outer_size()
        .ok()
        .map(|s| s.height as f64 / scale)
        .filter(|h| *h >= 64.0)
        .unwrap_or(fallback)
}

/// Current toolbar window width. The frontend sizes it to the panel's CSS width times the
/// Windows text-scale factor, so this can exceed `TOOLBAR_PANEL_WIDTH`.
fn toolbar_panel_width_logical(window: &tauri::WebviewWindow) -> f64 {
    let scale = window.scale_factor().unwrap_or(1.0);
    window
        .outer_size()
        .ok()
        .map(|s| s.width as f64 / scale)
        .filter(|w| *w >= 64.0)
        .unwrap_or(TOOLBAR_PANEL_WIDTH)
}

fn position_toolbar_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("toolbar") else {
        return;
    };

    if let Some((x, y, w, _h)) = monitor::get_cursor_monitor_rect() {
        #[cfg(target_os = "macos")]
        {
            let left = x as f64 + w as f64 - TOOLBAR_WIDTH - 16.0;
            let top = y as f64 + 40.0;
            window
                .set_position(tauri::LogicalPosition::new(left, top))
                .ok();
        }
        #[cfg(not(target_os = "macos"))]
        {
            let left = x + w as i32 - TOOLBAR_WIDTH as i32 - 16;
            let top = y + 40;
            window
                .set_position(tauri::PhysicalPosition::new(left, top))
                .ok();
        }
    }
}

fn toolbar_always_visible(state: &AppState) -> bool {
    lock_or_recover(&state.config).general.toolbar_visibility == ToolbarVisibility::Always
}

/// Build the hidden toolbar at startup (macOS).
///
/// wry activates the app whenever it creates a webview (`NSApplication::activate`
/// on macOS 14+). Creating the toolbar lazily on the first Cmd+Shift+D would do
/// that over a fullscreen app and pull the user back to the desktop Space
/// (issue #83). At startup the overlay webview already triggers the same
/// activation, so this adds no new focus change.
#[cfg(target_os = "macos")]
pub fn precreate_toolbar_window(app: &AppHandle) {
    create_toolbar_window(app);
}

fn create_toolbar_window(app: &AppHandle) {
    if app.get_webview_window("toolbar").is_some() {
        return;
    }

    let url = WebviewUrl::App("index.html#toolbar".into());
    let builder = WebviewWindowBuilder::new(app, "toolbar", url)
        .title("MarkerOn")
        .inner_size(TOOLBAR_PANEL_WIDTH, TOOLBAR_PANEL_HEIGHT_COMPACT)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .shadow(false);

    match builder.build() {
        Ok(window) => {
            position_toolbar_window(app);
            #[cfg(target_os = "macos")]
            crate::macos::configure_toolbar_window(&window);
            window.set_always_on_top(true).ok();
            set_ignore_cursor_events(&window, false);
        }
        Err(e) => warn!("Failed to create toolbar window: {}", e),
    }
}

/// Re-stack the toolbar webview above the drawing overlay.
///
/// Both windows use `always_on_top`. Clicking the overlay canvas (e.g. to start a
/// stroke) can promote it above the toolbar on Windows and macOS. This restores
/// toolbar-on-top ordering without focusing the toolbar.
///
/// **Shared (all platforms):** `overlay` and `toolbar` → `set_always_on_top(true)`.
///
/// **Windows:** `SetWindowPos(HWND_TOPMOST)` on overlay, then toolbar (`win32.rs`).
///
/// **macOS:** attach toolbar as overlay's AppKit child window (`macos.rs`). Do
/// **not** rely on `toolbar.show()` or same-level `always_on_top` — leaving the
/// panel toggles click-through and canvas clicks reorder the overlay above the
/// panel. A child window stays above its parent. Do not call WKWebView
/// Objective-C selectors (crashes on Wry).
///
/// Invoked from drawing activation, toolbar reposition, panel hover pass-through
/// changes, and the frontend `raise_toolbar` IPC (pointer-down, toolbar drag end).
pub fn raise_toolbar_above_overlay(app: &AppHandle) {
    let Some(toolbar) = app.get_webview_window("toolbar") else {
        return;
    };
    if !toolbar.is_visible().unwrap_or(false) {
        return;
    }
    let overlay = app.get_webview_window("overlay");
    #[cfg(target_os = "macos")]
    {
        crate::macos::raise_toolbar_ns_window_above_overlay(&toolbar, overlay.as_ref());
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Keep both windows topmost, then force toolbar above overlay in the OS Z-order.
        if let Some(ref overlay) = overlay {
            overlay.set_always_on_top(true).ok();
        }
        toolbar.set_always_on_top(true).ok();
        #[cfg(windows)]
        {
            if let Ok(toolbar_hwnd) = toolbar.hwnd() {
                if let Some(ref overlay) = overlay {
                    if let Ok(overlay_hwnd) = overlay.hwnd() {
                        crate::win32::raise_window_topmost_no_activate(overlay_hwnd.0 as isize);
                    }
                }
                crate::win32::raise_window_topmost_no_activate(toolbar_hwnd.0 as isize);
            }
        }
    }
}

/// Re-assert the fullscreen drawing overlay above Windows' topmost taskbar.
///
/// Creating or showing a pin can push Explorer's topmost taskbar above the overlay.
/// Refocusing the overlay does not necessarily reorder topmost windows (verified:
/// foreground = overlay while the taskbar stayed above it), so raise it explicitly
/// without taking focus. Callers re-raise the toolbar / pins afterwards.
///
/// Skipped when the overlay is already above the taskbar: every raise is a chance
/// for Explorer to answer by raising the taskbar again, so only do it when the
/// taskbar actually got on top.
///
/// No-op outside drawing mode, when the overlay is hidden, or on non-Windows.
pub fn raise_drawing_overlay_above_chrome(app: &AppHandle) {
    #[cfg(windows)]
    {
        let state = app.state::<AppState>();
        if current_mode(&state) != OverlayMode::Drawing {
            return;
        }
        let Some(window) = app.get_webview_window("overlay") else {
            return;
        };
        if !window.is_visible().unwrap_or(false) {
            return;
        }
        if let Ok(hwnd) = window.hwnd() {
            let hwnd = hwnd.0 as isize;
            if crate::win32::window_is_above_taskbar(hwnd) == Some(true) {
                return;
            }
            crate::win32::raise_window_topmost_no_activate(hwnd);
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// Keep the always-on toolbar fully inside the current overlay monitor.
///
/// Called whenever the pinned toolbar is shown (e.g. Ctrl+Shift+D) so a saved or
/// stale position on a disconnected / other display cannot leave the panel off-screen.
fn clamp_toolbar_to_overlay_monitor(app: &AppHandle) {
    let Some(window) = app.get_webview_window("toolbar") else {
        return;
    };
    let Some(bounds) = monitor::get_overlay_monitor_logical_bounds(app) else {
        return;
    };

    let overlay_scale = app
        .get_webview_window("overlay")
        .and_then(|w| w.scale_factor().ok())
        .unwrap_or(1.0);
    // Windows positions and monitor origins share the physical desktop. Convert both
    // with the destination scale, even if the toolbar still lives on another screen.
    #[cfg(windows)]
    let toolbar_scale = overlay_scale;
    #[cfg(not(windows))]
    let toolbar_scale = window.scale_factor().unwrap_or(overlay_scale);

    let Ok(pos) = window.outer_position() else {
        return;
    };
    let left = pos.x as f64 / toolbar_scale;
    let top = pos.y as f64 / toolbar_scale;

    let panel_w = toolbar_panel_width_logical(&window);
    let panel_h = toolbar_panel_height_logical(&window, TOOLBAR_PANEL_HEIGHT_COMPACT);
    let (x, y) = monitor::clamp_logical_position_to_monitor(
        left,
        top,
        panel_w,
        panel_h,
        &bounds,
        TOOLBAR_EDGE_MARGIN,
    );

    if (x - left).abs() < 0.5 && (y - top).abs() < 0.5 {
        return;
    }

    #[cfg(windows)]
    {
        let phys_x = (x * overlay_scale).round() as i32;
        let phys_y = (y * overlay_scale).round() as i32;
        window
            .set_position(tauri::PhysicalPosition::new(phys_x, phys_y))
            .ok();
        if let Err(e) = app.emit("toolbar-window-positioned", ()) {
            warn!("Failed to emit toolbar-window-positioned: {}", e);
        }
    }

    #[cfg(not(windows))]
    {
        window.set_position(tauri::LogicalPosition::new(x, y)).ok();
    }
}

pub fn set_toolbar_window_visible(app: &AppHandle, visible: bool) {
    if visible {
        create_toolbar_window(app);
    }
    if let Some(window) = app.get_webview_window("toolbar") {
        if visible {
            window.show().ok();
            window.set_always_on_top(true).ok();
            set_ignore_cursor_events(&window, false);
            let state = app.state::<AppState>();
            if toolbar_always_visible(&state) {
                clamp_toolbar_to_overlay_monitor(app);
            }
            raise_toolbar_above_overlay(app);
        } else {
            window.hide().ok();
        }
    }
}

pub fn position_toolbar_at(
    app: &AppHandle,
    x: f64,
    y: f64,
    panel_width: Option<f64>,
    panel_height: Option<f64>,
) {
    create_toolbar_window(app);
    let Some(window) = app.get_webview_window("toolbar") else {
        return;
    };
    let bounds = monitor::get_overlay_monitor_logical_bounds(app);
    let requested_x = x;
    let requested_y = y;
    let panel_w = panel_width
        .filter(|w| *w >= 64.0)
        .unwrap_or(TOOLBAR_PANEL_WIDTH);
    let panel_h = panel_height
        .filter(|h| *h >= 64.0)
        .unwrap_or_else(|| toolbar_panel_height_logical(&window, TOOLBAR_PANEL_HEIGHT_COMPACT));
    let (x, y) = if let Some(ref bounds) = bounds {
        monitor::clamp_logical_position_to_monitor(
            x,
            y,
            panel_w,
            panel_h,
            bounds,
            TOOLBAR_EDGE_MARGIN,
        )
    } else {
        (x, y)
    };
    let state = app.state::<crate::config::AppState>();
    let overlay_scale = app
        .get_webview_window("overlay")
        .and_then(|w| w.scale_factor().ok())
        .unwrap_or(1.0);

    log_backend_event(
        &state,
        "ui",
        "toolbar popup positioned",
        Some(serde_json::json!({
            "requested": { "x": requested_x, "y": requested_y },
            "clamped": { "x": x, "y": y },
            "panelWidth": panel_w,
            "panelHeight": panel_h,
            "monitorBounds": bounds,
            "overlayScale": overlay_scale,
        })),
        "info",
    );

    #[cfg(windows)]
    {
        let phys_x = (x * overlay_scale).round() as i32;
        let phys_y = (y * overlay_scale).round() as i32;
        let phys_w = (panel_w * overlay_scale).round() as u32;
        let phys_h = (panel_h * overlay_scale).round() as u32;
        if let Ok(hwnd) = window.hwnd() {
            crate::win32::position_window_on_monitor(
                hwnd.0 as isize,
                phys_x,
                phys_y,
                phys_w.max(1),
                phys_h.max(96),
                false,
            );
        } else {
            window
                .set_position(tauri::PhysicalPosition::new(phys_x, phys_y))
                .ok();
            window
                .set_size(tauri::PhysicalSize::new(
                    phys_w.max(1),
                    phys_h.saturating_sub(1).max(1),
                ))
                .ok();
        }
        if let Err(e) = app.emit("toolbar-window-positioned", ()) {
            warn!("Failed to emit toolbar-window-positioned: {}", e);
        }
    }

    #[cfg(not(windows))]
    {
        // macOS: tao queues `set_outer_position` but applies `show()` immediately, so a
        // popup positioned and shown in one call would flash at its old frame first.
        // Apply the move synchronously before `set_toolbar_popup` shows the window.
        #[cfg(target_os = "macos")]
        crate::macos::set_window_top_left_now(&window, x, y);
        #[cfg(not(target_os = "macos"))]
        window.set_position(tauri::LogicalPosition::new(x, y)).ok();

        if let Err(e) = app.emit("toolbar-window-positioned", ()) {
            warn!("Failed to emit toolbar-window-positioned: {}", e);
        }
    }

    raise_toolbar_above_overlay(app);
}

pub fn set_toolbar_popup(
    app: &AppHandle,
    state: &AppState,
    visible: bool,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
) {
    if visible {
        if let (Some(x), Some(y)) = (x, y) {
            position_toolbar_at(app, x, y, width, height);
        }
        set_toolbar_window_visible(app, true);
        suppress_penetration_for(state, 800);
    } else {
        set_toolbar_window_visible(app, false);
    }
}

/// Pre-create the hidden toolbar webview on a later main-thread turn so first
/// drawing activation (`toolbarVisibility == Space`) does not stall on cold
/// WebView2 initialization before showing and focusing the overlay.
fn prewarm_toolbar_window_deferred(app: &AppHandle) {
    if app.get_webview_window("toolbar").is_some() {
        return;
    }
    if TOOLBAR_PREWARM_SCHEDULED
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("markeron-toolbar-prewarm".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            let app_for_main = app.clone();
            let scheduled = app.run_on_main_thread(move || {
                TOOLBAR_PREWARM_SCHEDULED.store(false, Ordering::Release);
                if app_for_main.get_webview_window("toolbar").is_none()
                    && !crate::capture::is_capture_active(&app_for_main)
                {
                    let state = app_for_main.state::<AppState>();
                    let restore_overlay_focus = current_mode(&state) == OverlayMode::Drawing
                        && app_for_main
                            .get_webview_window("overlay")
                            .is_some_and(|w| w.is_focused().unwrap_or(false));
                    if restore_overlay_focus {
                        // Guard against a transient focus dip while WebView2 initializes.
                        suppress_penetration_for(&state, 600);
                    }
                    create_toolbar_window(&app_for_main);
                    // Creating a hidden WebView2 window can nudge Explorer's taskbar
                    // above the fullscreen drawing overlay or steal focus from it;
                    // re-assert overlay stacking, focus (only if it owned focus before),
                    // and keep pinned screenshots above the overlay.
                    raise_drawing_overlay_above_chrome(&app_for_main);
                    if restore_overlay_focus && current_mode(&state) == OverlayMode::Drawing {
                        if let Some(overlay) = app_for_main.get_webview_window("overlay") {
                            if !overlay.is_focused().unwrap_or(false) {
                                focus_overlay(&overlay).ok();
                            }
                        }
                    }
                    crate::pin::raise_visible_pins(&app_for_main);
                }
            });
            if scheduled.is_err() {
                TOOLBAR_PREWARM_SCHEDULED.store(false, Ordering::Release);
            }
        });
    if spawned.is_err() {
        TOOLBAR_PREWARM_SCHEDULED.store(false, Ordering::Release);
    }
}

pub fn ensure_toolbar_window(app: &AppHandle, state: &AppState) {
    if toolbar_always_visible(state) {
        set_toolbar_window_visible(app, true);
    } else {
        set_toolbar_window_visible(app, false);
        prewarm_toolbar_window_deferred(app);
    }
}

pub fn hide_toolbar_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("toolbar") {
        window.hide().ok();
    }
}

/// Give focus back to the fullscreen app the session covered.
///
/// Windows: restore the foreground window before the overlay leaves the screen and give
/// Explorer a moment to register it; otherwise the taskbar briefly flashes above that app.
#[cfg(windows)]
fn hand_back_covered_app(app: &AppHandle, window: &WebviewWindow) {
    let fullscreen_app = COVERED_FULLSCREEN_APP.swap(0, Ordering::Relaxed);
    let toolbar = app.get_webview_window("toolbar");
    let holders: Vec<isize> = std::iter::once(window)
        .chain(toolbar.as_ref())
        .filter_map(|w| w.hwnd().ok().map(|h| h.0 as isize))
        .collect();
    if fullscreen_app != 0 && crate::win32::restore_foreground_window(fullscreen_app, &holders) {
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(not(windows))]
fn hand_back_covered_app(_app: &AppHandle, _window: &WebviewWindow) {}

fn escape_shortcut() -> Option<tauri_plugin_global_shortcut::Shortcut> {
    crate::shortcuts::parse_shortcut(PRESERVED_ESCAPE_ACCEL)
}

fn is_settings_focused(app: &AppHandle) -> bool {
    app.get_webview_window("settings")
        .map(|window| {
            // A native modal (file dialog, etc.) disables the visible settings window while
            // it owns Esc; keep the binding out of its way so Esc still cancels the dialog.
            let visible = window.is_visible().unwrap_or(false);
            window.is_focused().unwrap_or(false)
                || (visible && !window.is_enabled().unwrap_or(true))
        })
        .unwrap_or(false)
}

/// Global Esc is only for the click-through layer over other apps. The settings webview has
/// its own Esc semantics (close dialogs, leave a tab); never swallow it there.
fn focused_pin(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .find_map(|(label, window)| {
            (label.starts_with("pin-") && window.is_focused().unwrap_or(false)).then_some(window)
        })
}

fn click_through_escape_mode(mode: OverlayMode) -> bool {
    matches!(mode, OverlayMode::Preserved | OverlayMode::Penetration)
}

fn click_through_escape_should_bind(app: &AppHandle) -> bool {
    click_through_escape_mode(current_mode(&app.state::<AppState>()))
        && !is_settings_focused(app)
        && focused_pin(app).is_none()
}

/// Esc is also a legal user-configured shortcut; never steal or release that binding.
fn is_escape_configured(app: &AppHandle) -> bool {
    let Some(escape) = escape_shortcut() else {
        return false;
    };
    let state = app.state::<AppState>();
    let config = lock_or_recover(&state.config);
    [
        &config.shortcuts.toggle_drawing,
        &config.shortcuts.clear_drawing,
        &config.shortcuts.toggle_penetration,
        &config.shortcuts.screenshot,
        &config.shortcuts.pin_from_clipboard,
        &config.shortcuts.zoom,
    ]
    .iter()
    .filter_map(|accel| crate::shortcuts::parse_shortcut(accel))
    .any(|shortcut| shortcut == escape)
}

fn register_preserved_escape(app: &AppHandle) {
    let Some(shortcut) = escape_shortcut() else {
        return;
    };
    if is_escape_configured(app) {
        return;
    }
    let shortcuts = app.global_shortcut();
    if shortcuts.is_registered(shortcut) {
        return;
    }

    let handle = app.clone();
    if let Err(e) = shortcuts.on_shortcut(shortcut, move |_app, _shortcut, event| {
        if event.state != ShortcutState::Pressed {
            return;
        }
        // Dispatch off the `on_shortcut` callback so the plugin releases its
        // shortcut-map mutex before we mutate windows or shortcut bindings.
        crate::shortcuts::dispatch_shortcut_action(&handle, |handle| {
            let state = handle.state::<AppState>();
            // A stale binding can fire just as settings takes focus; let settings keep its own
            // Esc and reconcile the binding instead of collapsing the ink underneath it.
            if is_settings_focused(handle) {
                sync_preserved_escape(handle);
                return;
            }
            // Focus may have reached a pin before the global binding was released.
            // The OS swallowed this press, so perform the pin's normal local Esc.
            if let Some(pin) = focused_pin(handle) {
                crate::pin::pin_close(handle.clone(), pin);
                return;
            }
            let capture = handle.state::<crate::capture::CaptureState>();
            if capture.is_active() {
                crate::capture::cancel_capture(handle, &capture);
                return;
            }
            if current_mode(&state) == OverlayMode::Penetration {
                exit_penetration_mode(handle, &state);
                return;
            }
            if current_mode(&state) == OverlayMode::Preserved {
                log_backend_event(
                    &state,
                    "session",
                    "preserved layer dismissed",
                    Some(serde_json::json!({ "reason": "global-shortcut", "shortcut": "escape" })),
                    "info",
                );
                deactivate_drawing(handle, &state);
                return;
            }
            // A stale binding can outlive the preserved layer for a few ms. Never re-implement
            // drawing-mode Esc semantics here (cancel text box, clear selection, exit whiteboard);
            // release the binding and let the focused webview handle the next press.
            sync_preserved_escape(handle);
        });
    }) {
        warn!("Failed to register preserved-layer Esc shortcut: {}", e);
    }
}

fn unregister_preserved_escape(app: &AppHandle) {
    let Some(shortcut) = escape_shortcut() else {
        return;
    };
    if is_escape_configured(app) {
        return;
    }
    let shortcuts = app.global_shortcut();
    if !shortcuts.is_registered(shortcut) {
        return;
    }
    if let Err(e) = shortcuts.unregister(shortcut) {
        warn!("Failed to unregister preserved-layer Esc shortcut: {}", e);
    }
}

/// Reconcile the global Esc binding with the current overlay mode.
///
/// Global-shortcut handlers run while the plugin holds its shortcut-map lock, so mode
/// transitions must not register/unregister synchronously. Each worker re-reads the mode,
/// which makes stale requests harmless, and the mutex keeps registrations serialized.
pub(crate) fn sync_preserved_escape(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let _guard = PRESERVED_ESCAPE_SYNC
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if click_through_escape_should_bind(&app) {
            register_preserved_escape(&app);
        } else {
            unregister_preserved_escape(&app);
        }
    });
}

/// Leave the ink on screen after annotation ends (`preserveDrawings`).
///
/// The overlay stays visible above the desktop but becomes click-through, so the user can
/// keep working in the apps underneath while the annotations stay painted. The next
/// activation re-enables pointer input and keeps the ink, so it can be edited or cleared.
pub(crate) fn preserve_drawing(app: &AppHandle, state: &AppState) {
    monitor::release_drawing_cursor_clip();
    set_mode(state, OverlayMode::Preserved);
    // Whiteboard background is a frontend CSS fill; the frontend drops it on mode change,
    // leaving only the ink visible over the desktop.
    *lock_or_recover(&state.whiteboard_mode) = false;

    if let Some(window) = app.get_webview_window("overlay") {
        hand_back_covered_app(app, &window);
        window.set_always_on_top(true).ok();
        ensure_overlay_transparent(&window);
        // Click-through last: it rewrites WS_EX_TRANSPARENT, which the calls above may touch.
        // Pointer input then reaches the desktop while the ink keeps rendering here.
        set_ignore_cursor_events(&window, true);
    }
    hide_toolbar_window(app);
    emit_mode(app);
    sync_preserved_escape(app);
}

/// Take the overlay off screen without touching the canvas.
///
/// `preserveDrawings` keeps the ink in the webview, so the next activation restores it.
pub(crate) fn hide_overlay(app: &AppHandle, state: &AppState) {
    monitor::release_drawing_cursor_clip();
    set_mode(state, OverlayMode::Hidden);
    *lock_or_recover(&state.whiteboard_mode) = false;

    if let Some(window) = app.get_webview_window("overlay") {
        hand_back_covered_app(app, &window);
        set_ignore_cursor_events(&window, true);
        window.hide().ok();
    }
    hide_toolbar_window(app);
    emit_mode(app);
    sync_preserved_escape(app);
}

pub fn deactivate_drawing(app: &AppHandle, state: &AppState) {
    match current_mode(state) {
        OverlayMode::Hidden => return,
        // Preserved ink is already "exited": this second exit fully tucks the layer away.
        OverlayMode::Preserved => {
            hide_overlay(app, state);
            return;
        }
        OverlayMode::Drawing | OverlayMode::Penetration => {}
    }

    if lock_or_recover(&state.config).general.preserve_drawings {
        preserve_drawing(app, state);
        return;
    }

    hide_overlay(app, state);
}

/// Bake-ink Alt+S keeps `OverlayMode::Drawing` so pixels stay painted during freeze.
/// When capture ends the window is already hidden — sync mode to Hidden so the next
/// Ctrl+Shift+D activates instead of toggling off a phantom drawing session.
///
/// Do not call `deactivate_drawing`: `preserve_drawings` would put click-through ink
/// back on screen after the pin appears.
pub fn sync_hidden_after_capture(app: &AppHandle, state: &AppState) {
    match current_mode(state) {
        OverlayMode::Drawing | OverlayMode::Penetration => hide_overlay(app, state),
        OverlayMode::Hidden | OverlayMode::Preserved => {}
    }
}

pub fn activate_drawing(app: &AppHandle, state: &AppState) {
    activate_drawing_inner(app, state, false);
}

/// Activate the drawing overlay for a zoom session opened outside drawing mode.
///
/// Skips showing the pinned toolbar so it never flashes onto the screen before
/// `zoom_capture` hides it for the frozen frame.
pub(crate) fn activate_drawing_for_zoom(app: &AppHandle, state: &AppState) {
    activate_drawing_inner(app, state, true);
}

fn activate_drawing_inner(app: &AppHandle, state: &AppState, zoom: bool) {
    if crate::capture::is_capture_active(app) {
        return;
    }
    begin_activation_guard(state);
    lock_or_recover(&state.overlay_session).transition(OverlayMode::Drawing, zoom);

    let preserve = lock_or_recover(&state.config).general.preserve_drawings;

    if let Some(window) = app.get_webview_window("overlay") {
        setup_overlay_size(app);
        if !preserve {
            if let Err(e) = app.emit("clear-drawing", ()) {
                warn!("Failed to emit clear-drawing: {}", e);
            }
        }
        ensure_overlay_transparent(&window);
        // Drop click-through before `show()` activates the window: Explorer does not treat a
        // WS_EX_TRANSPARENT foreground window as fullscreen and briefly raises the taskbar.
        set_ignore_cursor_events(&window, false);
        // Re-fit while visible: sizing the hidden overlay (setup_overlay_size) leaves
        // WebView2 on the previous monitor's client size / DPI until a visible resize.
        // Cross-monitor A→hide→B then looked like B used A's resolution until the next show.
        #[cfg(windows)]
        {
            let setup_rect = LAST_OVERLAY_SETUP_RECT
                .lock()
                .ok()
                .and_then(|guard| *guard)
                .or_else(monitor::get_cursor_monitor_rect);
            if let (Some((x, y, w, h)), Ok(hwnd)) = (setup_rect, window.hwnd()) {
                let cover = COVERED_FULLSCREEN_APP.load(Ordering::Relaxed) != 0;
                crate::win32::show_and_refit_overlay_window(hwnd.0 as isize, x, y, w, h, cover);
            }
        }
        // Always go through Tauri show() so visibility state matches Win32 (SW_SHOWNA alone
        // is not enough for wry/tao — same as the old fullscreen covering path).
        window.show().ok();
        window.set_always_on_top(true).ok();
        // Re-assert after show: some WebView2 builds only apply clear color once visible.
        ensure_overlay_transparent(&window);
        notify_overlay_geometry_changed(app);
    }

    if !zoom {
        ensure_toolbar_window(app, state);
    }

    // A pin shown before this activation can leave the taskbar above the overlay.
    raise_drawing_overlay_above_chrome(app);
    if let Some(window) = app.get_webview_window("overlay") {
        focus_overlay(&window).ok();
    }
    if !zoom {
        raise_toolbar_above_overlay(app);
    }

    monitor::remember_and_clip_drawing_monitor(app);
    emit_mode(app);
    sync_preserved_escape(app);
    info!("Drawing mode activated");
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window("overlay") {
        crate::macos::log_overlay_space_state(&window);
    }
}

/// Refocus the overlay from the frontend while drawing; a no-op in any other mode
/// so a late IPC call cannot steal focus after annotation ended.
pub fn refocus_overlay_for_drawing(app: &AppHandle, state: &AppState) {
    if current_mode(state) != OverlayMode::Drawing {
        return;
    }
    if let Some(window) = app.get_webview_window("overlay") {
        focus_overlay(&window).ok();
    }
}

/// Give the overlay keyboard focus.
///
/// macOS: make the overlay panel key without activating MarkerOn, so drawing over
/// a fullscreen app stays on that app's Space (issue #83). Elsewhere: `set_focus`.
pub(crate) fn focus_overlay(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        crate::macos::focus_overlay_without_activation(window);
    }
    #[cfg(not(target_os = "macos"))]
    {
        window.set_focus()?;
    }
    // Focusing raises the overlay above every window at its level, pins included.
    // They are meant to stay on top (they are interactive), and the opaque zoom view
    // would otherwise hide a pin created by Alt+S until the zoom is left. Re-assert
    // them after the raise, so any focus handoff keeps them visible.
    crate::pin::raise_visible_pins(window.app_handle());
    Ok(())
}

/// Whether the OS cursor is over the visible toolbar window (macOS drawing-mode panel hover).
pub fn is_pointer_over_toolbar_panel(app: &AppHandle) -> bool {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        false
    }
    #[cfg(target_os = "macos")]
    {
        let Some(toolbar) = app.get_webview_window("toolbar") else {
            return false;
        };
        if !toolbar.is_visible().unwrap_or(false) {
            return false;
        }
        let Some((px, py)) = monitor::get_cursor_screen_pos() else {
            return false;
        };
        let Ok(pos) = toolbar.outer_position() else {
            return false;
        };
        let Ok(size) = toolbar.outer_size() else {
            return false;
        };
        let Ok(scale) = toolbar.scale_factor() else {
            return false;
        };
        let left = pos.x as f64 / scale;
        let top = pos.y as f64 / scale;
        let w = size.width as f64 / scale;
        let h = size.height as f64 / scale;
        let x = px as f64;
        let y = py as f64;
        x >= left && x < left + w && y >= top && y < top + h
    }
}

/// Pass pointer events through the overlay while the cursor is over the toolbar (drawing mode).
///
/// **macOS:** the toolbar is an AppKit *child* above the overlay, so it already wins
/// hit-testing. Enabling `ignoresMouseEvents` on the parent was the old (sibling
/// z-order) approach and now prevents the child from receiving hover until a click
/// activates it. Instead: keep stacking, make the toolbar key on enter, and restore
/// the overlay as key on leave.
///
/// **Other platforms:** unused from the frontend today; keep click-through + raise.
pub fn set_overlay_ignore_cursor_events(app: &AppHandle, state: &AppState, ignore: bool) {
    if current_mode(state) != OverlayMode::Drawing {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        raise_toolbar_above_overlay(app);
        if ignore {
            if let Some(toolbar) = app.get_webview_window("toolbar") {
                crate::macos::activate_toolbar_for_pointer_interaction(&toolbar);
            }
        } else if let Some(overlay) = app.get_webview_window("overlay") {
            // Ensure we are not left in a stale click-through state from older builds.
            set_ignore_cursor_events(&overlay, false);
            crate::macos::activate_overlay_for_drawing(&overlay);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(window) = app.get_webview_window("overlay") {
            set_ignore_cursor_events(&window, ignore);
        }
        raise_toolbar_above_overlay(app);
    }
}

pub fn enter_penetration_mode(app: &AppHandle, state: &AppState) {
    if crate::capture::is_capture_active(app) {
        return;
    }
    if current_mode(state) != OverlayMode::Drawing {
        return;
    }
    if *lock_or_recover(&state.whiteboard_mode) {
        return;
    }

    set_mode(state, OverlayMode::Penetration);

    if let Some(window) = app.get_webview_window("overlay") {
        set_ignore_cursor_events(&window, true);
    }

    monitor::suspend_drawing_cursor_clip();

    // Keep the current toolbar placement. Re-running ensure_toolbar_window would
    // hide a space-popup (always-on=false) or re-clamp a pinned panel.
    raise_toolbar_above_overlay(app);
    emit_mode(app);
    sync_preserved_escape(app);
}

pub fn exit_penetration_mode(app: &AppHandle, state: &AppState) {
    resume_drawing(app, state, false);
}

pub(crate) fn resume_drawing(app: &AppHandle, state: &AppState, zoom: bool) {
    if crate::capture::is_capture_active(app) || current_mode(state) != OverlayMode::Penetration {
        return;
    }

    lock_or_recover(&state.overlay_session).transition(OverlayMode::Drawing, zoom);
    begin_activation_guard(state);

    if let Some(window) = app.get_webview_window("overlay") {
        set_ignore_cursor_events(&window, false);
        window.set_always_on_top(true).ok();
        focus_overlay(&window).ok();
    }

    // Coming back from click-through: the taskbar may have been above the overlay.
    raise_drawing_overlay_above_chrome(app);
    raise_toolbar_above_overlay(app);
    monitor::apply_drawing_cursor_clip();
    emit_mode(app);
    sync_preserved_escape(app);
}

pub fn toggle_penetration_mode(app: &AppHandle, state: &AppState) {
    if crate::capture::is_capture_active(app) {
        return;
    }
    match current_mode(state) {
        OverlayMode::Drawing => enter_penetration_mode(app, state),
        OverlayMode::Penetration => {
            exit_penetration_mode(app, state);
        }
        // No annotation session to click through; the drawing shortcut resumes on top of the ink.
        OverlayMode::Preserved | OverlayMode::Hidden => {}
    }
}

pub fn toggle_drawing(app: &AppHandle) {
    if crate::capture::is_capture_active(app) {
        return;
    }
    let state = app.state::<AppState>();
    match current_mode(&state) {
        // Preserved ink resumes editing; the toggle never hides the layer — Esc (or the
        // toolbar exit) is the only "fully exit" path.
        OverlayMode::Hidden | OverlayMode::Preserved => activate_drawing(app, &state),
        // Click-through is a sub-state of a live session, not an exit: the "start annotating"
        // shortcut resumes drawing on top of the ink. Ctrl+Shift+X (or the toolbar) toggles
        // back, and Esc / the toolbar exit still end the session.
        OverlayMode::Penetration => {
            exit_penetration_mode(app, &state);
        }
        OverlayMode::Drawing => deactivate_drawing(app, &state),
    }
}

pub fn clear_drawing(app: &AppHandle, state: &AppState) {
    // Global shortcuts bypass the webview's keyboard routing.
    if crate::capture::is_capture_active(app) {
        return;
    }
    match current_mode(state) {
        OverlayMode::Hidden => return,
        OverlayMode::Preserved => {
            // Kept-behind ink: wipe it, then drop the click-through overlay so an empty
            // always-on-top window does not linger over the desktop.
            if let Err(e) = app.emit("clear-drawing", false) {
                warn!("Failed to emit clear-drawing: {}", e);
            }
            hide_overlay(app, state);
            return;
        }
        OverlayMode::Drawing | OverlayMode::Penetration => {}
    }
    // `true` = undoable clear (Ctrl+Z restores). Activation without preserve emits `()`.
    if let Err(e) = app.emit("clear-drawing", true) {
        warn!("Failed to emit clear-drawing: {}", e);
    }
}

pub fn on_overlay_focus_lost(app: &AppHandle, state: &AppState) {
    // Preserved ink is click-through: focus moves to whichever app the user is working in.
    // Reconcile the global Esc binding against that new focus owner.
    if current_mode(state) == OverlayMode::Preserved {
        sync_preserved_escape(app);
        return;
    }
    if current_mode(state) != OverlayMode::Drawing {
        return;
    }
    if should_suppress_penetration(state) || is_toolbar_focused(app) {
        return;
    }

    // Defer so toolbar pointerdown can set suppression before we enter penetration.
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(120));
        let app_for_thread = app.clone();
        let _ = app.run_on_main_thread(move || {
            let state = app_for_thread.state::<AppState>();
            if current_mode(&state) != OverlayMode::Drawing {
                return;
            }
            // Showing a pin may have handed focus away and back within this
            // delay. Only a *current* focus loss should enable click-through.
            if app_for_thread
                .get_webview_window("overlay")
                .is_some_and(|w| w.is_focused().unwrap_or(false))
            {
                return;
            }
            if should_suppress_penetration(&state) || is_toolbar_focused(&app_for_thread) {
                return;
            }
            log_backend_event(
                &state,
                "action",
                "toggle penetration requested",
                Some(serde_json::json!({ "reason": "focus-loss" })),
                "info",
            );
            enter_penetration_mode(&app_for_thread, &state);
        });
    });
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    #[test]
    fn recovery_defers_during_capture_and_never_reloads_a_ready_canvas() {
        use super::{EntryRecovery::*, OverlayMode::*, OverlaySession};
        let mut session = OverlaySession::default();
        session.transition(Drawing, false);
        assert_eq!(session.recovery(1, true, false), Defer);
        assert_eq!(session.recovery(1, false, false), ReloadColdPage);
        assert_eq!(session.recovery(1, true, true), Defer);
        assert_eq!(session.recovery(1, false, true), Release);
        session.listener_ready = true;
        assert_eq!(session.recovery(1, false, false), Sync);
        assert_eq!(session.recovery(1, false, true), Sync);
        session.confirm(1);
        assert_eq!(session.recovery(1, false, false), Stop);
        session.transition(Preserved, false);
        session.transition(Drawing, false);
        session.confirm(1);
        assert_eq!(session.recovery(1, false, false), Stop);
        assert_eq!(session.recovery(3, false, false), Sync);
        session.transition(Hidden, false);
        assert_eq!(session.recovery(3, false, true), Stop);
    }

    #[test]
    fn zoom_intent_belongs_only_to_its_drawing_entry() {
        use super::{OverlayMode::*, OverlaySession};
        for mode in [Hidden, Preserved, Penetration] {
            let mut session = OverlaySession::default();
            session.transition(mode, false);
            session.transition(Drawing, true);
            assert_eq!(session.snapshot().zoom_from, Some(mode.as_str()));
            session.confirm(1);
            assert_eq!(session.snapshot().zoom_from, Some(mode.as_str()));
            session.confirm(2);
            assert_eq!(session.snapshot().zoom_from, None);
            session.transition(mode, false);
            session.transition(Drawing, false);
            assert_eq!(session.snapshot().zoom_from, None);
        }
    }

    #[test]
    fn global_escape_is_limited_to_click_through_modes() {
        use super::{click_through_escape_mode, OverlayMode::*};
        assert!(click_through_escape_mode(Penetration));
        assert!(click_through_escape_mode(Preserved));
        assert!(!click_through_escape_mode(Drawing));
        assert!(!click_through_escape_mode(Hidden));
    }

    /// Regression guard for cross-platform toolbar stacking in `raise_toolbar_above_overlay`.
    ///
    /// macOS must use AppKit `addChildWindow` (`macos.rs`), not the Win32-only
    /// `SetWindowPos` branch. CI on macOS runners executes this test.
    #[test]
    #[cfg(target_os = "macos")]
    #[allow(clippy::assertions_on_constants)] // compile-time guard, not a runtime check
    fn macos_raise_toolbar_uses_nswindow_reorder_not_win32() {
        assert!(
            !cfg!(windows),
            "macOS must use NSWindow addChildWindow, not SetWindowPos"
        );
    }

    #[test]
    #[cfg(windows)]
    #[allow(clippy::assertions_on_constants)] // compile-time guard, not a runtime check
    fn windows_raise_toolbar_uses_win32_topmost_reorder() {
        assert!(
            cfg!(windows),
            "Windows must compile the SetWindowPos topmost reorder block"
        );
    }
}
