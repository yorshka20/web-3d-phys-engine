// The outline hull of M_CharacterOutline (a section's OL_* pass), drawn with front faces culled.
// Each vertex moves along its outline normal (TEXCOORD_1, octahedral in the vertex tangent frame:
// the cook's contract) in view space, by its xy by an NDC offset that is constant in world
// size beyond a short distance and screen-constant near the camera (the HGRP hull's falloff),
// OutlineWidth x vertex color G wide (UseVertexGreen_OutlineWidth), held between MinWidth and
// MaxOutlineWidth. UE's width unit is not decoded: the calibration block's outline_unit turns it into
// metres. The stroke is MainTex x OutlineColorTint (UseMainTex) or OutlineColor, under the
// character ambient. A stroke thinner than a pixel is drawn one pixel wide with its width as its opacity.
// With UseVertexColorB_InnerOutline, vertex color B pushes the hull back along the view ray
// (kb wuwa design/render-pipeline/extra-passes.md §1.2, step 5).

@group(0) @binding(0) var<uniform> time_data: TimeUniforms;
@group(1) @binding(0) var<uniform> mvp: MVPUniforms;
@group(1) @binding(1) var<storage, read> joint_matrices: array<mat4x4<f32>>;
@group(1) @binding(2) var<storage, read> morph_targets: GLTFMorphTargets;
@group(1) @binding(3) var<storage, read> morph_weights: array<f32>;

struct WuwaOutlineVertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv0: vec2<f32>,
    @location(1) coverage: f32,
}

const WUWA_OUTLINE_NEAR_KNEE: f32 = 4.58;

// The octahedral unit vector of `e` in [-1, 1]^2
fn wuwa_octahedral_decode(e: vec2<f32>) -> vec3<f32> {
    var n = vec3<f32>(e, 1.0 - abs(e.x) - abs(e.y));
    if n.z < 0.0 {
        let folded = (1.0 - abs(n.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), n.xy >= vec2<f32>(0.0));
        n = vec3<f32>(folded, n.z);
    }
    return normalize(n);
}

@vertex
fn vs_main(input: GLTFVertexInput) -> WuwaOutlineVertexOutput {
    var output: WuwaOutlineVertexOutput;
    let skin = gltf_skin_matrix(input.joints_0, input.weights_0);
    let morphed = gltf_morph(input.vertex_index, input.position, input.normal);
    let world_position = mvp.model_matrix * skin * vec4<f32>(morphed.position, 1.0);
    var view_pos = mvp.view_matrix * world_position;
    // The inner outline: vertex color B sinks the hull along the view ray (centimetres in UE),
    // so where a stroke would cross the surface in front of it, that surface covers it
    if wuwa_outline.outline_use_inner >= 0.5 {
        let push = 0.0001 * input.color_0.b * wuwa_outline.inner_outline_multi *
            wuwa_outline.inner_outline_offset;
        view_pos = vec4<f32>(view_pos.xyz + normalize(view_pos.xyz) * push, 1.0);
    }
    let normal = normalize(morphed.normal);
    let tangent = normalize(input.tangent.xyz);
    let bitangent = cross(normal, tangent) * input.tangent.w;
    let frame = wuwa_octahedral_decode(input.texcoord_1);
    let outline_normal = tangent * frame.x + bitangent * frame.y + normal * frame.z;
    let skinned_normal = (skin * vec4<f32>(outline_normal, 0.0)).xyz;
    let world_normal = normalize((mvp.normal_matrix * vec4<f32>(skinned_normal, 0.0)).xyz);
    let view_normal = (mvp.view_matrix * vec4<f32>(world_normal, 0.0)).xyz;

    let scale = length(mvp.model_matrix[0].xyz);
    let depth = max(-view_pos.z / scale, 0.001);
    let half_fov = atan(1.0 / mvp.projection_matrix[1][1]);
    let aspect_fix = mvp.projection_matrix[0][0] / mvp.projection_matrix[1][1];
    let width_scale = select(1.0, input.color_0.g, wuwa_outline.outline_use_vertex_green >= 0.5);
    let width = clamp(
        wuwa_outline.outline_width * width_scale,
        wuwa_outline.outline_min_width * width_scale,
        wuwa_outline.outline_max_width,
    );
    let dir_len = length(view_normal.xy);
    let dir = select(vec2<f32>(0.0), view_normal.xy / dir_len, dir_len > 1e-5);
    // World width / (depth x tan(halfFov)) is the NDC width; nearer than the knee it holds still
    let magnitude = width * wuwa_outline.outline_unit * min(1.0, WUWA_OUTLINE_NEAR_KNEE * depth * half_fov) /
        (depth * tan(half_fov));
    var ndc_offset = dir * vec2<f32>(aspect_fix, 1.0) * magnitude;
    let size = vec2<f32>(textureDimensions(scene_depth));
    output.coverage = min(length(ndc_offset * size * 0.5), 1.0);
    if width > 0.0 {
        ndc_offset = sign(ndc_offset) * max(abs(ndc_offset), vec2<f32>(2.0) / size);
    }

    let clip = mvp.projection_matrix * view_pos;
    output.position = vec4<f32>(clip.xy + ndc_offset * clip.w, clip.z, clip.w);
    output.uv0 = input.texcoord_0;
    return output;
}

@fragment
fn fs_main(input: WuwaOutlineVertexOutput) -> @location(0) vec4<f32> {
    let main = textureSample(outline_main_tex, outline_sampler, input.uv0);
    let color = select(
        wuwa_outline.outline_color.rgb,
        main.rgb * wuwa_outline.outline_color_tint.rgb,
        wuwa_outline.outline_use_main_tex >= 0.5,
    );
    // The deferred pass shades an outline pixel (ShadingModel 13) with the character ambient alone
    let ambient = wuwa_outline.character_ambient * wuwa_outline.ambient_intensity;
    return vec4<f32>(color * ambient, input.coverage);
}
