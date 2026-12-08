// VFXBaseV2 sampled layer 0 (_SAMPLE_TEX0; render/material/subsystems.ts sampleTex0). The
// game's shader passes the mip bias through int() first.
fn hgrp_vfxbase_sample_tex0(uv: vec2<f32>, bias: f32) -> vec4<f32> {
    return textureSampleBias(sample_tex0, sample_tex0_sampler, uv, trunc(bias));
}
