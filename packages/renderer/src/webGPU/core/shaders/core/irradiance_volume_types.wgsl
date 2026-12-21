// frame/types.ts InstanceIrradiance, packed by renderer/instancing/surroundings.ts
struct IrradianceVolume {
    // xyz: the first probe, world space; w: probes per world unit, 0 for a batch without a volume
    origin: vec4<f32>,
    // xyz: how many probes along each axis; w: what brings its reference irradiance to 1
    size: vec4<f32>,
}
