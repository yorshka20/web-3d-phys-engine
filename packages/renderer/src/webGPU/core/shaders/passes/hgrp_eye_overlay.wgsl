// HGRP eye overlay: the iris, which sits behind the face's eye-white surface. Instead of
// the game's pre-Z stencil compositing (its writer semantics did not survive the rip — and
// the eye-white shadow shell only covers the UPPER eye, so it cannot stamp the opening),
// the projected position is pulled toward the camera by a small world-space offset: the
// iris wins the depth test against the eye-white millimetres in front of it, but still
// loses to the cheek/hair centimetres in front at grazing angles. Shading uses the TRUE
// world position/normal — only the clip-space depth is biased. Group-2 bindings come from
// the Eye variant's generated fragment.

// Pull toward the camera, in asset metres (3mm on the model, scaled by the draw's world
// scale at use): large enough that the iris CENTER beats the eye-white just in front of it,
// small enough that the card's top padding — which sits deeper behind the upper eye-white —
// loses and lets the white show, approximating the game's stencil crop (the near-black upper
// eye was the card padding showing through, diagnosed 2026-09-01). Calibration constant.
const HGRP_EYE_DEPTH_OFFSET: f32 = 0.003;

@vertex
fn vs_main(input: GLTFVertexInput) -> GLTFVertexOutput {
    var output: GLTFVertexOutput;

    let morphed = gltf_morph(input.vertex_index, input.position, input.normal);
    let skin = gltf_skin_matrix(input.joints_0, input.weights_0);
    let world_position = mvp.model_matrix * skin * vec4<f32>(morphed.position, 1.0);
    output.world_position = world_position.xyz;

    let to_camera = normalize(mvp.camera_pos - world_position.xyz);
    let biased = world_position.xyz + to_camera * (HGRP_EYE_DEPTH_OFFSET * hgrp_model_scale());
    output.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(biased, 1.0);

    let skinned_normal = (skin * vec4<f32>(morphed.normal, 0.0)).xyz;
    output.world_normal = normalize((mvp.normal_matrix * vec4<f32>(skinned_normal, 0.0)).xyz);
    if length(input.tangent.xyz) > 0.0 {
        let skinned_tangent = (skin * vec4<f32>(input.tangent.xyz, 0.0)).xyz;
        output.world_tangent =
            normalize((mvp.model_matrix * vec4<f32>(skinned_tangent, 0.0)).xyz);
        output.world_bitangent = cross(output.world_normal, output.world_tangent) * input.tangent.w;
    } else {
        output.world_tangent = vec3<f32>(1.0, 0.0, 0.0);
        output.world_bitangent = vec3<f32>(0.0, 0.0, 1.0);
    }

    let st = hgrp_material.base_map_st;
    output.uv0 = hgrp_unity_st(input.texcoord_0, st);
    output.uv1 = input.texcoord_1;
    output.color = input.color_0;

    return output;
}

@fragment
fn fs_main(
    raw: GLTFVertexOutput,
    @builtin(front_facing) front_facing: bool,
) -> @location(0) vec4<f32> {
    let input = hgrp_face_frame(raw, front_facing);
    let dissolve_edge = hgrp_character_dissolve(
        input.uv0,
        input.uv1,
        input.world_position,
        mvp.view_matrix,
        hgrp_object_origin(),
    );
    let shaded = hgrp_shade_eye(
        input.uv0,
        input.world_normal,
        input.world_tangent,
        input.world_bitangent,
        input.world_position,
        dissolve_edge,
    );
    return hgrp_debug_view(shaded, input.uv0);
}
