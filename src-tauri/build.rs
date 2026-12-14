use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    // GNU ld on Windows exports every symbol from linked rlibs into the cdylib,
    // exceeding the PE/COFF 65535 export ordinal limit on large Tauri apps.
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
    {
        println!("cargo::rustc-link-arg=-Wl,--exclude-libs=ALL,--exclude-all-symbols");
        ensure_compatible_windres_in_path();
        omit_gcc_default_manifest();
    }
    tauri_build::build()
}

/// WinLibs MinGW64 ships a customized `default-manifest.o` (with `LANGUAGE 9, 1`
/// and `<longPathAware>`) that GCC auto-links via `*endfile`. GNU `ld` fails to
/// recognize it as a default manifest when merging with `tauri-build`'s
/// `libresource.a`, emitting `.rsrc merge failure: multiple non-default manifests`.
/// Override GCC's `*endfile` spec for binary targets so only Tauri's manifest is linked.
fn omit_gcc_default_manifest() {
    if let Ok(encoded) = env::var("CARGO_ENCODED_RUSTFLAGS") {
        // Respect custom non-GCC linkers or linker flavors (e.g. `-C linker=rust-lld`,
        // `-C linker-flavor=gnu-lld`) that do not understand GCC `-specs=`.
        if encoded.split('\x1f').any(|flag| {
            let lower = flag.to_ascii_lowercase();
            (lower.contains("linker=") && !lower.contains("gcc"))
                || (lower.contains("linker-flavor=") && !lower.contains("cc"))
        }) {
            return;
        }
    }

    let default_gcc = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("x86_64") => "x86_64-w64-mingw32-gcc",
        Ok("aarch64") => "aarch64-w64-mingw32-gcc",
        Ok("x86") => "i686-w64-mingw32-gcc",
        _ => return,
    };

    let gcc = env::var("TARGET")
        .ok()
        .map(|t| {
            format!(
                "CARGO_TARGET_{}_LINKER",
                t.to_ascii_uppercase().replace('-', "_")
            )
        })
        .and_then(|var| env::var(var).ok())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default_gcc.to_string());

    let Ok(manifest_out) = Command::new(&gcc)
        .arg("-print-file-name=default-manifest.o")
        .output()
    else {
        return;
    };
    if !manifest_out.status.success() {
        return;
    }
    let manifest_path = String::from_utf8_lossy(&manifest_out.stdout);
    if !Path::new(manifest_path.trim()).is_file() {
        return;
    }

    let Ok(specs_out) = Command::new(&gcc).arg("-dumpspecs").output() else {
        return;
    };
    if !specs_out.status.success() {
        return;
    }
    let specs = String::from_utf8_lossy(&specs_out.stdout);
    let mut lines = specs.lines();
    if !lines.any(|line| line.trim() == "*endfile:") {
        return;
    }
    let endfile_lines: Vec<&str> = lines.take_while(|line| !line.trim().is_empty()).collect();
    if endfile_lines.is_empty() {
        return;
    }
    let endfile = endfile_lines.join("\n");

    let cleaned = endfile
        .replace("%{!shared:%:if-exists(default-manifest.o%s)}", "")
        .replace("%:if-exists(default-manifest.o%s)", "");
    if cleaned == endfile {
        return;
    }

    let Ok(out_dir) = env::var("OUT_DIR") else {
        return;
    };
    let spec_path = PathBuf::from(out_dir).join("no-default-manifest.specs");
    let spec_content = format!("*endfile:\n{cleaned}\n\n");
    if fs::write(&spec_path, spec_content).is_err() {
        return;
    }
    let Some(spec_str) = spec_path.to_str() else {
        return;
    };
    println!(
        "cargo::rustc-link-arg-bins=-specs={}",
        spec_str.replace('\\', "/")
    );
}

/// `embed-resource` invokes bare `windres --target <fmt>` from `PATH`.
/// If a 32-bit MinGW (e.g. `mingw32/bin`) precedes a 64-bit MinGW in `PATH`,
/// `windres` fails with "Can't detect target endianness and architecture."
/// When the first `windres` in `PATH` doesn't support our target format,
/// promote the first compatible `windres` directory to the front of `PATH`
/// for this build script (so `windres` and its `gcc` preprocessor match).
fn ensure_compatible_windres_in_path() {
    let expected_target = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("x86_64") => "pe-x86-64",
        Ok("aarch64") => "pe-aarch64-little",
        Ok("x86") => "pe-i386",
        _ => return,
    };

    let Some(path_var) = env::var_os("PATH") else {
        return;
    };

    let paths: Vec<PathBuf> = env::split_paths(&path_var).collect();
    let exe_name = if cfg!(windows) {
        "windres.exe"
    } else {
        "windres"
    };

    let mut seen = HashSet::new();
    let mut saw_incompatible_first = false;
    let mut matching_dir = None;

    for dir in &paths {
        if !seen.insert(dir.clone()) {
            continue;
        }
        let candidate = dir.join(exe_name);
        if !candidate.is_file() {
            continue;
        }

        match windres_supports_target(&candidate, expected_target) {
            Some(true) => {
                if saw_incompatible_first {
                    matching_dir = Some(dir.clone());
                }
                break;
            }
            Some(false) => {
                saw_incompatible_first = true;
            }
            None => {
                // Unknown/non-GNU windres (e.g. llvm-windres); trust the first one in PATH.
                if !saw_incompatible_first {
                    return;
                }
            }
        }
    }

    if let Some(dir) = matching_dir {
        let mut reordered = Vec::with_capacity(paths.len());
        reordered.push(dir.clone());
        for existing in paths {
            if existing != dir {
                reordered.push(existing);
            }
        }
        if let Ok(joined) = env::join_paths(reordered) {
            env::set_var("PATH", joined);
        }
    }
}

fn windres_supports_target(windres: &Path, target: &str) -> Option<bool> {
    let output = Command::new(windres)
        .arg("--help")
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .output()
        .ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    for line in stdout.lines().chain(stderr.lines()) {
        if let Some((_, targets)) = line.split_once("supported targets:") {
            return Some(targets.split_whitespace().any(|t| t == target));
        }
    }
    None
}
