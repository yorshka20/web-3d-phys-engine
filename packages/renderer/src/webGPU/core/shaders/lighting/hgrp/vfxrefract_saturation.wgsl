// VFXRefract saturation (_USE_SATURATION, dump variants b216 / b220; material/hgrp/subsystems.ts
// refractSaturation): the masked color lerped from its luma by _SaturationValue, then toward
// _ColorRamp × _ColorIntensity by _ColorBlendIntensity; the ramp is read at (luma, 1) through
// its _ST. Before the blend factor and the clamp.
fn hgrp_vfxrefract_saturation(rgb: vec3<f32>) -> vec3<f32> {
    let p = hgrp_vfxrefract;
    let luma = dot(rgb, vec3<f32>(0.2126729, 0.7151522, 0.072175));
    let ramp_uv = vec2<f32>(luma, 1.0) * p.color_ramp_st.xy + p.color_ramp_st.zw;
    let ramp = textureSample(color_ramp, color_ramp_sampler, hgrp_unity_uv(ramp_uv)).rgb;
    return mix(mix(vec3<f32>(luma), rgb, p.saturation), ramp * p.color_intensity, p.color_blend_intensity);
}
