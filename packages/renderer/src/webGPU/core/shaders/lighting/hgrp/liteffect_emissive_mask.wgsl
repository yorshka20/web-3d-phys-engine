// LitEffect emissive mask (_EMISSIVE_MASK, dump variants b226 / b238; material/hgrp/subsystems.ts
// litEmissiveMask): _EmissiveColor × _EnableEmissiveMap, weighted by the surface-map channel
// _EmissiveMaskChannel names, remapped by sat(m / 0.9 − 1/18); × the albedo unless
// _AlbedoAffectEmissive, ÷ exposure when ignoring it. No _EmissiveRemap on this path.
fn hgrp_liteffect_emissive_mask(maps: HGRPLitEffectMaps, albedo: vec3<f32>) -> vec3<f32> {
    let p = hgrp_liteffect;
    let ch = p.emissive_mask_channel;
    let on = clamp(ch, 0.0, 1.0);
    let channel = mix(
        mix(maps.mask_channels.x, maps.mask_channels.y, clamp(ch - 1.0, 0.0, 1.0)),
        maps.mask_channels.z,
        clamp(ch - 2.0, 0.0, 1.0),
    );
    let weight = clamp(mix(1.0, channel, on) * 1.1111112 - 0.05555556, 0.0, 1.0);
    let emission = p.emissive_color.rgb * weight * p.enable_emissive_map * on;
    return emission * mix(albedo, vec3<f32>(1.0), vec3<f32>(p.albedo_affect_emissive)) *
        hgrp_vfx_exposure_scale(p.ignore_post_exposure);
}
