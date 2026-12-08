// The VFXDecal types (materials/HGRPVfxDecal.wgsl) and the vertex helpers its two vertex entries
// (core/hgrp_vfxdecal_mesh_vertex.wgsl, core/hgrp_vfxdecal_particle_vertex.wgsl) build the
// varyings with.

// The box rides in the varyings, flat: its axes (the columns of its world transform, engine
// frame, each scaled by the box size) with the centre in w. A mesh renderer's box is its model
// matrix; a particle's is its rotation, size and center (core/hgrp_vfxdecal_*_vertex.wgsl).
struct HGRPEffectVaryings {
    @builtin(position) position: vec4<f32>,
    @location(0) world_position: vec3<f32>,
    @location(1) @interpolate(flat) box_x: vec4<f32>,
    @location(2) @interpolate(flat) box_y: vec4<f32>,
    @location(3) @interpolate(flat) box_z: vec4<f32>,
    // The particle's custom1.xyz (zero on a mesh): read through hgrp_vfxdecal_custom
    @location(4) @interpolate(flat) custom: vec4<f32>,
    // Multiplies _DecalBaseColor: the particle color, white on a mesh
    @location(5) @interpolate(flat) tint: vec4<f32>,
}

// What scrolls each layer by its custom-data speed (_<Layer>UVSpeed.zw) and shifts the
// dissolve schedule. On a mesh renderer: the material's _<Layer>CustomData; on a particle the
// reference reads custom1 instead — x the main layer, y every other layer, z added to
// _DissolveScheduleOffset. The vertex entry included with the material defines
// hgrp_vfxdecal_custom, the one place the two differ.
struct HGRPVfxDecalCustom {
    main: f32,
    mask: f32,
    blend: f32,
    disturb: f32,
    dissolve: f32,
    schedule: f32,
}

// A decal layer's UV sources: the box xz (Unity's v-up UV space), the box-local point the
// polar set is built from, and the custom-data scrolls
struct HGRPVfxDecalUv {
    mesh: vec2<f32>,
    local: vec3<f32>,
    custom: HGRPVfxDecalCustom,
}

struct HGRPVfxDecalBox {
    axes: mat3x3<f32>,
    center: vec3<f32>,
}

fn hgrp_vfxdecal_vertex(
    world_position: vec3<f32>,
    box: HGRPVfxDecalBox,
    custom: vec4<f32>,
    tint: vec4<f32>,
) -> HGRPEffectVaryings {
    var out: HGRPEffectVaryings;
    out.position = mvp.projection_matrix * mvp.view_matrix * vec4<f32>(world_position, 1.0);
    out.world_position = world_position;
    out.box_x = vec4<f32>(box.axes[0], box.center.x);
    out.box_y = vec4<f32>(box.axes[1], box.center.y);
    out.box_z = vec4<f32>(box.axes[2], box.center.z);
    out.custom = custom;
    out.tint = tint;
    return out;
}

fn hgrp_vfxdecal_box(input: HGRPEffectVaryings) -> HGRPVfxDecalBox {
    return HGRPVfxDecalBox(
        mat3x3<f32>(input.box_x.xyz, input.box_y.xyz, input.box_z.xyz),
        vec3<f32>(input.box_x.w, input.box_y.w, input.box_z.w),
    );
}
