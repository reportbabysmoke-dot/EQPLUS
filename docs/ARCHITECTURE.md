# EQPLUS Architecture

- **Desktop Shell:** Tauri v2 (`apps/desktop/src-tauri`)
- **Frontend UI:** React + TypeScript + Tailwind CSS (`apps/desktop/src`) — designed to accept UI components from v0.
- **Core Domain (`crates/eqplus-core`):** Shared types, EQ band definitions, presets, app settings.
- **DSP Engine (`crates/eqplus-dsp`):** Pure Rust audio math (Preamp, Biquad IIR filters, Bass Boost, Soft-Clipper/Limiter, FFT).
- **Audio Backend (`crates/eqplus-audio`):** Platform-specific audio routing & capture/playback (Windows WASAPI / APO, Linux PipeWire).
