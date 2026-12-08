// VFXBaseV2 sampled layer 4 (_SAMPLE_TEX4; render/material/subsystems.ts sampleTex4). The
// game's shader passes the mip bias through int() first.
fn hgrp_vfxbase_sample_tex4(uv: vec2<f32>, bias: f32) -> vec4<f32> {
    return textureSampleBias(sample_tex4, sample_tex4_sampler, uv, trunc(bias));
}
