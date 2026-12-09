// The deferred "Default Lit" model of a standard PBR GBuffer pipeline, evaluated in the
// forward pass for the effect shaders whose only color pass writes the GBuffer (VFXDitherAlpha,
// LitEffect — both stamp stencil shading model 0): metallic GGX with a fixed 0.04 dielectric F0
// (the materials' _Specular never reaches the GBuffer), height-correlated Smith visibility,
// Schlick Fresnel, Lambert diffuse — neither lobe divided by π, which the light intensity
// carries. The GBuffer occlusion darkens only the indirect terms.
//
// The key light is shadowed by the scene shadow map (lighting/scene_shadow.wgsl). Left out, as
// no exported data carries them: the key light's stylized extras (_DirectionalLightCustomData2:
// a specular scale and a direction bent toward a disk), the shadow's ramp tint, the
// screen-space AO, fog, and the local lights. The multiple-scattering LUT is stood in for by
// the split-sum fit's own energy compensation, on the indirect lobe only.

struct DefaultLitSurface {
    albedo: vec3<f32>,
    metallic: f32,
    // perceptual; alpha = roughness^2
    roughness: f32,
    occlusion: f32,
    normal: vec3<f32>,
}

// The GGX lobe without its Fresnel: D × height-correlated Smith visibility, the form both
// Default Lit and VFXWater's forward model evaluate (perceptual roughness; alpha = roughness²).
fn ggx_d_vis(ndotl: f32, ndotv: f32, ndoth: f32, roughness: f32) -> f32 {
    let alpha = roughness * roughness;
    let a2 = alpha * alpha;
    let denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
    let d = a2 / max(denom * denom, 1e-8);
    let vis = 0.5 /
        max(ndotl * sqrt(ndotv * ndotv * (1.0 - a2) + a2) + ndotv * sqrt(ndotl * ndotl * (1.0 - a2) + a2), 1e-5);
    return d * vis;
}

fn default_lit(s: DefaultLitSurface, view: vec3<f32>, world_position: vec3<f32>) -> vec3<f32> {
    let diffuse = s.albedo * (1.0 - s.metallic);
    let f0 = mix(vec3<f32>(0.04), s.albedo, s.metallic);
    let l = key_light_dir();
    let h = normalize(l + view);
    let ndotl = clamp(dot(s.normal, l), 0.0, 1.0);
    let ndotv = clamp(dot(s.normal, view), 1e-4, 1.0);
    let ndoth = clamp(dot(s.normal, h), 0.0, 1.0);
    let vdoth = clamp(dot(view, h), 0.0, 1.0);

    let fresnel = f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vdoth, 5.0);
    let specular = min(fresnel * ggx_d_vis(ndotl, ndotv, ndoth, s.roughness), vec3<f32>(1000.0));
    let direct = (diffuse + specular) *
        (ndotl * sample_scene_shadow(world_position, s.normal) * scene_lighting.light_color.rgb);

    let ab = env_brdf(ndotv, s.roughness);
    let e = ab.x + ab.y;
    let reflected = env_cube(reflect(-view, s.normal), s.roughness) *
        ((f0 * ab.x + vec3<f32>(ab.y)) * (vec3<f32>(1.0) + f0 * ((1.0 - e) / e)));
    let indirect = (env_irradiance(s.normal) * diffuse + reflected) * s.occlusion;
    return direct + indirect;
}
