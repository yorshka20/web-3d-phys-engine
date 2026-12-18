// M_CharV2_Com's MSM_ToonCommon base pass (the 3.6 dump's MI_R2T1TaidaonvMd10011Up02, PS_V2):
// cloth and body whose shading reads a region table. RegionIDTex gives each texel a region
// (0..4, a second one in the high nibble that TypeMask.w blends in); metal, roughness, the
// specular's strength and shape, the shadow width, the ramp row and weight come from the region,
// and region ranges pick the skin and the texels the Fresnel overlay, the anisotropic lobe and
// the matcap's alpha apply to. Formulas: wuwa kb design/render-pipeline/base-pass.md §3.5, the
// sparkle, hue shift, second pattern and Fresnel rim layers not ported.

// A region's value of one quantity: regions 0..3 in `table`, region 4 in `fifth`, none above
fn wuwa_region_value(table: vec4<f32>, fifth: f32, region: u32) -> f32 {
    let low = table[min(region, 3u)];
    return select(select(low, fifth, region == 4u), 0.0, region > 4u);
}

// Whether a region lies in the table's [lo, hi]
fn wuwa_in_regions(region: f32, range: vec2<f32>) -> f32 {
    return select(0.0, 1.0, region + 0.5 >= range.x && range.y >= region - 0.5);
}

// The two Fresnel layers: each eases from its color at grazing views to neutral 0.5 (the second
// toward the first), overlaid on the base color where the region takes it
fn wuwa_v2_fresnel(ndv: f32) -> vec3<f32> {
    let range = wuwa_material.fresnel_range;
    let shape = wuwa_material.fresnel_shape;
    let color0 = wuwa_material.fresnel_color0.rgb;
    let color1 = wuwa_material.fresnel_color1.rgb;
    let x0 = clamp((ndv - range.x) / max(range.x * range.y, 1e-4), 0.0, 1.0);
    let layer0 = select(color0 + pow(x0, shape.x) * (vec3<f32>(0.5) - color0), color0, x0 <= 2.98e-8);
    let x1 = clamp((ndv - range.z) / max(range.z * range.w, 1e-4), 0.0, 1.0);
    let layer1 = select(color1 + pow(x1, shape.y) * (layer0 - color1), color1, x1 <= 2.98e-8);
    return vec3<f32>(0.5) + shape.w * (mix(layer0, layer1, shape.z) - vec3<f32>(0.5));
}

fn wuwa_overlay(base: vec3<f32>, blend: vec3<f32>) -> vec3<f32> {
    return select(
        2.0 * base * blend,
        vec3<f32>(1.0) - 2.0 * (vec3<f32>(1.0) - base) * (vec3<f32>(1.0) - blend),
        blend >= vec3<f32>(0.5),
    );
}

@fragment
fn fs_main(input: GLTFVertexOutput, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
    let main = textureSample(main_tex, main_tex_sampler, input.uv0);
    wuwa_alpha_clip(wuwa_opacity(input, main.a, front_facing));
    let nrm = textureSample(normal_tex, normal_tex_sampler, input.uv0);
    let type_mask = textureSample(type_mask_tex, type_mask_tex_sampler, input.uv0);
    let id = u32(textureSampleLevel(region_tex, region_tex_sampler, input.uv0, 0.0).x * 255.5);
    let primary = id & 15u;
    let secondary = id >> 4u;
    let has_secondary = secondary > 0u;
    let region = select(primary, secondary, has_secondary && type_mask.w >= 0.5);
    let region_f = f32(region);
    let blend = select(0.0, type_mask.w, has_secondary);

    // The normal map's z is rebuilt and NormalStrength scales the bend from the vertex normal
    let vertex_n = normalize(input.world_normal);
    var n = vertex_n;
    if wuwa_material.use_normal_map >= 0.5 {
        let xy = nrm.xy * 2.0 - vec2<f32>(1.0);
        let strength = wuwa_material.normal_strength;
        let z = 1.0 + strength * (sqrt(clamp(1.0 - dot(xy, xy), 0.007843, 0.992157)) - 1.0);
        n = normalize(
            input.world_tangent * (xy.x * strength) + input.world_bitangent * (xy.y * strength) +
                vertex_n * z,
        );
    }
    let v = normalize(mvp.camera_pos - input.world_position);
    let l = key_light_dir();
    let ndv = dot(n, v);
    let ranges = wuwa_material.region_skin_fresnel;
    let skin = wuwa_in_regions(region_f, ranges.xy);

    let tinted = main.rgb * wuwa_material.base_color_tint.rgb;
    let albedo = tinted * mix(vec3<f32>(1.0), wuwa_material.skin_color.rgb, skin);
    let fresnel_region = wuwa_in_regions(region_f, ranges.zw);
    let color = mix(albedo, wuwa_overlay(albedo, wuwa_v2_fresnel(ndv)), fresnel_region);

    // Metal and roughness: the region's (blended toward the second region's), added to
    // TypeMask.y and the normal map's w unless the table alone is asked for
    let a4 = wuwa_material.region4_a;
    let b4 = wuwa_material.region4_b;
    let flags = wuwa_material.v2_flags;
    let metal_table = mix(
        wuwa_region_value(wuwa_material.region_metallic, a4.x, primary),
        wuwa_region_value(wuwa_material.region_metallic, a4.x, secondary),
        blend,
    );
    let metal = mix(metal_table + type_mask.y, metal_table, flags.x) *
        wuwa_material.metallic_intensity;
    let rough_table = mix(
        wuwa_region_value(wuwa_material.region_roughness, a4.y, primary),
        wuwa_region_value(wuwa_material.region_roughness, a4.y, secondary),
        blend,
    );
    let rough_raw = mix(nrm.w + rough_table, rough_table, flags.y) *
        wuwa_material.roughness_intensity;
    let rough = clamp(rough_raw, 0.0, 0.9);
    let rough_n = rough / 0.9;

    // The lit term: MainTex.a's shadow band opens above 1 - SolidShadowWidth; the terminator
    // moves with the view as M_Char_Com's does, by a fixed offset instead of Front / Back
    let threshold = max(wuwa_material.decode_shadow_threshold, 1e-4);
    let shadow_mask = min(max(main.a, 0.0), threshold) / threshold;
    let process = max(wuwa_material.solid_shadow_process, 1e-4);
    let band = max(wuwa_material.solid_shadow_width, 1e-4);
    let solid = clamp((min(shadow_mask, process) / process - (1.0 - band)) / band, 0.0, 1.0);
    let facing = dot(l, v) * (1.0 - abs(v.y)) + 1.0;
    let terminator = select(
        wuwa_material.shadow_process,
        (facing * 0.25 - 0.1) * (1.0 - clamp(ndv, 0.0, 1.0)) + wuwa_material.shadow_process,
        wuwa_material.use_view_shadow_offset >= 0.5,
    );
    let width = mix(
        wuwa_material.shadow_width,
        wuwa_material.shadow_width *
            wuwa_region_value(wuwa_material.region_shadow_width, a4.z, region),
        flags.z,
    );
    let half_lambert = dot(n, l) * 0.5 + 0.5;
    let edge = wuwa_smooth01(
        clamp((half_lambert - terminator + width) / max(2.0 * width, 1e-4), 0.0, 1.0),
    );
    let lit = solid * edge;

    // The toon specular: Blinn, or on the anisotropic regions a tangent-stretched lobe, cut into
    // a band by the region's Spec_Width and Spec_Smooth; in the shade the light's horizontal part
    // turns over. A non-metal shows it everywhere, a metal only where lit.
    let metal_gate = clamp(10.0 - 10.0 * metal, 0.0, 1.0);
    let spec_gate = metal_gate + clamp(lit, 0.0, 1.0) * (1.0 - metal_gate);
    let metalness = clamp(metal / 0.9, 0.0, 1.0);
    let gloss = select(1000.0 - 999.0 * pow(rough_n, 0.1), 1000.0, rough <= 2.68e-8);
    let turn = 2.0 * lit - 1.0;
    let h = normalize(v + vec3<f32>(l.x * turn, l.y, l.z * turn));
    let ndh = clamp(dot(n, h), 0.0, 1.0);
    let blinn = pow(ndh, gloss);
    let aniso_params = wuwa_material.v2_aniso;
    let tangent = normalize(input.world_tangent);
    let across = cross(tangent, n);
    let along = mix(tangent, cross(n, across), aniso_params.z);
    let stretch = gloss *
        (pow(dot(across, h), 2.0) * aniso_params.y + pow(dot(along, h), 2.0) * aniso_params.x) /
        max(1.0 - ndh * ndh, 1e-4);
    let aniso = pow(ndh, stretch) * sqrt((aniso_params.x + 1.0) * (aniso_params.y + 1.0));
    let other_ranges = wuwa_material.region_aniso_matcap;
    let lobe = mix(blinn, 0.5 * aniso, wuwa_in_regions(region_f, other_ranges.xy));
    let spec_width = wuwa_region_value(wuwa_material.region_spec_width, b4.x, region);
    let spec_smooth = wuwa_region_value(wuwa_material.region_spec_smooth, b4.y, region);
    let lo = max((1.0 - spec_width) * (1.0 - spec_smooth), 0.0);
    let hi = min((1.0 - spec_width) * (1.0 + spec_smooth), 1.0);
    let shaped = clamp((lobe * turn * turn * turn * turn - lo) / max(hi - lo, 1e-4), 0.0, 1.0);
    let spec_int = wuwa_region_value(wuwa_material.region_spec_int, a4.w, region);
    let spec = spec_gate * (spec_int * 6.7 * (1.0 - rough_n) + 0.01 * rough_n) *
        wuwa_smooth01(shaped);

    // The matcap: rgb, its mip by roughness (UE's reflection capture mip), alpha on the regions
    // ExtraMatcap names; metals take MetalMatCapInt lit and MetalMatCapBack in the shade
    let matcap_params = wuwa_material.v2_matcap;
    let matcap_n = mix(vertex_n, n, flags.w);
    let lod = (matcap_params.y - 1.0) - (1.0 - 1.2 * log2(max(rough_n, 0.001)));
    let mc = textureSampleLevel(
        matcap_tex,
        matcap_tex_sampler,
        wuwa_matcap_uv(matcap_n, input.world_position),
        max(lod, 0.0),
    );
    let matcap_rgb = mix(mc.rgb, vec3<f32>(mc.a), wuwa_in_regions(region_f, other_ranges.zw));
    let back = mix(matcap_params.x, wuwa_material.metal_matcap_back, metalness);
    let front = mix(matcap_params.x, wuwa_material.metal_matcap_int, metalness);
    let shade = 1.0 - lit;
    let matcap_int = lit * (front - back * shade) + back * shade;
    let matcap = matcap_int * matcap_rgb * wuwa_material.matcap_color.rgb;

    // UE's mobile EnvBRDF at the real N.V, pulled toward N.V = 1 by EdgeEnvBRDFIntensity outside
    // the Fresnel regions
    let f0 = mix(vec3<f32>(0.08 * (0.5 + 0.5 * metalness)), color, metalness);
    let nov = 1.0 - aniso_params.w * (1.0 - fresnel_region) * (1.0 - ndv);
    let smooth_n = 1.0 - rough_n;
    let a004 = min(exp2(-9.28 * nov), smooth_n * smooth_n) * smooth_n + (0.0425 - 0.0305556 * rough);
    let env_brdf = f0 * (1.04 - 0.6355556 * rough - 1.04 * a004) +
        vec3<f32>(clamp(50.0 * f0.g, 0.0, 1.0) * (1.04 * a004 + 0.0244444 * rough - 0.04));
    let k = wuwa_material.pbr_rate;
    let spec_color = spec * (vec3<f32>(1.0) + metalness * (f0 * matcap - vec3<f32>(1.0))) * f0 * k *
        wuwa_material.pbr_specular_color.rgb;
    let indirect = env_brdf * k * wuwa_material.pbr_indirect_color.rgb * matcap + spec_color;
    // Full below roughness 0.9, gone at 1; skin takes none
    let pbr_weight = select(
        0.0,
        (1.0 + 10.0 * (0.9 - clamp(rough_raw, 0.9, 1.0))) * (1.0 - skin),
        wuwa_material.use_pbr >= 0.5,
    );
    let shaded = mix(color, indirect + color - k * color * metalness, pbr_weight);

    // The emission mask is MainTex.a above DecodeSpecThreshold; a specular above one glows
    let spec_threshold = wuwa_material.decode_spec_threshold;
    let emission_mask = (clamp(main.a, spec_threshold, 1.0) - spec_threshold) /
        max(1.0 - spec_threshold, 1e-4);
    let emission = wuwa_material.emission_color.rgb * emission_mask * color +
        max(spec_color * (1.0 - skin) - vec3<f32>(1.0), vec3<f32>(0.0));

    // The ramp: the row and weight are the region's. The dump weighs skin by a preshader slot
    // (f_1568) whose expression the shader map does not carry; read as the region's RampInt, skin
    // turns the ramp's saturated first row pink against the face, whose base pass reads no ramp,
    // where the game keeps it white. Skin takes no ramp: lit it is its base color, in the shade
    // SkinSubsurfaceColor.
    let ramp_lambert = clamp(half_lambert - terminator + 0.5, 0.0, 1.0);
    let ramp_hold = min(ramp_lambert, wuwa_material.solid_shadow_ramp_position);
    let row = select(
        wuwa_region_value(wuwa_material.region_ramp_id, b4.z, region) * 0.2 + 0.1,
        0.0,
        region > 4u,
    );
    let ramp = textureSample(
        ramp_tex,
        ramp_tex_sampler,
        vec2<f32>(mix(ramp_hold, ramp_lambert, solid), row),
    ).rgb;
    let ramp_int = select(
        0.0,
        wuwa_region_value(wuwa_material.region_ramp_int, b4.w, region) * (1.0 - skin),
        wuwa_material.use_ramp >= 0.5,
    );
    let bright = shaded * wuwa_material.shadow_color_bright;
    let lit_color = 2.0 * bright + ramp_int * (ramp - bright);
    let lit_albedo = wuwa_desaturate(
        clamp(mix(bright, 0.5 * lit_color, skin), vec3<f32>(0.0), vec3<f32>(1.0)),
        wuwa_material.desaturation,
    );
    let subsurface = mix(
        wuwa_material.subsurface_color.rgb,
        wuwa_material.skin_subsurface_color.rgb,
        skin,
    );
    let shadow_color = wuwa_desaturate(mix(subsurface, ramp, ramp_int), wuwa_material.desaturation);

    // LitFunc: the occluded band is replaced by a backlight term, the light and the view facing
    // each other across the horizontal plane
    let flat_l = vec2<f32>(l.x, l.z);
    let flat_v = vec2<f32>(v.x, v.z);
    let against = (clamp(
        dot(flat_l / max(length(flat_l), 1e-4), flat_v / max(length(flat_v), 1e-4)),
        -1.0,
        -0.25,
    ) + 1.0) * 1.3333334;
    let occluded = against * against * (1.0 - solid) + solid;
    let lit_func = (1.0 + (occluded - 1.0) * wuwa_material.solid_shadow_strength) *
        (lit * 0.5 + 0.5);

    let self_shadow = sample_character_shadow(input.world_position, n, input.position.xy);
    let lit_final = wuwa_lit_from_func(lit_func) * self_shadow;
    let rim = wuwa_toon_rim(input.position, input.world_position, n, lit_albedo, self_shadow);
    return vec4<f32>(
        wuwa_toon_combine_occluded(lit_albedo, shadow_color, lit_final, wuwa_ambient_from_func(lit_func)) +
            emission + rim,
        1.0,
    );
}
