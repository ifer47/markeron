#![cfg(target_os = "windows")]

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
#[derive(Copy, Clone)]
pub struct POINT {
    pub x: i32,
    pub y: i32,
}

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
#[derive(Copy, Clone)]
pub struct RECT {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[allow(clippy::upper_case_acronyms)]
#[repr(C)]
pub struct MONITORINFO {
    pub cb_size: u32,
    pub rc_monitor: RECT,
    pub rc_work: RECT,
    pub dw_flags: u32,
}

pub const MONITOR_DEFAULTTONEAREST: u32 = 2;

pub const HWND_TOPMOST: isize = -1;
pub const SWP_NOMOVE: u32 = 0x0002;
pub const SWP_NOSIZE: u32 = 0x0001;
pub const SWP_NOACTIVATE: u32 = 0x0010;
pub const WDA_NONE: u32 = 0x00000000;
/// Exclude window from BitBlt / screen capture (Windows 10 2004+).
pub const WDA_EXCLUDEFROMCAPTURE: u32 = 0x00000011;

/// First Windows build where `WDA_EXCLUDEFROMCAPTURE` really removes a window
/// from captures (10.0.19041, version 2004).
const WDA_EXCLUDE_MIN_BUILD: u32 = 19041;

/// First Windows build where a GDI screen read (BitBlt) shows the content
/// behind a `WDA_EXCLUDEFROMCAPTURE` window instead of a black rectangle
/// (Windows 11, 10.0.22000). Windows 10 up to 22H2 can still return black
/// there even though the affinity call reports success (#103), so captures on
/// those builds hide the overlay instead of relying on the exclusion.
const WDA_GDI_SAFE_MIN_BUILD: u32 = 22000;

fn supports_exclude_from_capture(build: u32) -> bool {
    build >= WDA_EXCLUDE_MIN_BUILD
}

fn supports_gdi_safe_exclusion(build: u32) -> bool {
    build >= WDA_GDI_SAFE_MIN_BUILD
}

fn windows_build() -> Option<u32> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?;
    let build: String = key.get_value("CurrentBuildNumber").ok()?;
    build.trim().parse().ok()
}

/// Whether this Windows build can actually withhold a window from BitBlt.
///
/// Older builds accept `WDA_EXCLUDEFROMCAPTURE` but behave as if `WDA_MONITOR`
/// was set: the window is painted as a black rectangle in captures instead of
/// being removed. A full-monitor overlay then produces an all-black screenshot.
/// Callers must hide the window for the duration of the capture when this is
/// false. Fails safe (false) when the build cannot be read.
pub fn wda_exclude_supported() -> bool {
    static SUPPORTED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *SUPPORTED.get_or_init(|| windows_build().is_some_and(supports_exclude_from_capture))
}

/// Whether a GDI screen read (BitBlt) reliably removes a
/// `WDA_EXCLUDEFROMCAPTURE` window instead of painting its area black.
///
/// On Windows 10 the exclusion can still come back as a black rectangle to the
/// GDI path even when `SetWindowDisplayAffinity` succeeds, which turns a
/// full-monitor overlay into an all-black screenshot (#103). Captures there
/// must hide the overlay and pins for the read instead. Windows 11 is safe.
/// Fails safe (false) when the build cannot be read, so the overlay is hidden.
pub fn gdi_capture_honors_exclusion() -> bool {
    static HONORS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *HONORS.get_or_init(|| windows_build().is_some_and(supports_gdi_safe_exclusion))
}

/// Block until DWM composes the desktop once. Used after hiding windows so the
/// next BitBlt cannot read a frame that still contains them.
pub fn flush_dwm() {
    let _ = unsafe { windows_sys::Win32::Graphics::Dwm::DwmFlush() };
}

extern "system" {
    pub fn GetCursorPos(lp_point: *mut POINT) -> i32;
    pub fn MonitorFromPoint(pt: POINT, dw_flags: u32) -> isize;
    pub fn GetMonitorInfoW(h_monitor: isize, lpmi: *mut MONITORINFO) -> i32;
    pub fn ClipCursor(lp_rect: *const RECT) -> i32;
    pub fn SetWindowPos(
        h_wnd: isize,
        h_wnd_insert_after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        u_flags: u32,
    ) -> i32;
    pub fn ShowWindow(h_wnd: isize, n_cmd_show: i32) -> i32;
    pub fn IsWindowVisible(h_wnd: isize) -> i32;
    fn SetWindowDisplayAffinity(h_wnd: isize, dw_affinity: u32) -> i32;
}

pub const SW_HIDE: i32 = 0;
/// Show without activating: the current foreground window (the fullscreen overlay)
/// keeps focus, so Explorer never treats the app as leaving fullscreen and the
/// taskbar stays down.
pub const SW_SHOWNOACTIVATE: i32 = 4;

/// Last resort from the watchdog thread. Unlike a posted hide, SW_FORCEMINIMIZE
/// can release the desktop even when the window owner is not pumping messages.
pub fn minimize_hung_capture(hwnd: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowThreadProcessId, IsHungAppWindow, SW_FORCEMINIMIZE,
    };
    if hwnd == 0 {
        return;
    }
    // SAFETY: check ownership in case the captured HWND has been recycled.
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd as _, &mut pid);
        if pid == std::process::id() && IsHungAppWindow(hwnd as _) != 0 {
            ShowWindow(hwnd, SW_FORCEMINIMIZE);
        }
    }
}

/// Hide a window now, from any thread.
///
/// Tauri's `WebviewWindow::hide()` only queues a message for the event loop, so a
/// screen read that follows the frontend's hide immediately can still capture the
/// window. `ShowWindow` applies the hide to the window directly.
pub fn hide_window_now(hwnd: isize) {
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
    }
}

/// Show a window without taking focus. See [`SW_SHOWNOACTIVATE`].
pub fn show_window_no_activate(hwnd: isize) {
    unsafe {
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
}

/// OS-level visibility, independent of Tauri's cached show/hide state.
pub fn is_window_visible(hwnd: isize) -> bool {
    unsafe { IsWindowVisible(hwnd) != 0 }
}

/// Exclude (or re-include) a window from desktop BitBlt / screen capture.
///
/// Returns false when the API is unavailable, rejects the hwnd, or the build
/// cannot exclude windows at all. On pre-2004 Windows 10 the exclude request is
/// refused without calling the API: it would silently behave as `WDA_MONITOR`
/// and paint the window black in every capture.
pub fn set_window_exclude_from_capture(hwnd: isize, exclude: bool) -> bool {
    if exclude && !wda_exclude_supported() {
        return false;
    }
    let affinity = if exclude {
        WDA_EXCLUDEFROMCAPTURE
    } else {
        WDA_NONE
    };
    unsafe { SetWindowDisplayAffinity(hwnd, affinity) != 0 }
}

/// Top-level windows that are desktop chrome rather than content the user would
/// want to capture as a block. Hovering them falls back to the work-area default.
const SHELL_WINDOW_CLASSES: &[&str] = &[
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "MultitaskingViewFrame",
    "ForegroundStaging",
    "TaskListThumbnailWnd",
    "Windows.UI.Core.CoreWindow",
];

/// Snapshot the visible top-level windows in z-order (front to back).
///
/// The freeze frame is taken once; later hit tests must use the windows that
/// were on screen at that moment, not their live positions. Otherwise a window
/// that moves or closes after the freeze can make the selection expand to the
/// whole work area while the crop still comes from the old bitmap.
pub fn window_rects_topmost_first(exclude_pid: u32) -> Vec<(i32, i32, u32, u32)> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetTopWindow, GetWindow, GW_HWNDNEXT};

    let mut rects = Vec::new();
    let mut hwnd = unsafe { GetTopWindow(std::ptr::null_mut()) };
    // Same bound as the point walk: a corrupted z-order chain must not hang.
    for _ in 0..4096 {
        if hwnd.is_null() {
            break;
        }
        if let Some(rect) = candidate_window_rect(hwnd, exclude_pid) {
            rects.push(rect);
        }
        hwnd = unsafe { GetWindow(hwnd, GW_HWNDNEXT) };
    }
    rects
}

fn candidate_window_rect(
    hwnd: windows_sys::Win32::Foundation::HWND,
    exclude_pid: u32,
) -> Option<(i32, i32, u32, u32)> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        GWL_EXSTYLE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    if hwnd.is_null() {
        return None;
    }
    unsafe {
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == exclude_pid {
            return None;
        }
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex_style & WS_EX_TRANSPARENT != 0 || ex_style & WS_EX_TOOLWINDOW != 0 {
            return None;
        }
        if SHELL_WINDOW_CLASSES.contains(&window_class_name(hwnd)?.as_str()) {
            return None;
        }
        let mut cloaked = 0u32;
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED as u32,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
        if hr == 0 && cloaked != 0 {
            return None;
        }

        let mut rect = std::mem::zeroed::<RECT>();
        let mut frame_ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut rect as *mut RECT).cast(),
            std::mem::size_of::<RECT>() as u32,
        ) == 0
            && rect.right > rect.left
            && rect.bottom > rect.top;
        if !frame_ok {
            frame_ok = GetWindowRect(hwnd, &mut rect) != 0;
        }
        if !frame_ok {
            return None;
        }
        let width = (rect.right - rect.left).max(0) as u32;
        let height = (rect.bottom - rect.top).max(0) as u32;
        if width < 2 || height < 2 {
            return None;
        }
        Some((rect.left, rect.top, width, height))
    }
}

fn window_class_name(hwnd: windows_sys::Win32::Foundation::HWND) -> Option<String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW;

    let mut buffer = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
    if len <= 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&buffer[..len as usize]))
}

/// Hide shell popups that would otherwise be frozen into a capture: the tray
/// overflow flyout ("show hidden icons") and any visible tooltip window.
///
/// Both are explorer-owned and do not reliably close when the capture overlay
/// takes focus, so a capture started from the tray would include them.
pub fn hide_shell_popups() {
    hide_window_class("TopLevelWindowForOverflowXamlIsland");
    hide_window_class("Xaml_WindowedPopupClass");
    hide_window_class("tooltips_class32");
}

fn hide_window_class(class: &str) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowExW, ShowWindow, SW_HIDE};

    let class: Vec<u16> = class.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let mut after: HWND = std::ptr::null_mut();
        loop {
            let hwnd = FindWindowExW(
                std::ptr::null_mut(),
                after,
                class.as_ptr(),
                std::ptr::null(),
            );
            if hwnd.is_null() {
                break;
            }
            ShowWindow(hwnd, SW_HIDE);
            after = hwnd;
        }
    }
}

/// Whether `hwnd` sits in the z-order above Explorer's taskbar.
///
/// Walks the windows in front of `hwnd` (`GW_HWNDPREV`) until the taskbar is
/// found (taskbar above → `false`) or the top is reached (`true`). Our windows
/// live near the front, so this is a handful of calls. `None` when the taskbar
/// cannot be found.
pub fn window_is_above_taskbar(hwnd: isize) -> Option<bool> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, GetWindow, GW_HWNDPREV};

    let class: Vec<u16> = "Shell_TrayWnd"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let tray = unsafe { FindWindowW(class.as_ptr(), std::ptr::null()) };
    if tray.is_null() {
        return None;
    }
    let mut window = unsafe { GetWindow(hwnd as _, GW_HWNDPREV) };
    let mut steps = 0;
    while !window.is_null() && steps < 256 {
        if window == tray {
            return Some(false);
        }
        window = unsafe { GetWindow(window, GW_HWNDPREV) };
        steps += 1;
    }
    // Reached the front of the z-order without meeting the taskbar. A capped walk
    // means the answer is unknown: let the caller raise (fail safe).
    window.is_null().then_some(true)
}

/// Raise a window to the top of the topmost group without stealing keyboard focus.
pub fn raise_window_topmost_no_activate(hwnd: isize) {
    unsafe {
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

/// Move and resize a topmost window in one Win32 call so per-monitor DPI updates
/// before the WebView relayouts (avoids pointer/canvas offset on mixed-DPI setups).
///
/// By default the window stays 1px short of `height`: a topmost window that exactly
/// covers a monitor is treated by Windows 11 as a fullscreen app, which strips the
/// taskbar's Mica/transparency. `cover_monitor` drops that gap for sessions started
/// over another fullscreen app, where a short window would make Explorer raise the
/// taskbar above it once the overlay takes focus (#81).
pub fn position_window_on_monitor(
    hwnd: isize,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    cover_monitor: bool,
) {
    let w = width.max(1) as i32;
    let h = if cover_monitor {
        height
    } else {
        height.saturating_sub(1)
    }
    .max(1) as i32;
    unsafe {
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE);
    }
}

/// Show the overlay without activating it, then re-apply geometry while visible.
///
/// `SetWindowPos` while the window is still hidden does not reliably update WebView2's
/// client size / per-monitor DPI. Cross-monitor reactivation then keeps the previous
/// display's CSS viewport (wrong resolution) until a later show. Nudging size while
/// visible forces WM_SIZE / DPI catch-up — same idea as the fullscreen covering path (#81).
///
/// Callers must still invoke Tauri `window.show()` afterward so wry/tao visibility
/// state stays in sync with the Win32 `ShowWindow(SW_SHOWNA)`.
///
/// Non-cover nudges stay 1px short of the monitor (`H-2` → `H-1`) so we never briefly
/// become an exact monitor-covering topmost window (that strips taskbar Mica, #81).
pub fn show_and_refit_overlay_window(
    hwnd: isize,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    cover_monitor: bool,
) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNA};

    let w = width.max(1) as i32;
    let h_full = height.max(1) as i32;
    let h_short = height.saturating_sub(1).max(1) as i32;
    let (h_nudge, h_final) = if cover_monitor {
        (h_short, h_full)
    } else {
        let h_nudge = height.saturating_sub(2).max(1) as i32;
        (h_nudge, h_short)
    };

    unsafe {
        ShowWindow(hwnd as _, SW_SHOWNA);
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h_nudge, SWP_NOACTIVATE);
        SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h_final, SWP_NOACTIVATE);
    }
}

fn rect_covers(
    outer: &windows_sys::Win32::Foundation::RECT,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> bool {
    outer.left <= x
        && outer.top <= y
        && outer.right >= x + width as i32
        && outer.bottom >= y + height as i32
}

/// Another process's foreground window if it fills the given monitor (browser F11,
/// fullscreen video, slideshow). Desktop/taskbar, minimized and captioned windows do not
/// count — a captioned maximized window can span the monitor when the taskbar auto-hides.
/// Do not test `IsZoomed`: Chrome stays zoomed after F11 from a maximized window.
pub fn fullscreen_foreground_window(x: i32, y: i32, width: u32, height: u32) -> Option<isize> {
    use windows_sys::Win32::Foundation::{HWND, RECT as WinRect};
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect,
        GetWindowThreadProcessId, IsIconic, GWL_STYLE, WS_CAPTION,
    };

    unsafe {
        let hwnd: HWND = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 || pid == GetCurrentProcessId() {
            return None;
        }
        if IsIconic(hwnd) != 0 {
            return None;
        }
        if (GetWindowLongW(hwnd, GWL_STYLE) as u32) & WS_CAPTION == WS_CAPTION {
            return None;
        }

        let mut class = [0u16; 64];
        let len = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if len > 0 {
            let name = String::from_utf16_lossy(&class[..len as usize]);
            if matches!(name.as_str(), "Progman" | "WorkerW") {
                return None;
            }
        }

        let mut rc: WinRect = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut rc) == 0 {
            return None;
        }
        rect_covers(&rc, x, y, width, height).then_some(hwnd as isize)
    }
}

/// Foreground window that is not one of MarkerOn's own windows.
///
/// Captured before the screenshot overlay takes focus so a cancelled capture in
/// click-through (penetration / preserved) mode can hand keyboard ownership back
/// to the app the user was typing in.
pub fn foreground_window_excluding_own_process() -> Option<isize> {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    };

    unsafe {
        let hwnd: HWND = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 || pid == GetCurrentProcessId() {
            return None;
        }
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return None;
        }
        Some(hwnd as isize)
    }
}

/// Hand the foreground back to `hwnd`, but only while one of `holders` (overlay/toolbar)
/// still has it — never steal focus from another app or from the settings window.
/// No-op if `hwnd` is gone, hidden or minimized.
pub fn restore_foreground_window(hwnd: isize, holders: &[isize]) -> bool {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, IsIconic, IsWindowVisible, SetForegroundWindow,
    };

    let hwnd = hwnd as HWND;
    unsafe {
        holders.contains(&(GetForegroundWindow() as isize))
            && IsWindowVisible(hwnd) != 0
            && IsIconic(hwnd) == 0
            && SetForegroundWindow(hwnd) != 0
    }
}

/// Re-apply the DWM blur-behind transparent backdrop for the overlay window.
///
/// `tao` implements a `transparent(true)` window by calling
/// `DwmEnableBlurBehindWindow` with an empty blur region — but only once, at
/// window creation. After a long idle the DWM compositor can drop that state
/// (especially while the overlay sits hidden with `WS_EX_LAYERED` from
/// click-through), which leaves an opaque black backdrop. Re-asserting it on
/// each activation restores the transparent host window that the WebView2
/// alpha-compositor sits on top of.
pub fn reapply_overlay_transparency(hwnd: isize) {
    use windows_sys::Win32::Foundation::{BOOL, HWND};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmEnableBlurBehindWindow, DWM_BB_BLURREGION, DWM_BB_ENABLE, DWM_BLURBEHIND,
    };
    use windows_sys::Win32::Graphics::Gdi::{CreateRectRgn, DeleteObject};

    unsafe {
        // Empty region for the blur effect, so the window is fully transparent.
        let region = CreateRectRgn(0, 0, -1, -1);
        if region.is_null() {
            return;
        }
        let blur = DWM_BLURBEHIND {
            dwFlags: DWM_BB_ENABLE | DWM_BB_BLURREGION,
            fEnable: 1 as BOOL,
            hRgnBlur: region,
            fTransitionOnMaximized: 0,
        };
        let _ = DwmEnableBlurBehindWindow(hwnd as HWND, &blur);
        let _ = DeleteObject(region);
    }
}

fn monitor_rect_from_point(x: i32, y: i32) -> Option<(i32, i32, u32, u32)> {
    unsafe {
        let pt = POINT { x, y };
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if hmon == 0 {
            return None;
        }

        let mut info: MONITORINFO = std::mem::zeroed();
        info.cb_size = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut info) == 0 {
            return None;
        }

        let rc = &info.rc_monitor;
        Some((
            rc.left,
            rc.top,
            (rc.right - rc.left) as u32,
            (rc.bottom - rc.top) as u32,
        ))
    }
}

/// Confine the cursor to a screen rectangle (physical pixels). Pass `None` to release.
pub fn clip_cursor_to_rect(rect: Option<&RECT>) -> bool {
    unsafe {
        match rect {
            Some(rc) => ClipCursor(rc) != 0,
            None => ClipCursor(std::ptr::null()) != 0,
        }
    }
}

pub fn release_cursor_clip() {
    let _ = clip_cursor_to_rect(None);
}

/// Returns (x, y, width, height) of the monitor containing the cursor.
pub fn get_cursor_monitor_rect_win32() -> Option<(i32, i32, u32, u32)> {
    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) == 0 {
            return None;
        }
        monitor_rect_from_point(pt.x, pt.y)
    }
}

pub fn get_monitor_rect_at_point_win32(x: i32, y: i32) -> Option<(i32, i32, u32, u32)> {
    monitor_rect_from_point(x, y)
}

/// Capture a monitor rect straight from the desktop DC into RGBA.
///
/// Uses the same `GetDC(NULL)` + `BitBlt` path as `copy_screen`, which avoids
/// the slower `GetWindowDC(GetDesktopWindow())` path in xcap on Windows.
pub fn capture_monitor_rgba(x: i32, y: i32, width: u32, height: u32) -> Option<image::RgbaImage> {
    if width == 0 || height == 0 {
        return None;
    }

    #[allow(clippy::upper_case_acronyms)]
    #[repr(C)]
    struct BITMAPINFOHEADER {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }
    #[allow(clippy::upper_case_acronyms)]
    #[repr(C)]
    struct BITMAPINFO {
        header: BITMAPINFOHEADER,
        _colors: [u32; 1],
    }

    const SRCCOPY: u32 = 0x00CC0020;

    extern "system" {
        fn GetDC(hwnd: isize) -> isize;
        fn CreateCompatibleDC(hdc: isize) -> isize;
        fn CreateCompatibleBitmap(hdc: isize, w: i32, h: i32) -> isize;
        fn SelectObject(hdc: isize, obj: isize) -> isize;
        fn BitBlt(
            dst: isize,
            x: i32,
            y: i32,
            w: i32,
            h: i32,
            src: isize,
            sx: i32,
            sy: i32,
            rop: u32,
        ) -> i32;
        fn GetDIBits(
            hdc: isize,
            hbm: isize,
            start: u32,
            lines: u32,
            bits: *mut u8,
            bmi: *mut BITMAPINFO,
            usage: u32,
        ) -> i32;
        fn DeleteObject(h: isize) -> i32;
        fn DeleteDC(hdc: isize) -> i32;
        fn ReleaseDC(hwnd: isize, hdc: isize) -> i32;
    }

    unsafe {
        let hdc_screen = GetDC(0);
        if hdc_screen == 0 {
            return None;
        }
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem == 0 {
            ReleaseDC(0, hdc_screen);
            return None;
        }
        let hbm = CreateCompatibleBitmap(hdc_screen, width as i32, height as i32);
        if hbm == 0 {
            DeleteDC(hdc_mem);
            ReleaseDC(0, hdc_screen);
            return None;
        }
        let old_obj = SelectObject(hdc_mem, hbm);

        let blt_ok = BitBlt(
            hdc_mem,
            0,
            0,
            width as i32,
            height as i32,
            hdc_screen,
            x,
            y,
            SRCCOPY,
        ) != 0;

        let pixel_bytes = (width as usize) * (height as usize) * 4;
        let header_size = std::mem::size_of::<BITMAPINFOHEADER>();
        let mut buffer = vec![0u8; pixel_bytes];
        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.header.bi_size = header_size as u32;
        bmi.header.bi_width = width as i32;
        bmi.header.bi_height = -(height as i32);
        bmi.header.bi_planes = 1;
        bmi.header.bi_bit_count = 32;
        bmi.header.bi_size_image = pixel_bytes as u32;

        let scan_lines = if blt_ok {
            GetDIBits(hdc_mem, hbm, 0, height, buffer.as_mut_ptr(), &mut bmi, 0)
        } else {
            0
        };

        SelectObject(hdc_mem, old_obj);
        DeleteObject(hbm);
        DeleteDC(hdc_mem);
        ReleaseDC(0, hdc_screen);

        if scan_lines == 0 {
            return None;
        }

        for pixel in buffer.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
            pixel[3] = 255;
        }
        image::RgbaImage::from_raw(width, height, buffer)
    }
}

/// PID of the process that spawned this one (`None` if the snapshot fails).
pub fn parent_process_id() -> Option<u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;

    let pid = unsafe { GetCurrentProcessId() };
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snap == INVALID_HANDLE_VALUE {
        return None;
    }

    let mut entry = unsafe { std::mem::zeroed::<PROCESSENTRY32W>() };
    entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let mut parent = None;
    unsafe {
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                if entry.th32ProcessID == pid {
                    parent = Some(entry.th32ParentProcessID);
                    break;
                }
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    parent
}

fn process_image_file_name(pid: u32) -> Option<String> {
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return None;
    }
    let mut buf = [0u16; 1024];
    let mut size = buf.len() as u32;
    let ok: BOOL = unsafe { QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size) };
    unsafe {
        CloseHandle(handle);
    }
    if ok == 0 || size == 0 {
        return None;
    }
    let path = String::from_utf16_lossy(&buf[..size as usize]);
    std::path::Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
}

/// When launched via `cargo run` / `tauri dev`, Git Bash Ctrl+C often kills the
/// terminal pipeline without delivering CTRL_C_EVENT to MarkerOn — leaving a
/// live process and tray icon. Exit as soon as the hosting `cargo` process dies.
pub fn watch_cargo_host_then<F>(on_host_gone: F)
where
    F: FnOnce() + Send + 'static,
{
    use windows_sys::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, INFINITE, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    };

    let Some(parent_pid) = parent_process_id() else {
        return;
    };
    let Some(name) = process_image_file_name(parent_pid) else {
        return;
    };
    if !name.eq_ignore_ascii_case("cargo.exe") {
        return;
    }

    let handle = unsafe {
        OpenProcess(
            PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            parent_pid,
        )
    };
    if handle.is_null() {
        return;
    }
    let handle = handle as isize;

    let _ = std::thread::Builder::new()
        .name("markeron-cargo-watch".into())
        .spawn(move || {
            let wait = unsafe { WaitForSingleObject(handle as _, INFINITE) };
            unsafe {
                CloseHandle(handle as _);
            }
            if wait == WAIT_OBJECT_0 {
                on_host_gone();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{rect_covers, supports_exclude_from_capture, supports_gdi_safe_exclusion};
    use windows_sys::Win32::Foundation::RECT;

    #[test]
    fn rect_covers_requires_the_full_monitor() {
        let full = RECT {
            left: 0,
            top: 0,
            right: 2560,
            bottom: 1440,
        };
        let overhang = RECT {
            left: -8,
            top: -8,
            right: 2568,
            bottom: 1448,
        };
        let work_area = RECT {
            left: -8,
            top: -8,
            right: 2568,
            bottom: 1400,
        };
        assert!(rect_covers(&full, 0, 0, 2560, 1440));
        assert!(rect_covers(&overhang, 0, 0, 2560, 1440));
        assert!(!rect_covers(&work_area, 0, 0, 2560, 1440));
    }

    #[test]
    fn rect_covers_is_per_monitor() {
        let left_screen_fullscreen = RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(rect_covers(&left_screen_fullscreen, 0, 0, 1920, 1080));
        assert!(!rect_covers(&left_screen_fullscreen, 1920, 0, 2560, 1440));
    }

    #[test]
    fn display_affinity_exclusion_requires_windows_10_2004() {
        assert!(!supports_exclude_from_capture(18363)); // 1909
        assert!(!supports_exclude_from_capture(19040));
        assert!(supports_exclude_from_capture(19041)); // 2004
        assert!(supports_exclude_from_capture(22631)); // Windows 11 23H2
    }

    #[test]
    fn gdi_capture_only_trusts_exclusion_on_windows_11() {
        assert!(!supports_gdi_safe_exclusion(19045)); // Windows 10 22H2
        assert!(!supports_gdi_safe_exclusion(21999));
        assert!(supports_gdi_safe_exclusion(22000)); // Windows 11 21H2
        assert!(supports_gdi_safe_exclusion(22631)); // Windows 11 23H2
    }
}
