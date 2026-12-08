// VFXBaseV2 sampled layer 3 (_SAMPLE_TEX3; render/material/subsystems.ts sampleTex3). The
// game's shader passes the mip bias through int() first.
fn hgrp_vfxbase_sample_tex3(uv: vec2<f32>, bias: f32) -> vec4<f32> {
    return textureSampleBias(sample_tex3, sample_tex3_sampler, uv, trunc(bias));
}
