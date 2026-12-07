// VFXDecal's angle blend (_USE_NORMALBLEND; material/hgrp/subsystems.ts decalNormalBlend):
// pow(sat(box up · scene normal), AngleBlendFallOff). The reference reads the scene normal from
// its GBuffer; here it is the reconstructed surface's geometric normal, from the screen
// derivatives of its world position, turned toward the camera — so it must run in uniform
// control flow, and it does not see normal maps.
fn hgrp_vfxdecal_normal_blend(world: vec3<f32>) -> f32 {
    let p = hgrp_vfxdecal;
    let n = normalize(cross(dpdx(world), dpdy(world)));
    let facing = select(n, -n, dot(n, mvp.camera_pos - world) < 0.0);
    let up = normalize(mvp.model_matrix[1].xyz);
    return pow(clamp(dot(up, facing), 0.0, 1.0), p.angle_falloff);
}
