use eqplus_core::{EqSettings, BAND_FREQS};
use std::fs;
use std::path::PathBuf;

const APO_CONFIG_DIR: &str = r"C:\Program Files\EqualizerAPO\config";
const EQPLUS_APO_FILE: &str = "eqplus_live.txt";
const INCLUDE_DIRECTIVE: &str = "Include: eqplus_live.txt";

/// Проверяет, существует ли папка конфигурации Equalizer APO в Windows.
pub fn detect_apo_dir() -> Option<PathBuf> {
    let p = PathBuf::from(APO_CONFIG_DIR);
    if p.is_dir() {
        Some(p)
    } else {
        None
    }
}

/// Генерирует директивы фильтров Equalizer APO, соответствующие `EqSettings`.
pub fn render_apo_config(settings: &EqSettings) -> String {
    let s = settings.clamped();
    if !s.enabled {
        return "# EQPLUS bypassed\nPreamp: 0 dB\n".to_string();
    }

    let mut out = String::with_capacity(512);
    out.push_str("# Managed automatically by EQPLUS\n");
    out.push_str(&format!("Preamp: {:.2} dB\n", s.output_gain_db));

    for (i, &freq) in BAND_FREQS.iter().enumerate() {
        let g = s.bands[i];
        if g.abs() >= 0.05 {
            out.push_str(&format!(
                "Filter: ON PK Fc {:.0} Hz Gain {:.2} dB Q 1.41\n",
                freq, g
            ));
        }
    }

    if s.bass.abs() >= 0.05 {
        out.push_str(&format!(
            "Filter: ON LSC Fc 110 Hz Gain {:.2} dB Q 0.71\n",
            s.bass
        ));
    }
    if s.clarity.abs() >= 0.05 {
        out.push_str(&format!(
            "Filter: ON PK Fc 3200 Hz Gain {:.2} dB Q 0.90\n",
            s.clarity
        ));
    }
    if s.treble.abs() >= 0.05 {
        out.push_str(&format!(
            "Filter: ON HSC Fc 8000 Hz Gain {:.2} dB Q 0.71\n",
            s.treble
        ));
    }

    out
}

/// Пытается записать `eqplus_live.txt` в папку конфигурации Equalizer APO.
/// Возвращает `true`, если Equalizer APO установлен и успешно синхронизирован.
pub fn sync_apo_config(settings: &EqSettings) -> bool {
    let Some(dir) = detect_apo_dir() else {
        return false;
    };

    let live_path = dir.join(EQPLUS_APO_FILE);
    let content = render_apo_config(settings);
    if fs::write(&live_path, content).is_err() {
        return false;
    }

    // Подключаем eqplus_live.txt в основном config.txt, не затирая пользовательский конфиг.
    let main_config = dir.join("config.txt");
    if let Ok(existing) = fs::read_to_string(&main_config) {
        if !existing.contains(EQPLUS_APO_FILE) {
            let mut updated = existing;
            if !updated.ends_with('\n') && !updated.is_empty() {
                updated.push('\n');
            }
            updated.push_str(INCLUDE_DIRECTIVE);
            updated.push('\n');
            let _ = fs::write(&main_config, updated);
        }
    }

    true
}
