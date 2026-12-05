# EQPLUS Project Guidelines

- **Project Name:** EQPLUS
- **Architecture:** Monorepo with Tauri v2 (`apps/desktop`) and Rust workspace crates (`crates/eqplus-*`).
- **DSP Rules:**
  - Keep `crates/eqplus-dsp` 100% OS-independent and allocation-free on the real-time audio thread.
  - All volume boosting (>100% / positive preamp) must pass through a soft-clipper or limiter to prevent harsh digital clipping.
- **UI Rules:**
  - UI components in `apps/desktop/src` use React, TypeScript, and Tailwind CSS (compatible with v0.dev output).
  - Keep Tauri IPC calls typed in `apps/desktop/src/services/`.
