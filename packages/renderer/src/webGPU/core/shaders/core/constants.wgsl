// Core constants and defines for all shaders

// Mathematical constants
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const HALF_PI: f32 = 1.57079632679;
const EPSILON: f32 = 0.00001;

// Color space constants
const GAMMA: f32 = 2.4;
const GAMMA_RECIPROCAL: f32 = 0.416666667;
const SRGB_THRESHOLD: f32 = 0.0031308;

// Lighting constants
const DEFAULT_LIGHT_DIRECTION: vec3<f32> = vec3<f32>(0.5, 1.0, 0.5);
const AMBIENT_FACTOR: f32 = 0.1;

// Multi-directional lighting constants
// Key light: a strong light from the upper right
const MAIN_LIGHT_DIRECTION: vec3<f32> = vec3<f32>(0.5, 1.0, 0.5);
const MAIN_LIGHT_COLOR: vec3<f32> = vec3<f32>(1.0, 1.0, 0.95);
const MAIN_LIGHT_INTENSITY: f32 = 1.0;

// Fill light: a soft light from the front left that lifts the far side
const FILL_LIGHT_DIRECTION: vec3<f32> = vec3<f32>(-0.3, 0.5, 0.8);
const FILL_LIGHT_COLOR: vec3<f32> = vec3<f32>(0.8, 0.9, 1.0);
const FILL_LIGHT_INTENSITY: f32 = 0.4;

// Back light: a faint light from behind that keeps the dark side off black
const BACK_LIGHT_DIRECTION: vec3<f32> = vec3<f32>(0.0, 0.2, -0.8);
const BACK_LIGHT_COLOR: vec3<f32> = vec3<f32>(0.6, 0.7, 0.9);
const BACK_LIGHT_INTENSITY: f32 = 0.2;

// Ambient intensity
const ENVIRONMENT_LIGHT_INTENSITY: f32 = 0.3;

// Texture sampling constants
const MAX_MIP_LEVEL: f32 = 12.0;
