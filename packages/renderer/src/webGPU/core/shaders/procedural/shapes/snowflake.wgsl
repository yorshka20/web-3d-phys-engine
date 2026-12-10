// A six-armed snowflake centred on texcoord 0's square: every arm the same, mirrored about its
// own line, with side branches at 60 degrees and a hexagonal plate at the centre. Its seed picks
// the arms' length and thickness, the branches' places and lengths and the plate's size.
// Controls (ProceduralMaterial.detail): x branchiness, y plate size, z thickness, w unused.

fn shape_bend(p: vec3<f32>, uv: vec2<f32>, seed: u32) -> vec3<f32> {
    let bow = seed_range(seed, 10u, -0.08, 0.08);
    return p + vec3<f32>(0.0, bow * (p.x * p.x + p.z * p.z), 0.0);
}

fn shape_sample(uv: vec2<f32>, seed: u32) -> ShapeSample {
    // Folded into one half sector: the arm along +x, the mirror at 30 degrees
    let p = (uv - 0.5) * 2.0;
    let sector = 3.14159265 / 3.0;
    let heading = sector * round(atan2(p.y, p.x) / sector);
    let angle = abs(atan2(p.y, p.x) - heading);
    let q = length(p) * vec2<f32>(cos(angle), sin(angle));

    let thickness = seed_range(seed, 1u, 0.02, 0.045) * (0.5 + material.detail.z);
    let arm = seed_range(seed, 2u, 0.72, 0.95);
    var d = segment_distance(q, vec2<f32>(0.0), vec2<f32>(arm, 0.0)) - thickness;
    let branch = vec2<f32>(0.5, 0.8660254);
    let count = u32(1.0 + 3.0 * material.detail.x * seed_random(seed, 3u));
    for (var i = 0u; i < count; i++) {
        let at = seed_range(seed, 4u + i, 0.2, 0.8) * arm;
        let reach = seed_range(seed, 8u + i, 0.08, 0.32) * (1.1 - at);
        d = min(d, segment_distance(q, vec2<f32>(at, 0.0), vec2<f32>(at, 0.0) + branch * reach) - 0.8 * thickness);
    }
    // The plate: a hexagon whose corners lie on the arms
    let plate = seed_range(seed, 12u, 0.06, 0.3) * (0.4 + material.detail.y);
    d = min(d, dot(q, vec2<f32>(0.8660254, 0.5)) - plate * 0.8660254);

    var out: ShapeSample;
    out.distance = d;
    // A ridge down each arm, brighter, and the edges clearer
    let ridge = 1.0 - smoothstep(0.0, thickness, q.y);
    let rim = 1.0 - smoothstep(0.0, 0.5 * thickness, -d);
    out.albedo = mix(mix(material.color0.rgb, material.color1.rgb, rim), material.color2.rgb, 0.5 * ridge);
    // Faceted: each half of an arm tilts away from its ridge
    let axis = vec2<f32>(cos(heading), sin(heading));
    let away = p - dot(p, axis) * axis;
    let tilt = away / max(length(away), 1e-5) * (0.5 * (1.0 - ridge));
    out.normal = normalize(vec3<f32>(tilt, 1.0));
    out.thickness = 0.1 + 0.3 * ridge;
    return out;
}
