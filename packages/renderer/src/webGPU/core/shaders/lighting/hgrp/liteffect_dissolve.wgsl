// LitEffect's dissolve (_USE_DISSOLVE, dump variant b243; material/hgrp/subsystems.ts
// litDissolve): d = noise − (offset·2.02 − 1.01) + (scan distance along the object's
// _DissolveDir ÷ ScanWidth − ScanSchedule) − 1 — the scan term is always on in this variant,
// whatever _UseScanDissolve says. Returns x = the edge glow sat((EmissiveEdge − d)·EdgeSharp)
// and y = sat(d·EdgeSharp) − 0.02, the surface dissolved where it is negative. The game's
// progress drive (the per-draw unity_Float4x5_Param4.x) reads 0.
fn hgrp_liteffect_dissolve(uv0: vec2<f32>, uv1: vec2<f32>, world_position: vec3<f32>) -> vec2<f32> {
    let p = hgrp_liteffect;
    let uv = hgrp_unity_uv(mix(uv0, uv1, clamp(p.dissolve_uv_set, 0.0, 1.0))) * p.dissolve_st.xy + p.dissolve_st.zw +
        p.dissolve_uv_speed.xy * time_data.time;
    let noise = textureSample(dissolve_tex, dissolve_tex_sampler, hgrp_unity_uv(hgrp_vfx_rotate(uv, p.dissolve_uv_rotate))).x;
    let origin = (mvp.model_matrix * vec4<f32>(0.0, 0.0, 0.0, 1.0)).xyz;
    let axis = (mvp.model_matrix * vec4<f32>(p.dissolve_dir.xyz, 0.0)).xyz;
    let d = noise - (p.dissolve_schedule_offset * 2.02 - 1.01) +
        (dot(world_position - origin, axis) / p.dissolve_scan_width - p.dissolve_scan_schedule) - 1.0;
    return vec2<f32>(
        clamp((p.dissolve_emissive_edge - d) * p.dissolve_edge_sharp, 0.0, 1.0),
        clamp(d * p.dissolve_edge_sharp, 0.0, 1.0) - 0.02,
    );
}
