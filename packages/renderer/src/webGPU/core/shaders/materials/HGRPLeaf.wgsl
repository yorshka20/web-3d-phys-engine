// HGRP/Foliage/Leaf — alpha-tested, two-sided leaves. The game writes them to the GBuffer
// (leaf.shader b667, _NORMAL_MAP; b662 without) under the "Two sided foliage" shading model,
// whose deferred lighting (lighting/deferredlighting b128) is evaluated here in the forward
// pass. Its keywords are static subsystems (material/hgrp/subsystems.ts).
//
//   albedo        lerp(sat(base.rgb × BaseColor × BrighterScale), BaseColor, TintCover)
//   packed map    normal rg (× NormalScale; on a back face × -1 with _TwoSidedNormal),
//                 roughness lerp(RoughnessMin, RoughnessMax, b), transmission
//                 _Transmission × sat(1 - a)
//   occlusion     lerp(1, COLOR.r, OcclusionStrength); it gates transmission and subsurface
//                 through smoothstep(start, start + range) and darkens the shadow term by
//                 _OcclusionShadow
//   shadow term   × sat(1 - pow(N·(-L) 0.5 + 0.5, FakePow) × FakeStrength)
//   direct        albedo × shadow × N·L of the vertex normal (_DiffuseUseVertexNormal), GGX
//                 (F0 from _Reflectance) shaped toward the light's back side, the transmission
//                 lobe through the leaf toward the viewer and the wrapped subsurface term
//   indirect      SH(N) diffuse and the split-sum specular, plus SH(-N) through the leaf
//                 scaled by transmission × N·V and _backfaceGiIntensity
//
// Left out: the vertex wind (_ANIMATE_VERTEX_LEAF, _FOLIAGE_WIND_INTERACTION) — it is driven
// only by the scene's wind motors and character-interaction globals, which this renderer has
// none of, so the leaves stand still; the cascade shadow; the key light's stylized extras
// (Default Lit's header). The converted mesh's COLOR_0 is no authored color (white): AO 1.

fn hgrp_leaf_smooth_gate(ao: f32, start: f32, range: f32) -> f32 {
    return smoothstep(start, start + range, ao);
}

@fragment
fn fs_main(input: HGRPLitEffectVaryings, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
    let p = hgrp_leaf;
    let uv = input.texcoord0.xy;
    let base = textureSample(base_color_map, base_color_map_sampler, uv);
    let packed = hgrp_leaf_normal_map(uv);
    if (p.alpha_test > 0.0 && base.a - p.alpha_clip_threshold < 0.0) {
        discard;
    }

    // The interpolated frame is used as is, not renormalized, as the game's fragment reads it
    let t = input.world_tangent.xyz;
    let vertex_n = input.world_normal;
    let b = cross(vertex_n, t) * select(-1.0, 1.0, input.world_tangent.w > 0.0);
    let face = select(select(1.0, -1.0, p.two_sided_normal > 0.0), 1.0, front_facing);
    let xy = (packed.rg * 2.0 - vec2<f32>(1.0)) * (p.normal_scale * face);
    let z = sqrt(max(1.0 - dot(packed.rg * 2.0 - vec2<f32>(1.0), packed.rg * 2.0 - vec2<f32>(1.0)), 0.0));
    let n = normalize(xy.x * t + xy.y * b + vertex_n * z);

    let albedo = mix(
        clamp(base.rgb * p.base_color.rgb * p.brighter_scale, vec3<f32>(0.0), vec3<f32>(1.0)),
        p.base_color.rgb,
        vec3<f32>(p.base_tint_cover),
    );
    let roughness = mix(p.roughness_min, p.roughness_max, packed.b);
    let ao = mix(1.0, input.color.r, p.occlusion_strength);
    let transmission = p.transmission * clamp(1.0 - packed.a, 0.0, 1.0) *
        hgrp_leaf_smooth_gate(ao, p.ao_transmission_start, p.ao_transmission_range);
    let subsurface = p.subsurface * hgrp_leaf_smooth_gate(ao, p.ao_subsurface_start, p.ao_subsurface_range);
    let f0 = vec3<f32>(0.08 * (round(p.reflectance * 7.0) * 0.10714 + 0.5));

    let l = hgrp_light_dir();
    let view = normalize(mvp.camera_pos - input.world_position);
    let fake_shadow = clamp(
        1.0 - pow(dot(n, -l) * 0.5 + 0.5, p.fake_shadow_pow) * p.fake_shadow_strength,
        0.0,
        1.0,
    );
    let shadow = mix(1.0, ao, p.occlusion_shadow) * fake_shadow;
    let diffuse_n = normalize(mix(n, vertex_n, p.diffuse_vertex_normal));
    let diffuse_ndotl = clamp(dot(diffuse_n, l), 0.0, 1.0);

    let h = normalize(l + view);
    let ndotl_signed = dot(n, l);
    let ndotl = clamp(ndotl_signed, 0.0, 1.0);
    let ndotv = clamp(dot(n, view), 1e-4, 1.0);
    let ndoth = clamp(dot(n, h), 0.0, 1.0);
    let vdoth = clamp(dot(view, h), 0.0, 1.0);
    let vdotl = dot(view, l);
    let fresnel = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vdoth, 5.0);
    let lobe = mix(
        clamp(ndotv + 0.2, 0.0, 1.0) * clamp(clamp(vdotl, 0.0, 1.0) + 0.5, 0.0, 1.0),
        1.0,
        clamp(vdotl + 1.0, 0.0, 1.0),
    );
    let specular = min(fresnel * hgrp_ggx_d_vis(ndotl, ndotv, ndoth, roughness), vec3<f32>(2048.0)) *
        (lobe * shadow);

    let albedo_norm = albedo / max(0.01, max(albedo.r, max(albedo.g, albedo.b)));
    // The transmission lobe peaks where the viewer looks through the leaf toward the light
    let x = clamp(-vdotl, 0.0, 1.0);
    let scatter = (x * 0.36 - x) * x + 1.0;
    let through = albedo_norm * (transmission * clamp(0.5 - ndotl_signed, 0.0, 1.0) * (0.36 / (scatter * scatter)));
    let wrapped = albedo * (clamp(ndotl_signed + subsurface, 0.0, 1.0) - ndotl);
    let direct = scene_lighting.light_color.rgb * (
        albedo * (shadow * diffuse_ndotl) +
        clamp(specular, vec3<f32>(0.0), vec3<f32>(1000.0)) * ndotl +
        (through + wrapped) * shadow
    );

    let ab = hgrp_env_brdf(ndotv, roughness);
    let indirect = (
        hgrp_env_irradiance(n) * albedo +
        hgrp_env_cube(reflect(-view, n), roughness) * (f0 * ab.x + vec3<f32>(ab.y)) +
        hgrp_env_irradiance(-n) * albedo_norm * ((transmission * ndotv + p.backface_gi) / PI)
    ) * ao;
    return hgrp_debug_view(vec4<f32>(direct + indirect, 1.0), uv);
}
