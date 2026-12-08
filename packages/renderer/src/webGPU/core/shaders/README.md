# Shader Composition System

This directory contains the modular shader system for the WebGPU 3D Physics Engine. The system is designed to support code reuse, maintainability, and efficient shader compilation.

## Architecture Overview

### 1. Fragment-Based Design

- **Core fragments** (`core/`): Essential structures, types, and constants
- **Math fragments** (`math/`): Mathematical utility functions
- **Lighting fragments** (`lighting/`): Lighting model implementations
- **Binding fragments** (`bindings/`): WebGPU binding group definitions
- **Material shaders** (`materials/`): Complete shader implementations
- **Pass fragments** (`passes/`): Rendering pass implementations

### 2. Composition System

Shaders are composed at runtime by the `ShaderCompiler` using the `includes` array in `ShaderModule` definitions:

```typescript
const shaderModule: ShaderModule = {
  id: 'coordinate_shader',
  sourceFile: 'Coordinate.wgsl',
  includes: [
    'core/uniforms.wgsl', // Time and MVP uniforms
    'core/vertex_types.wgsl', // Vertex input/output structures
    'bindings/simple_bindings.wgsl', // Binding group definitions
  ],
  // ... other properties
};
```

### 3. Registry System

All shader fragments are managed through `registry.ts`: `shaderFragmentRegistry` globs every
`.wgsl` under this directory (`import.meta.glob`, inlined as strings by the Vite
`wgsl-loader`, which strips every comment on the way in — line numbers kept — so the strings
that reach `createShaderModule` and the bundle carry no comment text) and keys it by its path relative to `shaders/` — `core/uniforms.wgsl`,
`lighting/scene_light.wgsl`. Dropping a file into the tree is its registration. Lookups go
through `resolveShaderFragment(path, families)`, which falls back to the material families'
fragments: their own files, and those a family **generates on demand** under `generated/`
(struct declarations, per-permutation `@group(2)` bindings, off-stubs — section 4).

Shader modules (a source file + includes + render state) are declared by factories in
`create.ts` and listed once in `createShaderModules()`; `ShaderManager` registers that list and
**compiles a module on first use** with the defines it declares. Nothing is compiled at startup.
An id the catalog does not list is handed to `createDerivedShaderModule(id)`, which asks the
material families (`MaterialFamily.deriveShaderModule`): HGRP material and pass shaders are
derived from their permutation id (`hgrp_skin_shader+ramp+shadowLut`) the first time a pipeline
asks for them, so only the permutations the scene resolves to exist.

```typescript
import { resolveShaderFragment, shaderFragmentRegistry } from './registry';

// Get available (materialized) fragments
const fragments = Array.from(shaderFragmentRegistry.keys());

// Get fragment content — files and generated fragments alike
const uniformsContent = resolveShaderFragment('core/uniforms.wgsl');
```

### 4. Material family shaders

A material family defined outside the renderer (`MaterialFamily`, `core/materialFamily.ts`)
keeps its own WGSL in its own package, in this directory's key space: its files and the
fragments it generates resolve through `MaterialFamily.shaderFragment`, after this tree's files,
so an include path names one fragment whichever tree holds it. The HGRP family's shaders, their
subsystem hooks and their generated fragments are described in
`packages/hgrp/src/render/shaders/README.md`.

### 5. Particle shaders

A particle shader's vertex stage takes `ParticleVertexInput` (`core/particle_instance.wgsl`) and
calls `particle_expand` (`core/particle_expand.wgsl`), which places the shape — unit quad or
particle mesh — around the instance in world space for the batch's render mode and alignment and
maps its uv onto the texture-sheet frame. It reads the camera from group 1 binding 0 (the MVP
struct with an identity model) and the batch from group 1 binding 4
(`bindings/particle_bindings.wgsl`); `create.ts` `PARTICLE_VERTEX_INCLUDES` is the include set.
Groups 2/3 are the material family's. Pipelines are built by the particle stage
(`webGPU/renderer/particles/`), not through the semantic mesh pipeline key.

### 6. Compute shaders

A compute shader is a catalog module like any other (`type: 'compute'`, no render state), split
the same way so every kernel can share its pieces: its structs in `core/` (`cloth_types.wgsl`,
`collider_types.wgsl`, `palette_patch_types.wgsl`), its `@group(0)` declarations in `bindings/`
(one file per pipeline layout), binding-free functions in `math/` (`quaternion.wgsl`,
`collision.wgsl`), and only the entry point plus the helpers that read its bindings in
`compute/`. A stage takes the compiled module from `ShaderManager.getShaderModule(id)`; the GPU
tests compile the same catalog module through `composeShaderSource` (`compose.ts`), the one
composition the compiler uses too. Design: kb `design/engine-architecture/compute-pass.md`.

## Directory Structure

```
shaders/
├── core/                    # Core shader fragments
│   ├── uniforms.wgsl       # Uniform structures (Time, MVP, Material)
│   ├── unity_uv.wgsl       # Unity-space UV flip and _ST tiling
│   ├── post_exposure.wgsl  # the pre-division that leaves a color as authored through the exposure
│   ├── vertex_types.wgsl   # Vertex input/output structures
│   ├── constants.wgsl      # Global constants
│   ├── gltf_morphing.wgsl  # glTF morph targets (group-1 bindings 2/3, applied before skinning)
│   ├── gltf_skinning.wgsl  # glTF linear-blend skinning (group-1 joint palette)
│   ├── particle_instance.wgsl # Particle vertex input (shape + instance record), batch uniforms
│   ├── particle_expand.wgsl   # particle_expand(): Shuriken's per-mode vertex expansion to world space
│   ├── cloth_types.wgsl    # Bone cloth step, particle, chain and state structs
│   ├── collider_types.wgsl # Sphere / capsule / plane collider
│   ├── palette_patch_types.wgsl # Joint palette patch entries
│   └── types.wgsl          # Type aliases
├── math/                   # Mathematical utilities
│   ├── color.wgsl         # Color space conversions
│   ├── geometry.wgsl      # Geometry calculations
│   ├── vector.wgsl        # Vector operations
│   ├── noise.wgsl         # Noise functions
│   ├── quaternion.wgsl    # Quaternion rotate / multiply / scale / between / to-matrix
│   └── collision.wgsl     # collide(): push a sphere out of a collider
├── lighting/               # Lighting models
│   ├── phong.wgsl         # Phong lighting
│   ├── pbr.wgsl           # Physically-based rendering
│   ├── toon.wgsl          # Toon shading
│   ├── scene_light.wgsl   # Scene key light direction and baked environment (SH, cube, BRDF fit)
│   ├── default_lit.wgsl   # Default Lit BRDF (GGX / Smith / Schlick), the instanced batches' and the GBuffer effect shaders'
│   ├── character_shadow.wgsl # Character self-shadow map lookup (the shading frame group's map)
├── bindings/               # Binding group definitions
│   ├── pmx_bindings.wgsl  # PMX model bindings
│   ├── water_bindings.wgsl # Water material bindings
│   ├── fire_bindings.wgsl # Fire material bindings
│   ├── simple_bindings.wgsl # Basic bindings
│   ├── shading_frame_bindings.wgsl # Group 3 of the scene-lit pipelines: scene depth, SceneLighting, lights, shadow map, environment, debug view
│   ├── particle_bindings.wgsl # Group-1 binding 4: the particle batch uniforms
│   ├── cloth_simulate_bindings.wgsl # Group 0 of the cloth simulate kernel
│   └── palette_patch_bindings.wgsl  # Group 0 of the palette patch kernel
├── materials/              # Complete material shaders
│   ├── PMXMaterial.wgsl   # PMX model material
│   ├── WaterMaterial.wgsl # Water animation material
│   ├── FireMaterial.wgsl  # Fire effect material
│   ├── Coordinate.wgsl    # Coordinate visualization
│   ├── Checkerboard.wgsl  # Checkerboard pattern
│   ├── Emissive.wgsl      # Emissive material
│   ├── Pulsewave.wgsl     # Pulsewave effect
│   └── ParticleUnlit.wgsl # Unlit particle (texture sheet x instance color, premultiplied)
├── passes/                 # Rendering passes
│   ├── forward.wgsl       # Forward rendering
│   ├── mipmap.wgsl        # One mip level from the one above (TextureManager.generateMipmaps)
│   ├── deferred.wgsl      # Deferred rendering
│   ├── environment_bake.wgsl # Environment → IBL cubemap (GGX mips) + L1 SH probe (EnvironmentBakePass)
│   └── shadow.wgsl        # Shadow mapping
├── compute/                # Compute entry points
│   ├── cloth_simulate.wgsl # Bone cloth: one workgroup per character
│   └── palette_patch.wgsl  # Simulated joints into a skin's joint palette
├── compose.ts             # composeShaderSource(): includes + runtimeParams + main file
├── types/                  # TypeScript definitions
│   └── material.ts        # ShaderModule interfaces and factories
├── registry.ts            # Shader fragment registry
└── test-composition.ts    # Composition testing utilities
```

## Usage Examples

### Creating a New Shader Module

1. **Define the shader interface** in `types/material.ts`:

```typescript
export interface MyShaderModule extends ShaderModule {
  id: 'my_shader';
  sourceFile: 'MyShader.wgsl';
  includes: ['core/uniforms.wgsl', 'math/color.wgsl'];
  compilationOptions: {
    vertexFormat: ['full'];
    defines: { ENABLE_FEATURE: true };
  };
}
```

2. **Create the factory function**:

```typescript
export function createMyShaderModule(): MyShaderModule {
  return {
    id: 'my_shader',
    sourceFile: 'MyShader.wgsl',
    includes: ['core/uniforms.wgsl', 'math/color.wgsl'],
    // ... other properties
  };
}
```

3. **Add the shader file** to `materials/MyShader.wgsl`:

```wgsl
// This file contains only the main shader logic
// All common structures and functions are included via includes

@vertex
fn vs_main(input: FullVertexInput) -> FullVertexOutput {
  // Vertex shader logic
}

@fragment
fn fs_main(input: FullVertexOutput) -> @location(0) vec4<f32> {
  // Fragment shader logic using included functions
}
```

4. **Registration is automatic** — the file is picked up by the `registry.ts` glob under its
   path relative to `shaders/` (`materials/MyShader.wgsl`).

5. **Wire it up** — add the factory to the `createShaderModules()` catalog in `create.ts`.
   `ShaderManager` registers the catalog and compiles the module the first time a pipeline
   asks for `customShaderId: 'my_shader'`. (A material family whose shaders are derived from
   an id, like HGRP's permutations, derives them in its `deriveShaderModule`.)

### Compiling Shaders

```typescript
import { ShaderCompiler } from './ShaderCompiler';
import { createMyShaderModule } from './types/material';

const compiler = new ShaderCompiler();
const shaderModule = createMyShaderModule();

// Compile with custom defines
const result = compiler.compileShader(shaderModule, {
  defines: { ENABLE_DEBUG: true },
});

if (result.success) {
  const compiledShader = result.compiledShader;
  // Use the compiled shader
}
```

## Best Practices

### 1. Fragment Organization

- Keep fragments focused on a single responsibility
- Use descriptive names that indicate the fragment's purpose
- Place common functionality in appropriate core fragments

### 2. Include Management

- Always include necessary core fragments first
- Group related includes together (core → math → lighting → bindings)
- Avoid circular dependencies between fragments

### 3. Naming Conventions

- Use lowercase with underscores for file names
- Use PascalCase for struct names
- Use camelCase for function names
- Use UPPER_CASE for constants

### 4. Performance Considerations

- Cache compiled shaders when possible
- Minimize the number of includes to reduce composition time
- Select optional features by composing the include list (hook fragment vs off-stub, as the
  HGRP family's subsystem hooks do) rather than `#ifdef` — the preprocessor is a single non-nesting regex

## Testing

Use the test utilities in `test-composition.ts` to verify shader composition:

```typescript
import { testShaderComposition } from './test-composition';

// Run composition tests
testShaderComposition();
```

## Migration Guide

When migrating from monolithic shader files:

1. **Extract common structures** to appropriate core fragments
2. **Move utility functions** to math fragments
3. **Separate binding definitions** to binding fragments
4. **Update ShaderModule includes** to reference new fragments
5. **Test composition** to ensure all dependencies are resolved

## Troubleshooting

### Common Issues

1. **Missing fragments**: Ensure all includes are registered in `shaderFragmentRegistry`
2. **Circular dependencies**: Avoid including fragments that depend on each other
3. **Type mismatches**: Verify that vertex formats match between shaders and includes
4. **Binding conflicts**: Ensure binding group numbers don't conflict between includes

### Debug Tools

- Use `getAvailableFragments()` to list all registered fragments
- Use `getFragmentContent()` to inspect fragment contents
- Use `validateShaderModule()` to check for missing dependencies
- Use `getCompositionPreview()` to estimate compilation size and complexity
