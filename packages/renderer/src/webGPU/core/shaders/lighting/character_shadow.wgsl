// The character's own shadow, sampled from the map CharacterShadowPass rendered from the key
// light. It fills the `_ScreenSpaceShadowMask.y` term: every variant multiplies its
// lighting ceiling (`ao`) by it, so the shade blend carries the shadow through the same three
// tiers as the n.l shading — hair onto the face, a sleeve onto an arm
// (hgrp-shading-model.md §1.5 / §1.7 / §2). A character does NOT receive the directional
// shadow in the reference scene (`_CharacterParams1.z = 1`), which is why nothing else reads it.
//
// The filter is a screen-space shadow resolve tuned for characters (PCF with a
// blocker-distance-shaped edge, in the spirit of PCSS):
// 16 Poisson taps of a 2x2 depth gather — 64 comparisons — across a 4-texel radius, the disk
// rotated per pixel in a 4x4 pattern (TAA resolves the pattern). The occluded fraction is not
// used as is: it goes through an S-curve about 0.5 whose shape follows the blockers' mean
// distance relative to the receiver's depth — cubic (a hard edge) where the blocker touches
// the receiver, linear (a wide penumbra) where it is far — so contact shadows stay crisp
// while hair falls on the face as a soft gradient.
//
// The lookup point moves toward the light and along the normal, both scaled by
// 1 - clamp(n.l, 0, 0.9): grazing surfaces, where the wide kernel would self-shadow, get the
// full offset. `n` is the SHADING normal — normal-mapped and facing-flipped — the normal every
// CharacterNPR-family material writes to its depth-prepass normal target (fur cards from their
// strand-atlas normals on UV1). Offsetting along a fur card's flat geometric normal
// instead walks each lookup into the neighbouring cards and speckles the fur with
// strand-sized shadows. Written for a reversed-Z map, the comparison reads `map - z`;
// ours are zero-to-one from the light, so that `map - z` is our `reference - map` and its
// receiver depth z is our 1 - reference.

const CHARACTER_SHADOW_POISSON = array<vec2<f32>, 16>(
    vec2<f32>(-0.94201624, -0.39906216),
    vec2<f32>(0.94558609, -0.76890725),
    vec2<f32>(-0.0941841, -0.9293887),
    vec2<f32>(0.34495938, 0.2938776),
    vec2<f32>(-0.91588581, 0.45771432),
    vec2<f32>(-0.81544232, -0.87912464),
    vec2<f32>(-0.38277543, 0.27676845),
    vec2<f32>(0.97484398, 0.75648379),
    vec2<f32>(0.44323325, -0.97511554),
    vec2<f32>(0.53742981, -0.4737342),
    vec2<f32>(-0.26496911, -0.41893023),
    vec2<f32>(0.79197514, 0.19090188),
    vec2<f32>(-0.2418884, 0.99706507),
    vec2<f32>(-0.81409955, 0.9143759),
    vec2<f32>(0.19984126, 0.78641367),
    vec2<f32>(0.14383161, -0.1410079),
);

// Unit rotations, indexed by (pixel.x % 4) * 4 + pixel.y % 4
const CHARACTER_SHADOW_ROTATIONS = array<vec2<f32>, 16>(
    vec2<f32>(-0.39965591, 0.91666520),
    vec2<f32>(0.12451230, -0.99221808),
    vec2<f32>(0.85235429, 0.52296472),
    vec2<f32>(-0.22931249, 0.97335291),
    vec2<f32>(-0.77240610, 0.63512897),
    vec2<f32>(0.79275250, -0.60954368),
    vec2<f32>(-0.57804972, 0.81600159),
    vec2<f32>(-0.83112961, -0.55607879),
    vec2<f32>(0.80779481, 0.58946377),
    vec2<f32>(0.47141540, 0.88191128),
    vec2<f32>(-0.31397381, -0.94943172),
    vec2<f32>(-0.94500673, -0.32705101),
    vec2<f32>(-0.18503740, -0.98273152),
    vec2<f32>(-0.93375587, 0.35791051),
    vec2<f32>(-0.99761409, 0.06903630),
    vec2<f32>(0.30612779, 0.95199043),
);

const CHARACTER_SHADOW_RADIUS_TEXELS: f32 = 4.0;

// The characters' layer of key_light_shadow_maps (renderer/WebGPURenderer.ts CHARACTER_SHADOW_LAYER)
const CHARACTER_SHADOW_LAYER: i32 = 0;

fn sample_character_shadow(
    world_position: vec3<f32>,
    n: vec3<f32>,
    frag_coord: vec2<f32>,
) -> f32 {
    let params = scene_lighting.shadow_params;
    if params.w < 0.5 {
        return 1.0;
    }
    let to_light = key_light_dir();
    let slope = 1.0 - clamp(dot(n, to_light), 0.0, 0.9);
    let offset_position = world_position +
        n * (slope * scene_lighting.shadow_params2.x) +
        to_light * (slope * scene_lighting.shadow_params2.y);
    let clip = scene_lighting.light_view_proj * vec4<f32>(offset_position, 1.0);
    let ndc = clip.xyz / clip.w;
    // The light volume covers the casters only: outside it, and behind the far plane, there is
    // nothing between the fragment and the light.
    if ndc.z < 0.0 || ndc.z > 1.0 || any(abs(ndc.xy) > vec2<f32>(1.0)) {
        return 1.0;
    }
    let uv = vec2<f32>(ndc.x, -ndc.y) * 0.5 + vec2<f32>(0.5);
    let reference = ndc.z;

    let pixel = vec2<u32>(frag_coord) % vec2<u32>(4u);
    let rotation = CHARACTER_SHADOW_ROTATIONS[pixel.x * 4u + pixel.y];
    let radius = CHARACTER_SHADOW_RADIUS_TEXELS * params.x;
    var gap_sum = 0.0;
    var occluded = 0.0;
    for (var i = 0u; i < 16u; i++) {
        let p = CHARACTER_SHADOW_POISSON[i];
        let rotated = vec2<f32>(p.x * rotation.x - p.y * rotation.y, p.x * rotation.y + p.y * rotation.x);
        // textureGather on a depth texture reads the four raw depths of the 2x2 footprint
        let gap = vec4<f32>(reference) -
            textureGather(
                key_light_shadow_maps,
                key_light_shadow_sampler,
                uv + rotated * radius,
                CHARACTER_SHADOW_LAYER,
            );
        let hit = step(vec4<f32>(0.0), gap);
        gap_sum += dot(gap, hit);
        occluded += dot(hit, vec4<f32>(1.0));
    }
    let centered = 2.0 * clamp(occluded / 64.0, 0.0, 1.0) - 1.0;
    let side = sign(centered);
    let g = 1.0 - side * centered;
    // The blockers' mean distance against the receiver's (reversed) depth; no blocker, no shape
    let spread = select(
        0.0,
        clamp(gap_sum / occluded / max(1.0 - reference, 0.01), 0.0, 1.0),
        occluded > 0.0,
    );
    let visibility = min(1.0, 0.5 - 0.5 * (1.0 - mix(g * g * g, g, spread)) * side);
    return mix(1.0, visibility, params.z);
}
