// LitEffect's emissive map (_EMISSIVE_MAP, dump variant b236; material/hgrp/subsystems.ts
// litEmissive): EmissiveColor × map.r, plus the g / b / a colors with _EmissiveType, × the
// albedo unless _AlbedoAffectEmissive, ÷ exposure when ignoring it, × _EmissiveRemap. The
// no-map fresnel term reads properties no material declares (0).
fn hgrp_liteffect_emissive(uv0: vec2<f32>, uv1: vec2<f32>, albedo: vec3<f32>) -> vec3<f32> {
    let p = hgrp_liteffect;
    let uv = hgrp_unity_uv(mix(uv0, uv1, p.emissive_uv_set)) * p.emissive_st.xy + p.emissive_st.zw +
        p.emissive_speed.xy * time_data.time;
    let e = textureSample(emissive_map, emissive_map_sampler, hgrp_unity_uv(uv));
    let channels = p.emissive_color.rgb * e.r +
        (p.emissive_color_g.rgb * e.g + p.emissive_color_b.rgb * e.b + p.emissive_color_a.rgb * e.a) * p.emissive_type;
    return channels * mix(albedo, vec3<f32>(1.0), vec3<f32>(p.albedo_affect_emissive)) *
        (hgrp_vfx_exposure_scale(p.ignore_post_exposure) * p.emissive_remap);
}
