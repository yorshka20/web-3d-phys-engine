// LitEffect detail map (_DETAIL_MAP, dump variants b299 / b301; material/hgrp/subsystems.ts
// litDetail). Mask m = (by _DetailMaskMode: 1, detail A, base A, normal B, normal A / MRO A) ×
// sat((FalloffEnd − view depth) / (FalloffEnd − FalloffStart)). The detail RG normal, its
// components within 0.012 of zero snapped to zero, scaled by m × _DetailNormalIntensity, is
// reoriented onto the base normal (RNM, Barré-Brisebois & Hill 2012). Mode 0: roughness → detail A,
// albedo → the overlay tint by m × (1 − detail B); mode 1: roughness → detail B, occlusion × detail
// A; both by m × _DetailPBRIntensity.
fn hgrp_liteffect_detail(
    uv0: vec2<f32>,
    uv1: vec2<f32>,
    world_position: vec3<f32>,
    maps: HGRPLitEffectMaps,
    layer: HGRPLitEffectLayer,
) -> HGRPLitEffectLayer {
    let p = hgrp_liteffect;
    let d = textureSample(detail_map, detail_map_sampler, hgrp_unity_st(mix(uv0, uv1, p.detail_uv_set), p.detail_st));
    let mm = p.detail_mask_mode;
    let c = maps.mask_channels;
    let channel = mix(mix(c.x, c.y, clamp(mm - 2.0, 0.0, 1.0)), c.z, clamp(mm - 3.0, 0.0, 1.0));
    let falloff = clamp(
        (p.detail_falloff_end - hgrp_vfx_view_metres(world_position)) /
            (p.detail_falloff_end - p.detail_falloff_start),
        0.0,
        1.0,
    );
    let m = mix(mix(1.0, d.a, clamp(mm, 0.0, 1.0)), channel, clamp(mm - 1.0, 0.0, 1.0)) * falloff;

    let raw = d.rg * 2.0 - vec2<f32>(1.0);
    let dxy = select(raw, vec2<f32>(0.0), abs(raw) < vec2<f32>(0.012));
    let n1 = layer.normal + vec3<f32>(0.0, 0.0, 1.0);
    let n2 = vec3<f32>(
        -dxy * (m * p.detail_normal_intensity),
        max(0.00048828125, sqrt(clamp(1.0 - dot(dxy, dxy), 0.0, 1.0))),
    );
    let normal = n1 * dot(n1, n2) / max(1e-5, n1.z) - n2;

    let pbr = p.detail_pbr_intensity * m;
    let tint = mix(
        clamp(layer.albedo * p.detail_overlay_color.rgb * p.detail_brighter_scale, vec3<f32>(0.0), vec3<f32>(1.0)),
        p.detail_overlay_color.rgb,
        vec3<f32>(p.detail_overlay_color.a),
    );
    return HGRPLitEffectLayer(
        normal,
        mix(layer.albedo, tint, vec3<f32>(m * (1.0 - p.detail_mode) * (1.0 - d.b))),
        mix(layer.roughness, mix(d.a, d.b, p.detail_mode), pbr),
        layer.occlusion * mix(1.0, mix(1.0, d.a, p.detail_mode), pbr),
    );
}
