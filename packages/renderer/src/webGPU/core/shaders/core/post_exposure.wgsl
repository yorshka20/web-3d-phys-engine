// The factor that leaves a color as authored through the post pass's exposure (a material's
// _IgnorePostExposure): the color is written pre-divided by it. Needs the group-3
// `scene_lighting`.
fn post_exposure_scale(ignore_post_exposure: f32) -> f32 {
    return mix(1.0, 1.0 / max(scene_lighting.env_params.z, 1e-3), ignore_post_exposure);
}
