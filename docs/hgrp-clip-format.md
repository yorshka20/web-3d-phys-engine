# HGRP animation clips — file format and delivery

How an animation clip reaches the engine, written for whoever produces clips (an export tool,
an agent driving Unity) rather than for the renderer. The engine side is
`packages/renderer/src/assets/gltfAnimations.ts`; the producer is `scripts/hgrp/convert.mjs`
(the bake is `tools/hgrp-cook`), which bakes the export's clip FBX files; the golden reference is
`packages/web-client/assets/hgrp/pelica/clips/A_actor_pelica_gacha_ani.glb`.

## 1. What a clip file is

One clip = one **glTF 2.0 binary (`.glb`)** containing

- the character's **node hierarchy** (names, parent/child links, rest translation / rotation /
  scale), with **no meshes, skins, materials, textures or cameras**;
- exactly **one `animation`**, named after the clip.

It is a plain glTF file: any glTF tool can open it. It carries its own node hierarchy because
glTF animation channels can only address nodes inside their own document; the engine joins the
clip onto the character model by **node path** (§3), never by index.

Placement and naming:

```
packages/web-client/assets/hgrp/<actor>/clips/<clipName>.glb
packages/web-client/assets/hgrp/_common/<bodyType>/clips/<clipName>.glb
```

`<actor>` is the export's character id (`pelica`, `laevat`, `ardelia`, …), `<clipName>` the
Unity AnimationClip name (`A_actor_pelica_gacha_ani`); the `_common` folders hold the sets
shared by body type, baked on one actor's rig. Beside the files, `clips/index.json` lists each
clip's `name`, `duration`, `fps`, `joints`, `drivesBody` (whether it keys the body's root
joint; an overlay that only moves cloth or hair is never a character's starting clip) and
`humanoid` (the body was solved from Unity muscle curves, §6). The web client discovers every
file matching those patterns at build time; nothing has to be registered. The model glb is
never modified for a clip.

Every clip on the stage is one **pool**: a character lists the clips in its own folder first
(bare name; `A_actor_pelica_gacha_ani` sorts before its `_loop`), then the body-type sets and
every other character's as `<folder>/<clipName>`. A clip's file is fetched and joined the first
time it is selected, not when the character loads. A clip baked against one rig plays on any
rig through the shared `Bip001` bone chain; bones the target rig lacks are dropped.

## 2. Animation data

| Item | Requirement |
| --- | --- |
| Channels | `translation` (VEC3, metres), `rotation` (VEC4 quaternion x y z w), `scale` (VEC3). No `weights`. |
| Interpolation | `LINEAR` or `STEP`. `CUBICSPLINE` is accepted but nothing produces it. |
| Time | Sampler input in **seconds** from 0, float32, strictly increasing. Sample at the clip's native rate (30 or 60 fps) and reduce keys if you like; the golden clip is 60 fps reduced to ~0.1 keys per channel-frame. |
| Coverage | Every driven bone gets its channels; undriven bones simply keep the rest pose stored in the clip's nodes (which must equal the model's, §3). |
| Root motion | Keep it. `Bip001` (pelvis) translation is animated; the scene root is not. |
| Count | One animation per file. A file with several is accepted (they attach as `<name>#i`) but is not the convention. |
| Encoding | Plain float accessors, or `EXT_meshopt_compression` (decoded at load; quantized outputs such as normalized int16 rotations are read normalized). The converter writes the latter (`scripts/hgrp/clip-io.mjs`). |
| Key reduction | If you reduce keys, bound the error in **world space**, not per channel: a joint's error moves everything it carries, and independent per-joint errors sum along a chain into a visible jitter at hair, tails and held props. The converter keeps every point a joint carries within 0.1 mm (`tools/hgrp-cook/src/bake.rs` `ERROR_BOUND`). |

## 3. Node hierarchy and the path rule

The engine matches a clip node to a model node by its **path below the scene root**: the node
names from the first level under the scene root down to the node, joined with `/`. The scene
root's own name is ignored, so a clip exported under another prefab name still matches.

For Pelica (`packages/web-client/assets/hgrp/pelica/pelica.glb`):

```
chr_0004_pelica_uimodel            <- scene root, not part of any path
└── Root                           path "Root"
    ├── Bip001                     path "Root/Bip001"
    │   └── Bip001_Pelvis          path "Root/Bip001/Bip001_Pelvis"
    │       └── Bip001_Spine … Bip001_L_Hand … wep_L
    ├── IK_Root / IK_Weapon_L_001 / …
    └── (mesh nodes — absent in a clip file)
```

Rules:

- Node **names must equal the model glb's** (they come from the FBX: `Bip001_L_Hand`, `wep_L`,
  `L_skirtA_01_jnt`, …). A name that does not exist on the model is dropped with a count in the
  console; a typo or a renamed socket silently loses that bone's motion.
- Include the **whole skeleton**, not only the driven bones: the engine reads the rest pose of
  undriven nodes from the clip file's nodes, and a missing node breaks the paths of everything
  below it.
- Duplicate bone names inside one rig (Pelica's weapon decos each carry a `Root` / `Root_M`)
  were renamed `Root.001` / `Root_M.001` by Blender on the model side. The bake matches by
  hierarchy path with that suffix stripped, so a clip keeps the plain names; a clip written as
  glTF directly (route B) has to use the model glb's names.

A character's fixed props (`attachments.json` mounts, scripts/hgrp/README.md step 8: deco and
staticWeapon) are part of its node hierarchy, so their nodes appear in every clip of the
character, at rest when undriven. Its weapon is not: a weapon of the library is a model of its
own, carried by the posed socket node. A prop's own animation is a file of its own,
`clips/props/<mount>/<clip>.glb`, whose channels target the grafted nodes by their full paths
(`chr_0016_laevat_deco_1/Root/bingqilin_move_jnt`); the Animator state the
character plays decides which prop clip plays beside it (`animator.json`, scripts/hgrp/README.md
step 8).

## 4. Coordinate frames — the part that is easy to get wrong

The model glb was produced by Blender (FBX import → glTF export). Blender parks the Z-up → Y-up
conversion as a **+90° rotation about X on the scene root node** and builds every joint's frame
from the skin clusters' bind matrices, re-oriented per bone. Unity's rig and this glTF also
differ by a **mirror through the YZ plane**. A clip's channel values must land in the *same
node-local frames as the model glb*, or the character folds in half.

Two ways to guarantee that:

**Route A — an FBX clip through `convert.mjs` (recommended, what the export does).** Write the
clip as an FBX holding the character's node hierarchy and one animation take, and put it at
`<export-root>/<actor>/clips/<clipName>.fbx` with an `ok` row (`name`, `file`) in
`clips/manifest.json`, whose `animator` names the prefab root node. `convert.mjs` evaluates the
FBX itself (`fbx-anim.mjs`), takes the bind pose from the **character FBX's skin clusters**, and
re-expresses every driven node in the glb's joint frames — no axis math on the producer's side.
Requirements for the FBX:

- the same exporter conventions as the character FBX: Y-up, `UnitScaleFactor` 100 over metre
  geometry, the same mirror, the same node names;
- node transforms as plain `Lcl Translation` / `Lcl Rotation` (Euler XYZ, degrees) /
  `Lcl Scaling` — no pivots, pre-/post-rotations or other rotation orders;
- one animation take; keys at 30 or 60 fps. Sparse keys are accepted — rotation is interpolated
  as quaternions between them — but the faithful way is to bake every frame, since the source
  curves' tangents are lost in an FBX Euler curve;
- the full skeleton, meshes optional (nothing in the file but nodes and curves is read).

**Route B — glTF written directly.** Only if the tool already speaks glTF. Then the file must
reproduce the model glb's node hierarchy *and rest TRS* (copy them from the model glb, or from
the golden clip), and channel values must be expressed in those node frames. The joint frames
are Blender's, not Unity's, so a value cannot be copied over from a Unity local TRS: either
re-express world transforms through the glb's rest the way the converter's bake (`tools/hgrp-cook`) does, or take the
first producer's shortcut — the mirror `translation (x, y, z) -> (-x, y, z)`,
`rotation (x, y, z, w) -> (x, -y, -z, w)`, scale unchanged, applied to every Unity local TRS,
with `Root` driven by the constant rotation `(-0.7071, 0, 0, 0.7071)` (the inverse of the scene
root's +90° X) so that the Unity frames line up under it and every joint below is keyed in
those frames. Either way, validate against the golden clip (§5): the world positions of
`Bip001`, `Bip001_Head` and the hands must agree to millimetres at t = 0
(`Bip001` at `(-0.028, 0.925, -0.811)` m).

## 5. Validation

```bash
node scripts/hgrp/clip-check.mjs packages/web-client/assets/hgrp/pelica/pelica.glb \
     packages/web-client/assets/hgrp/pelica/clips/A_actor_pelica_gacha_ani.glb
```

The check applies the engine's join rule and fails a clip whose file carries meshes or skins,
holds no animation, drives nodes the model does not have (beyond what a foreign rig legitimately
lacks), or whose evaluated pose is not a standing character — at t = 0 the pelvis (`Bip001`)
must be 0.6–1.3 m above the ground and the head above the pelvis, which catches a wrong axis or
mirror at once. A clean report on the golden clip reads
`450 nodes, 0 meshes, 1 animation, 704 channels, 704 matched, 0 dropped` with `Bip001` at
`(-0.028, 0.925, -0.811)`.

In the browser, the character's **Animation** folder lists the clip; the pelvis stays at hip
height, feet on the ground, hands where the game puts them.

A clip node the curves leave alone is held at the **model's bind pose** while the FBX is
evaluated, never at the clip file's own node default: the glb composes an undriven node to its
rest, which is that bind pose, and a driven child's local transform is only right when both
sides agree on the parent. The export's clip FBX files leave a humanoid clip's whole body
undriven and park it in a pose 100°+ away from the bind (the twist helpers, fingers and hair
under it came out that far off before this rule; the leg meshes read as S-shaped).

## 6. Humanoid clips

Clips the client authored as Unity Humanoid (muscle curves, no body transforms) reach this
same format with one addition: the body is not in the channels — only the secondary bones' from
the clip FBX are — but in samplers no channel targets, named from the animation's
`extras.HGRP_humanoid` (muscles, root, root motion, IK goals; the Animator parameters ride in §8), which the engine solves
against the Avatar of whichever character plays the clip. `index.json` marks the row
`"humanoid": true`. The export delivers `avatar.json` and `<clip>.humanoid.json` beside the
usual clip FBX; the converter puts the Avatar and its binding to the glb
(`avatar.json`, `avatar.binding.json`) beside the model. The extras and binding schemas, the
solver, and its validation against the clips' own IK goals are in
`docs/hgrp-humanoid-animation.md` §4. A viewer that ignores the extras plays the secondary
bones alone.

## 7. Face clips

A body clip the client plays with a face clip (`<actor>/facial/anim/<suffix>.json` for the body
clip `A_actor_<actor>_<suffix>`) carries that face clip's controller weights the same way:
channel-less SCALAR samplers, one per controller, named from the animation's
`extras.HGRP_facial`:

```jsonc
"HGRP_facial": {
  "clip": "data_facialmorph_anim_pelica_anim_battle_air_atk_end", // the face clip's own name
  "duration": 5.616667,          // seconds, the face clip's own timeline (sampled at the body clip's time)
  "additive": false, "override": false,  // how it combines with the resting emotion
  "pauseAutoBlink": true,        // the auto-blink holds while the clip plays
  "curves": { "eye_fightidle_a_L_ctrl": 735, … }  // controller name -> sampler index
}
```

Values are controller weights (0..1), Unity AnimationCurves resampled at 60 Hz by the converter
(`scripts/hgrp/facial.mjs`) and key-reduced like the channels. A humanoid clip carries both
`HGRP_humanoid` and `HGRP_facial`. The controllers mean something only against the character's
face rig, `facial.json` beside the model (bones, rest pose, per-controller bone offsets, the
resting emotion and its blink); the engine's facial layer (`animation/src/facial/`) writes
the result on the face bones in place of the clip's channels, through each bone's FBX -> glb
frame change like the channels themselves. `index.json` marks the row `"facial": true`.

## 8. Animator parameters

Float curves the game's scripts read alongside the pose — `WeaponHide` hides the weapon,
`Deco<n>Hide` a Character Info prop; the client shows an item while its curve is below 0.1 —
ship in any clip, humanoid or generic, as channel-less SCALAR samplers named from the
animation's `extras.HGRP_parameters`:

```jsonc
"HGRP_parameters": [ { "name": "WeaponHide", "hash": 2765131272, "sampler": 62 }, { "hash": 3423551091, "sampler": 63 } ]
```

`hash` is CRC32 of the parameter name (Unity's `Animator.StringToHash`); `name` is present where
the converter knows it (`scripts/hgrp/humanoid.mjs` PARAMETER_NAMES), as a label only. The engine
reads parameters by `hash` (AnimCurvesComponent.values), the identity the Animator itself
uses, so a consumer that names a parameter (attachments.json `hideHash`: `StaticWeaponHide` =
3506614431) finds it whether or not the clip's converter knew the name. The source is the humanoid
sidecar's `otherCurves`, or for a generic clip the export's `clips/<clip>.curves.json` (manifest
`curvesFile`), on that file's frame grid.

## 9. Object curves: activation and blend shapes

A clip may switch meshes on and off (`GameObject.m_IsActive`) and drive blend shapes
(`SkinnedMeshRenderer.blendShape.<name>`). Both ship as channel-less samplers named from the
animation's extras, by node path below the scene root (the root excluded, as for channels):

```jsonc
"HGRP_activation": [ { "node": "Root/.../S_wpn_misc_0004_02_lod0", "sampler": 7 } ],
"HGRP_blendShapes": [ { "node": "Body/face_lod0", "target": "mouth_a", "sampler": 8 } ]
```

An activation sampler is SCALAR with STEP interpolation: the node draws while the value is above
0.5. A blend-shape sampler is SCALAR, LINEAR, on Unity's 0..100 scaled to the glTF 0..1 weight
of the morph target `target` (matched by the mesh's target names). The converter resolves a
curve's Unity path to the glb mesh node by name (Blender lifts skinned meshes out of
`Mesh_all/lod0`); a curve that resolves to no node is reported and dropped. A clip that only
carries such curves (the export's `curves.json` without an FBX) is written on the stripped
skeleton with no channels.

## 10. Additive reference pose

An additive clip (`A_actor_<name>_*_additive`) is played by a layer as its difference from a
reference pose that Unity bakes into the clip at import and that matches none of its frames.
The export writes it per clip (`<actor>/animator/refposes/<clip>.<pathId>.json`, indexed by
`refposes/index.json`); the converter copies it into the animation's extras:

```jsonc
"HGRP_additiveReference": {
  "nodes": [ { "node": "Root/.../Hair_F_01", "translation": [..], "rotation": [x, y, z, w], "scale": [..] } ],
  "muscles": { "Spine Front-Back": 0.03 },
  "root":   { "translation": [..], "rotation": [..] },
  "motion": { "translation": [..], "rotation": [..] }
}
```

`nodes` holds a local transform for each node the clip has channels on, in the glb's frame (the
Unity local mirrored in x, §4); nodes the clip does not drive are absent, because their sampled
value is the bind pose and has no difference to add. `muscles` are keyed by muscle name, `root`
and `motion` are the humanoid body and root-motion transforms in the sidecar's space (§6); the
engine adds the body as `motion⁻¹ · root`, the same relative transform it samples from the clip.
A clip without this entry cannot be played additively (`PoseAccumulator.addAdditive` returns
false).
