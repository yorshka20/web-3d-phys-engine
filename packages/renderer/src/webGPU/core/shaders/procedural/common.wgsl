// Seeded randomness and 2D distance helpers of procedural shapes. The hash is PCG (Jarzynski &
// Olano, "Hash Functions for GPU Rendering", JCGT 2020).

fn pcg_hash(input: u32) -> u32 {
    let state = input * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

// The k-th uniform number in [0, 1) of a seed
fn seed_random(seed: u32, k: u32) -> f32 {
    return f32(pcg_hash(seed ^ pcg_hash(k + 0x9e3779b9u))) * (1.0 / 4294967296.0);
}

// The k-th number of a seed in [lo, hi)
fn seed_range(seed: u32, k: u32, lo: f32, hi: f32) -> f32 {
    return mix(lo, hi, seed_random(seed, k));
}

// Distance from p to the segment a–b
fn segment_distance(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
    let pa = p - a;
    let ba = b - a;
    let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
}
