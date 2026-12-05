# EQPLUS

System-wide audio equalizer, volume booster (>100% with limiter), and bass enhancer for Windows and Linux.

## Stack
- **Desktop Shell:** Tauri v2 (Rust + WebView2 / WebKitGTK)
- **UI:** React + TypeScript + Tailwind CSS (v0-compatible)
- **Audio & DSP:** Pure Rust (`eqplus-dsp`, `eqplus-audio`, `eqplus-core`)

## Structure
- `apps/desktop/` — Tauri v2 desktop application (frontend + `src-tauri`)
- `crates/eqplus-core/` — Shared models, presets, config, IPC types
- `crates/eqplus-dsp/` — Pure DSP math (Preamp, Biquad EQ, Bass Boost, Soft-Clipper/Limiter, FFT)
- `crates/eqplus-audio/` — OS audio backend (Windows WASAPI/APO, Linux PipeWire)
- `docs/` — Architecture, audio pipeline, roadmap, and technical decisions
