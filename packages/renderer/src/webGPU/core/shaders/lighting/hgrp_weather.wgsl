// The character weather shading (task 15, formulas of the 1.7.2 CharacterNPR fragment b544
// L425-441 and L609-823): a character the rain reaches, or that is soaked, gets beaded drops,
// streaks down its vertical faces and a darker, glossier surface. How wet the draw is arrives
// per draw in the MVP block (RenderData.environmentEffect); the drop and streak textures and
// their tiling are frame globals (renderer/sceneWeather.ts). The patterns are projected
// triplanar from the bind-pose vertex, so they stay on the cloth as it moves.
//
// Not a static subsystem: whether a draw is wet changes at runtime, so the shading gates on
// the draw's intensities (the game's [branch]) instead of a permutation.

// The game's `_Time.x`
fn hgrp_weather_time() -> f32 {
    return time_data.time / 20.0;
}

struct HGRPWeather {
    rain: f32,
    // Soaked below the waterline, by how far below
    waterline: f32,
    // max(soaked all over, waterline)
    wetness: f32,
}

fn hgrp_weather(world_y: f32) -> HGRPWeather {
    let e = mvp.environment_effect;
    // The soak's edge is authored in metres: the height difference converts from world units
    // (core/hgrp_transform.wgsl)
    let below = (mvp.environment_waterline.x - world_y) / hgrp_model_scale();
    let waterline = smoothstep(-0.2, 0.15, below) * e.y;
    return HGRPWeather(e.x, waterline, max(e.z, waterline));
}

// The [branch] every wet path sits behind; _DisableRainEffectOnMaterial lowers it per material
fn hgrp_weather_wets(w: HGRPWeather) -> bool {
    return clamp(w.rain + w.wetness, 0.0, 1.0) - hgrp_material.disable_rain_effect > 0.01;
}

// The same gate with the waterline at its fullest: true for any fragment of the draw that
// hgrp_weather_wets may pass. It reads only uniforms, so the texture reads behind it stay in
// uniform control flow; the exact gate, which varies with the height, picks the result.
fn hgrp_weather_may_wet() -> bool {
    let e = mvp.environment_effect;
    return clamp(e.x + max(e.z, e.y), 0.0, 1.0) - hgrp_material.disable_rain_effect > 0.01;
}

fn hgrp_rain_hash(cell: vec2<f32>) -> vec2<f32> {
    var f = fract(cell * vec2<f32>(123.34, 456.21));
    f = f + dot(f, f + 34.345);
    return fract(vec2<f32>(f.x * f.y, f.x + f.y));
}

// One plane of the procedural drops: a drop per grid cell, egg-shaped (flatter above its
// center), sliding through its life on `phase` (the cell's clock offset added). A drop shows
// only in cells whose rank clears `threshold` (1 - gloss), so a glossier surface beads more.
// xy: its normal tilt, z: its coverage, w: radius x coverage (whether any drop is present);
// all weighted by the plane's triplanar weight.
fn hgrp_rain_drop(
    uv: vec2<f32>,
    clock: f32,
    raining: bool,
    threshold: f32,
    weight: f32,
) -> vec4<f32> {
    let cell = floor(uv);
    let h1 = hgrp_rain_hash(cell);
    let h2 = hgrp_rain_hash(cell + vec2<f32>(114.514));
    let radius = 0.25 * mix(0.6, 1.0, h1.x);
    let p = (uv - cell) + (h2 * 2.0 - 1.0) * 0.25 - 0.5;
    let q = vec2<f32>(p.x * 1.25, p.y * select(0.75, 1.25, p.y < 0.0));
    let t = clock + h1.x;
    // Raining: the drops run through their lives in a loop. Only wet: each holds its moment
    let phase = select(mix(0.22, 0.85, clamp(t, 0.0, 1.0)), fract(t), raining);
    let visible = smoothstep(0.2, 0.22, phase) * smoothstep(0.85, 0.55, phase) *
        step(0.001, smoothstep(radius, 0.0, length(q))) * step(threshold, h1.y - 0.1);
    let coverage = visible * weight;
    return vec4<f32>(
        clamp(q / radius, vec2<f32>(-1.0), vec2<f32>(1.0)) * mix(0.25, 0.5, h2.x) * coverage,
        coverage,
        radius * coverage,
    );
}

// One scale of the drops over the three planes: xy summed tilt, z the strongest coverage,
// w the strongest radius x coverage
fn hgrp_rain_drops(
    p: vec3<f32>,
    weights: vec3<f32>,
    clock: f32,
    raining: bool,
    threshold: f32,
) -> vec4<f32> {
    let a = hgrp_rain_drop(p.xz, clock, raining, threshold, weights.y);
    let b = hgrp_rain_drop(p.xy, clock, raining, threshold, weights.z);
    let c = hgrp_rain_drop(p.zy, clock, raining, threshold, weights.x);
    return vec4<f32>(a.xy + b.xy + c.xy, max(c.z, max(a.z, b.z)), max(a.w, max(b.w, c.w)));
}

// The triplanar weights of the game: (|n| - 0.2)^3, floored and normalized
fn hgrp_rain_triplanar(n: vec3<f32>) -> vec3<f32> {
    let a = abs(n) - vec3<f32>(0.2);
    let w = max(a * a * a, vec3<f32>(6.103515625e-05));
    return w / dot(w, vec3<f32>(1.0));
}

fn hgrp_rain_sample(uv: vec2<f32>, layer: i32) -> vec4<f32> {
    return textureSample(character_rain_textures, character_rain_sampler, uv, layer);
}

// A wet cloth surface: the shading normal, the roughness the direct lighting and the
// environment reflection read, and what becomes of the albedo and the shadow color —
// `albedo' = mix(albedo, albedo x (1 + 0.5 smoothstep(0.7, 0.3, luma)), metal_brighten) x
// darken`, `shadow' = shadow x darken` (hgrp_wet_albedo).
struct HGRPWetCloth {
    normal: vec3<f32>,
    roughness: f32,
    ibl_roughness: f32,
    darken: f32,
    metal_brighten: f32,
}

fn hgrp_weather_cloth(
    // The shading normal (normal-mapped, faced) and the world height
    n: vec3<f32>,
    world_y: f32,
    rest_position: vec3<f32>,
    rest_normal: vec3<f32>,
    // The base color (map x _BaseColor), metallic and roughness the lighting would use
    albedo: vec3<f32>,
    metallic: f32,
    roughness: f32,
) -> HGRPWetCloth {
    let dry = HGRPWetCloth(n, roughness, roughness, 1.0, 0.0);
    if !hgrp_weather_may_wet() {
        return dry;
    }
    let weather = hgrp_weather(world_y);
    let rain = weather.rain;
    let wetness = weather.wetness;
    let dielectric = 1.0 - metallic;
    // Dark fabric soaks: the porosity of the surface's dielectric albedo
    let porous = smoothstep(0.35, 0.1, hgrp_luma(albedo * dielectric));
    let tiling = scene_lighting.frame_params.y;
    let p = rest_position * tiling;
    let weights = hgrp_rain_triplanar(rest_normal);

    let drop_tex = hgrp_rain_sample(p.xz, 0) * weights.y + hgrp_rain_sample(p.xy, 0) * weights.z +
        hgrp_rain_sample(p.zy, 0) * weights.x;
    // How far the water has spread into the cloth, from above (rain, more on upward faces) and
    // from the waterline, broken up by the drop map's threshold
    let spread = max(
        smoothstep(0.8 - drop_tex.w, 1.1 - drop_tex.w, clamp(rain * dielectric + n.y * 0.2, 0.0, 1.0)),
        smoothstep(0.45 - drop_tex.w, 1.1 - drop_tex.w, clamp(weather.waterline * dielectric, 0.0, 1.0)),
    );
    let metal = smoothstep(0.5, 0.75, metallic);
    let smooth_porous = smoothstep(0.8, 0.6, roughness) * porous;
    let gloss = clamp(smooth_porous + metal, 0.0, 1.0) * max(rain, wetness);

    // Wet without rain: the drops stand still, fewer of them as the soak dries
    let raining = !(rain <= 0.01 && wetness > 0.01);
    let speeds = select(vec2<f32>(1.0 - wetness), vec2<f32>(3.0, 4.3456), raining);
    let t = select(1.0, hgrp_weather_time(), raining);
    let threshold = 1.0 - gloss;
    let a = abs(rest_normal) - vec3<f32>(0.2);
    let a1 = max(a, vec3<f32>(0.0));
    let a2 = a1 * a1;
    let a4 = a2 * a2;
    let drop_weights_raw = a4 * a4 * a2;
    let drop_weights = drop_weights_raw / max(dot(drop_weights_raw, vec3<f32>(1.0)), 6.103515625e-05);
    let big = hgrp_rain_drops(p * 20.0, drop_weights, t * speeds.x, raining, threshold);
    let small = hgrp_rain_drops(p * 34.3456, drop_weights, t * speeds.y, raining, threshold);
    // The small drops fill in only where no big drop sits
    let small_gate = step(big.w, 0.01);
    var tilt = drop_tex.xy * 2.0 - 1.0 + big.xy + small.xy * small_gate;

    // Streaks run down the vertical faces only: weights from the horizontal part of the normal
    let flow = vec2<f32>(0.0, hgrp_weather_time() * tiling * 0.75);
    let side = vec3<f32>(rest_normal.x, 0.0, rest_normal.z);
    let side_weights = hgrp_rain_triplanar(side * inverseSqrt(max(1.1754944e-38, dot(side, side))));
    let streak = hgrp_rain_sample(p.xy, 1) * side_weights.z + hgrp_rain_sample(p.zy, 1) * side_weights.x;
    let streak_flow = hgrp_rain_sample(p.xy + flow, 1).w * side_weights.z +
        hgrp_rain_sample(p.zy + flow, 1).w * side_weights.x;
    tilt = tilt + (streak.xy * 2.0 - 1.0) * streak_flow * gloss;

    let mask = max(
        max(max(big.z * step(0.01, big.z), small.z * small_gate), step(1.01 - gloss, drop_tex.z)),
        smoothstep(1.0 - streak.z, 1.1 - streak.z, gloss) * gloss,
    );
    let tangent_z = max(1e-16, sqrt(1.0 - clamp(dot(tilt, tilt), 0.0, 1.0)));
    let tangent_n = normalize(vec3<f32>(tilt, tangent_z));
    // The perturbation's frame: around the shading normal, its tangent horizontal
    let across = cross(n, vec3<f32>(0.0, 1.0, 0.0));
    let t_axis = select(vec3<f32>(1.0, 0.0, 0.0), normalize(across), dot(across, across) > 6.103515625e-05);
    let wet_n = normalize(t_axis * tangent_n.x + cross(t_axis, n) * tangent_n.y + n * tangent_n.z);

    let sharp = min(roughness, 0.05);
    let beaded = mix(roughness, sharp, mask);
    let wet_roughness = max(beaded - 0.2 * porous * spread, min(0.2, beaded));
    if !hgrp_weather_wets(weather) {
        return dry;
    }
    return HGRPWetCloth(
        normalize(mix(n, wet_n, mask)),
        wet_roughness,
        // The reflection lookup takes the drops' sharpness on top (b544 L930)
        mix(wet_roughness, sharp, mask),
        mix(1.0, 0.5, spread * (1.0 - porous) * (1.0 - smooth_porous)),
        mask * metal,
    );
}

fn hgrp_wet_albedo(albedo: vec3<f32>, wet: HGRPWetCloth) -> vec3<f32> {
    let brightened = albedo * (smoothstep(0.7, 0.3, hgrp_luma(albedo)) * 0.5 + 1.0);
    return mix(albedo, brightened, wet.metal_brighten) * wet.darken;
}

// One plane of the beads skin and hair carry (CharacterNPR_Skin b122 L620-915, Hair b162
// L635-931): the cloth's drop, scaled by `size` and turned so it hangs along `gravity`, the
// downhill direction in the plane. `extent`: (radius x coverage, how far inside its radius the
// fragment is), both weighted.
struct HGRPBead {
    tilt: vec2<f32>,
    coverage: f32,
    extent: vec2<f32>,
}

fn hgrp_bead(
    uv: vec2<f32>,
    clock: f32,
    raining: bool,
    threshold: f32,
    weight: f32,
    size: f32,
    gravity: vec2<f32>,
) -> HGRPBead {
    let cell = floor(uv);
    let h1 = hgrp_rain_hash(cell);
    let h2 = hgrp_rain_hash(cell + vec2<f32>(114.514));
    let radius = 0.25 * mix(0.6, 1.0, h1.x) * size;
    let p = (uv - cell) + (h2 * 2.0 - 1.0) * 0.25 - 0.5;
    let g2 = dot(gravity, gravity);
    var turned = p;
    if g2 > 1e-5 {
        let g = gravity * inverseSqrt(g2);
        turned = vec2<f32>(dot(p, vec2<f32>(-g.y, g.x)), -dot(p, g));
    }
    let q = vec2<f32>(turned.x * 1.25, turned.y * select(0.75, 1.25, turned.y < 0.0));
    let len = length(q);
    let t = clock + h1.x;
    let phase = select(mix(0.22, 0.85, clamp(t, 0.0, 1.0)), fract(t), raining);
    let visible = smoothstep(0.2, 0.22, phase) * smoothstep(0.85, 0.55, phase) *
        step(0.001, smoothstep(radius, 0.0, len)) * step(threshold, h1.y - 0.1);
    let coverage = visible * weight;
    return HGRPBead(
        clamp(q / radius, vec2<f32>(-1.0), vec2<f32>(1.0)) * mix(0.25, 0.5, h2.x) * coverage,
        coverage,
        vec2<f32>(radius * visible, radius - len) * weight,
    );
}

// One scale of the beads over the three planes
fn hgrp_beads(
    p: vec3<f32>,
    weights: vec3<f32>,
    clock: f32,
    raining: bool,
    threshold: f32,
    size: f32,
    gravity: vec3<f32>,
) -> HGRPBead {
    let a = hgrp_bead(p.xz, clock, raining, threshold, weights.y, size, gravity.xz);
    let b = hgrp_bead(p.xy, clock, raining, threshold, weights.z, size, gravity.xy);
    let c = hgrp_bead(p.zy, clock, raining, threshold, weights.x, size, gravity.zy);
    return HGRPBead(
        a.tilt + b.tilt + c.tilt,
        max(c.coverage, max(a.coverage, b.coverage)),
        max(a.extent, max(b.extent, c.extent)),
    );
}

// A wet skin or hair surface. Body skin and hair bead: the lit color is `lit + spec x
// spec_scale + (lit + spec) x boost + glint x glint_weight x light` (hgrp_wet_bead_color), the
// glint lit through the bead's own normal, which nothing else reads (b122 L1004, b162 L1025);
// albedo and shadow color x `shade`. The face drips instead: the drips tilt the specular
// normal, `occlusion` darkens its lighting ceiling, `specular` and `roughness` replace its own,
// `matcap` weighs the droplet highlight (hgrp_wet_face_matcap). The diffuse normal stays dry on
// every surface. Fields a surface does not use hold their neutral values.
struct HGRPWetSkin {
    glint_normal: vec3<f32>,
    spec_normal: vec3<f32>,
    shade: f32,
    occlusion: f32,
    specular: f32,
    roughness: f32,
    spec_scale: f32,
    boost: f32,
    glint_weight: f32,
    matcap: f32,
}

fn hgrp_dry_skin(n: vec3<f32>, specular: f32, roughness: f32) -> HGRPWetSkin {
    return HGRPWetSkin(n, n, 1.0, 1.0, specular, roughness, 1.0, 0.0, 0.0, 0.0);
}

// How the beads of a surface are drawn: the two grid scales, the small scale's clock speed,
// how much the drop density follows the intensity, and the small scale's share of the extent
struct HGRPBeadStyle {
    scales: vec2<f32>,
    small_speed: f32,
    density: f32,
    small_extent: f32,
}

// Downhill on the surface (down minus its normal part), carried from the posed frame (the
// interpolated, unfaced one) into the bind pose the beads are projected in
fn hgrp_rest_gravity(
    world_normal: vec3<f32>,
    world_tangent: vec3<f32>,
    world_bitangent: vec3<f32>,
    rest_normal: vec3<f32>,
    rest_tangent: vec4<f32>,
) -> vec3<f32> {
    let down = vec3<f32>(0.0, -1.0, 0.0) + world_normal * world_normal.y;
    let rest_bitangent = cross(rest_normal, rest_tangent.xyz) * rest_tangent.w;
    return rest_tangent.xyz * dot(down, world_tangent) +
        rest_bitangent * dot(down, world_bitangent) + rest_normal * dot(down, world_normal);
}

// The beads on a wet surface. `n` is the dry diffuse normal, `p` the scaled bind-pose
// position, `size` the drops' size there; the coverage takes `mask_scale` and the drops' tilt
// `tilt_scale`.
fn hgrp_wet_beads(
    weather: HGRPWeather,
    style: HGRPBeadStyle,
    n: vec3<f32>,
    p: vec3<f32>,
    rest_normal: vec3<f32>,
    gravity: vec3<f32>,
    size: f32,
    mask_scale: f32,
    tilt_scale: f32,
    specular: f32,
    roughness: f32,
) -> HGRPWetSkin {
    let rain = weather.rain;
    let wetness = weather.wetness;
    let only_wet = rain <= 0.01 && wetness > 0.01;
    let raining = !only_wet;
    let speeds = select(vec2<f32>(1.0 - wetness), vec2<f32>(3.0, style.small_speed), raining);
    let t = select(1.0, hgrp_weather_time(), raining);
    // Fewer drops where it is only a little wet
    let threshold = 1.0 - style.density * select(rain, wetness, only_wet);
    let a = max(abs(rest_normal) - vec3<f32>(0.2), vec3<f32>(0.0));
    let a2 = a * a;
    let a4 = a2 * a2;
    let weights_raw = a4 * a4 * a2;
    let weights = weights_raw / max(dot(weights_raw, vec3<f32>(1.0)), 6.103515625e-05);
    let big = hgrp_beads(p * style.scales.x, weights, t * speeds.x, raining, threshold, size, gravity);
    let small = hgrp_beads(p * style.scales.y, weights, t * speeds.y, raining, threshold, size, gravity);
    let small_gate = step(big.extent.x, 0.01);
    let extent = max(big.extent, small.extent * vec2<f32>(style.small_extent, 1.0) * small_gate);
    let mask = max(big.coverage * step(0.01, big.coverage), small.coverage * small_gate) * mask_scale;
    let tilt = big.tilt + small.tilt * small_gate;
    let steep = normalize(vec3<f32>(
        tilt * tilt_scale,
        max(1e-16, sqrt(1.0 - clamp(dot(tilt, tilt), 0.0, 1.0))),
    ));
    let drop_n = normalize(vec3<f32>(
        steep.xy,
        max(1e-16, sqrt(1.0 - clamp(dot(steep.xy, steep.xy), 0.0, 1.0))),
    ));
    let across = cross(n, vec3<f32>(0.0, 1.0, 0.0));
    let t_axis = select(vec3<f32>(1.0, 0.0, 0.0), normalize(across), dot(across, across) > 6.103515625e-05);

    let size4 = extent.x * 4.0;
    let toward = clamp(dot(drop_n, normalize(vec3<f32>(0.0, -1.0, 0.75))), 0.0, 1.0);
    // A drop darkens the surface under it and lights its lower rim
    let edge = 0.6 * mask * size4;
    let shade = (1.0 - edge) +
        clamp(clamp(extent.y * 17.54, 0.0, 1.0) + clamp(1.6 * drop_n.y, 0.0, 1.0), 0.0, 1.0) * edge;
    let lit_edge = smoothstep(0.6, 1.0, shade);
    return HGRPWetSkin(
        normalize(t_axis * drop_n.x + cross(t_axis, n) * drop_n.y + n * drop_n.z),
        n,
        shade,
        1.0,
        specular,
        roughness,
        mix(1.0, 0.8 * mix(0.5, 1.0, lit_edge), mask),
        mix(0.05, 1.8, toward * toward * toward) * size4 * lit_edge * mask,
        mask * size4,
        0.0,
    );
}

// Wet body skin (b122): beads at 24 and 36.27 cells per unit, sized by height, around the
// dry shading normal `n`
fn hgrp_weather_skin(
    input: GLTFVertexOutput,
    raw: GLTFVertexOutput,
    n: vec3<f32>,
    view_dir: vec3<f32>,
    specular: f32,
    roughness: f32,
) -> HGRPWetSkin {
    let dry = hgrp_dry_skin(n, specular, roughness);
    if !hgrp_weather_may_wet() {
        return dry;
    }
    let weather = hgrp_weather(input.world_position.y);
    let p = input.rest_position * scene_lighting.frame_params.y;
    var s = fract(vec3<f32>(floor(p.xz * 20.0).xyx) * 0.1031);
    s = s + dot(s, s.yzx + 33.33);
    let size = mix(0.3, 0.65, fract(p.y * -3.0 + fract((s.x + s.y) * s.z)));
    let wet = hgrp_wet_beads(
        weather,
        HGRPBeadStyle(vec2<f32>(24.0, 36.27), 4.3456, 0.8, 0.6617039),
        n,
        p,
        input.rest_normal,
        hgrp_rest_gravity(
            raw.world_normal,
            raw.world_tangent,
            raw.world_bitangent,
            input.rest_normal,
            input.rest_tangent,
        ),
        size,
        clamp(dot(view_dir, n), 0.0, 1.0),
        2.5,
        specular,
        roughness,
    );
    if !hgrp_weather_wets(weather) {
        return dry;
    }
    return wet;
}

// Wet hair (b162): beads at 32 and 48.35 cells per unit, sized along the strand (uv.x) and
// larger toward the bind pose's front; they fade with the view angle and, small on screen,
// with distance. The strands darken by a fifth and their highlight doubles at full wetness
// (`specular` is the highlight's multiplier). `n` is the dry diffuse normal.
fn hgrp_weather_hair(
    input: GLTFVertexOutput,
    raw: GLTFVertexOutput,
    n: vec3<f32>,
    view_dir: vec3<f32>,
    view_depth: f32,
) -> HGRPWetSkin {
    let dry = hgrp_dry_skin(n, 1.0, 0.0);
    if !hgrp_weather_may_wet() {
        return dry;
    }
    let weather = hgrp_weather(input.world_position.y);
    let tiling = scene_lighting.frame_params.y;
    let p = input.rest_position * tiling;
    var s = fract(vec3<f32>(floor(vec2<f32>(input.uv0.x) * tiling * 32.0 * 1.5).xyx) * 0.1031);
    s = s + dot(s, s.yzx + 33.33);
    let size = mix(
        0.6,
        1.0,
        clamp(1.2 * fract(p.y * -3.0 + fract((s.x + s.y) * s.z)) + clamp(p.z * 10.0, 0.0, 1.0), 0.0, 1.0),
    );
    let ndotv = clamp(dot(n, view_dir), 0.0, 1.0);
    // The game's view depth is in metres
    let screen = smoothstep(
        0.0,
        4.0,
        abs(mvp.projection_matrix[1].y) * hgrp_model_scale() / view_depth,
    );
    var wet = hgrp_wet_beads(
        weather,
        HGRPBeadStyle(vec2<f32>(32.0, 48.3456), 4.34, 0.65, 0.661901),
        n,
        p,
        input.rest_normal,
        hgrp_rest_gravity(
            raw.world_normal,
            raw.world_tangent,
            raw.world_bitangent,
            input.rest_normal,
            input.rest_tangent,
        ),
        size,
        ndotv * mix(0.4, 1.0, screen),
        2.5 * ndotv,
        1.0,
        0.0,
    );
    let w = max(weather.rain, weather.wetness);
    wet.shade = wet.shade * (1.0 - 0.2 * w);
    wet.specular = 1.0 + w;
    if !hgrp_weather_wets(weather) {
        return dry;
    }
    return wet;
}

// The lit skin or hair with its beads: the specular share, the beads' brightening of the whole
// pixel, and the glint — a sharp highlight where the half vector meets the bead's horizontal
// axes (b122 L1005). `light` is the specular's light factor.
fn hgrp_wet_bead_color(
    lit: vec3<f32>,
    spec: vec3<f32>,
    light: vec3<f32>,
    half_vector: vec3<f32>,
    wet: HGRPWetSkin,
) -> vec3<f32> {
    let bead_n = wet.glint_normal;
    let across = normalize(vec3<f32>(-bead_n.z, 0.001, bead_n.x));
    let glint = smoothstep(0.15, 0.1, abs(dot(half_vector, across))) *
        smoothstep(0.07, 0.02, abs(dot(half_vector, cross(bead_n, across)))) *
        max(0.0, dot(bead_n, half_vector)) * 2.0;
    return lit + spec * wet.spec_scale + (lit + spec) * wet.boost + glint * wet.glint_weight * light;
}

// The wet face (CharacterNPR_Skin with the SDF face, b134 L626-663): drip trails scrolling
// down the face's UVs and droplets standing on it, both authored maps. The drips tilt the
// specular normal, raise the specular amount toward 3 and darken the lighting ceiling under
// them; the whole face's roughness goes toward 0.5 with the wetness. `specular` is the face's
// gated specular amount (_Specular x _SDFMask.g), `mask_g` the SDF mask's G, `n` the dry
// shading normal.
fn hgrp_weather_face(
    input: GLTFVertexOutput,
    n: vec3<f32>,
    specular: f32,
    roughness: f32,
    mask_g: f32,
) -> HGRPWetSkin {
    let dry = hgrp_dry_skin(n, specular, roughness);
    if !hgrp_weather_may_wet() {
        return dry;
    }
    let weather = hgrp_weather(input.world_position.y);
    let w = max(weather.rain, weather.wetness);
    let drip_t = hgrp_weather_time() * 0.8;
    let drip = hgrp_rain_sample(input.uv0 + vec2<f32>(0.0, fract(drip_t)), 2);
    let drip_next = hgrp_rain_sample(input.uv0 + vec2<f32>(0.0, fract(drip_t + 0.005)), 2).w;
    let droplet = hgrp_rain_sample(input.uv0, 3);
    let trail = drip_next * droplet.z;
    let head = drip.w * droplet.z;
    let tilt = drip.xy * 2.0 - 1.0;
    let streak = clamp(trail + head, 0.0, 1.0) * w;
    let bead = drip.z * droplet.z * w;
    let tangent_n = vec3<f32>(tilt, max(1e-16, sqrt(1.0 - clamp(dot(tilt, tilt), 0.0, 1.0))));
    let lit_side = mix(smoothstep(0.0, 0.8, tilt.y * 0.5 + 0.5), 1.0, clamp(trail - head, 0.0, 1.0));
    if !hgrp_weather_wets(weather) {
        return dry;
    }
    return HGRPWetSkin(
        n,
        normalize(
            input.world_tangent * tangent_n.x + input.world_bitangent * tangent_n.y + n * tangent_n.z,
        ),
        1.0,
        (1.0 - streak) + mix((1.0 - lit_side) + 0.8 * lit_side, 0.9, mask_g) * streak,
        mix(specular, 3.0, clamp(streak * 2.0 + bead, 0.0, 1.0) * w),
        mix(roughness, 0.5, w),
        1.0,
        0.0,
        0.0,
        clamp(streak + bead, 0.0, 1.0),
    );
}

// The droplets' highlight on the wet face (b134 L773-779): the droplet map's alpha read as a
// matcap through the view-space specular normal, at the probe's level, under the lighting
// ceiling. Always sampled, weighted to nothing on a dry face, to keep the read in uniform
// control flow.
fn hgrp_wet_face_matcap(wet: HGRPWetSkin, ceiling: f32) -> vec3<f32> {
    let view_n = normalize((mvp.view_matrix * vec4<f32>(wet.spec_normal, 0.0)).xyz);
    let matcap = textureSample(
        character_rain_textures,
        ramp_sampler,
        view_n.xy * 0.5 + 0.5,
        3,
    ).w;
    let level = clamp(scene_lighting.light_color.w, 0.5, 1.5) * scene_lighting.character_params0.w;
    return vec3<f32>(matcap * ceiling * level * wet.matcap * wet.matcap);
}

// ---- Snow (`environment_effect.w`): the [branch] after the rain on every surface (b122
// L916-955, b134, b162, b544 L829-868). It settles on the faces turned up in the bind pose,
// more on the lower body, whitens the albedo and the shadow color toward the game's constants,
// roughens the surface, takes the metal away and lays its own normal map over the diffuse
// normal. It reads uniforms only, so its texture reads need no pre-gate.

fn hgrp_snow_falls() -> bool {
    return mvp.environment_effect.w - hgrp_material.disable_rain_effect > 0.01;
}

// How snowed a surface is: the diffuse normal under the snow, its coverage, and how much it
// darkens a dark cloth around it (1 elsewhere)
struct HGRPSnow {
    normal: vec3<f32>,
    coverage: f32,
    darken: f32,
}

fn hgrp_no_snow(n: vec3<f32>) -> HGRPSnow {
    return HGRPSnow(n, 0.0, 1.0);
}

// The snow map projected triplanar from the bind pose, and the amount: the snow, raised on the
// lower body (below 0.35 bind-pose units) up to three times faster
struct HGRPSnowSample {
    map: vec4<f32>,
    amount: f32,
}

fn hgrp_snow_sample(rest_position: vec3<f32>, rest_normal: vec3<f32>) -> HGRPSnowSample {
    let snow = mvp.environment_effect.w;
    let p = rest_position * scene_lighting.frame_params.y;
    let w = hgrp_rain_triplanar(rest_normal);
    let map = textureSample(character_snow_texture, character_rain_sampler, p.xz) * w.y +
        textureSample(character_snow_texture, character_rain_sampler, p.xy) * w.z +
        textureSample(character_snow_texture, character_rain_sampler, p.zy) * w.x;
    let amount = clamp(
        snow + smoothstep(0.35, 0.2, rest_position.y) * clamp(snow * 3.0, 0.0, 1.0),
        0.0,
        1.0,
    );
    return HGRPSnowSample(map, amount);
}

// The coverage of a surface whose settling term is `settle` (the up-facing measure plus the
// map's threshold, per surface): the window closes in from 2 as the amount grows
fn hgrp_snow_coverage(amount: f32, settle: f32, front_facing: bool) -> f32 {
    let b = amount * (2.0 - amount);
    return smoothstep(2.0 - b, 2.35 - b, settle) * select(0.0, 1.0, front_facing);
}

// The snow's normal map over the diffuse normal `n`, its tilt doubled, by the coverage; the
// tangent is the world up projected onto the surface (the forward axis where `n` is vertical)
fn hgrp_snow_normal(n: vec3<f32>, map: vec4<f32>, coverage: f32) -> vec3<f32> {
    let xy = map.xy * 2.0 - 1.0;
    let z = max(1e-16, sqrt(1.0 - clamp(dot(xy, xy), 0.0, 1.0)));
    let tilted = mix(vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(xy * 2.0, z), coverage);
    let tn = tilted * inverseSqrt(max(6.103515625e-05, dot(tilted, tilted)));
    let vertical = step(0.01, 1.0 - n.y * n.y);
    let d = mix(n.z, n.y, vertical);
    let t = (vec3<f32>(0.0, vertical, 1.0 - vertical) - n * d) *
        inverseSqrt(max(1e-4, 1.0 - d * d));
    return cross(t, n) * tn.x + t * tn.y + n * tn.z;
}

// Snow on cloth (b544): settles from the faces turned up; dark dielectric cloth darkens to
// half around it, by the map's w, less on the downward faces
fn hgrp_snow_cloth(
    n: vec3<f32>,
    rest_position: vec3<f32>,
    rest_normal: vec3<f32>,
    front_facing: bool,
    albedo: vec3<f32>,
    metallic: f32,
) -> HGRPSnow {
    if !hgrp_snow_falls() {
        return hgrp_no_snow(n);
    }
    let s = hgrp_snow_sample(rest_position, rest_normal);
    let up = rest_normal.y;
    let coverage = hgrp_snow_coverage(s.amount, up * 0.65 + 0.35 + s.map.z, front_facing);
    let dark = 1.0 - smoothstep(0.35, 0.1, hgrp_luma(albedo * (1.0 - metallic)));
    return HGRPSnow(
        hgrp_snow_normal(n, s.map, coverage),
        coverage,
        mix(1.0, 0.5, s.amount * dark * s.map.w * (up * 0.25 + 0.75)),
    );
}

// Snow on skin (b122 / b134): settles from the faces turned up. On the face it settles where
// `face_weight` (the SDF mask's skin area, hgrp_skin_snow_weight) allows, 1 on the body; the
// coverage then scales by the lighting ceiling squared
fn hgrp_snow_skin(
    n: vec3<f32>,
    rest_position: vec3<f32>,
    rest_normal: vec3<f32>,
    front_facing: bool,
    face_weight: f32,
    ceiling: f32,
) -> HGRPSnow {
    if !hgrp_snow_falls() {
        return hgrp_no_snow(n);
    }
    let s = hgrp_snow_sample(rest_position, rest_normal);
    let settle = (smoothstep(-1.0, 0.0, rest_normal.y) + s.map.z) * 0.6 * face_weight;
    let coverage = hgrp_snow_coverage(s.amount, settle, front_facing) * ceiling * ceiling;
    return HGRPSnow(hgrp_snow_normal(n, s.map, coverage), coverage, 1.0);
}

// Snow on hair (b162): settles from the faces turned up, more readily than on cloth
fn hgrp_snow_hair(
    n: vec3<f32>,
    rest_position: vec3<f32>,
    rest_normal: vec3<f32>,
    front_facing: bool,
) -> HGRPSnow {
    if !hgrp_snow_falls() {
        return hgrp_no_snow(n);
    }
    let s = hgrp_snow_sample(rest_position, rest_normal);
    let coverage = hgrp_snow_coverage(s.amount, rest_normal.y * 0.4 + 0.6 + s.map.z, front_facing);
    return HGRPSnow(hgrp_snow_normal(n, s.map, coverage), coverage, 1.0);
}

// The snowed albedo and shadow color: darkened, then toward the snow's own colors
fn hgrp_snow_albedo(albedo: vec3<f32>, snow: HGRPSnow) -> vec3<f32> {
    return mix(albedo * snow.darken, vec3<f32>(0.88), snow.coverage);
}

fn hgrp_snow_shadow_color(shadow_color: vec3<f32>, snow: HGRPSnow) -> vec3<f32> {
    return mix(shadow_color * snow.darken, vec3<f32>(0.308), snow.coverage);
}

// Snow is rough; four times the coverage reaches the full 0.9
fn hgrp_snow_roughness(roughness: f32, snow: HGRPSnow) -> f32 {
    return mix(roughness, 0.9, clamp(snow.coverage * 4.0, 0.0, 1.0));
}
