// VFXRefract chromatic split (_USE_RBOFFSET, dump variant b178; material/hgrp/subsystems.ts
// refractRbOffset): channels of the further-offset read(s) (hgrp_vfxrefract_split) pushed into
// the color by _RBIntensity, which may exceed 1 and extrapolate.
fn hgrp_vfxrefract_rb_offset(uv: vec2<f32>, base: vec3<f32>, offset: vec2<f32>) -> vec3<f32> {
    let split = hgrp_vfxrefract_split(uv, base, offset);
    return max(mix(base, split, vec3<f32>(hgrp_vfxrefract.rb_intensity)), vec3<f32>(0.0));
}
