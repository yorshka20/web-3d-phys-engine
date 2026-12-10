import { PropEmitterComponent } from '@ecs/components/physics/PropEmitterComponent';
import type { World } from '@ecs/core/ecs/World';
import { createRigidProps } from '@ecs/entities/rigidProps';
import { hgrpStage } from './characters';
import { hgrpLeafProp } from './props';

// Leaves that fall about the character while the weather's leavesFalling asks for them, and
// stay where they land: loose props the wind, walking and skills move like the others

// How many leaves can lie about at once before the oldest is let fall again, how many fall a
// second at the full intensity, and (metres) the disc about the character and the drop height
const CAPACITY = 1500;
const RATE = 12;
const RADIUS = 6;
const HEIGHT = 5;

export function installHGRPLeafFall(world: World): void {
  const unit = hgrpStage.globalScale;
  createRigidProps(
    world,
    {
      label: 'hgrp-leaf-fall',
      unit,
      kinds: [hgrpLeafProp('hgrp-leaf-fall:leaf')],
      props: Array.from({ length: CAPACITY }, (_, i) => ({
        kind: 0,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        seed: (i * 2654435761) >>> 8,
        dormant: true,
      })),
    },
    [
      world.createComponent(PropEmitterComponent, {
        source: 'leaves',
        rate: RATE,
        radius: RADIUS * unit,
        height: HEIGHT * unit,
        seed: 11,
      }),
    ],
  );
}
