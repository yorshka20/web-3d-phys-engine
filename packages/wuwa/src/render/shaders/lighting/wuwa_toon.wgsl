// Kuro's toon shading (MSM_ToonCommon / ToonHair / ToonFace) as one forward pass. In the game the
// base pass writes the GBuffer (base color, shadow color, the "LitFunc" lit term) and a global
// deferred pass, which the 3.6 shader dump does not hold, combines them with the character light.
// The base-pass terms below follow the dump's PS (M_Char_Com permutations); the combine follows
// the WWToon reading of the deferred pass, reduced to its toon core: base x lerp(shadow color,
// 1, lit) under the key light. Formulas and the guessed parameters: kb
// design/wuwa-assets/material-contract.md.

const WUWA_LUMA: vec3<f32> = vec3<f32>(0.3, 0.59, 0.11);

fn wuwa_smooth01(x: f32) -> f32 {
    return x * x * (3.0 - 2.0 * x);
}

fn wuwa_desaturate(color: vec3<f32>, amount: f32) -> vec3<f32> {
    return mix(color, vec3<f32>(dot(color, WUWA_LUMA)), amount);
}

// Skin: the vertex color band (R at or above 0.9 is skin) where UseSkinMask_DYN is on, else
// DefaultSkinFactor
fn wuwa_skin_factor(vertex_color: vec4<f32>) -> f32 {
    let banded = select(0.0, 1.0, vertex_color.r >= 0.9);
    return select(wuwa_material.default_skin_factor, banded, wuwa_material.use_skin_mask >= 0.5);
}

// Normal_Roughness_Metallic.xy is a tangent-space normal's xy, scaled by NormalStrength and
// added to the vertex normal (the dump's base pass does not rebuild z)
fn wuwa_shading_normal(n: vec3<f32>, t: vec3<f32>, b: vec3<f32>, uv: vec2<f32>) -> vec3<f32> {
    let n0 = normalize(n);
    if wuwa_material.use_normal_map < 0.5 {
        return n0;
    }
    let xy = (textureSample(normal_tex, normal_tex_sampler, uv).xy * 2.0 - vec2<f32>(1.0)) *
        wuwa_material.normal_strength;
    return normalize(t * xy.x + b * xy.y + n0);
}

// MaskTex: x specular mask, y shadow offset / occlusion, z shadow-color switch, w emission mask.
// With UseToonMask off the mask is neutral.
fn wuwa_toon_mask(uv: vec2<f32>) -> vec4<f32> {
    if wuwa_material.use_toon_mask < 0.5 {
        return vec4<f32>(0.0, 1.0, 1.0, 0.0);
    }
    return textureSample(mask_tex, mask_tex_sampler, uv);
}

// MainTex x BaseColorTint, tinted toward SkinColor on skin
fn wuwa_base_color(main: vec4<f32>, skin: f32) -> vec3<f32> {
    return main.rgb * wuwa_material.base_color_tint.rgb *
        mix(vec3<f32>(1.0), wuwa_material.skin_color.rgb, skin);
}

// The toon specular: where the mask exceeds 1 - n.v, a highlight of SpecStrength x n.v
fn wuwa_toon_specular(n: vec3<f32>, view_dir: vec3<f32>, mask_x: f32) -> f32 {
    let ndv = clamp(dot(n, view_dir), 0.0, 1.0);
    let shape = (ndv - 1.0 + min(max(1.0 - ndv, mask_x), 1.0)) / max(ndv, 1e-4);
    return ndv * wuwa_material.spec_strength * shape;
}

// The base pass's shading inputs: the biased half-Lambert term the ramp and the lit term read,
// and the occlusion the mask's y gives
struct WuwaToonTerms {
    half_lambert: f32,
    occlusion: f32,
}

fn wuwa_toon_terms(n: vec3<f32>, l: vec3<f32>, mask_y: f32) -> WuwaToonTerms {
    let process = wuwa_material.solid_shadow_process;
    let ramp = wuwa_smooth01(clamp((mask_y - process) / max(1.0 - process, 1e-4), 0.0, 1.0)) *
        wuwa_material.shadow_offset_adjust;
    let offset = select(
        pow(ramp, wuwa_material.shadow_offset_power) * wuwa_material.mask_shadow_offset_strength,
        0.0,
        ramp <= 2.98e-8,
    );
    var terms: WuwaToonTerms;
    terms.half_lambert = dot(n, l) * 0.5 + 0.5 + offset;
    terms.occlusion = min(mask_y, process) / max(process, 1e-4);
    return terms;
}

// The shadow color: SubsurfaceColor (SkinSubsurfaceColor on skin), pulled toward the ramp's
// texel by RampInt. The ramp's u is the half-Lambert term, held under SolidShadow_RampPosition
// where the texel is occluded; its v the material's row (RampPosition), 0.1 on skin.
fn wuwa_shadow_color(ramp_u: f32, skin: f32) -> vec3<f32> {
    let base = mix(
        wuwa_material.subsurface_color.rgb,
        wuwa_material.skin_subsurface_color.rgb,
        skin,
    );
    var color = base;
    if wuwa_material.use_ramp >= 0.5 {
        let v = mix(wuwa_material.ramp_position, 0.1, skin);
        let ramp = textureSample(ramp_tex, ramp_tex_sampler, vec2<f32>(clamp(ramp_u, 0.0, 1.0), v)).rgb;
        color = mix(base, ramp, wuwa_material.ramp_int);
    }
    return wuwa_desaturate(color, wuwa_material.desaturation);
}

fn wuwa_ramp_u(terms: WuwaToonTerms) -> f32 {
    let solid = min(max(terms.half_lambert, 0.0), wuwa_material.solid_shadow_ramp_position);
    return mix(solid, terms.half_lambert, terms.occlusion);
}

// The lit term: the GBuffer's LitFunc (0.5 + 0.5 x occlusion x smoothstep about ShadowProcess,
// darkened by SolidShadowStrength where occluded), as the deferred pass reads it back:
// smoothstep of (2 LitFunc - 1)
fn wuwa_lit_from_terms(terms: WuwaToonTerms) -> f32 {
    let lo = wuwa_material.shadow_process - wuwa_material.shadow_width;
    let hi = wuwa_material.shadow_process + wuwa_material.shadow_width;
    let edge = wuwa_smooth01(clamp((terms.half_lambert - lo) / max(hi - lo, 1e-4), 0.0, 1.0));
    let lit_func = (terms.occlusion * edge * 0.5 + 0.5) *
        (1.0 + (terms.occlusion - 1.0) * wuwa_material.solid_shadow_strength);
    return wuwa_lit_from_func(lit_func);
}

fn wuwa_lit_from_func(lit_func: f32) -> f32 {
    return wuwa_smooth01(clamp(lit_func * 2.0 - 1.0, 0.0, 1.0));
}

// The deferred combine's toon core under the key light, with the baked environment's
// irradiance standing in for the character's ambient light
fn wuwa_toon_combine(
    base: vec3<f32>,
    shadow_color: vec3<f32>,
    lit: f32,
    n: vec3<f32>,
) -> vec3<f32> {
    let light = scene_lighting.light_color.rgb;
    let ambient = env_irradiance(n) * WUWA_AMBIENT_SHARE;
    return base * (mix(shadow_color, vec3<f32>(1.0), lit) * light + ambient * shadow_color);
}

// The ambient light's share of the shading (a guess: the deferred pass's GI is not in the dump)
const WUWA_AMBIENT_SHARE: f32 = 0.25;

// The material's object frame in world space: the model matrix, composed with the posed frame of
// the head joint for the face (wuwa_material.object_frame_joint, -1 for the model's own). A
// palette entry maps bind-pose model space to posed model space, so the bind pose's axes (the
// character faces +Z, Y up) come out as the posed head's.
fn wuwa_object_to_world() -> mat3x3<f32> {
    let model = mat3x3<f32>(
        mvp.model_matrix[0].xyz,
        mvp.model_matrix[1].xyz,
        mvp.model_matrix[2].xyz,
    );
    let joint = i32(wuwa_material.object_frame_joint);
    if joint < 0 {
        return model;
    }
    let palette = joint_matrices[u32(joint)];
    return model * mat3x3<f32>(palette[0].xyz, palette[1].xyz, palette[2].xyz);
}

// The key light in the head's horizontal plane: x along the head's +X side, y its forward
fn wuwa_head_light(l: vec3<f32>) -> vec2<f32> {
    let frame = wuwa_object_to_world();
    let side = normalize(frame[0]);
    let up = normalize(frame[1]);
    let forward = normalize(frame[2]);
    let flat_l = l - up * dot(l, up);
    let len = length(flat_l);
    if len < 1e-4 {
        return vec2<f32>(0.0, 1.0);
    }
    return vec2<f32>(dot(side, flat_l), dot(forward, flat_l)) / len;
}

// Masked materials clip at OpacityMaskClipValue on MainTex's alpha
fn wuwa_alpha_clip(alpha: f32) {
    if wuwa_material.alpha_cutoff > 0.0 && alpha < wuwa_material.alpha_cutoff {
        discard;
    }
}
