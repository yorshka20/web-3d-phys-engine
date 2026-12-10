// A broad leaf on texcoord 0: u runs from the stalk (0) to the tip (1), v across, the midrib at
// v = 0.5. Its seed picks the outline (an ovate-to-lanceolate profile, its width, the teeth along
// the edge and the lobes), the veins and its colour from the palette. Controls (material):
// teeth, lobes, curl (curl, cup and twist), dryness (blotches and edges of dryColor).

const LEAF_STALK: f32 = 0.14;

// The blade's half width at t, 0 at the stalk and 1 at the tip, in v units
fn leaf_half_width(t: f32, seed: u32) -> f32 {
    let a = seed_range(seed, 1u, 0.55, 1.4);
    let b = seed_range(seed, 2u, 0.7, 1.5);
    let widest = a / (a + b);
    let norm = pow(widest, a) * pow(1.0 - widest, b);
    let width = seed_range(seed, 3u, 0.22, 0.47);
    var w = width * pow(t, a) * pow(1.0 - t, b) / norm;
    // Lobes: narrow notches at the lobes' joints
    let lobes = floor(seed_range(seed, 4u, 2.0, 4.0)) + 0.5;
    w *= 1.0 - 0.55 * material.lobes * pow(1.0 - abs(sin(3.14159265 * lobes * t)), 8.0);
    // Teeth pointing to the tip
    let teeth = seed_range(seed, 5u, 12.0, 28.0);
    w *= 1.0 - 0.1 * material.teeth * fract(t * teeth);
    return w;
}

fn shape_bend(p: vec3<f32>, uv: vec2<f32>, seed: u32) -> vec3<f32> {
    let curl = material.curl * seed_range(seed, 10u, -0.25, 0.5);
    let cup = material.curl * seed_range(seed, 11u, 0.05, 0.6);
    let twist = material.curl * seed_range(seed, 12u, -0.25, 0.25);
    let across = uv.y - 0.5;
    return p + vec3<f32>(0.0, curl * uv.x * uv.x + cup * across * across + twist * uv.x * across, 0.0);
}

fn shape_sample(uv: vec2<f32>, seed: u32) -> ShapeSample {
    let across = abs(uv.y - 0.5);
    let t = (uv.x - LEAF_STALK) / (1.0 - LEAF_STALK);
    let blade = max(across - leaf_half_width(clamp(t, 0.0, 1.0), seed), max(-t, t - 1.0));
    let stalk = max(across - 0.012, max(0.01 - uv.x, uv.x - LEAF_STALK - 0.04));
    var out: ShapeSample;
    out.distance = min(blade, stalk);

    // Veins: the midrib, and side veins leaving it toward the tip
    let midrib = 1.0 - smoothstep(0.004, 0.012, across);
    let slant = seed_range(seed, 20u, 0.8, 1.6);
    let spacing = seed_range(seed, 21u, 7.0, 11.0);
    let q = fract((t - across * slant) * spacing);
    let side = (1.0 - smoothstep(0.0, 0.07, min(q, 1.0 - q))) * step(0.0, t) * (1.0 - smoothstep(0.3, 0.5, across));
    let vein = max(midrib, 0.6 * side);

    let offset = vec2<f32>(seed_random(seed, 30u), seed_random(seed, 31u)) * 97.0;
    let mottle = noise_2d(uv * vec2<f32>(7.0, 4.0) + offset);
    // One palette colour by the seed, mottled toward the next
    let count = u32(max(material.palette_count, 1));
    let pick = min(u32(seed_random(seed, 32u) * f32(count)), count - 1u);
    let base = material.palette[pick].rgb;
    let next = material.palette[(pick + 1u) % count].rgb;
    var albedo = mix(base, next, clamp(0.5 * mottle - 0.1, 0.0, 1.0));
    let dryness = material.dryness * seed_random(seed, 33u);
    let blotch = smoothstep(0.6, 0.8, noise_2d(uv * 9.0 + offset.yx)) * dryness;
    let edge = (1.0 - smoothstep(0.0, 0.06, -out.distance)) * dryness;
    albedo = mix(albedo, material.dryColor, clamp(max(blotch, edge) + 0.5 * dryness * dryness, 0.0, 1.0));
    out.albedo = albedo * (1.0 + 0.35 * vein);

    // The blade sags away from the midrib and between the side veins
    out.normal = normalize(vec3<f32>(0.0, sign(uv.y - 0.5) * (0.25 * midrib), 1.0));
    out.thickness = 0.25 + 0.6 * vein;
    return out;
}
