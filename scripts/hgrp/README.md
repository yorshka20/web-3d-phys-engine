# HGRP offline asset conversion

Converts the character export (AnimeStudio CLI over the client data) into engine-consumable
assets. This is deliberately thin glue over third-party tools (Blender, gltf-transform) — asset
processing is not an engine concern; the engine only ever reads the outputs.

## Prerequisites

- **Blender** on `PATH` (`brew install --cask blender`; tested with 5.2.1 LTS).
  Override the binary with `BLENDER_BIN=/path/to/blender` if needed.
- A local export laid out as below. Its location is machine-local and always passed as an
  argument — never hardcoded.

```
<export-root>/
  <actor>/
    <actor>_uimodel.fbx    the Character Info display model: LOD0 only, materials 1:1 with
                           preset.json, the model the artists tuned materials and lights on — used
    <actor>_postmodel.fbx  the in-world model with its LOD chain; the only model of a few actors
    preset.json            the material set in the engine's schema (material ground truth)
    lighting.json          the Character Info light rig (copied through; read by packages/hgrp/src/prefabs/lightRig.ts)
    textures/*.png         every texture the materials reference (real PNGs)
    clips/<clip>.fbx       one animation clip each: the character's node hierarchy and one
                           take, no meshes
    clips/manifest.json    every clip requested from the client and what became of it
                           (`animator` = the prefab root the clips were baked on)
    raw/                   the Unity objects behind the above, for reference
    attachments/           the weapons and props Character Info mounts: manifest.json (socket,
                           local transform, hide parameter per mount), <name>.fbx +
                           <name>.preset.json each, clips/<name>/ for a prefab with its own clips
  _common/<bodyType>/clips/     clip sets shared by body type, baked on one actor's rig
  _vfx/                         the effects Character Info plays (index.json, effects/, entity/,
                                meshes/*.obj, textures/), triggered from <actor>/animator/ state machines
  _global/renderpipeline.json   the HGRP volume / pipeline settings (copied through)
```

## Usage

```bash
node scripts/hgrp/convert.mjs --src <export-root>                    # every actor + _common
node scripts/hgrp/convert.mjs --src <export-root> --chars ardelia,laevat   # these actors only, no _common
node scripts/hgrp/convert.mjs --src <export-root> --chars yvonne --clips-only
# optional: --out <dir>          (default: packages/web-client/assets/hgrp)
#           --preset-only        (rewrite preset.json + fur layers only; no Blender, no textures)
#           --clips-only         (rebake the clips only, against the converted models)
#           --lighting-only      (rewrite lighting.json + lighting.binding.json only, against the converted models)
#           --weapons-only       (rebuild the weapon library _weapons/ alone)
#           --vfx-only           (cook the effects alone: _vfx/ and every <actor>/vfx.json)
#           --battle-only        (rewrite every <actor>/battle.json and the _global gameplay settings alone)
#           --roster-only        (rewrite the roster's names and portraits alone: _global/roster.json, _global/roster/)
#           --textures-only      (compress every converted texture folder's PNGs to KTX2 alone)
#           --jobs <n>           (actors in flight and clip bake threads; default: CPU count)
```

Re-running is safe: a full run rebuilds the actor's output folder from scratch. Clips are baked
by one native process (`tools/hgrp-cook`, a thread pool) while several actors are converted at
once; each actor's log is printed as one block when it is done. The whole 2026-12-01 export
(44 actors, `_common`, about 6000 clips) cooks in about 3 minutes on a 10-core machine, Blender
2–3 s of that per actor; `--clips-only` rebakes every clip in under 80 s.

**Checking a converter change.** A change meant to leave the output alone (a speed-up, a
refactor) is checked against a run of the previous code on the same export:

```bash
node scripts/hgrp/cook-compare.mjs <reference-out> <candidate-out>
```

Every file must be byte-identical, except that Blender's glTF exporter is not deterministic in
its tangents — two runs of the same FBX differ in single `TANGENT` components by 1e-4 — so the
tool tolerates exactly that and reports anything else.

## What the pipeline does, per actor

1. **`convert-fbx.py`** (run headless by the driver): imports `<actor>_uimodel.fbx`
   (`<actor>_postmodel.fbx` when there is no uimodel) **as metres whatever the header says** —
   the script reads the FBX `UnitScaleFactor` and cancels it through `global_scale`, because the
   geometry is metre-scale in every rip while the declaration is not (100 in the first rip, 1 =
   centimetres in the 2026-09 export, which read as declared made every character a hundredth
   its size; `verifyGlb` now fails a model whose height is not a character's or whose scene
   root is scaled) — then deletes `_lod1..9` / `_shadowProxy*`
   meshes (lod0 is the only level the engine consumes), bakes the **position-averaged normal**
   of every kept mesh into `COLOR_0` (xyz * 0.5 + 0.5 — the `_OutlineAverageNormal` the HGRP
   inverted-hull outline extrudes along, so the hull stays closed across hard edges and UV
   seams; only same-facing normals are averaged so double-sided cards keep both sides), records
   which Unity UV channels the mesh carries (its layer names, `UV0`/`UV1`/`UV2`, as the mesh
   extra `hgrpUvSets`), and exports a GLB with tangents, skins, and morph targets enabled. The
   bake is written in glTF axes: the exporter converts positions/normals Z-up → Y-up but leaves
   color attributes as they are. **UV slots** (`convert.mjs slotUvSets`): the exporter numbers
   UV sets by position, so a mesh with `UV0 + UV2` (most of them) would come out as
   `TEXCOORD_0/1`; each set is moved back to `TEXCOORD_<channel>` — `TEXCOORD_1` is Unity's
   `uv2` (the fur layer fraction, the VFX mask's second UV set), `TEXCOORD_2` Unity's `uv3` —
   and a channel the mesh lacks stays absent, which the loader reads as zeros like Unity does.
2. **Bind frames** (`convert.mjs` `alignBindFrames`): a Unity SkinnedMeshRenderer carries its
   own bindposes, and the export keeps them apart in each mesh's skin clusters — Typhoea's tail
   is bound upright while its VFX copies and the stones at its root were bound with the joints
   turned 90° about x (one such frame per file), and liino / lizhiyan / wulfa / antal bind a
   few meshes in another *pose*, bone by bone. Blender gives an armature one rest pose and
   skins every mesh with it, so such a mesh came out rotated (the tail's VFX copy in front of
   the character) and a joint only such meshes bind had its rest placed in the other frame, a
   metre from its parent. This step reads the clusters per mesh (`fbx-read.mjs
   fbxMeshClusterBinds`) and the FBX `Pose` node: a bone with several distinct binds tells the
   file's frame (the bind nearest the Pose is the body's, the other is `F × body`), every
   bone's body bind is the candidate-and-frame combination nearest the Pose (a frame other
   than identity only on a clear match, so a bone the Pose merely holds in another pose keeps
   its cluster), a joint no mesh binds takes the bind its skinned non-humanoid children imply
   through their default locals (`fbx-anim.mjs fbxImpliedBinds`: Blender rests such a joint at
   the Pose, which is the prefab's T-pose — sweetpie's weightless arm bones sat 48° off the
   A-pose their twist helpers were bound in, so every helper no clip keys held a wrong local;
   humanoid children are left out because the T-pose moved only the humanoid bones), a joint
   whose glb rest is not its bind is moved onto it, parents first (every joint whose rest world
   changed, by its own move or an ancestor's, gets its shared inverse bind rewritten;
   `readBindPose` takes the same binds), and
   every mesh with a cluster that disagrees with a joint's rest gets its own glTF skin — the
   same joints, `IBM = IBM_shared × rest × TL_mesh⁻¹` — which the engine already drives per
   instance (`skinIndex`). The log lines `[skins] <joint>: rest built from <mesh> in frame 1,
   moved 1.387 m onto the skeleton's` and `[skins] <mesh>: N of M joints bound in another
   frame (one frame: 90.0 deg about ...) -> own skin` are the check; a character whose clusters
   all agree logs nothing and keeps one skin.
3. **Texture copy** (`convert.mjs`): copies `textures/*.png`. Anything without a PNG magic
   number is converted via `sips` (the first rip mislabeled TGA files; this export ships PNGs).
   The GLB carries no images: the HGRP loader binds every texture from `textures/` through
   preset.json, so an embedded copy would only add download weight. Once preset.json is
   written, the color and normal maps are replaced by KTX2 files and the preset names those
   (see *Compressed textures* below).
4. **`material-preset.mjs`**: writes the export's preset.json scoped to the materials the GLB
   references (postmodel exports carry every LOD's `M_actor_lod_*` material), completing texture
   tiling/offset from the Unity material objects in `raw/materials_<model>/` as
   `colors["<slot>_ST"] = [sx, sy, ox, oy]` for non-identity transforms — the one field the
   export does not write yet; an `_ST` the export does write is kept and checked. Everything
   else in the file is the export's, verbatim.
5. **Fur shell layers** (`convert.mjs` `rebuildFurLayers`): the game's fur shader reads each
   shell's layer fraction (root 0 .. tip 1) from the mesh's second UV set. The export now carries
   it (`UV1` on the fur meshes) and a source `TEXCOORD_1` is kept as is; the rebuild below is
   for a fur mesh without one. The shells themselves are in the mesh
   (Ardelia's skirt: 19 copies of the base surface), appended one after another, so for every
   material with `_UseCharacterFur = 1` the layer is rebuilt from the vertex order: the
   vertices sharing one uv0 point, within 2 mm of each other and with the same normal, are one
   stack (the two faces of a thin sheet — deepfin's fins — share uv0 but not a normal), the
   shell count is the gcd of the stack sizes, a vertex's rank by index within its stack is its
   shell, and the shells' mean offset along the normal (26 µm per shell in the first rip,
   0.26 µm in this export — too fine to rank by distance) confirms the order and tells root
   from tip. The log line `[fur] ... 19 shells over 464 stacks` is the check. The attribute is
   tagged in the primitive's extras so `--preset-only` recomputes it; a source that carries
   `TEXCOORD_1` is left alone.
6. **Verification gate** (`convert.mjs`): re-reads the GLB with gltf-transform and fails the
   run if any primitive lacks `TEXCOORD_0`/`TANGENT`/`COLOR_0`, a skinned mesh lacks
   `JOINTS_0`/`WEIGHTS_0`, or the skin has no inverse bind matrices. A mesh on a node without a
   skin is a rigid prop (a weapon parented to a hand joint) and is listed as `rigid=`. It also
   prints mesh/joint/morph/material counts.
7. **Clips** (`tools/hgrp-cook`, see below): every `clips/<clip>.fbx` the manifest marks `ok` is
   baked onto the character's skeleton as `clips/<clip>.glb`, with the face clip it plays with
   (`facial/anim/<suffix>.json`) in the same file (`docs/hgrp-clip-format.md` §7). After the last
   character, the `_common/<bodyType>` sets are baked on the actor their manifest names.
8. **Attachments** (`attachments.mjs`): every prefab `attachments/manifest.json` mounts goes
   through the same Blender step and bind-frame alignment into a scratch `.attachments/`
   folder. Placement: the client parents the prefab with `SetParent(socket, false)` keeping
   its `localTransform`; the socket transform is `frame(socket)⁻¹ · localTransform`, where
   `frame` is the socket's FBX → GLB frame change from the bind pose (Blender re-orients
   bones), and the prefab's own scene root takes its frame change (`rootFrame`, Blender's
   axis conversion) on top. Each prefab glb is then posed at its FBX node defaults
   (`poseAtPrefabDefaults`): Blender builds a joint's rest from its cluster bind, while Unity
   draws a prefab's bones at their own Transform, and a prefab no clip drives shows its rest
   (aglina's staff: `Root_M` a quarter turn off its bind; every funnel weapon). `socket` is a
   model node, or a node of another mount for
   `mountIn` deco / staticWeapon; null = the scene root.
   - The **fixed** mounts (`staticWeapon`, `deco`) are grafted into the character GLB under
     their socket, so the engine poses, skins and draws them as part of the character; their
     material sets join `preset.json` (their textures are already in the character's
     `textures/`).
   - The **weapon** rows are sockets only (manifest schemaVersion 2): any weapon of the
     character's type (manifest `weapon` block: type, default, signature 专武) fits them, so
     `attachments.json` records each socket (node path + socket transform
     `frame(socket)⁻¹ · weaponScale`) and the engine mounts a weapon of the library as an
     entity of its own per socket (`SocketComponent`).
   - The **weapon library** (export `_weapons/`, all 87 equippable weapons) converts once per
     full run (or `--weapons-only`): each model through the same prefab step into
     `_weapons/<model>/<model>.glb` (scene root re-framed behind the weapon's own
     `localTransform`, so its origin is the socket), `preset.json` under the model's
     namespace, every referenced texture once in `_weapons/textures/`, and `index.json`
     (weapon id → type, rarity, names, model, signatureOf). Look a weapon's model up through
     `model`: `wpn_funnel_0008` / `_0010` share each other's prefab.
   - **Max refinement** (精炼满级, 49 of the 87 models): the export ships it as edits of the model
     (`<model>_refined.json` + `_refined.preset.json`), and so does the library —
     `_weapons/<model>/refined.json`: per glb node (found by name: Blender lifts skinned meshes
     out of `Mesh_all/lod0/`) which material becomes which, the nodes it hides (removed, or switched off by its `active`
     m_IsActive), and the
     materials it brings in. The engine applies it to the model's document at load
     (`AssetLoader` `edits`, renderer `assets/gltfEdits.ts`) and registers the result as a second
     asset; the panel's "Max refinement" switch (or `?refined=1`) picks it. Not applied, and
     logged: added effect subtrees (claym_0018, funnel_0019, sword_0025 — the engine draws no
     effects yet), the pistols' muzzle moving a few mm, an empty component.

   This runs before the clips, so every character clip carries the grafted nodes at rest.
   `attachments.json` records, per grafted mount, its node path, its kind and its hide
   parameter (name and `Animator.StringToHash` = CRC32, which the clips carry it under; a
   deco's is `Deco<n>Hide`, n its 1-based index among the decos that loaded, checked), plus the
   weapon slot — what `packages/hgrp/src/prefabs/character.ts` (`resolveMounts`) shows and hides by.
   Then the **Animator state machines** (`animator-controller.mjs#readAnimators`:
   `<actor>/animator/<controller>.json`, one per Animator — the character's and each prop's).
   The client plays one state hash on the character's Animator and on every prop's, and each
   plays the clip of its own state of that full path; a prop without that state keeps its
   own. So each prop clip a state plays is baked onto the prefab and written as its own file,
   `clips/props/<mount>/<clip>.glb`, rooted at the character's scene root (animation
   `props/<mount>/<clip>`), and `animator.json` lists every state of the character's Animator
   that plays a clip with what each prop plays there — the engine plays the prop clips as
   layers on the prop's own clock (`SkeletalAnimationSystem`, `AnimatorStateComponent`). A
   prop clip whose curves hold one key each is a hold pose (the client's data is constant) and
   is baked like any other. `--clips-only` reconverts the prefabs to rebake their clips
   against the layout already written.
9. **Face rig** (`facial.mjs`): `facial/facemorph_avatar.json` compiled against the glb's nodes
   into `facial.json` — face bones with their rest pose, every controller's region and per-bone
   offsets (positions mirrored into the FBX's terms, Euler offsets kept), the resting emotion
   (`_global/facial/emotion/data_facialmorph_emotion_idlea.json`) and its blink clip sampled at
   60 Hz. The rig's managed-reference ids are 64-bit and are read as strings. The rig's pose is
   a local transform in the FBX's terms (at rest, the prefab's own pose), so each bone also
   carries its and its parent's FBX -> glb frame change (`frame` / `parentFrame`,
   `clip-glb.mjs bindFrame`, omitted when the identity), the change every clip channel goes
   through: the glb's rest is the meshes' bind, not the prefab's pose, and Blender re-frames
   some nodes.

## Expected output

```
packages/web-client/assets/hgrp/<actor>/   (gitignored — assets are machine-local)
  <actor>.glb      # lod0 meshes + skeleton + skins + morph targets + baseColor preview textures
  preset.json      # per material: { shader, textures(slot→file), floats, ints, colors[rgba],
                   #   keywords, renderQueue?, disabledPasses?, tags? }
  lighting.json    # the Character Info light rig, as exported
  lighting.binding.json  # per follower anchor (Bip001, Head_Local): the node's FBX -> glb frame rotation
  attachments.json # mounts: per grafted prop (staticWeapon / deco): name, kind, node path of its
                   #   root, hideCurve + hideHash (StaticWeaponHide, Deco<n>Hide); weapon: type, default and
                   #   signature weapon id, hideCurve + hideHash
                   #   (WeaponHide), sockets [{ path, socket (4x4, socket node -> weapon origin) }]
  textures/*.png   # lookup tables, thresholded and data maps
  textures/*.ktx2  # the color and normal maps, GPU-compressed (see Compressed textures)
  clips/<clip>.glb # one animation each, on the character's skeleton (no meshes)
  clips/props/<mount>/<clip>.glb  # a prop's own clip, rooted at the character's scene root
  animator.json    # the character Animator's states: { schemaVersion: 1, entry (the state Character
                   #   Info opens in, or null), parameters [{ name, hash, type, default }],
                   #   states [{ path, clip, loop, speed, next? (exit-time transition: state,
                   #   exitTime, duration, fixedDuration, offset), props [{ mount,
                   #   clip: "props/<mount>/<clip>" | null, loop, speed }] }] }
  clips/index.json # per clip: name, duration, fps, joints, drivesBody (moves the body), humanoid
                   #   (the body rides as muscle curves the engine solves, not as channels),
                   #   facial (the clip carries its face clip's controller curves)
  facial.json      # the face rig: bones + rest pose + FBX -> glb frames, controller offsets,
                   #   resting emotion + blink
  avatar.json      # the Unity Avatar's human description, when the actor has humanoid clips
  avatar.binding.json  # the Avatar bound to this glb: per joint frame change + prefab local
                   #   transform, default pose in muscle space (docs/hgrp-humanoid-animation.md §4)
packages/web-client/assets/hgrp/_common/<bodyType>/clips/<clip>.glb (+ index.json)
packages/web-client/assets/hgrp/_weapons/        # the weapon library
  index.json       # weapon id -> type, rarity, name {en, cn}, model, signatureOf
  <model>/<model>.glb   # the weapon prefab, origin at the socket
  <model>/preset.json   # its materials, `character` = the model (one set shared by its holders)
  <model>/refined.json  # the max-refinement variant: material swaps per node, hidden nodes, its materials
  textures/*.png   # every texture the weapon presets reference, once
packages/web-client/assets/hgrp/_vfx/            # the effect library (vfx.mjs)
  <effect>.vfx.json      # VfxEffect (packages/renderer/src/assets/vfx/types.ts)
  <effect>.preset.json   # its materials, `character` = the effect
  meshes/<mesh>.glb      # the meshes the effects draw or emit from
  textures/*.png         # every texture the effect presets reference, once
  packs/<owners>.json    # what the page loads: effects + presets grouped by the folders naming them (vfx-packs.mjs)
  packs/index.json       # effect name -> its pack
packages/web-client/assets/hgrp/<actor>/vfx.json # HGRPVfxTriggers: character clip -> states -> effects, each on a glb node
packages/web-client/assets/hgrp/_global/renderpipeline.json
packages/web-client/assets/hgrp/_global/roster.json     # roster.mjs: folder -> CharacterTable name {cn, en}, rarity, portrait
packages/web-client/assets/hgrp/_global/roster/<charId>.png    # the head card texture, verbatim (roster.json carries its sprite crop)
```

The GLB + preset.json are the hand-offs the engine reads: `packages/hgrp/src/assets/sources.ts` derives
the roster from the folders (`<actor>.glb` + `preset.json`) and the clip pool from every
`clips/*.glb`; the preset feeds the HGRP material family. lighting.json and
renderpipeline.json are carried for the stage-lighting and post-processing work to read.

## Known data facts

- Assets are authored in meters (character ≈ 1.7 units tall); presentation scale is the
  stage's concern, not the converter's. The FBX header declares `UnitScaleFactor` 100 since the
  2026-09-09 export (an earlier one declared 1 over the same metre geometry); the converter
  reads the declaration and cancels it either way, so one FBX unit is always a metre.
- The bind pose is offset from the origin (prefab placement) — compensate in the entity
  transform, not by editing vertices.
- The character FBX's **node defaults are a T-pose, not the bind pose**: the meshes were
  skinned in an A-pose (hands 0.4 m lower), which is what the skin clusters' `TransformLink`
  matrices hold and what Blender builds the armature's rest from. Anything that needs the
  bind pose in FBX frames (the clip bake) reads the clusters, never the node transforms.
- UV sets are named after their Unity channel (`UV0`, `UV1`, `UV2`) and a mesh carries only the
  channels it uses — most are `UV0 + UV2`, fur and VFX-masked meshes add `UV1`. `UV2`
  (`TEXCOORD_2`) is on nearly every outlined mesh; its content is a 2-vector with
  `(u, v − 1)` inside the unit disc, which is **not** the tangent-space smooth normal the
  decompiled outline shader reads (no axis convention decodes it against the position-averaged
  normal), so its meaning is still open and the engine does not read it yet.
- The material objects' `m_Shader.Name` is empty in this export; preset.json is the only
  source of the shader name.
- **Multi-material meshes lose their per-polygon material indices in the 2026-09-09 export**:
  the FBX `LayerElementMaterial` of a mesh with two material slots has an empty `ByPolygon`
  index array, so Blender puts every face on the first slot. Every fur mesh is such a mesh
  (base surface + shells: `fur_01 + fur_02`), so the shells come out with the base material,
  the gated fur material is scoped out of preset.json, and no fur renders — an export-side
  bug (eight characters), not something the converter compensates for.
- A bone skinned by several meshes may carry several different bind matrices (LOD meshes and
  props were bound in another pose). The glb was built from one of them; `clip-glb.mjs
  readBindPose` picks the cluster matching the glb's rest.
- A GLB material with no preset entry is default-filled by the engine (warned at load); the
  preset may contain materials with no mesh in the GLB (scoped out here).

## Compressed textures (`texture-compress.mjs`) — KTX2 in place of the PNG

In every texture folder the converter writes (each actor's `textures/`, `_weapons/textures/`,
`_vfx/textures/`),
the files the presets use only in a slot whose content survives block compression are replaced
by `<name>.ktx2`, and the presets (`preset.json`, a weapon's refined variant, every effect's
preset) are rewritten to
name it: the color maps (`_BaseMap`, `_EmissionMap`, `_EmotionMap`, `_MainTex`, `_BlendTex`,
encoded with sRGB metrics) and the normal map (`_BumpMap`, linear). Lookup tables and
thresholded maps (ramps, LUTs, matcaps, SDF shadow maps) and the packed data maps whose channels
are unrelated quantities (`_MetallicGlossMap`, `_SplitNormalMap`) stay PNG, and so does a file
that any material uses in such a slot, an effect texture its effect file names directly (a
dissolve texture), or a file whose size is not a multiple of 4 (BC7 and ASTC 4x4
store whole 4x4 blocks). `--compress-data-maps` adds the two data maps, to compare against the
PNG first.

The file is UASTC LDR 4x4 with Zstd supercompression and its whole mip chain, encoded by
basis_universal (vendored in `tools/hgrp-cook/vendor/basis_universal`, v2_50, Apache-2.0)
inside the cook tool. The viewer transcodes it to BC7 (desktop) or ASTC 4x4 (mobile) in a
worker pool at load (`packages/renderer/src/assets/ktx2/`, the Emscripten transcoder of the
same basis_universal release), so a texture occupies a quarter of its RGBA8 memory on the GPU
and the mips come precomputed. Every WebGPU adapter supports one of the two formats, so no PNG
is kept for a fallback, and none is published.

Encodes are cached by content in `tools/hgrp-cook/target/ktx2-cache/` (the first encode of the
whole export takes about 18 minutes on 8 cores; a run that hits the cache, seconds).
Compressing is idempotent: `--textures-only` and `--preset-only` on a converted folder keep the
KTX2 files, and compress whatever PNG the slot list newly covers. Taking a file out of the list
needs its PNG back, which only a full run of the folder copies again (the run says so). Measured
sizes and the slot-by-slot memory share: kb design `cpu-offload-assessment` §4.1.1.

## Model encoding (`model-io.mjs`) — quantized, meshopt-coded glbs

A character's `<folder>.glb` and a library weapon's glb are published with
`KHR_mesh_quantization` and `EXT_meshopt_compression` (`compressModel`, the last step of an
actor's conversion, of `--preset-only`, and of each weapon). Normals and tangents are rounded to
10 bits, texture coordinates to 12, the smooth-normal color and skin weights to 8 — the
precision of gltf-transform's `meshopt()` at its default level — then coded with meshoptimizer's
vertex and index codecs; a texture coordinate set outside [0, 1] stays float. This is the one
lossy step the cook takes on geometry, accepted after a side-by-side comparison showed no
visible difference. The characters' glbs went from 337 MB to 131 MB, the weapons' from 41 MB
to 16 MB.

`POSITION` stays float32: quantizing it moves each mesh into a normalized volume whose
transform the format puts on the mesh's node, or for a skinned mesh into its inverse bind
matrices, so vertex positions would leave the model's space that every reader of a model's
geometry works in (stage placement, the shadow volume, joint reach), and a rigid mesh's node
would carry the volume's scale, which the HGRP shaders read as the stage scale. It costs about
8% of the quantized size after gzip.

Every script that reads or writes a model goes through `createModelIO`, so the partial modes
work on a published model; the engine decodes it at load and expands every attribute to floats,
so the encoding saves download size only.

## Animation clips (`tools/hgrp-cook`) — external clip files

The clip file contract for anyone producing clips (format, node-path rule, coordinate frames,
delivery routes, validation with `scripts/hgrp/clip-check.mjs`) is `docs/hgrp-clip-format.md`.

Clips are **not** baked into the model. Each `clips/<clip>.fbx` of the export becomes
`<actor>/clips/<clip>.glb`: the character's node hierarchy copied from `<actor>.glb` with
meshes, skins, materials and textures stripped, plus that one animation. The engine discovers
`assets/hgrp/*/clips/*.glb` and `assets/hgrp/_common/*/clips/*.glb` next to the models and joins
a clip onto the loaded model by node path below the scene root
(`renderer/assets/gltfAnimations.ts`) when it is first selected, so the model glb is never
rewritten for a clip and a clip baked on another prefab name still matches. Every clip on the
stage is one pool: a character lists its own clips first (alphabetical, so an entrance precedes
its `_loop`), then the body-type sets, then every other character's as `<folder>/<clip>`,
playable on any rig through the shared Bip001 chain; a character with no clips of its own starts
paused in bind pose.

The bake itself is a native tool, `tools/hgrp-cook` (Rust; `convert.mjs` builds it with
`cargo build --release` on first use, so a Rust toolchain is required). `clip-cook.mjs` starts
one process per run and sends it, once per character, what is read from the converted model in
Node (the skeleton document, bind pose, joints' reach, mesh targets), then one request per clip;
the tool reads the clip's files, bakes on a thread pool and writes the glb itself. The crate
hand-writes only the bake: the FBX is parsed by `fbxcel`, transforms are `glam` (composed in
f64, rounded to f32 when a key is written), EXT_meshopt_compression is the `meshopt` crate
(meshoptimizer's filters and its vertex codec, held to format version 0, the only one the
extension allows), JSON is `serde_json`. A change to the bake is checked with `cook-compare.mjs`
like any other; one meant to move values only by rounding (a library update) passes
`--clips-within-tolerance`, which compares the clips by what they play instead of byte by byte.

How a clip FBX is read (`tools/hgrp-cook/src/fbx.rs`; no Blender involved):

- The FBX is parsed directly. Node transforms are `Lcl Translation` / `Lcl Rotation`
  (Euler XYZ, degrees) / `Lcl Scaling`, no pivots or pre-rotations (the reader refuses them);
  the time span is the curves' key range, the rate the file's `TimeMode`
  (60 fps for most clips, 30 for some, one at 10).
- The export keeps Unity's key times, so slowly moving joints are keyed sparsely, in Euler
  angles. Interpolating those linearly in Euler space is not the geodesic the source
  quaternion curve followed — measured against a clip baked from the Unity curves, an arm
  swinging between two keys 20 frames apart ended 0.4 m off at the hand. Every rotation curve is
  therefore re-keyed as quaternions at its key times and interpolated as quaternions; the
  remaining difference to the Unity-curve bake is a few millimetres (mean 4–7 mm over a
  6 s clip), which only dense keys from the export side would remove.
- **Frames**: the glb's joints are Blender bone frames, the clip's nodes FBX node frames, and
  they differ per node by a fixed basis change. The bake takes the bind pose in FBX frames from
  the character FBX's skin clusters (see Known data facts), pairs it with the glb's rest, and
  from that offset re-expresses every driven node's world transform in the glb's frames, frame
  by frame, before decomposing to the joint's local TRS. Keys are then reduced to what LINEAR
  interpolation cannot reproduce, against a **world-space** bound: no point a joint carries may
  move more than `ERROR_BOUND` (0.1 mm). A joint's rotation tolerance is that bound over its
  reach (`readJointReach`: the farthest descendant, skinned vertex or rigid mesh, measured on the
  full character glb with its grafted mounts, plus the largest library weapon of the type on a
  weapon socket — so the weapon library must exist before clips are baked). A per-channel
  tolerance (the earlier 1e-3 in quaternion units) is not a bound on what is seen: a tenth of a
  degree is a millimetre at the end of a tail, and every joint of a chain errs on its own, so
  the errors summed into a jitter along hair, tails and props (typhoea's tail tip 7 mm off,
  reversing direction every few frames).
- Clip glbs are written with `EXT_meshopt_compression` (`clip-io.mjs`): rotations through
  meshopt's 16-bit quaternion filter, translations / scales through its exponential filter,
  channel-less samplers (muscles, parameters, face curves) losslessly. Float keys barely shrink
  under the deploy's gzip; encoded, typhoea's 276 clips publish at 70 MB instead of 105 MB with
  the denser keys included. The engine decodes once at load (`AssetLoader` registers
  `MeshoptDecoder`); every script that reads a clip goes through `createClipIO` / `readFloats`
  (a decoded rotation is a normalized int16 array).
- A clip node the model lacks is reported (`driven nodes not on the model`); duplicate bone
  names (Pelica's weapon decos each have a `Root`) are matched by hierarchy path, with Blender's
  `.001` renaming stripped. A clip node the curves leave alone is evaluated at the model's bind
  pose, not the clip file's own default (the two differ by 100°+ on a humanoid clip's undriven
  body), so a driven child's local transform agrees with the glb's rest parent.
- `clips/index.json` records per clip what the engine wants to know before fetching it: the
  duration and `drivesBody` — whether the clip keys the body's root joint (the skinned joint
  with the most skinned joints below it, `Bip001` on these rigs). The export ships overlay
  fragments (`cloth_ik_l`, `cloth_openclose`, `hair_yaw_*`: 0.17 s, secondary bones only) that
  played alone leave the body in bind pose with the cloth flung a metre away; the engine starts
  a character on its first body clip and lists the overlays as such.

```bash
node scripts/hgrp/clip-check.mjs packages/web-client/assets/hgrp/pelica/pelica.glb \
     packages/web-client/assets/hgrp/pelica/clips/*.glb          # standing pose, paths, no meshes
```

## Humanoid clips (`humanoid.mjs`) — the body solved from muscle curves

3654 of the 4663 requested clips (everything in `battle`, `customized`, `3c` locomotion, most
`interact`) are Unity Humanoid clips: their FBX only carries the secondary bones, the body is
55 muscle values per frame that need the character's Avatar. The export writes them in the
character's own folder (`<actor>/avatar.json`, `clips/<clip>.humanoid.json` beside the clip
FBX, flagged `humanoid` / `humanoidFile` in the manifest; a `_common` set uses the Avatar of the
actor its manifest's `animator` names); the converter bakes the FBX's secondary bones as usual
(a humanoid clip may key none of them — camille's `tail_u` / `tail_d` move only through muscles
— and then has no channels at all; its timeline is the sidecar's either way)
and ships the sidecar's muscle, root, goal and Animator-parameter curves in the same
`clips/<clip>.glb` as channel-less samplers named from the animation's `extras.HGRP_humanoid`
— the engine solves them at play time against the character the clip plays on, which is what
lets one clip file play on every character (`packages/animation/src/humanoid/`, the
solver the scripts import for their checks through Node's TypeScript type stripping, so there
is one implementation). `index.json` marks those rows `humanoid: true`; `avatar.json` is copied
beside the model after its node paths are checked against the glb, with `avatar.binding.json`
(the per-joint frame change and the prefab's local transforms the engine writes the solved
pose through, plus the bind pose in muscle space). Formulas, the export's data contract and
both schemas are in `docs/hgrp-humanoid-animation.md`; the reader asserts each curve's
`curveIndex` and refuses a sidecar from before the exporter's naming fix.

Two facts the binding depends on: the export's FBX world is Unity's mirrored in x, exactly
(the node frames too, so a solved pose is mirrored and nothing else — `humanoidRigCheck`
verifies that per character against the **model** FBX's node defaults, the prefab's T-pose,
and reads the prefab's own local transforms from them: like Unity's Animator, the engine writes
the solved rotations and the hips' transform onto the prefab's hierarchy and keeps its
translations, so where the prefab's offsets differ from the Avatar's skeleton — the hips by up
to 3 cm, the pelvis by up to 3 mm — the prefab wins and the difference is only logged; a
**clip** FBX's defaults are the A-pose the meshes were bound in); and a curve the clip does not
key takes the character's default pose, the bind pose read back into muscle space
(`readBindPose` supplies both poses, as `restByPath` and `byPath`, and the glb's rest as
`glbRestByPath` for the frame change).

```bash
node scripts/hgrp/humanoid-check.mjs ~/Downloads/out/yvonne \
     ~/Downloads/out/yvonne/yvonne_uimodel.fbx packages/web-client/assets/hgrp/yvonne/yvonne.glb \
     [A_actor_yvonne_battle_loop ...]
```

reports, per clip, how far the solved hands and feet are from the clip's own IK goals: ~0.1 mm
after a rigid fit on a clip authored for this rig; centimetres on every frame when the goals
were baked on another rig (the `*_additive` loops), a burst of frames when the source's IK
targets left the pose (jumps). Neither changes the bake — the muscles are the pose.

The body-type sets under `_common/` come with the rig they were baked on (the manifest's
`animator`; their humanoid clips are solved against that actor's Avatar, `humanoidAvatarPath`)
but without a character → body-type table, so they are offered to every character like any
other foreign clip; `no_keyframes` rows in a manifest are camera-only clips. To check a shared
set, pass its folder with the rig actor's FBX and glb:
`humanoid-check.mjs ~/Downloads/out/_common/loli ~/Downloads/out/typhoea/typhoea_uimodel.fbx packages/web-client/assets/hgrp/typhoea/typhoea.glb`.

## Effects (`vfx.mjs`)

```bash
node scripts/hgrp/vfx.mjs --src <export-root> [--out <dir>] [--chars laevat,...] [--triggers-only]
node --test 'scripts/hgrp/__tests__/*.test.mjs'          # curve, gradient, frame, PathID, trigger checks
```

Runs as the last step of `convert.mjs` (after the actor folders are rebuilt, since each gets its
`vfx.json`), or alone. Every effect prefab of `_vfx/index.json` becomes a `VfxEffect` — the
format and its frame rules are `packages/renderer/src/assets/vfx/types.ts`; nothing Unity-shaped
survives: curves and gradients are sampled (`vfx-curves.mjs`: Unity's weighted-tangent Bézier
evaluation, stepped keys, wrap modes; gradient key times in 1/65535, fixed mode holding the next
key), PPtrs are indices or file names, and what the format does not carry is listed per effect in
`unsupported` and counted in the report the run prints. Entity render VFX (`_vfx/entity/`) are
not cooked yet.

The page never reads the per-effect files: `convert.mjs` then packs them (`vfx-packs.mjs`), one
JSON per set of top-level asset folders whose data names the effect (`laevat.json`,
`_global+laevat.json`; an effect no data plays is loaded alone and packed alone,
`_unowned.<name>.json`), plus an index from effect to pack. One file per effect and per preset
was more files than a Pages deployment takes (20000); a character's effects now arrive in a few
requests.

Facts the cook depends on:

- **PathIDs** are 64-bit and written as JSON numbers; they are rewritten to strings before
  parsing (`parseUnityJson`).
- **Meshes**: the export's OBJs are already in the engine frame — vertex for vertex the
  geometry of the same mesh in a character FBX (`S_item_widget_purrche_04_lod0`, purrche's
  deco), faces CCW about their normals — so positions, normals and winding are copied; only V
  is flipped (`1 - v`), the convention every character glb follows (checked against the same
  mesh in `purrche.glb`). OBJ carries no vertex colors and no second UV set; three meshes have
  no UVs at all.
- **Colors**: every ParticleSystemRenderer has `m_ApplyActiveColorSpace`, so Unity linearizes
  particle colors on the vertex in this linear-space project; start color, color over lifetime
  and trail gradients are evaluated in the stored values and linearized per sample with
  `unityGammaToLinear` (the renderer's), alpha kept. Material colors stay as stored in the
  preset, which the HGRP material packer decodes per param.
- **Vertex streams** are numbered by the enum that has `UV3` / `UV4`: the systems with Custom
  Data in vector mode name streams 34 / 38 (`Custom1XYZW` / `Custom2XYZW`). With
  `m_UseCustomVertexStreams` off, the renderer feeds position, normal, color, uv.
- The texture sheet's serialized start frame is a fraction of the frames; the format counts
  frames.
- `autoRandomSeed` systems get a seed hashed from the effect name and system index.
- Material names are not unique across effects (40 names carry different materials), so each
  effect's preset is its own namespace; textures are shared in `_vfx/textures/`.
- **Triggers** (`<actor>/vfx.json`) come from the actor's Animator state machines
  (`<actor>/animator/`, read by `animator-controller.mjs`): entering a state spawns its
  `AnimatorBehaviourPlayEffect` items. They are keyed by the clip the character's state plays.
  The client plays a state by full path on every Animator, so a grafted prop's state joins
  the character's state of the same full path; its effects mount on the attachment row that
  `animator/index.json` names. Each effect carries the glb node
  it hangs on and the transform from that node to the effect root (`vfx-mounts.mjs`): the
  inverse of the node's FBX -> glb frame change, which is not the identity on the scene root and
  on nodes Blender re-oriented (`wep_R`: a quarter turn about x). A character node's change
  comes from its bind pose; a grafted prop's are recovered from its copy in the character glb
  and checked on its skinned joints (identity by construction): a prop that fails the check
  (mimino deco 3, wolfgd deco 1), a mount point missing from the model and a prop clip without a
  character clip drop their triggers, all listed in the report.

## World side: skills, montages, movement (`battle.mjs`)

For the characters the export gives a world template (`<actor>/battle/`), `battle.mjs` writes
`<actor>/battle.json` (type: `packages/hgrp/src/formats/battle.ts`): the entity
template id (the key of per-character settings such as AIFollowSetting), the body type and its `_common` clip set, the per-character movement data, the MountPoint -> node table, the
skill bundle verbatim, and every skill with the timeline actions the viewer acts on (animation
montages, combo cache / allow-next windows, effects, weapon visibility, hits) on the skill's own
30 fps frame clock. The montages those actions play are resolved to a clip, the clip folder
that delivers it, and whether the clip loops (its manifest row's `settings.loopTime`; a part
played past the clip's end wraps where it loops). Actions nested in branch actions are counted, not carried: they depend on
gameplay state. `_global/{movement,formation,aiFollow,aiGlobal}.json` are copied verbatim.

The skill cameras (`skill-cameras.mjs`): the template's `skillCameraConfig` names a camera clip
per key; each clip's root position, rotation and `Camera.field of view` (`.curves.json`
`transformCurves` / `otherCurves`) are converted to the engine frame and written to
`<actor>/cameras/<clip>.json`, and `battle.json` `cameras` maps key -> track. The export names a
key's clip only by PathID and a native path hash, so a key is resolved through the `clipName`
the export writes beside them; a key without one is counted, never matched by name.
AnimatedCameraActions become `camera` timeline actions; `SkillCameraSystem` plays them over the
follow camera.

## Names and portraits (`roster.mjs`)

Cooked from the export's squad UI (`_global/ui/ui.json`) at the end of a full run, or alone with
`--roster-only`. A character folder is matched to its CharacterTable entry by
`chr_<id>_<folder>`; a skin folder (`endminfink`, `minghe02`, `chenpast`) has no entry of its
own and takes the one entry with its id (`_global/characters.json` `id`), so it shows that
character's name and card. The portrait is the horizontal head card (`charhorheadicon`), the
only portrait kind the export delivers; the game's squad bar icon (`charbattleicon`) sits in a
bundle the exporter cannot read yet. mimino is not in this client's CharacterTable and keeps its
folder name. The card's texture ships verbatim with the sprite's crop and the texture size; the
page reads it through `packages/hgrp/src/assets/roster.ts` and draws the middle of the crop with CSS
(`HGRPPortrait`). The UI shows the English name, searches the Chinese one too, and tells folders
sharing a name apart by their folder.
