// VFXBaseV2 sampled layer 2 (_SAMPLE_TEX2; render/material/subsystems.ts sampleTex2). The
// game's shader passes the mip bias through int() first.
fn hgrp_vfxbase_sample_tex2(uv: vec2<f32>, bias: f32) -> vec4<f32> {
    return textureSampleBias(sample_tex2, sample_tex2_sampler, uv, trunc(bias));
}
