import type { SquadSetting } from '@ecs/components/movement/SquadComponent';

// The squad's formation and follow tuning, in metres and seconds. The rules are the client's
// (FormationManager / CharacterFollowGraph / GuardFollowState, ported in ecs
// systems/movement/squad.ts); the numbers live in its FormationSetting, AIFollowSetting and
// AIGlobalSetting assets, which the export does not carry yet. Every value below is a
// PLACEHOLDER chosen to look plausible, to be replaced by the exported assets (export request
// 2026-12-04-export-locomotion item 8).

// Unity's AnimationCurve, until the curves are exported: no change of speed with distance
const FLAT = () => 1;

export const HGRP_SQUAD_SETTING: SquadSetting = {
  // PLACEHOLDER: three places behind the leader, left, right and straight back
  slots: [
    { angle: 140, radius: 2 },
    { angle: -140, radius: 2 },
    { angle: 180, radius: 3 },
  ],
  slotRefreshInterval: 0.5, // PLACEHOLDER
  inPosTolerance: 0.5, // PLACEHOLDER
  loosePosTolerance: 2.5, // PLACEHOLDER
  teleportDis: 20, // PLACEHOLDER
  changeGaitDis: 3, // PLACEHOLDER
  predictedTime: 0.5, // PLACEHOLDER
  speedRecordTime: 0.5, // PLACEHOLDER
  // PLACEHOLDER: the distance bands of each gait
  follow: {
    walk: { minDistance: 0, maxDistance: 2, speedCurve: FLAT },
    run: { minDistance: 1.5, maxDistance: 6, speedCurve: FLAT },
    sprint: { minDistance: 6, maxDistance: 12, speedCurve: FLAT },
  },
  gaitChangeCD: 0.5, // PLACEHOLDER
};
