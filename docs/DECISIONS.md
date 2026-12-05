# Technical Decisions

1. **Tauri v2 over Electron / pure egui:** Allows direct use of v0 (React + Tailwind) UI while keeping binary size small (~5-10 MB) and DSP in native Rust.
2. **Workspace Crates:** Separating `eqplus-dsp` from `eqplus-audio` allows testing DSP math without OS audio drivers.
3. **Name:** Standardized on `EQPLUS` (fixed `EQPLUSE` typo from initial draft).
