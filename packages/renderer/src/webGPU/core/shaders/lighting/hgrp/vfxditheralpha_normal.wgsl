// VFXDitherAlpha's normal map (_NORMAL_MAP; material/hgrp/subsystems.ts
// ditherNormalMap): an AG-packed tangent normal, its xy scaled after z is rebuilt, turned into
// the world by the interpolated frame. Unnormalized here: the caller normalizes after the
// back-face flip, so the flip acts on the unnormalized vector.
fn hgrp_vfxditheralpha_normal(
    normal: vec3<f32>,
    tangent: vec4<f32>,
    uv_a: vec2<f32>,
    uv_b: vec2<f32>,
    custom: f32,
) -> vec3<f32> {
    let p = hgrp_vfxditheralpha;
    let texel = textureSample(
        normal_map,
        normal_map_sampler,
        hgrp_unity_uv(hgrp_vfx_layer_uv(uv_a, uv_b, p.normal_uv_weights, p.normal_uv_speed, custom, p.normal_uv_rotate, p.normal_st)),
    );
    let xy = vec2<f32>(texel.a * texel.r, texel.g) * 2.0 - vec2<f32>(1.0);
    let z = max(1e-16, sqrt(1.0 - clamp(dot(xy, xy), 0.0, 1.0)));
    let n_ts = normalize(vec3<f32>(xy * p.normal_scale, z));
    let bitangent = cross(normal, tangent.xyz) * select(-1.0, 1.0, tangent.w > 0.0);
    return n_ts.x * tangent.xyz + n_ts.y * bitangent + n_ts.z * normal;
}
