import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mat4, quat, vec3 } from 'gl-matrix';
import { cookDisplayConfig, cookTriggers } from '../vfx.mjs';
import { effectSocket, recoverPropFrames } from '../vfx-mounts.mjs';

const TURN_X = mat4.fromRotation(mat4.create(), Math.PI / 2, [1, 0, 0]);

function trs(t, axis, angle, s = 1) {
  return mat4.fromRotationTranslationScale(
    mat4.create(),
    quat.setAxisAngle(quat.create(), axis, angle),
    vec3.fromValues(...t),
    vec3.fromValues(s, s, s),
  );
}

function assertMatrix(actual, expected, tolerance = 1e-5) {
  for (let i = 0; i < 16; i++) {
    assert.ok(
      Math.abs(actual[i] - expected[i]) <= tolerance,
      `element ${i}: ${actual[i]} vs ${expected[i]}`,
    );
  }
}

function stats() {
  return {
    triggers: {
      actors: 0,
      states: 0,
      effects: 0,
      noClip: 0,
      empty: 0,
      followMainObjRotation: 0,
      unplaced: [],
      unpaired: [],
      mountWarnings: [],
    },
    unresolvedEffects: new Set(),
  };
}

const item = (effectName, mountPoint = '', extra = {}) => ({
  effectName,
  mountPoint,
  isScreenFx: 0,
  finishWhenExit: 1,
  finishWhenTransition: 0,
  isStationaryPosition: 0,
  shouldFollowScale: 0,
  shouldFollowRotation: 1,
  shouldFollowMainObjRotation: 0,
  ...extra,
});

describe('effect mount frames', () => {
  it('lands an effect at its node FBX world, whatever the glb re-oriented', () => {
    const bind = trs([0.3, 1.2, -0.1], [0, 1, 0], 0.4);
    // Blender turned the node a quarter about x
    const rest = mat4.multiply(mat4.create(), bind, TURN_X);
    const frame = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), bind), rest);
    const effectWorld = mat4.multiply(mat4.create(), rest, effectSocket(frame));
    assertMatrix(effectWorld, bind);
  });

  it("recovers a grafted prop's frames from its grafted copy", () => {
    // A prefab: root, a skinned joint (frame identity), a rigid node Blender turned
    const defaults = new Map([
      ['', trs([0, 0, 0], [0, 1, 0], 0)],
      ['Root', trs([0, 0.5, 0], [0, 0, 1], 0.2)],
      ['Root/tip', trs([0.1, 0.9, 0], [1, 0, 0], -0.3)],
    ]);
    const truth = new Map([
      ['', TURN_X],
      ['Root', mat4.create()],
      ['Root/tip', TURN_X],
    ]);
    // The prefab step: Blender's scene root carries rootWorld x rootFrame, every node is posed
    // at prefabDefault x frame
    const topLocal = mat4.multiply(mat4.create(), defaults.get(''), truth.get(''));
    const below = new Map();
    for (const [nodePath, prefab] of defaults) {
      const world = mat4.multiply(mat4.create(), prefab, truth.get(nodePath));
      below.set(
        nodePath,
        mat4.multiply(mat4.create(), mat4.invert(mat4.create(), topLocal), world),
      );
    }
    // graftAttachments: graft = socket x rootFrame
    const socket = trs([0.02, -0.05, 0.3], [0, 1, 0], 1.1, 0.8);
    const rootFrame = mat4.multiply(
      mat4.create(),
      mat4.invert(mat4.create(), defaults.get('')),
      topLocal,
    );
    const graft = mat4.multiply(mat4.create(), socket, rootFrame);

    const { frames, worstSkinned } = recoverPropFrames({
      defaults,
      below,
      socket,
      graft,
      skinned: ['Root'],
    });
    for (const [nodePath, frame] of truth) assertMatrix(frames.get(nodePath), frame);
    assert.ok(worstSkinned < 1e-5);
  });
});

describe('cookTriggers', () => {
  const characterClips = [
    'A_actor_ardelia_ui_overview_start_01',
    'A_actor_ardelia_ui_overview_to_weapon',
    'A_actor_ardelia_relax_sp_02',
  ];
  const placeEffect = (controller, mountPoint) => {
    if (mountPoint === 'missing') throw new Error('node missing found 0 times');
    const animator = controller.includes('deco') ? 'deco_1' : null;
    const node = [animator, mountPoint].filter(Boolean).join('/');
    const animatorScale = animator ? [0.5, 0.5, 0.5] : [1, 1, 1];
    return [{ animator, node, socket: [...mat4.create()], animatorScale }];
  };
  const triggers = {
    character: 'ardelia',
    displayConfigEffects: ['P_display'],
    controllers: [
      {
        controller: 'chr_0025_ardelia_controller',
        states: [
          {
            state: 'Base Layer.Overview.FromOveview',
            clips: ['A_actor_ardelia_ui_overview_start_01'],
            effects: [item('P_start'), item('P_lost', 'missing'), item('')],
          },
          {
            state: 'Base Layer.Weapon.FromEquip',
            clips: ['A_actor_ardelia_ui_overview_to_weapon'],
            effects: [item('P_weapon', 'wep_R')],
          },
          {
            state: 'Base Layer.Weapon.FromOverview',
            clips: ['A_actor_ardelia_ui_overview_to_weapon'],
            effects: [item('P_weapon', 'wep_R')],
          },
        ],
      },
      {
        controller: 'chr_0025_ardelia_deco_1_controller',
        states: [
          {
            state: 'Base Layer.Overview.FromOveview',
            clips: ['A_wpn_misc_0032_ui_overview_start_01'],
            effects: [item('P_sheep', 'pelvis_jnt', { isStationaryPosition: 1 })],
          },
          {
            state: 'Base Layer.Relax.SP2',
            clips: ['A_wpn_misc_0032_02_relax_sp_02'],
            effects: [item('P_relax')],
          },
          {
            state: 'Base Layer.Display.Off',
            clips: ['A_wpn_misc_0032_ui_display_off_01'],
            effects: [item('P_off')],
          },
        ],
      },
    ],
  };
  const known = new Set(['P_start', 'P_lost', 'P_weapon', 'P_sheep', 'P_relax', 'P_off']);

  it('keys every trigger by the character clip it plays with, placed on its node', () => {
    const s = stats();
    const cooked = cookTriggers(triggers, known, s, { characterClips, placeEffect });
    assert.equal(cooked.schemaVersion, 2);
    assert.deepEqual(Object.keys(cooked.byClip).sort(), [...characterClips].sort());

    // The prop's state joins the character's state of the same name
    const start = cooked.byClip.A_actor_ardelia_ui_overview_start_01;
    assert.equal(start.length, 1);
    assert.deepEqual(
      start[0].effects.map((e) => [e.effect, e.animator, e.node, e.stationary, e.animatorScale]),
      [
        ['P_start', null, '', false, [1, 1, 1]],
        ['P_sheep', 'deco_1', 'deco_1/pelvis_jnt', true, [0.5, 0.5, 0.5]],
      ],
    );
    // A prop clip carrying an index the character clip lacks still pairs
    assert.equal(cooked.byClip.A_actor_ardelia_relax_sp_02[0].effects[0].effect, 'P_relax');
    // Two states sharing a clip stay apart, in controller order
    assert.deepEqual(
      cooked.byClip.A_actor_ardelia_ui_overview_to_weapon.map((entry) => entry.state),
      ['Base Layer.Weapon.FromEquip', 'Base Layer.Weapon.FromOverview'],
    );
    assert.equal(cooked.display, undefined);
  });

  it('reports what it could not place or pair', () => {
    const s = stats();
    cookTriggers(triggers, known, s, { characterClips, placeEffect });
    assert.equal(s.triggers.unplaced.length, 1);
    assert.match(s.triggers.unplaced[0], /^P_lost:/);
    assert.deepEqual(s.triggers.unpaired, [
      'chr_0025_ardelia_deco_1_controller: A_wpn_misc_0032_ui_display_off_01',
    ]);
    assert.equal(s.triggers.empty, 1);
  });
});

describe('cookDisplayConfig', () => {
  const placeDisplay = ({ mountType, decoItemIndex, mountPoint }) => {
    if (mountPoint === 'missing') throw new Error('node missing found 0 times');
    const animator = mountType === 1 ? `deco_${decoItemIndex}` : null;
    return {
      animator,
      node: [animator, mountPoint].filter(Boolean).join('/'),
      socket: [...TURN_X],
    };
  };
  const config = {
    weaponConfig: {
      weaponAppearEffectName: ['P_appear'],
      weaponDisappearEffectName: ['P_disappear'],
      weaponAppearEffectDuration: 0.01,
      weaponDisappearEffectDuration: 0.5,
      weaponChangeEffects: [
        {
          name: 'P_change',
          mountType: 0,
          decoItemIndex: 1,
          staticWeaponIndex: 1,
          mountPoint: 'wep_R',
          followScale: 0,
          followRotation: 1,
          offset: { x: 0.5, y: 0.25, z: 0 },
        },
        {
          name: 'P_funnel',
          mountType: 1,
          decoItemIndex: 5,
          staticWeaponIndex: 1,
          mountPoint: 'SK_wpn_funnel_0001_01',
          followScale: 0,
          followRotation: 1,
          offset: { x: 0, y: 0, z: 0 },
        },
        { name: 'P_lost', mountType: 0, mountPoint: 'missing' },
      ],
    },
    potentialEffectConfig: {
      potentialEffects: [
        {
          name: 'P_potential',
          mountPoint: 'slot_potency_vfx_01',
          followScale: 1,
          followRotation: 1,
          offset: { x: 0, y: 0, z: 0 },
        },
      ],
    },
  };

  it('places the display effects with their follow flags and mirrored offsets', () => {
    const s = stats();
    const known = new Set(['P_change', 'P_funnel', 'P_potential']);
    const cooked = cookDisplayConfig(config, known, s, { placeDisplay });
    assert.deepEqual(
      cooked.weaponChange.map((e) => [e.effect, e.animator, e.node, e.followRotation, e.offset]),
      [
        ['P_change', null, 'wep_R', true, [-0.5, 0.25, 0]],
        ['P_funnel', 'deco_5', 'deco_5/SK_wpn_funnel_0001_01', true, [0, 0, 0]],
      ],
    );
    assert.deepEqual(
      cooked.potential.map((e) => [e.effect, e.node, e.followScale]),
      [['P_potential', 'slot_potency_vfx_01', true]],
    );
    assert.deepEqual(cooked.weaponAppear, { effects: ['P_appear'], duration: 0.01 });
    assert.deepEqual(cooked.weaponDisappear, { effects: ['P_disappear'], duration: 0.5 });
    assert.equal(s.triggers.unplaced.length, 1);
    assert.match(s.triggers.unplaced[0], /^weapon change P_lost:/);
  });

  it('cooks a character without a display config to nothing', () => {
    const cooked = cookDisplayConfig(undefined, new Set(), stats(), { placeDisplay });
    assert.deepEqual([cooked.weaponChange, cooked.potential], [[], []]);
  });
});
