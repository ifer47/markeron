use std::sync::atomic::{AtomicBool, Ordering};

pub struct Strings {
    pub start_annotating: &'static str,
    pub screenshot: &'static str,
    pub capture_failed: &'static str,
    pub save_image: &'static str,
    pub png_image: &'static str,
    pub settings: &'static str,
    pub help: &'static str,
    pub about: &'static str,
    pub quit: &'static str,
    pub window_title: &'static str,
    pub tray_tooltip: &'static str,
    pub pin_failed: &'static str,
    pub zoom: &'static str,
}

const ZH: Strings = Strings {
    start_annotating: "标注",
    screenshot: "截图",
    capture_failed: "截图失败",
    save_image: "保存图片",
    png_image: "PNG 图片",
    settings: "设置",
    help: "帮助",
    about: "关于",
    quit: "退出",
    window_title: "MarkerOn 设置",
    tray_tooltip: "MarkerOn - 屏幕标注工具",
    pin_failed: "贴图失败",
    zoom: "放大",
};

const EN: Strings = Strings {
    start_annotating: "Annotate",
    screenshot: "Screenshot",
    capture_failed: "Screenshot failed",
    save_image: "Save image",
    png_image: "PNG image",
    settings: "Settings",
    help: "Help",
    about: "About",
    quit: "Quit",
    window_title: "MarkerOn Settings",
    tray_tooltip: "MarkerOn - Screen annotation",
    pin_failed: "Pin failed",
    zoom: "Zoom",
};

static USE_CHINESE: AtomicBool = AtomicBool::new(false);

pub fn init(locale: Option<&str>) {
    let chinese = match locale {
        Some(l) => l.starts_with("zh"),
        None => detect_chinese(),
    };
    USE_CHINESE.store(chinese, Ordering::Relaxed);
}

pub fn set_locale(locale: &str) {
    USE_CHINESE.store(locale.starts_with("zh"), Ordering::Relaxed);
}

pub fn strings() -> &'static Strings {
    if USE_CHINESE.load(Ordering::Relaxed) {
        &ZH
    } else {
        &EN
    }
}

fn detect_chinese() -> bool {
    #[cfg(target_os = "windows")]
    {
        let lang = std::env::var("LANG")
            .or_else(|_| std::env::var("LANGUAGE"))
            .unwrap_or_default();
        if lang.starts_with("zh") {
            return true;
        }
        use std::os::raw::c_int;
        extern "system" {
            fn GetUserDefaultUILanguage() -> u16;
        }
        let lang_id = unsafe { GetUserDefaultUILanguage() } as c_int;
        let primary = lang_id & 0xFF;
        primary == 0x04
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var("LANG").unwrap_or_default().starts_with("zh")
            || std::process::Command::new("defaults")
                .args(["read", "-g", "AppleLanguages"])
                .output()
                .map(|o| String::from_utf8_lossy(&o.stdout).contains("zh"))
                .unwrap_or(false)
    }
}
