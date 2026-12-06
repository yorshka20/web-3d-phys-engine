import { beforeEach, describe, expect, it } from 'vitest';
import { JUMP_PARAM, KEY_CAST_PARAMS } from '@animation/locomotion/graph';
import type { AnimGraphInstance } from '@animation/graph/program';
import { type CastHook, CastHooksComponent } from '../../../components/combat/CastHooksComponent';
import { CombatModeComponent } from '../../../components/combat/CombatModeComponent';
import { SkillCastComponent } from '../../../components/combat/SkillCastComponent';
import { SkillSlotsComponent } from '../../../components/combat/SkillSlotsComponent';
import { MoveIntentComponent } from '../../../components/movement/MoveIntentComponent';
import { AnimGraphComponent } from '../../../components/rendering/AnimGraphComponent';
import { World } from '../../../core/ecs/World';
import { CombatModeSystem } from '../CombatModeSystem';

// A character whose ultimate maps its ultimate key to a finisher for 5 s, whose finisher maps
// it back for good, whose skill key's end skill (nothing to play) jumps the ultimate forward,
// and whose ultimate opens a mode mapping the skill key
describe('CombatModeSystem', () => {
  let world: World;
  let slots: SkillSlotsComponent;
  let cast: SkillCastComponent;
  let intent: MoveIntentComponent;
  let params: Map<string, number | boolean>;
  let graphState: string;

  beforeEach(() => {
    (World as unknown as { instance: World | null }).instance = null;
    world = new World();
    world.addSystem(new CombatModeSystem());
    const character = world.createEntity('object');
    slots = world.createComponent(SkillSlotsComponent, {
      base: { skill: 'sk', ultimate: 'ult' },
      keys: { skill: ['sk', 'sk_mode'], ultimate: ['ult', 'ult2'] },
      signals: new Map([['ult', [{ on: 'sk_end', start: 1, end: 3, jump: 1 }]]]),
    }) as SkillSlotsComponent;
    const modes = world.createComponent(CombatModeComponent, {
      modes: [{ id: 'm', layer: '0', keys: { skill: 'sk_mode' } }],
    }) as CombatModeComponent;
    const hooks = world.createComponent(CastHooksComponent, {
      hooks: [
        { skill: 'ult', at: 0, action: { kind: 'openMode', mode: 'm', seconds: 2 } },
        {
          skill: 'ult',
          at: 0,
          action: {
            kind: 'changeKey',
            change: { key: 'ultimate', skill: 'ult2', lifetime: { kind: 'seconds', seconds: 5 } },
          },
        },
        {
          skill: 'ult',
          at: 1,
          action: {
            kind: 'changeKey',
            change: { key: 'skill', skill: 'sk_end', lifetime: { kind: 'window', until: 3 } },
          },
        },
        {
          skill: 'ult2',
          at: 0.5,
          action: {
            kind: 'changeKey',
            change: { key: 'ultimate', skill: 'ult', lifetime: { kind: 'permanent' } },
          },
        },
      ],
    }) as CastHooksComponent;
    cast = world.createComponent(SkillCastComponent, {}) as SkillCastComponent;
    intent = world.createComponent(MoveIntentComponent, {}) as MoveIntentComponent;
    const anim = world.createComponent(AnimGraphComponent, {}) as AnimGraphComponent;
    params = new Map();
    graphState = 'idle';
    anim.graph = {
      set: (name: string, value: number | boolean) => params.set(name, value),
      get state() {
        return graphState;
      },
    } as unknown as AnimGraphInstance;
    for (const component of [slots, modes, hooks, cast, intent, anim]) {
      character.addComponent(component);
    }
    world.addEntity(character);
  });

  // Replaces the character's modes and the hooks that open and close them
  const replace = (modes: CombatModeComponent, hooks: readonly CastHook[]) => {
    const [character] = world.getEntitiesWithComponents([CombatModeComponent]);
    character.removeComponent(CombatModeComponent.componentName);
    character.addComponent(modes);
    character.removeComponent(CastHooksComponent.componentName);
    character.addComponent(new CastHooksComponent({ hooks }));
  };

  const frame = async (seconds = 0.1) => {
    if (cast.skill !== undefined) cast.elapsed += seconds;
    await world.updateRender(seconds);
    return {
      skill: params.get(KEY_CAST_PARAMS.skill),
      ultimate: params.get(KEY_CAST_PARAMS.ultimate),
      jump: params.get(JUMP_PARAM),
    };
  };

  it('casts each key’s own skill when nothing changes it', async () => {
    expect(await frame()).toEqual({ skill: 0, ultimate: 0, jump: 0 });
  });

  it('opens the mode the cast opens and makes its changes as its timeline reaches them', async () => {
    cast.begin('ult');
    graphState = 'ult';
    // The mode maps the skill key; the ultimate key casts the finisher
    expect(await frame()).toMatchObject({ skill: 1, ultimate: 1 });
    // The end skill has nothing to play: a signal, the key casting nothing
    expect((await frame(1)).skill).toBe(-1);
    intent.skill = true;
    expect((await frame()).jump).toBe(1);
    expect(intent.skill).toBe(false);
    // The jump is asked until the graph leaves the state it was asked in
    expect((await frame()).jump).toBe(1);
    graphState = 'ult_3@jump';
    expect((await frame()).jump).toBe(0);
  });

  it('ends a change with its window or the cast, the mode and the seconds with their time', async () => {
    cast.begin('ult');
    await frame(1.5);
    cast.end();
    // The window change ended with the cast, but the mode is still on
    expect(await frame(0.1)).toMatchObject({ skill: 1, ultimate: 1 });
    expect((await frame(2)).skill).toBe(0);
    expect((await frame(3)).ultimate).toBe(0);
  });

  it('keeps a change for good', async () => {
    cast.begin('ult');
    await frame();
    cast.begin('ult2');
    await frame(0.6);
    cast.end();
    expect(slots.base.ultimate).toBe('ult');
    expect((await frame(10)).ultimate).toBe(0);
  });

  it('opens an endless mode where a timeline reaches it, and closes it where another does', async () => {
    replace(
      new CombatModeComponent({ modes: [{ id: 'm', layer: '0', keys: { skill: 'sk_mode' } }] }),
      [
        { skill: 'sk', at: 0.5, action: { kind: 'openMode', mode: 'm' } },
        { skill: 'ult2', at: 0.2, action: { kind: 'closeMode', mode: 'm' } },
      ],
    );
    cast.begin('sk');
    expect((await frame(0.3)).skill).toBe(0);
    expect((await frame(0.3)).skill).toBe(1);
    cast.end();
    expect((await frame(100)).skill).toBe(1);
    cast.begin('ult2');
    expect((await frame(0.1)).skill).toBe(1);
    expect((await frame(0.2)).skill).toBe(0);
  });

  it('raises a mode’s own locomotion while it is on, and takes no jump then', async () => {
    replace(new CombatModeComponent({ modes: [{ id: 'm', layer: '0', locomotion: 'mode:m' }] }), [
      { skill: 'ult', at: 0, action: { kind: 'openMode', mode: 'm', seconds: 2 } },
    ]);
    intent.jump = true;
    await frame();
    expect(params.get('mode:m')).toBe(false);
    expect(intent.jump).toBe(true);
    cast.begin('ult');
    intent.jump = true;
    await frame();
    expect(params.get('mode:m')).toBe(true);
    expect(intent.jump).toBe(false);
    cast.end();
    await frame(3);
    expect(params.get('mode:m')).toBe(false);
  });

  it('asks no jump for a signal outside the window that listens for it', async () => {
    cast.begin('ult');
    await frame();
    intent.skill = true;
    // The end skill is not on the key yet: the key casts the mode's skill
    expect(await frame()).toMatchObject({ skill: 1, jump: 0 });
  });
});
