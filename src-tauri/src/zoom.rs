//! ZoomIt-style static zoom (issue #92).
//!
//! The global shortcut makes sure an interactive drawing session is on screen, then
//! asks the overlay to toggle zoom. The overlay pulls one desktop frame through
//! [`zoom_capture`], magnifies it locally (wheel / arrows zoom, the pointer pans, a
//! click freezes the view for drawing), and calls [`zoom_finish`] on exit so the
//! session returns to the mode it was in before the shortcut.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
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
        return;
    }
    match previous {
        OverlayMode::Hidden | OverlayMode::Preserved => overlay::activate_drawing(app, &state),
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
        None => warn!("zoom_finish: unknown restore mode {restore_mode:?}"),
    }
    // Zoom refocused the overlay, which lifted it over the pins. The real pins are
    // visible again now that the opaque zoom view is gone; give them hover and drag back.
    crate::pin::raise_visible_pins(&app);
}

/// The zoom ended (or never started): show the pins hidden by [`zoom_capture`] again.
#[tauri::command]
pub fn zoom_release_pins(app: AppHandle) {
    crate::pin::show_pins_after_zoom(&app);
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
    if CAPTURE_BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("A zoom capture is already in progress".into());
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
    let rect = overlay_screen_rect(&overlay_window)?;
    overlay::suppress_penetration_for(&state, FOCUS_GUARD_MS);

    // Windows 10 before 22H2 paints an excluded window black into GDI reads (#103);
    // there the overlay is hidden for the read instead.
    let excluded = capture::exclude_overlay_from_capture(&overlay_window);
    if !excluded {
        let _ = overlay_window.hide();
        let deadline = Instant::now() + HIDE_DEADLINE;
        while overlay_window.is_visible().unwrap_or(false) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    // Where exclusion is reliable, keep the toolbar on screen and only withhold it from
    // the read: hiding it for ~64 ms made the toolbar blink on every zoom.
    let toolbar_excluded = excluded && exclude_visible_toolbar(app);
    // Pins are part of the screen being magnified (as in Alt+S), but they are excluded
    // from capture by default; without this they vanished under the opaque zoom view.
    let pins = crate::pin::include_pins_in_capture(app);
    settle_compositor();

    let captured = if toolbar_excluded {
        capture::capture_monitor_image(rect)
    } else {
        crate::clipboard::with_toolbar_excluded_from_capture(app, || {
            capture::capture_monitor_image(rect)
        })
    };
    crate::pin::exclude_pins_from_capture(&pins);

    if toolbar_excluded {
        if let Some(toolbar) = app.get_webview_window("toolbar") {
            let _ = capture::set_overlay_excluded_from_capture(&toolbar, false);
        }
    }
    if excluded {
        let _ = capture::set_overlay_excluded_from_capture(&overlay_window, false);
    } else {
        let _ = overlay_window.show();
    }
    // Showing the toolbar again (or the overlay, in the fallback) can move key focus;
    // zoom keys (Esc, arrows) must keep reaching the overlay.
    if overlay::current_mode(&state) == OverlayMode::Drawing {
        let _ = overlay::focus_overlay(&overlay_window);
        overlay::raise_toolbar_above_overlay(app);
        // The frame now holds the pins; the overlay brings them back via
        // `zoom_release_pins` when the zoom ends (or fails to start).
        if captured.is_ok() {
            crate::pin::hide_pins_for_zoom(app);
        }
    }

    let image = captured?;
    Ok(encode_frame(image.width(), image.height(), image.as_raw()))
}

/// Withhold a visible toolbar from screen capture without hiding it.
/// False when there is no visible toolbar or the exclusion was refused.
fn exclude_visible_toolbar(app: &AppHandle) -> bool {
    app.get_webview_window("toolbar")
        .filter(|toolbar| toolbar.is_visible().unwrap_or(false))
        .is_some_and(|toolbar| capture::set_overlay_excluded_from_capture(&toolbar, true))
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
