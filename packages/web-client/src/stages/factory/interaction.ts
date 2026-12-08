import { ActiveCameraTag } from '@ecs/components/rendering/camera/ActiveCameraTag';
import { CameraControlComponent } from '@ecs/components/rendering/camera/CameraControlComponent';
import type { Entity } from '@ecs/core/ecs/Entity';
import { CLICK_SLOP } from '@ecs/systems/interaction/Input3DSystem';
import type { World } from '@ecs/core/ecs/World';
import { isSceneSurfaceEvent, isTypingTarget } from '@ecs/utils/sceneSurface';
import type { Cell } from '@factory/index';
import { orbitPickRay } from '../../ui/camera/pick';
import { registerShortcut } from '../../ui/shortcuts';
import { FactoryCameraViews } from './camera';
import { type FactorySession, HOTBAR_SLOTS } from './session';

/**
 * The factory's pointer and keys: the left button uses the tool in hand on the grid cell under
 * the pointer and the right one cancels it, the keys pick tools and turn what is being placed,
 * Tab switches between viewing and editing and Caps Lock between the normal and the build view
 * (`camera.ts`). Returns the uninstall.
 */
export function installFactoryInput(world: World, session: FactorySession): () => void {
  const camera = world.getEntitiesWithComponents([ActiveCameraTag])[0] as Entity | undefined;
  const control = camera?.getComponent<CameraControlComponent>(
    CameraControlComponent.componentName,
  );
  if (!camera || !control) return () => {};

  const views = new FactoryCameraViews(control);
  session.camera = views;
  views.show(session.store.getState().view);
  const unsubscribe = session.store.subscribe((state, previous) => {
    if (state.view !== previous.view) views.show(state.view);
  });

  // Caps Lock reports a press as keydown on some platforms and as keydown or keyup (as the
  // lock turns on or off) on others: a view switch is a change of the lock's state, whichever
  // event carries it
  let capsLock: boolean | undefined;
  const onCapsLock = (event: KeyboardEvent) => {
    if (event.code !== 'CapsLock') return;
    const locked = event.getModifierState('CapsLock');
    if (locked === capsLock) return;
    capsLock = locked;
    if (isTypingTarget(event.target)) return;
    session.setView(session.store.getState().view === 'build' ? 'normal' : 'build');
  };
  window.addEventListener('keydown', onCapsLock);
  window.addEventListener('keyup', onCapsLock);

  const cellAt = (event: PointerEvent): Cell | undefined => {
    if (!isSceneSurfaceEvent(event)) return undefined;
    const ray = orbitPickRay(camera, event);
    if (!ray || ray.direction[1] >= 0) return undefined;
    const t = -ray.origin[1] / ray.direction[1];
    return {
      x: Math.round(ray.origin[0] + ray.direction[0] * t),
      z: Math.round(ray.origin[2] + ray.direction[2] * t),
    };
  };
  // A drag moves the camera; a left click uses the tool and a right click cancels what is in
  // hand, as Esc does
  let pressed: { button: number; x: number; y: number } | undefined;
  const onMove = (event: PointerEvent) => session.pointerMove(cellAt(event));
  const onDown = (event: PointerEvent) => {
    pressed =
      (event.button === 0 || event.button === 2) && isSceneSurfaceEvent(event)
        ? { button: event.button, x: event.clientX, y: event.clientY }
        : undefined;
  };
  const onUp = (event: PointerEvent) => {
    if (!pressed || event.button !== pressed.button) return;
    const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
    pressed = undefined;
    if (moved > CLICK_SLOP) return;
    if (event.button === 2) {
      session.cancel();
      return;
    }
    const cell = cellAt(event);
    if (cell) session.click(cell);
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerdown', onDown);
  document.addEventListener('pointerup', onUp);

  const keys = [
    registerShortcut({
      code: 'Tab',
      key: 'Tab',
      description: {
        en: 'Switch between viewing and editing the factory',
        zh: '切换查看 / 编辑工厂',
      },
      handler: () => session.setEditing(!session.store.getState().editing),
    }),
    registerShortcut({
      code: 'CapsLock',
      key: 'Caps Lock',
      description: {
        en: 'Switch between the normal and the build view',
        zh: '切换普通视角 / 建造视角',
      },
    }),
    registerShortcut({
      code: 'Home',
      key: 'Home',
      description: { en: 'Reset the camera', zh: '重置相机' },
      handler: () => session.resetCamera(),
    }),
    registerShortcut({
      code: 'KeyR',
      key: 'R',
      description: { en: 'Turn what is being placed', zh: '旋转要放置的建筑或传送带' },
      handler: () => session.rotate(),
    }),
    registerShortcut({
      code: 'KeyM',
      key: 'M',
      description: { en: 'Building menu', zh: '建筑菜单' },
      handler: () => (session.store.getState().menu ? session.closeMenu() : session.openMenu()),
    }),
    ...Array.from({ length: HOTBAR_SLOTS }, (_, slot) =>
      registerShortcut({
        code: `Digit${slot + 1}`,
        key: `${slot + 1}`,
        description: {
          en: `Hotbar slot ${slot + 1}: its building, or pick one`,
          zh: `快捷栏 ${slot + 1}：拿起该建筑，空位则打开菜单选择`,
        },
        handler: () => session.useSlot(slot),
      }),
    ),
    registerShortcut({
      code: 'KeyE',
      key: 'E',
      description: {
        en: 'Belt tool: click where the belt starts, then where it ends',
        zh: '传送带工具：点击起点，再点击终点',
      },
      handler: () => session.setTool({ kind: 'belt' }),
    }),
    registerShortcut({
      code: 'KeyQ',
      key: 'Q',
      description: {
        en: 'Pipe tool: click where the pipe starts, then where it ends',
        zh: '管道工具：点击起点，再点击终点',
      },
      handler: () => session.setTool({ kind: 'pipe' }),
    }),
    registerShortcut({
      code: 'KeyX',
      key: 'X',
      description: { en: 'Remove tool', zh: '拆除工具' },
      handler: () => session.setTool({ kind: 'erase' }),
    }),
    registerShortcut({
      code: 'Escape',
      key: 'Esc',
      description: {
        en: 'Cancel the belt being laid, then back to selecting',
        zh: '取消正在铺的传送带，再按回到选择',
      },
      handler: () => session.cancel(),
    }),
  ];

  return () => {
    session.camera = undefined;
    unsubscribe();
    window.removeEventListener('keydown', onCapsLock);
    window.removeEventListener('keyup', onCapsLock);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerdown', onDown);
    document.removeEventListener('pointerup', onUp);
    for (const off of keys) off();
  };
}
