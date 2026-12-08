import type { Entity } from '@ecs/core/ecs/Entity';
import { orbitProject } from '../../ui/camera/pick';
import type { FactorySession } from './session';

/**
 * The numbers of the selected building's ports, drawn over the scene where they are: inputs
 * 入1…, outputs 出1…, the numbers the inspector's output pickers use. Follows the camera every
 * frame while a building is selected. Returns the uninstall.
 */
export function installPortLabels(camera: Entity, session: FactorySession): () => void {
  const layer = document.createElement('div');
  layer.className = 'factory-port-labels';
  document.body.append(layer);
  let frame = 0;

  const draw = () => {
    frame = 0;
    const marks = session.portMarks();
    const surface = document
      .querySelector<HTMLElement>('[data-scene-surface="true"]')
      ?.getBoundingClientRect();
    if (marks.length === 0 || !surface) {
      layer.replaceChildren();
      return;
    }
    while (layer.children.length > marks.length) layer.lastChild!.remove();
    while (layer.children.length < marks.length) {
      const label = document.createElement('span');
      label.className = 'factory-port-label';
      layer.append(label);
    }
    marks.forEach((mark, i) => {
      const label = layer.children[i] as HTMLElement;
      const at = orbitProject(camera, [mark.x, mark.y, mark.z], surface);
      label.hidden = !at;
      if (!at) return;
      label.textContent = `${mark.input ? '入' : '出'}${mark.number}`;
      label.dataset.input = String(mark.input);
      label.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
    });
    frame = requestAnimationFrame(draw);
  };

  const unsubscribe = session.store.subscribe((state, previous) => {
    if (state.selected !== previous.selected && !frame) frame = requestAnimationFrame(draw);
  });
  return () => {
    unsubscribe();
    cancelAnimationFrame(frame);
    layer.remove();
  };
}
