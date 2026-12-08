# HGRP family shaders

The HGRP material family's WGSL. Paths here share the renderer's fragment key space (relative to
`packages/renderer/src/webGPU/core/shaders/`): `fragments.ts` globs this tree, and the family
resolves its files, then the fragments its contract generates (`render/material/wgsl.ts`), after
the renderer's own (`MaterialFamily.shaderFragment`). An include of an engine fragment
(`core/uniforms.wgsl`, `lighting/scene_light.wgsl`, `bindings/shading_frame_bindings.wgsl`) is
written exactly as in an engine shader.

## Generated fragments

The material contract (`render/material/wgsl.ts`) generates, under `generated/`, the uniform
structs, one group-2 binding block per shader permutation, one off-stub per static subsystem and
the per-permutation material debug view `hgrp_debug_view` that switches over exactly the slots
the permutation binds — so the WGSL declarations, the bind group layout and the CPU packer share
one declaration table.

Samplers of group 2: the character family samples through two shared samplers, `base_sampler`
(linear repeat) and `ramp_sampler` (linear clamp), standing in for the inline sampler states its
shaders name. The effect variants (`HGRP_TEXTURE_SAMPLED_VARIANTS` in `render/material/textures.ts`)
sample each slot through its own `<texture>_sampler`, built from the texture's exported import
settings (`material.samplers`, `TextureManager.getUnitySampler`) — sample an effect slot through
anything else and its authored wrap is lost.

## Subsystem hooks

The HGRP shading core (`lighting/hgrp_npr.wgsl`, `lighting/hgrp_eye_shading.wgsl`) and the
material shaders (`materials/HGRP*.wgsl`) call the hook functions of the static subsystems —
each subsystem's `hooks` list in `render/material/subsystems.ts` names them — without
knowing whether the subsystem is on. The permutation's include list supplies either the hook's
fragment (`lighting/hgrp/<subsystem>.wgsl`, which samples the subsystem's texture) or a
generated off-stub whose signature is copied from that fragment and whose body returns the
neutral value declared in `render/material/subsystems.ts`. No `#ifdef`, no `select(..., gate)`:
a disabled subsystem's texture is not declared, not bound and never sampled.

Hooks belong to a **shading family** (`render/material/wgsl.ts`): the CharacterNPR core is
shared by the cloth, skin, hair and eye variants and calls every hook any of them has; the
general effect shader `materials/HGRPVfxBase.wgsl` (HGRP/Effect/VFXBaseV2) is a family of its
own, whose hooks are its `_SAMPLE_TEXn` layers (`lighting/hgrp/vfxbase_*.wgsl`). A permutation
carries its own family's hooks only. The effect shaders (`HGRPVfxBase`, `HGRPVfxIce`,
`HGRPVfxRefract`, `HGRPVfxRadialBlur`, `HGRPVfxAdvance`) each form a family of their own and share
`core/hgrp_vfx_common.wgsl` (layer-UV rotation, view depth of the depth prepass, screen UV,
near-camera fade; the exposure pre-division is the engine's `core/post_exposure.wgsl`). Refract and RadialBlur sample `scene_color_copy` (group 3
binding 9), the scene color copied before the distortion pass draws them. VFXDitherAlpha and
LitEffect (`HGRPVfxDitherAlpha`, `HGRPLitEffect`) are authored as GBuffer shaders; here they
shade forward through `lighting/default_lit.wgsl`, a Default Lit BRDF (GGX / Smith /
Schlick) over the
scene light and the baked environment of `lighting/scene_light.wgsl`.
VFXDitherAlphaNoLighting (`HGRPVfxDitherAlphaNoLighting`) is the same dithered cut under an unlit
color pass, on VFXDitherAlpha's uniform block and disturb hook; the cut itself is
`hgrp_vfx_dither_keep` in `core/hgrp_vfx_common.wgsl`. VFXWater
(`HGRPVfxWater`) is lit forward by its own model over the same GGX lobe (`ggx_d_vis`).
Layer UVs and the disturb offset these shaders share are `hgrp_vfx_layer_uv` and
`hgrp_vfx_disturb_offset` in `core/hgrp_vfx_common.wgsl`.

Every HGRP UV formula runs in Unity's v-up UV space, because the materials' `_ST` offsets, scroll
speeds, rotations and texture-read offsets are authored there while engine UVs run v-down.
`core/unity_uv.wgsl` (in every HGRP module) holds the flip, `unity_uv`, and
`unity_st` for a plain tiling: a shader flips its UV sets in, writes the authored UV formula
as is, and flips each sample coordinate back. Screen-space UVs are not flipped: the authored
fragment position is top-left based, like WebGPU's.

Each effect variant's vertex entries are listed once, in `render/shaderModules.ts`
`HGRP_EFFECT_VERTEX_ENTRIES` (mesh and, where the asset set draws the shader on particles, particle).
Refract and RadialBlur share `core/hgrp_effect_{mesh,particle}_vertex.wgsl`; VFXIce has a mesh
entry only; DitherAlpha and LitEffect share `core/hgrp_lit_effect_{mesh,particle}_vertex.wgsl`
over `core/hgrp_lit_effect.wgsl`, and their entry's `lit` flag adds the Default Lit includes;
VFXWater's `core/hgrp_vfxwater_{mesh,particle}_vertex.wgsl` add its vertex offset and feed the
same varyings. The entity VFX overlay shaders VFXCharacterOutline and VFXCharacterGrowing
(`HGRPVfxCharacterOutline`, `HGRPVfxCharacterGrowing`) draw on the host character's mesh only;
their mesh entries carry their own varyings — the outline's moves the vertex into an inverted
hull in clip space, the growing one adds a view-plane jitter inside the cut-off band.
`materials/HGRPLeaf.wgsl` (HGRP/Foliage/Leaf, the leaves and the flowers effects hold) reuses
the lit mesh entry and shades through its own two-sided foliage model, built on the Default Lit
lobe; its `_NORMAL_MAP` keyword is `lighting/hgrp/leaf_normal_map.wgsl`.

`materials/HGRPVfxAdvance.wgsl` (HGRP/Effect/VFXAdvance, the entity effect overlays drawn on a
host character's mesh): its keywords are `lighting/hgrp/vfxadvance_*.wgsl`,
and it reuses VFXBaseV2's polar UV, screen UV and fresnel subsystems — the hook keeps its name
and signature, and a variant include (`subsystems.ts` `variants`) reads VFXAdvance's uniform
block instead.

VFXBaseV2 has two vertex entries over one fragment stage: `core/hgrp_vfxbase_mesh_vertex.wgsl`
(the glTF mesh stage) and `core/hgrp_vfxbase_particle_vertex.wgsl` (the particle expansion of
`core/particle_expand.wgsl`). A particle draw's id is
`hgrp_vfxbase_particle_shader@<streams><permutation suffix>`; the streams are the renderer
vertex streams that land in TEXCOORD0/1, and `render/material/particle.ts` — the one place that
maps them — generates the TEXCOORD builder (`generated/hgrp_particle_streams_<streams>.wgsl`).

Only those permutation-specific sources may call a hook. `lighting/hgrp_lighting.wgsl` stays
hook-free because the outline pass includes it without any hook or off-stub — a library
function that needs a hook's result takes it as a parameter (`hgrp_ibl`'s `cube`).
