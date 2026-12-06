// VFXIce dissolve source (_USE_DISSOLVE, dump variant b40; material/hgrp/subsystems.ts
// iceDissolveTex): _DissolveTex.x on uvBase instead of the main map's alpha.
fn hgrp_vfxice_dissolve_source(uv_base: vec2<f32>, main_alpha: f32) -> f32 {
    let st = hgrp_vfxice.dissolve_st;
    return textureSample(dissolve_tex, dissolve_tex_sampler, hgrp_unity_uv(uv_base * st.xy + st.zw)).x;
}
