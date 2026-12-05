/// Soft-clipper to prevent harsh digital clipping when boosting above 0 dBFS.
#[inline]
pub fn soft_clip(sample: f32) -> f32 {
    sample.tanh()
}
