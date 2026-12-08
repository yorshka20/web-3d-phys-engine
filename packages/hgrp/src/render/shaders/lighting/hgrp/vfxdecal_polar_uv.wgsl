// The UV a VFXDecal layer reads (_UsePolarUV; render/material/subsystems.ts decalPolarUv): the
// polar set about the box's vertical axis — (angle from +z, turned to 0..1, radius × 2) — where
// the layer's switch is 2, the box xz otherwise.
fn hgrp_vfxdecal_uv(uv: HGRPVfxDecalUv, switch_uv: f32) -> vec2<f32> {
    let polar = vec2<f32>((atan2(uv.local.x, uv.local.z) + PI) / TWO_PI, length(uv.local.xz) * 2.0);
    return select(uv.mesh, polar, switch_uv == 2.0);
}
