// VFXBaseV2 sampled layer 5 (_SAMPLE_TEX5; render/material/subsystems.ts sampleTex5). The
// game's shader passes the mip bias through int() first.
fn hgrp_vfxbase_sample_tex5(uv: vec2<f32>, bias: f32) -> vec4<f32> {
    return textureSampleBias(sample_tex5, sample_tex5_sampler, uv, trunc(bias));
}
