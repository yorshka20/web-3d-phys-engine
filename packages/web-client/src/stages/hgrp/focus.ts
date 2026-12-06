import { Entity } from '@ecs/core/ecs/Entity';
import { World } from '@ecs/core/ecs/World';
import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { onSceneDoubleClick } from '../../ui/camera/pick';
import { cameraViews, setFocusProvider, type WorldSphere } from '../../ui/camera/views';
import { enclosingSphere, entityWorldSphere } from '@ecs/utils/worldBounds';
import { hgrpCharacterHeadSphere, hgrpStage, HGRPStageCharacter, hgrpOnStage } from './characters';

// Which character the camera keys and the showcase act on. Nothing is focused until the user
// picks one (double-click, the character strip): then F frames everyone on stage together.
export const hgrpFocus = {
  assetId: undefined as string | undefined,
};

const listeners = new Set<() => void>();

export function onHGRPFocusChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function focusedHGRPCharacter(): HGRPStageCharacter | undefined {
  return hgrpStage.characters.find(
    (character) => character.assetId === hgrpFocus.assetId && hgrpOnStage(character),
  );
}

/**
 * Focus a character: it becomes what the keys act on, and the camera frames it. `undefined`
 * clears the focus (the keys then frame the whole stage).
 */
export function focusHGRPCharacter(assetId: string | undefined, frame = true): void {
  hgrpFocus.assetId = assetId;
  for (const listener of listeners) listener();
  if (frame) cameraViews().focus();
}

function onStage(): HGRPStageCharacter[] {
  return hgrpStage.characters.filter(hgrpOnStage);
}

function sphereOf(character: HGRPStageCharacter): WorldSphere | undefined {
  return character.entity && entityWorldSphere(character.entity);
}

// The sphere around every character on stage
function stageSphere(): WorldSphere | undefined {
  return enclosingSphere(
    onStage()
      .map(sphereOf)
      .filter((sphere): sphere is WorldSphere => sphere !== undefined),
  );
}

/**
 * Wire the stage's characters into the camera: what F / the presets frame, and the
 * double-click that picks a character. Called once by the stage.
 */
export function installHGRPFocus(world: World): () => void {
  setFocusProvider({
    body: () => {
      const focused = focusedHGRPCharacter();
      return focused ? sphereOf(focused) : stageSphere();
    },
    head: () => {
      const character = focusedHGRPCharacter() ?? onStage()[0];
      return character && hgrpCharacterHeadSphere(character);
    },
  });
  const camera = world.getEntitiesWithComponents([ActiveCameraTag])[0] as Entity | undefined;
  if (!camera) {
    return () => setFocusProvider(undefined);
  }
  const unpick = onSceneDoubleClick(
    camera,
    () =>
      onStage().flatMap((character) => {
        const sphere = sphereOf(character);
        return sphere ? [{ item: character, sphere }] : [];
      }),
    (character) => focusHGRPCharacter(character.assetId),
  );
  return () => {
    unpick();
    setFocusProvider(undefined);
  };
}
