/**
 * The world (not Character Info) side of a character: what its skills do on their timelines,
 * which clips they play, where effects mount, and the gameplay settings movement and the squad
 * read. Cooked from the export's `<actor>/battle/` and `_global/` gameplay files into
 *
 *   <actor>/battle.json      HGRPBattle (packages/web-client/src/stages/hgrp/battleData.ts)
 *   _global/movement.json    the MovementSettings, verbatim
 *   _global/formation.json   the FormationSetting, verbatim
 *   _global/aiFollow.json    the AIFollowSetting, verbatim
 *   _global/aiGlobal.json    the AIGlobalSetting, verbatim
 *
 * A skill keeps the timeline actions the viewer acts on (animation, combo windows, effects,
 * weapon visibility, hits, the entities and projectiles it spawns, the owner it finishes, the
 * targets it finds and keeps by name, the jumps of its timeline, where it marks itself
 * interruptible); every other action type is counted per skill, not carried. An IfElse whose
 * conditions only ask whether the caster is the main character is decided here for the
 * character the player controls: the actions of the branch it takes join the timeline in its
 * window. Any other IfElse is kept as a `branch` — its conditions as data, the actions of
 * either side cooked — for the runtime to decide on the state it has. Actions
 * under other branching actions (Switch, ...) are counted (`nestedEffects`), not carried.
 *
 * The templates the spawn and projectile actions name travel with the file (`abilityEntities`,
 * `projectiles`), and so do the effects of the projectiles.
 *
 * Where a skill's effects mount is resolved here as well: every MountPoint the template names
 * is placed on the converted glb the way the Animator effects are (vfx-mounts.mjs), so the
 * runtime carries an effect on a glb node in the Unity node's own frame. The enums the effect
 * actions' numbers are read through travel with the file (`enums`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { cookSkillCameras } from './skill-cameras.mjs';
import { readVfxMounts } from './vfx-mounts.mjs';

// SkillData.get_duration / TimelineAction: frames are 1/30 s (game-src SkillData.cs,
// TimelineAction.cs)
const SKILL_FRAME_RATE = 30;

const GLOBAL_FILES = ['movement.json', 'formation.json', 'aiFollow.json', 'aiGlobal.json'];

// The enums an effect action's configuration (EffectActionCfg), the spawn, launch and find
// actions' target settings and the branch conditions are read through, by C# name
const COOKED_ENUMS = [
  'MountPoint',
  'BattleEffectType',
  'EffectMoveType',
  'EffectRotType',
  'EffectDirectionType',
  'OffsetDir',
  'PositionType',
  'TargetSource',
  'ActionTargetType',
  'DirectionType',
  'CompareType',
  'FactionTarget',
];

const shortType = (type) => type.split(',')[0].split('.').pop();

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// A delivered clip by the reference a battle file makes to it: the export resolves every
// montage and skill camera reference by its PathID and writes the clip's folder (`clipDir`,
// `<folder>/clips`) and delivered name, unique within that folder (same-named clip objects are
// delivered with a `_p<PathID>` suffix). Names are not unique across folders or object kinds,
// so a reference is never looked up by name alone. Returns undefined for a reference the export
// left unresolved (no clipDir) or whose clip moves nothing (status other than ok).
function deliveredClip(src, clipDir, clip) {
  if (!clipDir) return undefined;
  if (path.posix.basename(clipDir) !== 'clips') throw new Error(`clip folder ${clipDir}`);
  const rows = deliveredClips(src, clipDir);
  const row = rows.get(clip);
  if (!row) throw new Error(`${clipDir}/manifest.json has no clip ${clip}`);
  return row.status === 'ok' ? { folder: path.posix.dirname(clipDir), row } : undefined;
}

const delivered = new Map();
function deliveredClips(src, clipDir) {
  const key = path.join(src, clipDir);
  if (!delivered.has(key)) {
    const manifest = path.join(key, 'manifest.json');
    const rows = fs.existsSync(manifest) ? readJson(manifest).clips : [];
    delivered.set(key, new Map(rows.map((row) => [row.name, row])));
  }
  return delivered.get(key);
}

// Edge-case patch: montage clip references the export left unresolved (no clipPathId / clipDir,
// only the catalogue's lower-cased name) although it delivers the clip; the export-side fix is
// requested in kb comms 2026-12-06-export-unresolved-montage-clip. An entry the export resolves
// on its own fails the cook, so it is removed rather than left to shadow the export.
const UNRESOLVED_EXPORT_CLIPS = {
  zhuangfy: {
    UltimateSkillHenshin: {
      clipDir: 'zhuangfy/clips',
      clip: 'A_actor_zhuangfy_battle_skill_ult_03',
    },
  },
};

// The clip a montage's clip reference plays, `info` being the export's clipInfo
function montageClip(src, actor, montageName, info) {
  const patched = UNRESOLVED_EXPORT_CLIPS[actor]?.[montageName];
  if (patched && info.clipDir) {
    throw new Error(
      `${actor} ${montageName}: the export resolves ${info.clip} now; drop its UNRESOLVED_EXPORT_CLIPS entry`,
    );
  }
  const { clipDir, clip } = patched ?? info;
  return { clip, located: deliveredClip(src, clipDir, clip) };
}

function cookMontage(montage, resolve) {
  const clips = {};
  for (const [key, info] of Object.entries(montage)) {
    if (!/clipInfo$/i.test(key) || !info?.clip) continue;
    const slot = key === 'clipInfo' ? 'main' : key.replace(/ClipInfo$/, '');
    const { clip, located } = resolve(info);
    clips[slot] = {
      clip,
      folder: located?.folder ?? null,
      length: info.length,
      humanoid: info.isHumanoid,
      // The clip's own loopTime: a montage plays a looping clip on past its end, wrapped
      loop: located?.row.settings?.loopTime ?? false,
    };
  }
  return {
    kind: shortType(montage.$type) === 'SequenceMontageData' ? 'sequence' : 'clip',
    clips,
    transitionDuration: montage._transitionDuration,
    fixedDuration: montage._bFixedDuration,
    autoBlendOut: montage._autoBlendOut,
    blendOutTime: montage._blendOut?._blendTime,
    layerIndex: montage._layerIndex,
  };
}

// AnimatorControllerParameterType
const PARAMETER_TYPES = { 1: 'Float', 3: 'Int', 4: 'Bool', 9: 'Trigger' };

// A weapon Animator parameter write (CharWeaponAnimationAction's AnimatorParamAction): the
// parameter by Animator.StringToHash, unsigned as the controller files list it, and its value
function animatorParameterOf(param) {
  const type = PARAMETER_TYPES[param.paramType];
  if (!type) throw new Error(`CharWeaponAnimationAction: parameter type ${param.paramType}`);
  const value =
    type === 'Float' ? param.floatValue : type === 'Int' ? param.intValue : param.boolValue;
  return { hash: param.animatorParam >>> 0, type, value };
}

function strip(action) {
  const {
    $type: _t,
    isEnable: _e,
    priorityLevel: _p,
    priorityOffset: _o,
    serverActionIndex: _s,
    ...rest
  } = action;
  return rest;
}

// An action's own conditions (IfElse, JumpTo), each its type and fields
function conditionsOf(action) {
  return (action.conditionAction?.actionData ?? [])
    .filter((c) => c.isEnable !== false)
    .map((c) => ({ type: shortType(c.$type), ...strip(c) }));
}

function cookAction(action, start, end) {
  const type = shortType(action.$type);
  const frames = { start, end };
  switch (type) {
    case 'PlayAnimationAction+PlayAnimationActionData':
    case 'PlayAnimationWithStep+PlayAnimationWithStepData':
      return {
        kind: 'animation',
        ...frames,
        montage: action.animName,
        withStep: type.startsWith('PlayAnimationWithStep'),
        blendDuration: action.blendDuration,
        blendOut: action.blendOut,
        duration: action.duration,
        playbackSpeed: action.playbackSpeed,
        startTime: action.startTime,
        exitToIdle: action.exitToIdle,
      };
    case 'ComboCacheAction+Data':
      return {
        kind: 'comboCache',
        ...frames,
        mappings: action.mappingDataList,
      };
    case 'AllowNextSkillAction+Data':
      return { kind: 'allowNext', ...frames, skills: action.allowedSkillIdList };
    case 'EffectAction+EffectActionData':
      return {
        kind: 'effect',
        ...frames,
        effect: action.effectActionCfg?.effectName,
        data: strip(action),
      };
    case 'CharWeaponVisibleAction+CharWeaponVisibleActionData':
      return { kind: 'weaponVisible', ...frames, data: strip(action) };
    case 'CharWeaponAnimationAction+CharWeaponAnimationActionData':
      return {
        kind: 'weaponAnimation',
        ...frames,
        weapon: action.weaponId,
        set: animatorParameterOf(action.paramAction),
        onEnd: action.actionOnEnd ? animatorParameterOf(action.endAction) : null,
        onInterrupt: action.actionOnInterrupt
          ? animatorParameterOf(action.interruptionAction)
          : null,
      };
    case 'ModifyWeaponMountPoint+Data':
      // WeaponComponent.AddWeaponMountPointModifier from start, removed at the action's OnEnd
      return {
        kind: 'weaponMount',
        ...frames,
        weapon: action.weaponIndex,
        idle: action.overrideIdleMountPoint ? action.idleMountPoint : null,
        fight: action.overrideFightMountPoint ? action.fightMountPoint : null,
      };
    case 'DamageAction+DamageActionData':
      return { kind: 'damage', ...frames };
    case 'SpawnAbilityEntity+Data':
      return {
        kind: 'spawn',
        ...frames,
        entity: action.abilityEntityId,
        skill: action.abilityEntitySkillId,
        data: strip(action),
      };
    case 'LaunchProjectile+Data':
      return {
        kind: 'projectile',
        ...frames,
        projectile: action.projectileId,
        data: strip(action),
      };
    case 'FinishOwnerAction+Data':
      return { kind: 'finishOwner', ...frames, data: strip(action) };
    case 'FindTargetAction+FindTargetActionData':
      return { kind: 'findTarget', ...frames, data: strip(action) };
    case 'ConvertToTargetContext+Data':
      return { kind: 'convertTarget', ...frames, data: strip(action) };
    case 'MarkCanInterrupt+Data':
      return { kind: 'canInterrupt', ...frames };
    case 'JumpToAction+Data':
      return {
        kind: 'jump',
        ...frames,
        dest: action.destFrame,
        conditions: conditionsOf(action),
      };
    case 'UltimateShowAction+Data':
      // The ultimate's show: the camera sees only the caster and its effects (UltimateShowAction)
      return { kind: 'ultimateShow', ...frames };
    case 'AnimatedCameraAction+AnimatedCameraActionData':
      return { kind: 'camera', ...frames, key: action.cameraAnimKey, data: strip(action) };
    default:
      return { kind: null, type };
  }
}

// The TargetSources that name the main character, by who casts the skill (game-src
// Selector.TargetSource: Source 1, Owner 4, MainCharacter 5): a character's own skill is owned by
// the character; a skill an ability entity or a projectile casts is owned by that entity, its
// source being the character that spawned it
const MAIN_CHARACTER_SOURCES = { character: [1, 4, 5], entity: [1, 5] };
const DECIDABLE_SOURCES = [1, 4, 5];

// The branch an IfElse takes when it only asks whether the main character is a target it can
// name (CheckMainCharacterCondition): its succeed actions when every condition holds, its fail
// actions when its one condition does not; undefined when it asks anything else
function mainCharacterBranch(action, owner) {
  if (shortType(action.$type) !== 'IfElseAction+IfElseActionData') return undefined;
  const conditions = (action.conditionAction?.actionData ?? []).filter((c) => c.isEnable !== false);
  if (conditions.length === 0) return undefined;
  const holds = [];
  for (const condition of conditions) {
    const source = condition.checkTarget?.targetSource;
    if (shortType(condition.$type) !== 'CheckMainCharacterCondition+Data') return undefined;
    if (!DECIDABLE_SOURCES.includes(source)) return undefined;
    holds.push(MAIN_CHARACTER_SOURCES[owner].includes(source));
  }
  if (holds.every(Boolean)) return action.succeedActions?.actionData ?? [];
  if (holds.length === 1) return action.failActions?.actionData ?? [];
  return undefined;
}

// `owner`: 'character' for a skill the character casts, 'entity' for one an ability entity or
// a projectile it spawned casts
function cookSkill(skill, owner) {
  const actions = [];
  const otherActions = {};
  let nestedEffects = 0;
  // An IfElse decided by who casts is flattened; any other keeps its conditions for the runtime
  // to decide (`branch`), its actions cooked into `then` / `else`, unless neither has one
  const visit = (action, entry, branch, into) => {
    if (action.isEnable === false) return;
    const taken = mainCharacterBranch(action, owner);
    if (taken) {
      for (const inner of taken) visit(inner, entry, true, into);
      return;
    }
    if (shortType(action.$type) === 'IfElseAction+IfElseActionData') {
      const then = [];
      const otherwise = [];
      for (const inner of action.succeedActions?.actionData ?? [])
        visit(inner, entry, branch, then);
      for (const inner of action.failActions?.actionData ?? [])
        visit(inner, entry, branch, otherwise);
      if (then.length > 0 || otherwise.length > 0) {
        into.push({
          kind: 'branch',
          start: entry._startFrame,
          end: entry._endFrame,
          conditions: conditionsOf(action),
          then,
          else: otherwise,
        });
      }
      return;
    }
    const cooked = cookAction(action, entry._startFrame, entry._endFrame);
    if (cooked.kind) into.push(branch ? { ...cooked, mainCharacterBranch: true } : cooked);
    else {
      otherActions[cooked.type] = (otherActions[cooked.type] ?? 0) + 1;
      nestedEffects += JSON.stringify(action).split('EffectAction+EffectActionData').length - 1;
    }
  };
  for (const entry of skill.actionGroupData?.timelineActions ?? []) {
    for (const action of entry._sequenceActionData?.actionData ?? []) {
      visit(action, entry, false, actions);
    }
  }
  actions.sort((a, b) => a.start - b.start || a.end - b.end);
  return {
    frameRate: SKILL_FRAME_RATE,
    durationFrame: skill.durationFrame,
    exclusiveFrame: skill.exclusiveFrame,
    canMove: skill.canMove,
    canCastInAir: skill.canCastInAir,
    characterReturnToIdle: skill.characterReturnToIdle,
    dontInterruptCombo: skill.dontInterruptCombo,
    blackboard: skill.blackboard,
    // Where a skill cast with no target aims (Skill._GetDummyTargetHandle)
    dummy: { canDummyCast: skill.canDummyCast, positionOffset: skill.dummyPositionOffset },
    actions,
    otherActions,
    nestedEffects,
  };
}

const skillIdOf = (asset) =>
  asset
    .split('/')
    .pop()
    .replace(/\.json$/, '');

// The effect lists of a projectile (ProjectileComponentData), each of EffectActionCfg
const PROJECTILE_EFFECT_LISTS = [
  'mainEffects',
  'launchEffects',
  'reachEffects',
  'hitEffects',
  'blockEffects',
  'finishEffects',
];

// The skills an ability entity or a projectile casts rather than the character: those their
// templates hold, and those a spawn or launch action has them cast
function spawnedSkills(skillsFile) {
  const ids = new Set();
  const templates = [
    ...Object.values(skillsFile.abilityEntities ?? {}),
    ...Object.values(skillsFile.projectiles ?? {}),
  ];
  for (const { data } of templates) {
    for (const asset of data.skillDataBundle?.allActiveSkillId ?? []) ids.add(skillIdOf(asset));
    for (const c of data.componentList ?? []) {
      for (const asset of c.skillDataBundle?.allActiveSkillId ?? []) ids.add(skillIdOf(asset));
    }
  }
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (typeof node.$type === 'string') {
      const type = shortType(node.$type);
      if (type === 'SpawnAbilityEntity+Data' && node.abilityEntitySkillId) {
        ids.add(node.abilityEntitySkillId);
      } else if (type === 'LaunchProjectile+Data') {
        for (const key of [
          'skillIdOnLaunch',
          'projectileSkillId',
          'skillIdOnBlock',
          'skillIdOnReach',
          'skillIdOnFinish',
        ]) {
          if (node[key]) ids.add(node[key]);
        }
      }
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(skillsFile.skills);
  return ids;
}

const componentOf = (template, type) =>
  template.componentList?.find((c) => shortType(c.$type) === type);

// An ability entity template (AbilityEntityTemplateData): its own fields, verbatim, and the skills
// its ability system holds
function cookAbilityEntity(template) {
  const { componentList: _c, skillDataBundle, $type: _t, bornTag: _b, ...data } = template;
  return {
    data,
    root: componentOf(template, 'AbilityEntityRootComponentData') ?? null,
    skills: (skillDataBundle?.allActiveSkillId ?? []).map(skillIdOf),
  };
}

// A projectile template (ProjectileTemplateData): its emit / hit mount points and its
// ProjectileComponentData verbatim, minus the collider shapes (the viewer has nothing to hit)
function cookProjectile(template) {
  const {
    colliderShapeData: _c,
    blockColliderShapeData: _b,
    ...data
  } = componentOf(template, 'ProjectileComponentData') ?? {};
  return {
    useWeaponEmitMountPoint: template.useWeaponEmitMountPoint,
    emitMountPoint: template.emitMountPoint,
    weaponIndex: template.weaponIndex,
    weaponMountPoint: template.weaponMountPoint,
    hitMountPoint: template.hitMountPoint,
    data,
  };
}

function enumName(enums, name, value) {
  const values = enums[name]?.values ?? {};
  return Object.keys(values).find((key) => values[key] === value);
}

/**
 * The MountPoints of the character placed on its converted glb: the model root, and each
 * template mount point that names a node, as `{ node, socket }` (vfx-mounts.mjs `place`: the raw
 * glb node path, and the column-major transform from that node to the Unity node's frame), or
 * null with the reason in `unplaced` when the glb has no such node (the template is the world
 * model's, the glb the Character Info model's). Null without a converted glb.
 */
async function cookMountSockets({ src, out, actor, mountPoints }) {
  const glbPath = path.join(out, actor, `${actor}.glb`);
  if (!fs.existsSync(glbPath)) return null;
  const mounts = await readVfxMounts({
    actorDir: path.join(src, actor),
    actor,
    glbPath,
    layoutPath: path.join(out, actor, 'attachments.json'),
  });
  const place = (node) => {
    const placement = mounts.place(null, node);
    return { node: placement.node, socket: placement.socket };
  };
  const byMountPoint = {};
  const unplaced = {};
  for (const [name, node] of Object.entries(mountPoints)) {
    if (!node) continue;
    try {
      byMountPoint[name] = place(node);
    } catch (error) {
      byMountPoint[name] = null;
      unplaced[name] = error.message;
    }
  }
  return { root: place(null), byMountPoint, unplaced };
}

async function cookActor({ src, out, actor, enums, bodyTypes, characters }) {
  const dir = path.join(src, actor, 'battle');
  const template = readJson(path.join(dir, 'template.json')).data;
  const skillsFile = readJson(path.join(dir, 'skills.json'));
  const mountFile = readJson(path.join(dir, 'mountPoints.json'));
  const animConfig = readJson(path.join(dir, 'animConfig.json'));

  const bodyEntry = bodyTypes.characters[actor];
  // characters.json names the character's own set
  const bodyClipSet = characters[actor]?.bodyType;
  if (!bodyClipSet) throw new Error(`${actor}: no body type in _global/characters.json`);

  const mountPoints = {};
  for (const { value, node } of mountFile.mountPoints) {
    const name = enumName(enums, 'MountPoint', value);
    if (name) mountPoints[name] = node;
  }

  const movementComponent = template.componentList.find(
    (c) => shortType(c.$type) === 'CharacterMovementComponentData',
  );

  const skills = {};
  const montagesUsed = new Set();
  const entitySkills = spawnedSkills(skillsFile);
  for (const [id, skill] of Object.entries(skillsFile.skills)) {
    skills[id] = cookSkill(skill, entitySkills.has(id) ? 'entity' : 'character');
    for (const a of skills[id].actions) if (a.kind === 'animation') montagesUsed.add(a.montage);
  }
  const montages = {};
  // A skill another character owns (taken in because one of this character's skills names it)
  // plays that character's montages, which this AnimationConfig does not have
  const missingMontages = [];
  for (const name of [...montagesUsed].sort()) {
    const montage = animConfig.montages[name];
    if (!montage) missingMontages.push(name);
    else montages[name] = cookMontage(montage, (info) => montageClip(src, actor, name, info));
  }

  const abilityEntities = Object.fromEntries(
    Object.entries(skillsFile.abilityEntities ?? {}).map(([id, entry]) => [
      id,
      cookAbilityEntity(entry.data),
    ]),
  );
  const projectiles = Object.fromEntries(
    Object.entries(skillsFile.projectiles ?? {}).map(([id, entry]) => [
      id,
      cookProjectile(entry.data),
    ]),
  );

  const effects = {};
  const named = (name) => {
    if (name) effects[name] = skillsFile.effects?.[name] ?? null;
  };
  const nameEffects = (actions) => {
    for (const a of actions) {
      if (a.kind === 'effect') named(a.effect);
      if (a.kind === 'branch') nameEffects([...a.then, ...a.else]);
    }
  };
  for (const skill of Object.values(skills)) nameEffects(skill.actions);
  for (const projectile of Object.values(projectiles)) {
    for (const list of PROJECTILE_EFFECT_LISTS) {
      for (const cfg of projectile.data[list] ?? []) named(cfg.effectName);
    }
  }

  const { cameras, unresolved: camerasUnresolved } = cookSkillCameras({
    src,
    out,
    actor,
    template,
    resolve: (clipDir, clip) => deliveredClip(src, clipDir, clip),
  });

  return {
    schemaVersion: 3,
    templateId: template.id,
    bodyType: {
      value: template.bodyType.bodyType,
      name: enumName(enums, 'BodyType', template.bodyType.bodyType) ?? template.bodyType.CustomName,
      clipSet: bodyClipSet,
      config: bodyEntry.config,
    },
    movement: movementComponent
      ? { data: movementComponent.movementData, proxyShape: movementComponent.proxyShape }
      : null,
    mountPoints,
    mountSockets: await cookMountSockets({ src, out, actor, mountPoints }),
    enums: Object.fromEntries(COOKED_ENUMS.map((name) => [name, enums[name].values])),
    bundle: skillsFile.bundle,
    skills,
    montages,
    missingMontages,
    abilityEntities,
    projectiles,
    effects,
    cameras,
    camerasUnresolved,
  };
}

export async function cookBattle({ src, out, chars = [] }) {
  const enums = readJson(path.join(src, '_global', 'battleEnums.json')).enums;
  const bodyTypes = readJson(path.join(src, '_global', 'bodyTypes.json'));
  const characters = readJson(path.join(src, '_global', 'characters.json')).characters;
  const actors = fs
    .readdirSync(src)
    .filter((a) => !a.startsWith('_') && fs.existsSync(path.join(src, a, 'battle', 'skills.json')))
    .filter((a) => chars.length === 0 || chars.includes(a))
    .sort();

  const totals = {
    actors: 0,
    skills: 0,
    effects: 0,
    nestedEffects: 0,
    missingMontages: 0,
    clipsUnresolved: 0,
    camerasUnresolved: 0,
    mountsUnplaced: 0,
    withoutGlb: [],
  };
  for (const actor of actors) {
    const battle = await cookActor({ src, out, actor, enums, bodyTypes, characters });
    fs.mkdirSync(path.join(out, actor), { recursive: true });
    fs.writeFileSync(path.join(out, actor, 'battle.json'), JSON.stringify(battle));
    totals.actors++;
    totals.skills += Object.keys(battle.skills).length;
    totals.effects += Object.keys(battle.effects).length;
    totals.nestedEffects += Object.values(battle.skills).reduce((n, s) => n + s.nestedEffects, 0);
    totals.missingMontages += battle.missingMontages.length;
    totals.camerasUnresolved += battle.camerasUnresolved.length;
    if (!battle.mountSockets) totals.withoutGlb.push(actor);
    else totals.mountsUnplaced += Object.keys(battle.mountSockets.unplaced).length;
    for (const m of Object.values(battle.montages)) {
      for (const c of Object.values(m.clips)) if (!c.folder) totals.clipsUnresolved++;
    }
  }

  if (chars.length === 0) {
    fs.mkdirSync(path.join(out, '_global'), { recursive: true });
    for (const file of GLOBAL_FILES) {
      fs.copyFileSync(path.join(src, '_global', file), path.join(out, '_global', file));
    }
  }
  console.log(
    `[battle] ${totals.actors} actors, ${totals.skills} skills, ${totals.effects} timeline effects ` +
      `(${totals.nestedEffects} more under Switch-like branches, not carried), ${totals.missingMontages} montages ` +
      `not in the AnimationConfig, ${totals.clipsUnresolved} montage clips with no delivered clip, ` +
      `${totals.mountsUnplaced} mount points not in the glb, ` +
      `${totals.camerasUnresolved} skill camera keys the export names no clip for` +
      (totals.withoutGlb.length > 0
        ? `; no glb (mounts not placed): ${totals.withoutGlb.join(', ')}`
        : ''),
  );
  return totals;
}
