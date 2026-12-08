// LitEffect _TWO_BASEMAP (dump variants b215 / b217; render/material/subsystems.ts litTwoBaseMap):
// the two-map layout — base map rgb + metallic in A, normal map RG normal + roughness in B +
// occlusion in A; no MRO map is read. The RG normal snaps components within 0.012 of zero to
// zero (the compressed map's flat value), and its z keeps a 2^-11 floor.
fn hgrp_liteffect_maps(base: vec4<f32>, packed_normal: vec4<f32>, mro: vec4<f32>) -> HGRPLitEffectMaps {
    let raw = packed_normal.rg * 2.0 - vec2<f32>(1.0);
    let xy = select(raw, vec2<f32>(0.0), abs(raw) < vec2<f32>(0.012));
    return HGRPLitEffectMaps(
        xy,
        max(0.00048828125, sqrt(clamp(1.0 - dot(xy, xy), 0.0, 1.0))),
        base.a,
        packed_normal.b,
        packed_normal.a,
        vec3<f32>(base.a, packed_normal.b, packed_normal.a),
    );
}
