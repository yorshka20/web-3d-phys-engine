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
 * weapon visibility, hits); every other action type is counted per skill, not carried. Actions
 * nested in a branch (IfElse, Switch, ...) depend on gameplay state the viewer does not have:
 * they are counted (`nestedEffects`), not flattened into the timeline.
 */
import fs from 'node:fs';
import path from 'node:path';

// SkillData.get_duration / TimelineAction: frames are 1/30 s (game-src SkillData.cs,
// TimelineAction.cs)
const SKILL_FRAME_RATE = 30;

const GLOBAL_FILES = ['movement.json', 'formation.json', 'aiFollow.json', 'aiGlobal.json'];

const shortType = (type) => type.split(',')[0].split('.').pop();

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// clip name -> the export folder (relative to its root) whose manifest delivers it, the
// character's own folder first, then its body type's set, the other sets its montages play,
// then the body-less placeholders, and last another character's own folder (bounda's dash attack
// plays yvonne's humanoid clip)
function clipLocator(src, actor, clipSets) {
  const others = fs
    .readdirSync(src)
    .filter((name) => !name.startsWith('_') && name !== actor)
    .sort();
  const folders = [actor, ...clipSets.map((set) => `_common/${set}`), '_common/any', ...others];
  return (clip) => folders.find((folder) => deliveredClips(src, folder).has(clip));
}

const delivered = new Map();
function deliveredClips(src, folder) {
  const key = path.join(src, folder);
  if (!delivered.has(key)) {
    const manifest = path.join(key, 'clips', 'manifest.json');
    const rows = fs.existsSync(manifest) ? readJson(manifest).clips : [];
    delivered.set(key, new Set(rows.filter((row) => row.status === 'ok').map((row) => row.name)));
  }
  return delivered.get(key);
}

function cookMontage(montage, locate) {
  const clips = {};
  for (const [key, info] of Object.entries(montage)) {
    if (!/clipInfo$/i.test(key) || !info?.clip) continue;
    const slot = key === 'clipInfo' ? 'main' : key.replace(/ClipInfo$/, '');
    clips[slot] = {
      clip: info.clip,
      folder: locate(info.clip) ?? null,
      length: info.length,
      humanoid: info.isHumanoid,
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
    case 'DamageAction+DamageActionData':
      return { kind: 'damage', ...frames };
    default:
      return { kind: null, type };
  }
}

function cookSkill(skill) {
  const actions = [];
  const otherActions = {};
  let nestedEffects = 0;
  for (const entry of skill.actionGroupData?.timelineActions ?? []) {
    for (const action of entry._sequenceActionData?.actionData ?? []) {
      if (action.isEnable === false) continue;
      const cooked = cookAction(action, entry._startFrame, entry._endFrame);
      if (cooked.kind) actions.push(cooked);
      else {
        otherActions[cooked.type] = (otherActions[cooked.type] ?? 0) + 1;
        nestedEffects += JSON.stringify(action).split('EffectAction+EffectActionData').length - 1;
      }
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
    actions,
    otherActions,
    nestedEffects,
  };
}

function enumName(enums, name, value) {
  const values = enums[name]?.values ?? {};
  return Object.keys(values).find((key) => values[key] === value);
}

function cookActor({ src, actor, enums, bodyTypes, characters }) {
  const dir = path.join(src, actor, 'battle');
  const template = readJson(path.join(dir, 'template.json')).data;
  const skillsFile = readJson(path.join(dir, 'skills.json'));
  const mountFile = readJson(path.join(dir, 'mountPoints.json'));
  const animConfig = readJson(path.join(dir, 'animConfig.json'));

  const bodyEntry = bodyTypes.characters[actor];
  // characters.json names the character's own set; a character's montages may also play a few
  // clips of another body type's set (dapan: panda and gentleman)
  const bodyClipSet = characters[actor]?.bodyType;
  if (!bodyClipSet) throw new Error(`${actor}: no body type in _global/characters.json`);
  const clipSets = [
    bodyClipSet,
    ...Object.keys(bodyEntry?.commonClipSets ?? {}).filter((set) => set !== bodyClipSet),
  ];
  const locate = clipLocator(src, actor, clipSets);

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
  for (const [id, skill] of Object.entries(skillsFile.skills)) {
    skills[id] = cookSkill(skill);
    for (const a of skills[id].actions) if (a.kind === 'animation') montagesUsed.add(a.montage);
  }
  const montages = {};
  // A skill another character owns (taken in because one of this character's skills names it)
  // plays that character's montages, which this AnimationConfig does not have
  const missingMontages = [];
  for (const name of [...montagesUsed].sort()) {
    const montage = animConfig.montages[name];
    if (!montage) missingMontages.push(name);
    else montages[name] = cookMontage(montage, locate);
  }

  const effects = {};
  for (const skill of Object.values(skills)) {
    for (const a of skill.actions) {
      if (a.kind === 'effect' && a.effect)
        effects[a.effect] = skillsFile.effects?.[a.effect] ?? null;
    }
  }

  return {
    schemaVersion: 1,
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
    bundle: skillsFile.bundle,
    skills,
    montages,
    missingMontages,
    effects,
  };
}

export function cookBattle({ src, out, chars = [] }) {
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
  };
  for (const actor of actors) {
    const battle = cookActor({ src, actor, enums, bodyTypes, characters });
    fs.mkdirSync(path.join(out, actor), { recursive: true });
    fs.writeFileSync(path.join(out, actor, 'battle.json'), JSON.stringify(battle));
    totals.actors++;
    totals.skills += Object.keys(battle.skills).length;
    totals.effects += Object.keys(battle.effects).length;
    totals.nestedEffects += Object.values(battle.skills).reduce((n, s) => n + s.nestedEffects, 0);
    totals.missingMontages += battle.missingMontages.length;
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
      `(${totals.nestedEffects} more inside branches, not carried), ${totals.missingMontages} montages ` +
      `not in the AnimationConfig, ${totals.clipsUnresolved} montage clips with no delivered clip`,
  );
  return totals;
}
