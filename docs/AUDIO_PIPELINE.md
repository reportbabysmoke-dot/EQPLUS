# EQPLUS Audio Pipeline

Signal chain (per-channel `f32` samples, zero heap allocations in audio callback):

1. **Input Gain / Preamp** — supports boosting above 100% (e.g., +0 dB to +18 dB).
2. **Bass Boost (Low-Shelf Biquad)** — dedicated low-frequency shelf filter.
3. **Parametric / Graphic EQ Bands** — cascade of Biquad IIR peaking/shelf filters.
4. **Soft-Clipper / Limiter** — prevents harsh digital clipping when total gain > 0 dBFS.
5. **Visualizer Tap** — lock-free ring buffer feeding FFT spectrum data to the UI.
