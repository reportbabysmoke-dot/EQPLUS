use eqplus_core::{app_temp_dir, logs_dir};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
static LOG_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn lock() -> &'static Mutex<()> {
    LOG_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn debug_log_path() -> PathBuf {
    let dir = logs_dir().unwrap_or_else(|| app_temp_dir().join("logs"));
    dir.join("eqplus-debug.log")
}

fn format_utc_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;

    // Алгоритм Говарда Хиннанта для перевода дней в календарную дату UTC
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + if m <= 2 { 1 } else { 0 };

    format!("{y:04}-{m:02}-{d:02} {hour:02}:{min:02}:{sec:02}Z")
}

pub fn log_line(level: &str, component: &str, message: &str) {
    let _guard = match lock().lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    let path = debug_log_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "[{}] [{}] [{}] {}", format_utc_now(), level, component, message);
    }
}

pub fn init_debug_log(version: &str, commit: &str) {
    {
        let _guard = match lock().lock() {
            Ok(g) => g,
            Err(e) => e.into_inner(),
        };
        let path = debug_log_path();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(meta) = fs::metadata(&path) {
            if meta.len() > MAX_LOG_BYTES {
                let backup = path.with_extension("log.old");
                let _ = fs::rename(&path, backup);
            }
        }
    }

    log_line(
        "INFO",
        "startup",
        &format!(
            "=== EQPLUS {version} (commit {commit}) started | os={} arch={} ===",
            std::env::consts::OS,
            std::env::consts::ARCH
        ),
    );

    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let msg = format!("{info}");
        log_line("PANIC", "runtime", &msg);
        #[cfg(windows)]
        {
            use std::ffi::OsStr;
            use std::os::windows::ffi::OsStrExt;
            #[link(name = "user32")]
            extern "system" {
                fn MessageBoxW(
                    hwnd: *mut std::ffi::c_void,
                    text: *const u16,
                    caption: *const u16,
                    utype: u32,
                ) -> i32;
            }
            let body = format!(
                "Критическая ошибка EQPlus (panic):\n\n{msg}\n\nЖурнал отладки:\n{}",
                debug_log_path().display()
            );
            let text_w: Vec<u16> = OsStr::new(&body).encode_wide().chain(std::iter::once(0)).collect();
            let title_w: Vec<u16> = OsStr::new("Ошибка запуска EQPlus")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                MessageBoxW(std::ptr::null_mut(), text_w.as_ptr(), title_w.as_ptr(), 0x10);
            }
        }
        prev_hook(info);
    }));
}

pub fn clear_debug_log() -> Result<(), String> {
    {
        let _guard = match lock().lock() {
            Ok(g) => g,
            Err(e) => e.into_inner(),
        };
        let path = debug_log_path();
        if path.exists() {
            fs::write(&path, "").map_err(|e| e.to_string())?;
        }
        let backup = path.with_extension("log.old");
        if backup.exists() {
            let _ = fs::remove_file(backup);
        }
    }
    log_line("INFO", "system", "debug log cleared by user");
    Ok(())
}
