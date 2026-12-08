// VFXBaseV2 sampled layer 1 (_SAMPLE_TEX1; render/material/subsystems.ts sampleTex1). The
// game's shader passes the mip bias through int() first.
fn hgrp_vfxbase_sample_tex1(uv: vec2<f32>, bias: f32) -> vec4<f32> {
    return textureSampleBias(sample_tex1, sample_tex1_sampler, uv, trunc(bias));
}
