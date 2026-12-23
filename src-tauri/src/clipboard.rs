#[cfg(not(windows))]
use std::borrow::Cow;
use std::time::Duration;

use image::RgbaImage;
use tauri::{AppHandle, Manager};

/// Put an encoded PNG on the clipboard as an image (plus a temp PNG file on Windows).
pub fn copy_png_bytes(bytes: &[u8]) -> Result<(), String> {
    let image = image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .map_err(|e| format!("Failed to decode image for clipboard: {}", e))?
        .into_rgba8();

    #[cfg(windows)]
    {
        win::set_clipboard_rgba_with_file(&image, bytes.to_vec())
    }

    #[cfg(not(windows))]
    copy_capture(image, || true)
}

/// Publish raw pixels immediately. Only the optional Windows file needs PNG.
pub(crate) fn copy_capture(image: RgbaImage, live: impl Fn() -> bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let dib = win::alloc_dib_from_rgba(&image)?;
        win::publish_if_live(dib, win::ClipboardFileSource::Capture(image), live)
    }
    #[cfg(not(windows))]
    {
        let mut cb = arboard::Clipboard::new().map_err(|e| format!("{}", e))?;
        if !live() {
            return Err("Capture was cancelled".into());
        }
        cb.set_image(arboard::ImageData {
            width: image.width() as usize,
            height: image.height() as usize,
            bytes: Cow::Owned(image.into_raw()),
        })
        .map_err(|e| format!("{}", e))?;
        Ok(())
    }
}

// Decode and publish off the webview thread. The body is the browser's PNG,
// so there is no JSON string or base64 buffer to allocate.
#[tauri::command(async)]
pub fn copy_whiteboard(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(png) = request.body() else {
        return Err("Expected a binary PNG".into());
    };
    copy_png_bytes(png)
}

#[cfg(test)]
mod clipboard_png_tests {
    #[test]
    fn invalid_png_fails_before_opening_the_clipboard() {
        assert!(super::copy_png_bytes(b"invalid png")
            .unwrap_err()
            .contains("Failed to decode"));
    }
}

/// Hide / exclude the independent toolbar window so it does not appear in the
/// clipboard screenshot, then restore it afterward.
pub(crate) fn with_toolbar_excluded_from_capture<R>(
    app: &AppHandle,
    capture: impl FnOnce() -> R,
) -> R {
    let Some(toolbar) = app.get_webview_window("toolbar") else {
        return capture();
    };
    if !toolbar.is_visible().unwrap_or(false) {
        return capture();
    }

    #[cfg(windows)]
    let affinity_applied = toolbar
        .hwnd()
        .ok()
        .is_some_and(|hwnd| crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, true));

    #[cfg(target_os = "macos")]
    {
        // Sync AppKit orderOut — Tauri hide() is async and races with screencapture.
        crate::macos::hide_toolbar_ns_window_for_capture(&toolbar);
        // Brief settle for the compositor after orderOut.
        std::thread::sleep(Duration::from_millis(32));
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Hide so capture never includes the toolbar. On Windows, display-affinity
        // above also covers the brief compositor race between hide() and BitBlt.
        toolbar.hide().ok();
        std::thread::sleep(Duration::from_millis(64));
    }

    let result = capture();
    crate::set_toolbar_window_visible(app, true);

    #[cfg(windows)]
    if affinity_applied {
        if let Ok(hwnd) = toolbar.hwnd() {
            let _ = crate::win32::set_window_exclude_from_capture(hwnd.0 as isize, false);
        }
    }

    result
}

#[tauri::command]
pub fn copy_screen(app: AppHandle) -> Result<(), String> {
    with_toolbar_excluded_from_capture(&app, copy_screen_inner)
}

#[cfg(target_os = "windows")]
fn copy_screen_inner() -> Result<(), String> {
    use crate::win32::*;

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
    const GMEM_MOVEABLE: u32 = 0x0002;

    extern "system" {
        fn GetDC(hwnd: isize) -> isize;
        fn CreateCompatibleDC(hdc: isize) -> isize;
        fn CreateCompatibleBitmap(hdc: isize, w: i32, h: i32) -> isize;
        fn SelectObject(hdc: isize, h: isize) -> isize;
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
        fn GlobalAlloc(flags: u32, size: usize) -> isize;
        fn GlobalLock(hmem: isize) -> *mut u8;
        fn GlobalUnlock(hmem: isize) -> i32;
        fn GlobalFree(hmem: isize) -> isize;
    }

    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) == 0 {
            return Err("Failed to get cursor position".into());
        }
        let hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if hmon == 0 {
            return Err("No monitor found".into());
        }
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cb_size = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return Err("Failed to get monitor info".into());
        }
        let rc = &mi.rc_monitor;
        let w = rc.right - rc.left;
        let h = rc.bottom - rc.top;

        let hdc_screen = GetDC(0);
        if hdc_screen == 0 {
            return Err("Failed to get screen DC".into());
        }
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        let hbm = CreateCompatibleBitmap(hdc_screen, w, h);
        let old_obj = SelectObject(hdc_mem, hbm);
        BitBlt(hdc_mem, 0, 0, w, h, hdc_screen, rc.left, rc.top, SRCCOPY);

        let header_size = std::mem::size_of::<BITMAPINFOHEADER>();
        let pixel_bytes = (w as usize) * (h as usize) * 4;
        let total = header_size + pixel_bytes;

        let hmem = GlobalAlloc(GMEM_MOVEABLE, total);
        if hmem == 0 {
            SelectObject(hdc_mem, old_obj);
            DeleteObject(hbm);
            DeleteDC(hdc_mem);
            ReleaseDC(0, hdc_screen);
            return Err("GlobalAlloc failed".into());
        }
        let ptr = GlobalLock(hmem);
        if ptr.is_null() {
            GlobalFree(hmem);
            SelectObject(hdc_mem, old_obj);
            DeleteObject(hbm);
            DeleteDC(hdc_mem);
            ReleaseDC(0, hdc_screen);
            return Err("GlobalLock failed".into());
        }

        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.header.bi_size = header_size as u32;
        bmi.header.bi_width = w;
        bmi.header.bi_height = h;
        bmi.header.bi_planes = 1;
        bmi.header.bi_bit_count = 32;

        let scan_lines = GetDIBits(hdc_mem, hbm, 0, h as u32, ptr.add(header_size), &mut bmi, 0);

        if scan_lines == 0 {
            GlobalUnlock(hmem);
            GlobalFree(hmem);
            SelectObject(hdc_mem, old_obj);
            DeleteObject(hbm);
            DeleteDC(hdc_mem);
            ReleaseDC(0, hdc_screen);
            return Err("GetDIBits failed: no scan lines copied".into());
        }

        std::ptr::copy_nonoverlapping(&bmi.header as *const _ as *const u8, ptr, header_size);

        // Keep a copy for the async PNG+HDROP; CF_DIB goes on the clipboard immediately.
        let dib_bytes = std::slice::from_raw_parts(ptr, total).to_vec();
        GlobalUnlock(hmem);

        SelectObject(hdc_mem, old_obj);
        DeleteObject(hbm);
        DeleteDC(hdc_mem);
        ReleaseDC(0, hdc_screen);

        win::publish_dib_then_async_file(hmem, win::ClipboardFileSource::Dib(dib_bytes))?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn copy_screen_inner() -> Result<(), String> {
    #[repr(C)]
    struct CGPoint {
        x: f64,
        y: f64,
    }
    extern "C" {
        fn CGEventCreate(source: *const std::ffi::c_void) -> *mut std::ffi::c_void;
        fn CGEventGetLocation(event: *const std::ffi::c_void) -> CGPoint;
        fn CFRelease(cf: *const std::ffi::c_void);
    }

    let cursor_pos: Option<(i32, i32)> = unsafe {
        let event = CGEventCreate(std::ptr::null());
        if event.is_null() {
            None
        } else {
            let pt = CGEventGetLocation(event);
            CFRelease(event);
            Some((pt.x as i32, pt.y as i32))
        }
    };

    let monitor = cursor_pos.and_then(|(x, y)| xcap::Monitor::from_point(x, y).ok());
    let monitor = match monitor {
        Some(m) => m,
        None => xcap::Monitor::all()
            .map_err(|e| format!("{}", e))?
            .into_iter()
            .next()
            .ok_or_else(|| "No monitor found".to_string())?,
    };

    // Capture through the app's own TCC identity. `screencapture` is a separate
    // binary, so macOS 27 Beta re-prompts for screen recording on every call even
    // when MarkerOn itself already has permission. CGWindowListCreateImage (via
    // xcap) runs as the app, so the permission is inherited instead of re-asked.
    let image = monitor.capture_image().map_err(|e| format!("{}", e))?;

    let mut cb = arboard::Clipboard::new().map_err(|e| format!("{}", e))?;
    cb.set_image(arboard::ImageData {
        width: image.width() as usize,
        height: image.height() as usize,
        bytes: Cow::Owned(image.into_raw()),
    })
    .map_err(|e| format!("{}", e))?;
    Ok(())
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;

    const CF_DIB: u32 = 8;
    const CF_HDROP: u32 = 15;
    const GMEM_MOVEABLE: u32 = 0x0002;
    const GMEM_ZEROINIT: u32 = 0x0040;
    const GHND: u32 = GMEM_MOVEABLE | GMEM_ZEROINIT;
    const DROPEFFECT_COPY: u32 = 1;

    /// Bumps when a new copy starts so older async HDROP jobs bail out.
    static CLIPBOARD_FILE_GEN: AtomicU64 = AtomicU64::new(0);

    #[repr(C)]
    struct DropFiles {
        p_files: u32,
        pt_x: i32,
        pt_y: i32,
        f_nc: i32,
        f_wide: i32,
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

    extern "system" {
        fn OpenClipboard(hwnd: isize) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, data: isize) -> isize;
        fn CloseClipboard() -> i32;
        fn RegisterClipboardFormatW(name: *const u16) -> u32;
        fn GlobalAlloc(flags: u32, size: usize) -> isize;
        fn GlobalLock(hmem: isize) -> *mut u8;
        fn GlobalUnlock(hmem: isize) -> i32;
        fn GlobalFree(hmem: isize) -> isize;
        fn Sleep(ms: u32);
    }

    /// Pixel source for the temp file that backs CF_HDROP.
    pub(super) enum ClipboardFileSource {
        /// Already-encoded PNG bytes (pin, whiteboard).
        Png(Vec<u8>),
        Capture(RgbaImage),
        /// Raw packed DIB (BITMAPINFOHEADER + 32bpp pixels) from a screen grab.
        Dib(Vec<u8>),
    }

    pub(super) fn set_clipboard_rgba_with_file(
        image: &RgbaImage,
        png: Vec<u8>,
    ) -> Result<(), String> {
        let dib = alloc_dib_from_rgba(image)?;
        publish_dib_then_async_file(dib, ClipboardFileSource::Png(png))
    }

    fn is_current_clipboard_gen(gen: u64) -> bool {
        CLIPBOARD_FILE_GEN.load(Ordering::SeqCst) == gen
    }

    /// Put CF_DIB on the clipboard immediately, then write a temp PNG and attach
    /// CF_HDROP on a background thread so Ctrl+C stays responsive.
    ///
    /// The file must be a PNG, not a BMP: Chromium/Electron paste targets (chat
    /// boxes, web apps) prefer CF_HDROP files over CF_DIB when both exist, and
    /// most of them reject `image/bmp`, so a BMP file made the whole paste fail.
    pub(super) fn publish_dib_then_async_file(
        dib: isize,
        source: ClipboardFileSource,
    ) -> Result<(), String> {
        publish_if_live(dib, source, || true)
    }

    pub(super) fn publish_if_live(
        dib: isize,
        source: ClipboardFileSource,
        live: impl Fn() -> bool,
    ) -> Result<(), String> {
        let (gen, sequence) = publish_clipboard_dib_only(dib, live)?;
        // The DIB has already been published. File support is best effort.
        if sequence != 0 {
            queue_file(FileJob {
                gen,
                sequence,
                source,
            });
        }
        Ok(())
    }

    struct FileJob {
        gen: u64,
        sequence: u32,
        source: ClipboardFileSource,
    }

    // Keep one encoder and at most one pending image. Producers can arrive out
    // of order after CloseClipboard, so reject superseded jobs under the lock.
    static PENDING: Mutex<Option<FileJob>> = Mutex::new(None);

    fn replace_pending(slot: &mut Option<FileJob>, job: FileJob, current: u64) -> bool {
        if job.gen != current {
            return false;
        }
        *slot = Some(job);
        true
    }

    fn ensure_worker(
        slot: &mut Option<std::thread::JoinHandle<()>>,
        spawn: impl FnOnce() -> std::io::Result<std::thread::JoinHandle<()>>,
    ) -> std::io::Result<std::thread::Thread> {
        if let Some(worker) = slot.as_ref().filter(|worker| !worker.is_finished()) {
            return Ok(worker.thread().clone());
        }
        let worker = spawn()?;
        let thread = worker.thread().clone();
        *slot = Some(worker);
        Ok(thread)
    }

    fn queue_file(job: FileJob) {
        static WORKER: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);
        let mut handle = WORKER.lock().unwrap_or_else(|e| e.into_inner());
        let worker = ensure_worker(&mut handle, || {
            std::thread::Builder::new()
                .name("markeron-clipboard-file".into())
                .spawn(|| loop {
                    let job = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take();
                    if let Some(job) = job {
                        publish_file(job);
                    } else {
                        // unpark retains a token if a submit races the empty check.
                        std::thread::park();
                    }
                })
        });
        let worker = match worker {
            Ok(worker) => worker,
            Err(e) => {
                tracing::warn!("clipboard file worker unavailable: {e}");
                return;
            }
        };
        let mut slot = PENDING.lock().unwrap_or_else(|e| e.into_inner());
        if replace_pending(&mut slot, job, CLIPBOARD_FILE_GEN.load(Ordering::SeqCst)) {
            worker.unpark();
        }
    }

    fn same_clipboard(expected: u32, actual: u32) -> bool {
        expected != 0 && expected == actual
    }

    fn publish_file(
        FileJob {
            gen,
            sequence,
            source,
        }: FileJob,
    ) {
        if !is_current_clipboard_gen(gen)
            || !same_clipboard(sequence, unsafe { GetClipboardSequenceNumber() })
        {
            return;
        }
        let encoded = match source {
            ClipboardFileSource::Png(bytes) => Ok(bytes),
            ClipboardFileSource::Capture(image) => {
                let mut bytes = Vec::new();
                crate::capture::write_fast_png(&image, &mut bytes).map(|_| bytes)
            }
            ClipboardFileSource::Dib(bytes) => png_from_dib(&bytes),
        };
        let Ok(png) = encoded else {
            tracing::warn!("clipboard PNG encoding failed");
            return;
        };
        if !is_current_clipboard_gen(gen)
            || !same_clipboard(sequence, unsafe { GetClipboardSequenceNumber() })
        {
            return;
        }
        let Ok(dir) = ensure_temp_dir() else {
            return;
        };
        let Ok(path) = write_temp_png(&dir, &png, gen) else {
            return;
        };
        let result =
            alloc_hdrop(&path).and_then(|hdrop| append_clipboard_hdrop(hdrop, gen, sequence));
        if let Err(err) = result {
            tracing::debug!("clipboard HDROP append skipped: {err}");
            let _ = std::fs::remove_file(&path);
        }
    }

    fn publish_clipboard_dib_only(
        dib: isize,
        live: impl Fn() -> bool,
    ) -> Result<(u64, u32), String> {
        unsafe {
            let mut opened = false;
            for _ in 0..8 {
                if OpenClipboard(0) != 0 {
                    opened = true;
                    break;
                }
                Sleep(8);
            }
            if !opened {
                GlobalFree(dib);
                return Err("OpenClipboard failed".into());
            }
            // Cancellation can race DIB conversion and OpenClipboard retries.
            if !live() || EmptyClipboard() == 0 {
                CloseClipboard();
                GlobalFree(dib);
                return Err("Capture cancelled or clipboard unavailable".into());
            }
            let gen = CLIPBOARD_FILE_GEN.fetch_add(1, Ordering::SeqCst) + 1;
            let dib_ok = SetClipboardData(CF_DIB, dib);
            let sequence = GetClipboardSequenceNumber();
            CloseClipboard();
            if dib_ok == 0 {
                GlobalFree(dib);
                return Err("SetClipboardData(CF_DIB) failed".into());
            }
            Ok((gen, sequence))
        }
    }

    fn append_clipboard_hdrop(hdrop: isize, gen: u64, sequence: u32) -> Result<(), String> {
        unsafe {
            // Brief retries: another app may briefly hold the clipboard.
            let mut opened = false;
            for _ in 0..8 {
                if !is_current_clipboard_gen(gen) {
                    GlobalFree(hdrop);
                    return Err("clipboard generation superseded".into());
                }
                if OpenClipboard(0) != 0 {
                    opened = true;
                    break;
                }
                Sleep(8);
            }
            if !opened {
                GlobalFree(hdrop);
                return Err("OpenClipboard failed while appending CF_HDROP".into());
            }

            // Re-check while holding the clipboard to avoid attaching a stale file
            // after a newer copy already replaced CF_DIB.
            if !is_current_clipboard_gen(gen)
                || !same_clipboard(sequence, GetClipboardSequenceNumber())
            {
                CloseClipboard();
                GlobalFree(hdrop);
                return Err("clipboard generation superseded".into());
            }

            let hdrop_ok = SetClipboardData(CF_HDROP, hdrop);
            let _ = set_preferred_drop_effect_copy();
            CloseClipboard();

            if hdrop_ok == 0 {
                GlobalFree(hdrop);
                return Err("SetClipboardData(CF_HDROP) failed".into());
            }
        }
        Ok(())
    }

    fn ensure_temp_dir() -> Result<PathBuf, String> {
        let dir = std::env::temp_dir().join("MarkerOn");
        std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create temp dir: {}", e))?;
        Ok(dir)
    }

    fn prune_stale_clipboard_images(dir: &Path, keep_gen: u64) {
        let keep_name = format!("MarkerOn_clip_{keep_gen}.png");
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                let is_clip_image = matches!(
                    path.extension().and_then(|ext| ext.to_str()),
                    Some("bmp" | "png")
                ) && (name.starts_with("MarkerOn_clip_")
                    || name.starts_with("MarkerOn_"));
                if is_clip_image && name != keep_name {
                    let _ = std::fs::remove_file(path);
                }
            }
        }
    }

    fn write_temp_png(dir: &Path, png: &[u8], gen: u64) -> Result<PathBuf, String> {
        let path = dir.join(format!("MarkerOn_clip_{gen}.png"));
        prune_stale_clipboard_images(dir, gen);
        std::fs::write(&path, png).map_err(|e| format!("Failed to write clipboard PNG: {}", e))?;
        Ok(path)
    }

    /// Encode an uncompressed 32bpp packed DIB as an opaque PNG.
    ///
    /// Screen DIBs from GetDIBits carry an undefined (usually zero) alpha byte,
    /// so alpha is forced to 255 to avoid a fully transparent file.
    fn png_from_dib(dib: &[u8]) -> Result<Vec<u8>, String> {
        let header_size = std::mem::size_of::<BITMAPINFOHEADER>();
        if dib.len() < header_size {
            return Err("DIB buffer too small".into());
        }
        let read_u32 = |o: usize| u32::from_le_bytes([dib[o], dib[o + 1], dib[o + 2], dib[o + 3]]);
        let bi_size = read_u32(0) as usize;
        let width = read_u32(4) as i32;
        let height = read_u32(8) as i32;
        let bit_count = u16::from_le_bytes([dib[14], dib[15]]);
        let compression = read_u32(16);
        if bi_size < header_size || bi_size > dib.len() {
            return Err("Invalid BITMAPINFOHEADER size".into());
        }
        if bit_count != 32 || compression != 0 {
            return Err(format!(
                "Unsupported DIB format: {bit_count}bpp, compression {compression}"
            ));
        }
        if width <= 0 || height == 0 {
            return Err("Invalid DIB size".into());
        }

        let w = width as usize;
        let h = height.unsigned_abs() as usize;
        let pixels = &dib[bi_size..];
        if pixels.len() < w * h * 4 {
            return Err("DIB pixel data truncated".into());
        }
        // Positive height means bottom-up rows.
        let bottom_up = height > 0;
        let mut rgba = vec![0u8; w * h * 4];
        for y in 0..h {
            let src_y = if bottom_up { h - 1 - y } else { y };
            let src_row = &pixels[src_y * w * 4..(src_y + 1) * w * 4];
            let dst_row = &mut rgba[y * w * 4..(y + 1) * w * 4];
            for (dst, src) in dst_row
                .as_chunks_mut::<4>()
                .0
                .iter_mut()
                .zip(src_row.as_chunks::<4>().0)
            {
                dst[0] = src[2];
                dst[1] = src[1];
                dst[2] = src[0];
                dst[3] = 255;
            }
        }
        let image = RgbaImage::from_raw(w as u32, h as u32, rgba)
            .ok_or_else(|| "Failed to build image from DIB".to_string())?;
        crate::capture::encode_png(&image)
    }

    pub(super) fn alloc_dib_from_rgba(image: &RgbaImage) -> Result<isize, String> {
        let width = image.width() as i32;
        let height = image.height() as i32;
        if width <= 0 || height <= 0 {
            return Err("Invalid image size".into());
        }

        let header_size = std::mem::size_of::<BITMAPINFOHEADER>();
        let pixel_bytes = image.as_raw().len();
        let total = header_size
            .checked_add(pixel_bytes)
            .ok_or("DIB too large")?;
        let image_size = u32::try_from(pixel_bytes).map_err(|_| "DIB too large")?;
        // SAFETY: GHND zeroes the entire allocation. Keep it locked while filling the DIB.
        unsafe {
            let hmem = GlobalAlloc(GHND, total);
            if hmem == 0 {
                return Err("GlobalAlloc failed for DIB".into());
            }
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                GlobalFree(hmem);
                return Err("GlobalLock failed for DIB".into());
            }
            let dib_bytes = std::slice::from_raw_parts_mut(ptr, total);
            let header = BITMAPINFOHEADER {
                bi_size: header_size as u32,
                bi_width: width,
                bi_height: height,
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: 0,
                bi_size_image: image_size,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            };
            // SAFETY: BITMAPINFOHEADER is repr(C) and dib_bytes is large enough.
            std::ptr::copy_nonoverlapping(
                &header as *const _ as *const u8,
                dib_bytes.as_mut_ptr(),
                header_size,
            );

            let src = image.as_raw();
            let w = width as usize;
            let h = height as usize;
            for y in 0..h {
                let src_y = h - 1 - y;
                for x in 0..w {
                    let si = (src_y * w + x) * 4;
                    let di = header_size + (y * w + x) * 4;
                    dib_bytes[di] = src[si + 2];
                    dib_bytes[di + 1] = src[si + 1];
                    dib_bytes[di + 2] = src[si];
                    dib_bytes[di + 3] = 255;
                }
            }

            GlobalUnlock(hmem);
            Ok(hmem)
        }
    }

    fn alloc_hdrop(path: &Path) -> Result<isize, String> {
        let absolute = if path.is_absolute() {
            path.to_path_buf()
        } else {
            std::env::current_dir()
                .map_err(|e| format!("Failed to resolve clipboard path: {}", e))?
                .join(path)
        };

        let mut wide: Vec<u16> = absolute.as_os_str().encode_wide().collect();
        wide.push(0);
        wide.push(0);

        let header_size = std::mem::size_of::<DropFiles>();
        let total = header_size + wide.len() * 2;

        unsafe {
            let hmem = GlobalAlloc(GHND, total);
            if hmem == 0 {
                return Err("GlobalAlloc failed for CF_HDROP".into());
            }
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                GlobalFree(hmem);
                return Err("GlobalLock failed for CF_HDROP".into());
            }

            let drop_files = DropFiles {
                p_files: header_size as u32,
                pt_x: 0,
                pt_y: 0,
                f_nc: 0,
                f_wide: 1,
            };
            std::ptr::copy_nonoverlapping(&drop_files as *const _ as *const u8, ptr, header_size);
            std::ptr::copy_nonoverlapping(
                wide.as_ptr() as *const u8,
                ptr.add(header_size),
                wide.len() * 2,
            );
            GlobalUnlock(hmem);
            Ok(hmem)
        }
    }

    unsafe fn set_preferred_drop_effect_copy() -> Result<(), String> {
        let name: Vec<u16> = "Preferred DropEffect"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let format = RegisterClipboardFormatW(name.as_ptr());
        if format == 0 {
            return Err("RegisterClipboardFormatW failed".into());
        }

        let hmem = GlobalAlloc(GHND, std::mem::size_of::<u32>());
        if hmem == 0 {
            return Err("GlobalAlloc failed for Preferred DropEffect".into());
        }
        let ptr = GlobalLock(hmem);
        if ptr.is_null() {
            GlobalFree(hmem);
            return Err("GlobalLock failed for Preferred DropEffect".into());
        }
        std::ptr::write_unaligned(ptr as *mut u32, DROPEFFECT_COPY);
        GlobalUnlock(hmem);

        if SetClipboardData(format, hmem) == 0 {
            GlobalFree(hmem);
            return Err("SetClipboardData(Preferred DropEffect) failed".into());
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn file_worker_can_restart_after_spawn_failure_or_exit() {
            let mut slot = None;
            assert!(
                ensure_worker(&mut slot, || Err(std::io::Error::other("unavailable"))).is_err()
            );
            let first = ensure_worker(&mut slot, || Ok(std::thread::spawn(|| {}))).unwrap();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
            while !slot.as_ref().unwrap().is_finished() {
                assert!(std::time::Instant::now() < deadline);
                std::thread::yield_now();
            }
            let second = ensure_worker(&mut slot, || Ok(std::thread::spawn(|| {}))).unwrap();
            assert_ne!(first.id(), second.id());
            slot.unwrap().join().unwrap();
        }

        #[test]
        fn capture_dib_is_bottom_up_opaque_bgra() {
            let image = RgbaImage::from_raw(1, 2, vec![1, 2, 3, 4, 5, 6, 7, 8]).unwrap();
            let dib = alloc_dib_from_rgba(&image).unwrap();
            unsafe {
                let ptr = GlobalLock(dib);
                assert!(!ptr.is_null());
                let pixels =
                    std::slice::from_raw_parts(ptr.add(std::mem::size_of::<BITMAPINFOHEADER>()), 8);
                assert_eq!(pixels, &[7, 6, 5, 255, 3, 2, 1, 255]);
                GlobalUnlock(dib);
                GlobalFree(dib);
            }
        }

        #[test]
        fn cancelled_capture_stops_before_opening_clipboard() {
            assert!(super::super::copy_capture(RgbaImage::new(1, 1), || false).is_err());
        }

        #[test]
        fn hdrop_payload_contains_wide_path_and_double_null() {
            let path = PathBuf::from(r"C:\Temp\MarkerOn\demo.png");
            let hmem = alloc_hdrop(&path).expect("alloc_hdrop");
            unsafe {
                let ptr = GlobalLock(hmem);
                assert!(!ptr.is_null());
                let header_size = std::mem::size_of::<DropFiles>();
                let drop_files = &*(ptr as *const DropFiles);
                assert_eq!(drop_files.p_files as usize, header_size);
                assert_eq!(drop_files.f_wide, 1);

                let wide_ptr = ptr.add(header_size) as *const u16;
                let mut decoded = Vec::new();
                let mut i = 0usize;
                loop {
                    let ch = *wide_ptr.add(i);
                    if ch == 0 {
                        break;
                    }
                    decoded.push(ch);
                    i += 1;
                }
                let text = String::from_utf16_lossy(&decoded);
                assert!(text.eq_ignore_ascii_case(r"C:\Temp\MarkerOn\demo.png"));
                assert_eq!(*wide_ptr.add(i + 1), 0);

                GlobalUnlock(hmem);
                GlobalFree(hmem);
            }
        }

        fn dib_2x2(height: i32, pixels: [[u8; 4]; 4]) -> Vec<u8> {
            let mut dib = vec![0u8; 40];
            dib[0..4].copy_from_slice(&40u32.to_le_bytes()); // biSize
            dib[4..8].copy_from_slice(&2i32.to_le_bytes()); // width
            dib[8..12].copy_from_slice(&height.to_le_bytes()); // height
            dib[12..14].copy_from_slice(&1u16.to_le_bytes()); // planes
            dib[14..16].copy_from_slice(&32u16.to_le_bytes()); // bit count
            for px in pixels {
                dib.extend_from_slice(&px);
            }
            dib
        }

        #[test]
        fn png_from_bottom_up_dib_flips_rows_and_forces_opaque_rgba() {
            // BGRA rows stored bottom-up: first stored row is the image's bottom row.
            let dib = dib_2x2(
                2,
                [
                    [0, 0, 255, 0],
                    [0, 255, 0, 0],
                    [255, 0, 0, 0],
                    [10, 20, 30, 0],
                ],
            );
            let png = png_from_dib(&dib).expect("png");
            assert_eq!(&png[0..8], b"\x89PNG\r\n\x1a\n");

            let decoded = image::load_from_memory(&png).expect("decode").to_rgba8();
            assert_eq!(decoded.dimensions(), (2, 2));
            assert_eq!(decoded.get_pixel(0, 0).0, [0, 0, 255, 255]);
            assert_eq!(decoded.get_pixel(1, 0).0, [30, 20, 10, 255]);
            assert_eq!(decoded.get_pixel(0, 1).0, [255, 0, 0, 255]);
            assert_eq!(decoded.get_pixel(1, 1).0, [0, 255, 0, 255]);
        }

        #[test]
        fn png_from_top_down_dib_keeps_row_order() {
            let dib = dib_2x2(
                -2,
                [
                    [0, 0, 255, 0],
                    [0, 255, 0, 0],
                    [255, 0, 0, 0],
                    [10, 20, 30, 0],
                ],
            );
            let decoded = image::load_from_memory(&png_from_dib(&dib).expect("png"))
                .expect("decode")
                .to_rgba8();
            assert_eq!(decoded.get_pixel(0, 0).0, [255, 0, 0, 255]);
            assert_eq!(decoded.get_pixel(1, 1).0, [30, 20, 10, 255]);
        }

        #[test]
        fn png_from_dib_rejects_truncated_or_unsupported_input() {
            assert!(png_from_dib(&[0u8; 8]).is_err());

            let mut truncated = dib_2x2(2, [[0; 4]; 4]);
            truncated.truncate(40 + 8);
            assert!(png_from_dib(&truncated).is_err());

            let mut bpp24 = dib_2x2(2, [[0; 4]; 4]);
            bpp24[14..16].copy_from_slice(&24u16.to_le_bytes());
            assert!(png_from_dib(&bpp24).is_err());
        }

        #[test]
        fn write_temp_png_uses_png_name_and_bytes() {
            let png = b"\x89PNG\r\n\x1a\nfake".to_vec();
            let dir = std::env::temp_dir()
                .join(format!("markeron-test-clipboard-{}", std::process::id()));
            std::fs::create_dir(&dir).unwrap();
            let path = write_temp_png(&dir, &png, 42).expect("png");
            assert!(path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n == "MarkerOn_clip_42.png"));
            assert_eq!(std::fs::read(&path).expect("read png"), png);
            std::fs::remove_file(path).unwrap();
            std::fs::remove_dir(dir).unwrap();
        }

        #[test]
        fn foreign_clipboard_change_or_unknown_sequence_blocks_file_append() {
            assert!(same_clipboard(42, 42));
            assert!(!same_clipboard(42, 43));
            assert!(!same_clipboard(0, 0));
        }

        #[test]
        fn pending_encoder_keeps_only_the_latest_publication() {
            let job = |gen| FileJob {
                gen,
                sequence: 1,
                source: ClipboardFileSource::Png(vec![]),
            };
            let mut slot = None;
            assert!(replace_pending(&mut slot, job(1), 1));
            assert!(replace_pending(&mut slot, job(3), 3));
            assert!(!replace_pending(&mut slot, job(2), 3));
            assert_eq!(slot.unwrap().gen, 3);
        }
    }
}
