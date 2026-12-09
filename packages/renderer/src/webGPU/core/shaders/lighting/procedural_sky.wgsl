// The procedural sky (renderer/sceneEnvironment.ts `procedural`): a gradient from the horizon
// to the zenith above, a darker ground below, a glow around the sun and the sun's disc. One
// definition for both of its readers: the environment bake fills the source cubemap from
// procedural_sky_radiance, and the sky stage draws it behind the scene with the disc added.
// Linear colours; the level is only relative — the shading scales the baked environment to the
// requested ambient intensity, and the sky stage applies the same scale.

struct ProceduralSky {
    // xyz: toward the sun (the key light); w: cos of the disc's angular radius
    sun_dir: vec4<f32>,
    // rgb: the disc's radiance relative to the sky; w: the glow's exponent
    sun_color: vec4<f32>,
    zenith: vec4<f32>,
    horizon: vec4<f32>,
    // rgb: the ground's colour; w: how many radians below the horizon it takes over
    ground: vec4<f32>,
}

// The sky without its disc: the bake's source. A disc in the probe would pull the ambient's
// dominant direction onto the sun, which the key light already covers.
fn procedural_sky_radiance(dir: vec3<f32>, sky: ProceduralSky) -> vec3<f32> {
    let up = clamp(dir.y, 0.0, 1.0);
    let above = mix(sky.horizon.rgb, sky.zenith.rgb, sqrt(up));
    let below = smoothstep(0.0, -max(sky.ground.w, 1e-3), dir.y);
    // The glow takes the sun's hue at the sky's level (its horizon's brightest channel), so a
    // dark sky keeps a dim glow
    let hue = sky.sun_color.rgb / max(max(sky.sun_color.r, sky.sun_color.g), max(sky.sun_color.b, 1e-4));
    let level = max(max(sky.horizon.r, sky.horizon.g), sky.horizon.b);
    let glow = pow(max(dot(dir, normalize(sky.sun_dir.xyz)), 0.0), sky.sun_color.w) * hue * level;
    return mix(above + glow * (1.0 - below), sky.ground.rgb, below);
}

// The sun's disc with a one-pixel-wide soft edge, zero below the horizon
fn procedural_sun_disc(dir: vec3<f32>, sky: ProceduralSky) -> vec3<f32> {
    let cos_angle = dot(dir, normalize(sky.sun_dir.xyz));
    let edge = fwidth(cos_angle);
    let disc = smoothstep(sky.sun_dir.w - edge, sky.sun_dir.w + edge, cos_angle);
    return sky.sun_color.rgb * disc * step(0.0, dir.y);
}
