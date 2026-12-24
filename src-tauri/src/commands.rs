use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::GlobalShortcutExt;
use tauri_plugin_opener::OpenerExt;
use tracing::{info, warn};

use crate::config::{
    lock_or_recover, AppConfig, AppState, GeneralConfig, LineWidthsConfig, ShortcutIssue,
    ShortcutIssueKind, ShortcutSaveResult, Shortcuts, ToolbarPositionConfig,
};
use crate::error::{AppError, AppResult};
use crate::shortcuts::{parse_shortcut, register_shortcuts};

/// (config key, accelerator) for every configurable global shortcut. The key is
/// what the settings UI uses to attach an issue to the right row.
fn shortcut_bindings(shortcuts: &Shortcuts) -> [(&'static str, &str); 6] {
    [
        ("toggleDrawing", shortcuts.toggle_drawing.as_str()),
        ("clearDrawing", shortcuts.clear_drawing.as_str()),
        ("togglePenetration", shortcuts.toggle_penetration.as_str()),
        ("screenshot", shortcuts.screenshot.as_str()),
        ("pinFromClipboard", shortcuts.pin_from_clipboard.as_str()),
        ("zoom", shortcuts.zoom.as_str()),
    ]
}

/// Non-empty accel that fails to parse is a hard validation error.
fn invalid_shortcut_issues(shortcuts: &Shortcuts) -> Vec<ShortcutIssue> {
    shortcut_bindings(shortcuts)
        .into_iter()
        .filter(|(_, accel)| !accel.is_empty() && parse_shortcut(accel).is_none())
        .map(|(action, accel)| ShortcutIssue {
            action,
            kind: ShortcutIssueKind::Invalid,
            keys: accel.to_string(),
            conflicts_with: None,
        })
        .collect()
}

/// Hard validation: two actions cannot own the same OS chord.
///
/// Compares parsed shortcuts instead of strings so `Ctrl+Shift+Z`,
/// `ctrl+shift+z` and `Shift+Ctrl+Z` are recognised as the same binding (the
/// OS parser accepts all three, and registration would otherwise fail on the
/// second one with a confusing "saved but not registered" warning).
fn duplicate_shortcut_issues(shortcuts: &Shortcuts) -> Vec<ShortcutIssue> {
    let actions = shortcut_bindings(shortcuts);
    let parsed: Vec<Option<_>> = actions
        .iter()
        .map(|(_, accel)| parse_shortcut(accel))
        .collect();
    let mut issues = Vec::new();
    for i in 0..actions.len() {
        for j in (i + 1)..actions.len() {
            // Empty = unbound; multiple unbound shortcuts are allowed.
            let (Some(left), Some(right)) = (&parsed[i], &parsed[j]) else {
                continue;
            };
            if left == right {
                issues.push(ShortcutIssue {
                    action: actions[j].0,
                    kind: ShortcutIssueKind::Duplicate,
                    keys: actions[j].1.to_string(),
                    conflicts_with: Some(actions[i].0),
                });
            }
        }
    }
    issues
}

#[tauri::command]
pub fn get_config(state: tauri::State<'_, AppState>) -> AppConfig {
    lock_or_recover(&state.config).clone()
}

#[tauri::command]
pub fn overlay_listener_ready(state: tauri::State<'_, AppState>) -> crate::overlay::ModeSnapshot {
    let mut session = lock_or_recover(&state.overlay_session);
    session.listener_ready = true;
    info!("Overlay mode listener ready");
    session.snapshot()
}

#[tauri::command]
pub fn confirm_drawing_entry(state: tauri::State<'_, AppState>, revision: u64) {
    lock_or_recover(&state.overlay_session).confirm(revision);
}

#[tauri::command]
pub fn get_overlay_pointer_position(
    app: AppHandle,
) -> Option<crate::monitor::OverlayPointerPosition> {
    crate::monitor::get_overlay_client_pointer(&app)
}

#[tauri::command]
pub fn get_overlay_monitor_logical_bounds(
    app: AppHandle,
) -> Option<crate::monitor::MonitorLogicalBounds> {
    crate::monitor::get_overlay_monitor_logical_bounds(&app)
}

#[tauri::command]
pub fn is_pointer_over_toolbar_panel(app: AppHandle) -> bool {
    crate::overlay::is_pointer_over_toolbar_panel(&app)
}

#[tauri::command]
pub fn set_overlay_ignore_cursor_events(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    ignore: bool,
) {
    crate::overlay::set_overlay_ignore_cursor_events(&app, &state, ignore);
}

/// Give the drawing overlay keyboard focus again (macOS pen-cursor handoff).
///
/// Replaces the webview's `setFocus()`, which activates MarkerOn and pulls the
/// user out of a fullscreen app's Space (issue #83).
#[tauri::command]
pub fn focus_overlay(app: AppHandle, state: tauri::State<'_, AppState>) {
    crate::overlay::refocus_overlay_for_drawing(&app, &state);
}

#[tauri::command]
pub fn save_shortcuts(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    shortcuts: Shortcuts,
) -> ShortcutSaveResult {
    // Hard validation: invalid format or in-app duplicates block the whole save.
    let mut issues = invalid_shortcut_issues(&shortcuts);
    issues.extend(duplicate_shortcut_issues(&shortcuts));

    if !issues.is_empty() {
        return ShortcutSaveResult { ok: false, issues };
    }

    app.global_shortcut().unregister_all().ok();

    // Soft validation: OS/other-app occupation — still persist config so one
    // occupied binding cannot block changing or clearing the others.
    let mut warnings = Vec::new();
    for (action, accel) in shortcut_bindings(&shortcuts) {
        if accel.is_empty() {
            continue;
        }
        if let Some(shortcut) = parse_shortcut(accel) {
            if app.global_shortcut().register(shortcut).is_err() {
                warnings.push(ShortcutIssue {
                    action,
                    kind: ShortcutIssueKind::Unavailable,
                    keys: accel.to_string(),
                    conflicts_with: None,
                });
            }
        }
    }

    {
        let mut cfg = lock_or_recover(&state.config);
        cfg.shortcuts = shortcuts;
        crate::config::save_config(&app, &cfg);
    }
    // Re-bind from saved config (skips empty / logs OS failures).
    register_shortcuts(&app);
    // The tray menu shows these bindings next to its items.
    if let Err(e) = crate::rebuild_tray_menu(&app) {
        warn!("Failed to refresh tray menu after saving shortcuts: {}", e);
    }

    if warnings.is_empty() {
        info!("Shortcuts saved successfully");
    } else {
        warn!("Shortcuts saved with unregistered bindings: {:?}", warnings);
    }

    ShortcutSaveResult {
        ok: true,
        issues: warnings,
    }
}

#[tauri::command]
pub fn save_general(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    general: GeneralConfig,
) -> AppResult<()> {
    let auto_start = {
        let mut cfg = lock_or_recover(&state.config);
        cfg.general = general.normalized();
        crate::config::save_config(&app, &cfg);
        cfg.general.auto_start
    };
    crate::config::apply_autostart_preference(&app, &state, auto_start);
    let snapshot = lock_or_recover(&state.config).clone();
    let theme = snapshot.general.theme;
    if let Err(e) = app.emit("config-changed", snapshot) {
        warn!("Failed to emit config-changed: {}", e);
    }
    if matches!(
        crate::overlay::current_mode(&state),
        crate::overlay::OverlayMode::Drawing | crate::overlay::OverlayMode::Penetration
    ) {
        crate::overlay::ensure_toolbar_window(&app, &state);
    }
    crate::theme::apply_app_theme(&app, &theme);
    info!("General config saved");
    Ok(())
}

/// Patch only `lineWidths` under the config lock so concurrent `save_general`
/// callers cannot clobber each other (and vice versa).
#[tauri::command]
pub fn save_line_widths(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    line_widths: LineWidthsConfig,
) -> AppResult<()> {
    let normalized = line_widths.normalized();
    let snapshot = {
        let mut cfg = lock_or_recover(&state.config);
        if cfg.general.line_widths == normalized {
            return Ok(());
        }
        cfg.general.line_widths = normalized;
        crate::config::save_config(&app, &cfg);
        cfg.clone()
    };
    if let Err(e) = app.emit("config-changed", snapshot) {
        warn!("Failed to emit config-changed: {}", e);
    }
    info!("Line widths saved");
    Ok(())
}

/// Patch `colorOrder` and/or `recentColors` under the config lock so toolbar color edits
/// cannot clobber concurrent `save_general` writes.
#[tauri::command]
pub fn save_color_preferences(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    color_order: Option<Vec<String>>,
    recent_colors: Option<Vec<String>>,
) -> AppResult<()> {
    let next_order = color_order.map(crate::config::normalize_color_order);
    let next_recent = recent_colors.map(crate::config::normalize_recent_colors);
    let snapshot = {
        let mut cfg = lock_or_recover(&state.config);
        let mut changed = false;
        if let Some(order) = next_order {
            if cfg.general.color_order != order {
                cfg.general.color_order = order;
                changed = true;
            }
        }
        if let Some(recent) = next_recent {
            if cfg.general.recent_colors != recent {
                cfg.general.recent_colors = recent;
                changed = true;
            }
        }
        if !changed {
            return Ok(());
        }
        crate::config::save_config(&app, &cfg);
        cfg.clone()
    };
    if let Err(e) = app.emit("config-changed", snapshot) {
        warn!("Failed to emit config-changed: {}", e);
    }
    info!("Color preferences saved");
    Ok(())
}

/// Patch `drawingColor`, `shapeFillColor`, and optionally `shapeFill` under the config lock
/// so overlay color/fill updates cannot clobber concurrent `save_general` writes.
/// Passing `shape_fill: None` leaves the persisted fill opacity untouched (e.g. while mosaic
/// mode temporarily forces `shapeFill` to 1.0).
#[tauri::command]
pub fn save_drawing_style(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    drawing_color: Option<String>,
    shape_fill_color: Option<String>,
    shape_fill: Option<f64>,
) -> AppResult<()> {
    let next_drawing_color = drawing_color
        .as_deref()
        .and_then(crate::config::normalize_hex_color);
    let next_fill_color = shape_fill_color
        .as_deref()
        .and_then(crate::config::normalize_hex_color);
    let next_shape_fill = shape_fill.map(crate::config::normalize_shape_fill);
    let snapshot = {
        let mut cfg = lock_or_recover(&state.config);
        let mut changed = false;
        if let Some(color) = next_drawing_color {
            if cfg.general.drawing_color.as_deref() != Some(color.as_str()) {
                cfg.general.drawing_color = Some(color);
                changed = true;
            }
        }
        if cfg.general.shape_fill_color != next_fill_color {
            cfg.general.shape_fill_color = next_fill_color;
            changed = true;
        }
        if let Some(fill) = next_shape_fill {
            if cfg.general.shape_fill != fill {
                cfg.general.shape_fill = fill;
                changed = true;
            }
        }
        if !changed {
            return Ok(());
        }
        crate::config::save_config(&app, &cfg);
        cfg.clone()
    };
    if let Err(e) = app.emit("config-changed", snapshot) {
        warn!("Failed to emit config-changed: {}", e);
    }
    info!("Drawing style saved");
    Ok(())
}

#[tauri::command]
pub fn save_toolbar_position(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    position: Option<ToolbarPositionConfig>,
    standalone: bool,
) -> AppResult<()> {
    let normalized = position.map(ToolbarPositionConfig::normalized);
    let snapshot = {
        let mut cfg = lock_or_recover(&state.config);
        if standalone {
            cfg.ui.toolbar_window_position = normalized;
        } else {
            cfg.ui.toolbar_position = normalized;
        }
        cfg.clone()
    };
    // Intentionally no `config-changed` emit: this is high-frequency drag state
    // owned by the overlay, and re-broadcasting it would fight the live drag.
    crate::config::save_config(&app, &snapshot);
    Ok(())
}

#[tauri::command]
pub fn save_locale(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    locale: String,
) -> AppResult<()> {
    {
        let mut cfg = lock_or_recover(&state.config);
        cfg.general.locale = Some(locale.clone());
        crate::config::save_config(&app, &cfg);
    }

    crate::i18n::set_locale(&locale);
    crate::rebuild_tray_menu(&app).map_err(|e| AppError::Other(e.to_string()))?;

    if let Some(win) = app.get_webview_window("settings") {
        if let Err(e) = win.set_title(crate::i18n::strings().window_title) {
            warn!("Failed to set settings window title: {}", e);
        }
    }

    info!("Locale changed to {}", locale);
    Ok(())
}

#[tauri::command]
pub fn apply_app_theme(
    app: AppHandle,
    preference: crate::config::ThemePreference,
) -> AppResult<()> {
    crate::theme::apply_app_theme(&app, &preference);
    Ok(())
}

#[tauri::command]
pub fn exit_drawing(app: AppHandle, state: tauri::State<'_, AppState>) {
    crate::deactivate_drawing(&app, &state);
}

#[tauri::command]
pub fn enter_penetration_mode(app: AppHandle, state: tauri::State<'_, AppState>) {
    crate::enter_penetration_mode(&app, &state);
}

#[tauri::command]
pub fn exit_penetration_mode(app: AppHandle, state: tauri::State<'_, AppState>) {
    crate::exit_penetration_mode(&app, &state);
}

#[tauri::command]
pub fn toggle_penetration_mode(app: AppHandle, state: tauri::State<'_, AppState>) {
    crate::toggle_penetration_mode(&app, &state);
}

#[tauri::command]
pub fn set_whiteboard_mode(state: tauri::State<'_, AppState>, active: bool) {
    *lock_or_recover(&state.whiteboard_mode) = active;
}

#[tauri::command]
pub fn set_toolbar_visible(app: AppHandle, visible: bool) {
    crate::set_toolbar_window_visible(&app, visible);
}

#[tauri::command]
pub fn set_toolbar_popup(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    visible: bool,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
) {
    crate::overlay::set_toolbar_popup(&app, &state, visible, x, y, width, height);
}

#[tauri::command]
pub fn suppress_penetration(state: tauri::State<'_, AppState>, duration_ms: Option<u64>) {
    crate::overlay::suppress_penetration_for(&state, duration_ms.unwrap_or(800));
}

#[tauri::command]
pub fn raise_toolbar(app: AppHandle) {
    crate::overlay::raise_toolbar_above_overlay(&app);
}

const ALLOWED_URL_PREFIXES: &[&str] = &[
    "https://github.com/",
    "https://apps.microsoft.com/",
    "https://markeron.cn/",
    "https://www.kdocs.cn/wo/sl/v14GFBPW",
];

fn is_allowed_open_url(url: &str) -> bool {
    ALLOWED_URL_PREFIXES
        .iter()
        .any(|prefix| url.starts_with(prefix))
}

#[tauri::command]
pub fn reveal_settings_window(app: AppHandle) {
    crate::reveal_settings_window(&app);
}

#[tauri::command]
pub fn is_portable() -> bool {
    crate::portable::is_portable()
}

#[tauri::command]
pub fn supports_autostart() -> bool {
    crate::config::supports_autostart()
}

#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> AppResult<()> {
    if !is_allowed_open_url(&url) {
        warn!("Blocked open_url for untrusted URL: {}", url);
        return Err(AppError::Other("URL not allowed".into()));
    }
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| AppError::Other(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::default_shortcuts;

    #[test]
    fn duplicate_shortcut_issues_empty_for_defaults() {
        assert!(duplicate_shortcut_issues(&default_shortcuts()).is_empty());
    }

    #[test]
    fn duplicate_shortcut_issues_detects_collision() {
        let mut shortcuts = default_shortcuts();
        shortcuts.clear_drawing = shortcuts.toggle_drawing.clone();
        let issues = duplicate_shortcut_issues(&shortcuts);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].action, "clearDrawing");
        assert_eq!(issues[0].conflicts_with, Some("toggleDrawing"));
        assert_eq!(issues[0].kind, ShortcutIssueKind::Duplicate);
    }

    #[test]
    fn duplicate_shortcut_issues_compares_parsed_bindings() {
        // Same chord, different case / modifier order: the OS treats these as one
        // shortcut, so validation must too.
        let mut shortcuts = default_shortcuts();
        shortcuts.toggle_drawing = "Ctrl+Shift+D".into();
        shortcuts.clear_drawing = "shift+ctrl+d".into();
        let issues = duplicate_shortcut_issues(&shortcuts);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].action, "clearDrawing");
        assert_eq!(issues[0].keys, "shift+ctrl+d");
    }

    #[test]
    fn duplicate_shortcut_issues_ignores_empty_bindings() {
        let mut shortcuts = default_shortcuts();
        shortcuts.clear_drawing = String::new();
        shortcuts.toggle_penetration = String::new();
        assert!(duplicate_shortcut_issues(&shortcuts).is_empty());
    }

    #[test]
    fn invalid_shortcut_issues_allows_empty() {
        let mut shortcuts = default_shortcuts();
        shortcuts.clear_drawing = String::new();
        assert!(invalid_shortcut_issues(&shortcuts).is_empty());
    }

    #[test]
    fn invalid_shortcut_issues_rejects_garbage() {
        let mut shortcuts = default_shortcuts();
        shortcuts.clear_drawing = "NotAKey".into();
        let issues = invalid_shortcut_issues(&shortcuts);
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].action, "clearDrawing");
        assert_eq!(issues[0].keys, "NotAKey");
        assert_eq!(issues[0].kind, ShortcutIssueKind::Invalid);
    }

    #[test]
    fn open_url_allowlist_permits_known_destinations() {
        assert!(is_allowed_open_url("https://github.com/ifer47/markeron"));
        assert!(is_allowed_open_url(
            "https://github.com/ifer47/markeron/issues"
        ));
        assert!(is_allowed_open_url(
            "https://apps.microsoft.com/store/detail/markeron/9P123"
        ));
        assert!(is_allowed_open_url("https://markeron.cn/help.html"));
        assert!(is_allowed_open_url("https://www.kdocs.cn/wo/sl/v14GFBPW"));
    }

    #[test]
    fn open_url_allowlist_blocks_untrusted_destinations() {
        assert!(!is_allowed_open_url("https://example.com/"));
        assert!(!is_allowed_open_url("http://github.com/ifer47/markeron"));
        assert!(!is_allowed_open_url("https://afdian.com/a/markeron"));
        assert!(!is_allowed_open_url("https://markeron.cn.evil.com/help"));
        assert!(!is_allowed_open_url("http://markeron.cn/help.html"));
        assert!(!is_allowed_open_url("https://www.kdocs.cn/wo/sl/other"));
        assert!(!is_allowed_open_url("http://www.kdocs.cn/wo/sl/v14GFBPW"));
    }
}
