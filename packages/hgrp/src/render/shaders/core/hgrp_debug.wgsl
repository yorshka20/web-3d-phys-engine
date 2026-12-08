// Material debug view, shared by every HGRP shader: turns one texel of the selected slot into
// the color that replaces the shading. The per-permutation generated fragment
// (generated/hgrp_debug_<shaderId>.wgsl) samples the slot — only slots that permutation binds
// exist in it — and calls this with the texel; a material that does not bind the selected slot
// reports `bound = false` and shows magenta. Channel modes follow HGRP_DEBUG_CHANNELS in
// renderer/sceneSettings.ts: 0-3 one channel as grey, 4 raw rgb, 5 the R channel quantized to
// the _MetallicGlossMap plateaus (probed 2026-09-02: 0 / ~0.4 / ~0.73 / 1.0 are distinct
// material zones — grey / green / blue / red; anything between is a filtered edge, yellow).
// The tonemap pass passes the image through untouched while the view is on, so a grey level
// on screen is the stored value (sRGB slots appear darker: they are sampled decoded).

const HGRP_DEBUG_UNBOUND: vec4<f32> = vec4<f32>(0.6, 0.0, 0.6, 1.0);

fn hgrp_debug_color(texel: vec4<f32>, bound: bool, channel: i32) -> vec4<f32> {
    if !bound {
        return HGRP_DEBUG_UNBOUND;
    }
    switch channel {
        case 0: { return vec4<f32>(vec3<f32>(texel.r), 1.0); }
        case 1: { return vec4<f32>(vec3<f32>(texel.g), 1.0); }
        case 2: { return vec4<f32>(vec3<f32>(texel.b), 1.0); }
        case 3: { return vec4<f32>(vec3<f32>(texel.a), 1.0); }
        case 5: {
            let r = texel.r;
            if r < 0.19 { return vec4<f32>(0.15, 0.15, 0.15, 1.0); }
            if abs(r - 0.4) < 0.08 { return vec4<f32>(0.1, 0.8, 0.1, 1.0); }
            if abs(r - 0.73) < 0.08 { return vec4<f32>(0.1, 0.3, 1.0, 1.0); }
            if r > 0.92 { return vec4<f32>(1.0, 0.1, 0.1, 1.0); }
            return vec4<f32>(1.0, 0.9, 0.1, 1.0);
        }
        default: { return vec4<f32>(texel.rgb, 1.0); }
    }
}

// Lighting term view (sceneSettings.debugView.term, material_debug.view.z): shows one term of the
// shading in place of the pixel, so where a look comes from can be seen rather than inferred —
// 1 the character's own shadow, 2 the lighting ceiling (surface occlusion x that shadow),
// 3 the diffuse shade (shade blend x light(N)), 4 the key light's specular, 5 the IBL. The
// colour terms are scaled by material_debug.view.w. The cloth, skin and hair shaders report their
// terms; a shader that does not (eye, outline, VFX) keeps its shading. Like the material view,
// the tonemap passes the image through, so a grey level on screen is the term's value.
struct HGRPDebugTerms {
    shadow: f32,
    occlusion: f32,
    diffuse: vec3<f32>,
    specular: vec3<f32>,
    ibl: vec3<f32>,
}

fn hgrp_debug_term_view(color: vec4<f32>, terms: HGRPDebugTerms) -> vec4<f32> {
    let gain = material_debug.view.w;
    switch i32(material_debug.view.z) {
        case 1: { return vec4<f32>(vec3<f32>(terms.shadow), 1.0); }
        case 2: { return vec4<f32>(vec3<f32>(terms.occlusion), 1.0); }
        case 3: { return vec4<f32>(terms.diffuse * gain, 1.0); }
        case 4: { return vec4<f32>(terms.specular * gain, 1.0); }
        case 5: { return vec4<f32>(terms.ibl * gain, 1.0); }
        default: { return color; }
    }
}
