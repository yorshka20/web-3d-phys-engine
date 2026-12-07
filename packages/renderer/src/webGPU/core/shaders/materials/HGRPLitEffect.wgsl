// HGRP/LitEffect — an opaque metallic-roughness effect surface (summoned rocks, a weapon's
// dissolving copy, mesh particles) shaded by the Default Lit model (lighting/hgrp_default_lit.wgsl)
// plus its emission. On a particle system TEXCOORD0/1 carry the renderer's streams unrepacked: uv0
// = TEXCOORD0.xy, uv1 = TEXCOORD1.xy. Covers the keyword sets: none, _PARALLAX_MAP, _EMISSIVE_MAP
// _PARALLAX_MAP, _USE_DISSOLVE. Its keywords are static subsystems (material/hgrp/subsystems.ts).
//
//   uv        base map: lerp(uv0, uv1, BaseUVSet) × BaseColorMap_ST; normal and MRO maps share
//             lerp(uv0, uv1, BasePbrMapUVSet) × NormalMap_ST
//   albedo    lerp(sat(base.rgb × BaseColor × BrighterScale), BaseColor, TintCover)
//   normal    AG-packed tangent normal, xy × NormalScale; on a back face only the z term flips,
//             and only with _TwoSidedNormal
//   surface   metallic MRO.r (or _Metallic past two texture maps), roughness
//             lerp(RoughnessMin, RoughnessMax, MRO.g), occlusion lerp(1, MRO.b, strength)
//   detail    _DETAIL_MAP: a reoriented detail normal, roughness and albedo tint or occlusion
//             (lighting/hgrp/liteffect_detail.wgsl); the emission reads the albedo before it
//   two maps  _TWO_BASEMAP: no MRO map; the normal map is RG normal + B roughness + A occlusion,
//             the base map's A the metallic (lighting/hgrp/liteffect_two_base_map.wgsl)
//   emission  the emissive map's channels or a surface-map channel's mask, the parallax interior
//             layer, the dissolve edge
//
// Left out: the Houdini VAT soft-body vertex animation (_VAT_SOFTBODY, one material) and the
// per-draw unity_Float4x5 parameters (0: no emissive override, albedo tint or suppression, no
// dissolve progress). Engine globals: _GlobalMipBias 0, _TAAUNormalBiasReverse unread.

// What the base, normal and MRO maps say about the surface: the unscaled tangent normal xy and
// its z, the metallic, roughness and occlusion before their material ranges apply, and the
// channels a mask selects by index 1 / 2 / 3 (base A, normal B, normal A — MRO A where the
// normal map packs no B / A data)
struct HGRPLitEffectMaps {
    normal_xy: vec2<f32>,
    normal_z: f32,
    metallic: f32,
    roughness: f32,
    occlusion: f32,
    mask_channels: vec3<f32>,
}

fn hgrp_liteffect_mro_maps(base: vec4<f32>, packed_normal: vec4<f32>, mro: vec4<f32>) -> HGRPLitEffectMaps {
    let xy = vec2<f32>(packed_normal.a * packed_normal.r, packed_normal.g) * 2.0 - vec2<f32>(1.0);
    return HGRPLitEffectMaps(
        xy,
        max(1e-16, sqrt(1.0 - clamp(dot(xy, xy), 0.0, 1.0))),
        mro.r,
        mro.g,
        mro.b,
        vec3<f32>(base.a, base.a, mro.a),
    );
}

// The surface before the lighting: the tangent-space normal (unnormalized), the albedo, and the
// roughness and occlusion with their material ranges applied
struct HGRPLitEffectLayer {
    normal: vec3<f32>,
    albedo: vec3<f32>,
    roughness: f32,
    occlusion: f32,
}

@fragment
fn fs_main(input: HGRPLitEffectVaryings, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
    let p = hgrp_liteffect;
    let uv0 = input.texcoord0.xy;
    let uv1 = input.texcoord1.xy;
    let pbr_uv = hgrp_unity_st(mix(uv0, uv1, p.pbr_uv_set), p.normal_st);
    let base = textureSample(base_color_map, base_color_map_sampler, hgrp_unity_st(mix(uv0, uv1, p.base_uv_set), p.base_st));
    let packed_normal = textureSample(normal_map, normal_map_sampler, pbr_uv);
    // Bound on every permutation (white where a two-map material has none); _TWO_BASEMAP reads
    // only its alpha, the parallax mask channel
    let mro = textureSample(mro_map, mro_map_sampler, pbr_uv);
    let maps = hgrp_liteffect_maps(base, packed_normal, mro);

    // The interpolated frame is used as is, not renormalized, to match the reference look
    let t = input.world_tangent.xyz;
    let n = input.world_normal;
    let b = cross(n, t) * select(-1.0, 1.0, input.world_tangent.w > 0.0);
    let albedo = mix(
        clamp(base.rgb * p.base_color.rgb * p.brighter_scale, vec3<f32>(0.0), vec3<f32>(1.0)),
        p.base_color.rgb,
        vec3<f32>(p.base_tint_cover),
    );
    let layer = hgrp_liteffect_detail(
        uv0,
        uv1,
        input.world_position,
        maps,
        HGRPLitEffectLayer(
            vec3<f32>(maps.normal_xy * p.normal_scale, maps.normal_z),
            albedo,
            mix(p.roughness_min, p.roughness_max, maps.roughness),
            mix(1.0, maps.occlusion, p.occlusion_strength),
        ),
    );
    let back = select(1.0, -1.0, p.two_sided_normal > 0.0);
    let normal = normalize(
        layer.normal.x * t + layer.normal.y * b + n * (layer.normal.z * select(back, 1.0, front_facing)),
    );
    let view = normalize(mvp.camera_pos - input.world_position);

    let emissive = hgrp_liteffect_emissive(uv0, uv1, albedo) + hgrp_liteffect_emissive_mask(maps, albedo);
    let parallax = hgrp_liteffect_parallax(uv0, uv1, base.a, mro.a, t, b, n, view, normal, input.world_position);
    // x: the edge glow's weight, y: < 0 where the surface has dissolved
    let dissolve = hgrp_liteffect_dissolve(uv0, uv1, input.world_position);

    let surface = HGRPDefaultLitSurface(
        layer.albedo * (1.0 - dissolve.x),
        mix(maps.metallic, p.metallic, clamp(p.base_texture_map_count - 1.0, 0.0, 1.0)),
        layer.roughness,
        layer.occlusion,
        normal,
    );
    let color = hgrp_default_lit(surface, view) + emissive + parallax +
        p.dissolve_emissive_color.rgb * dissolve.x;
    if (dissolve.y < 0.0) {
        discard;
    }
    return hgrp_debug_view(vec4<f32>(color, 1.0), uv0);
}
