import type { World } from '@ecs/core/ecs/World';
import { boundsShown, showBounds } from '@ecs/entities/selection';
import { FolderApi, Pane } from 'tweakpane';
import type { DebugTab } from './debugPanel';
import { buildEntityInspector } from './inspector/pane';
import { entityTitle, inspectableEntities } from './inspector/registry';
import { lazyFolder } from './lazyFolder';

// Every entity the world holds that declares an inspectable component, one folder each. The
// tab is stage-independent on purpose: what it lists comes from the world, and the entities
// main.ts creates (plane, coordinate, camera) belong to no stage. Each entity's `bounds` box
// outlines it in the viewport while checked; the outline lives in the world, so it outlives
// the pane.
export function createEntityTab(world: World): DebugTab {
  return {
    id: 'entities',
    label: 'Entities',
    mount: (container) => mountPane(container, world),
  };
}

function mountPane(container: HTMLElement, world: World): () => void {
  const pane = new Pane({ container });
  let folders: FolderApi[] = [];

  // Entities come and go while the tab is open (the Create tab spawns them, HGRP characters
  // load on demand), so the list is re-read on demand rather than watched.
  const rebuild = (): void => {
    for (const folder of folders) {
      pane.remove(folder);
    }
    folders = inspectableEntities(world).map((entity) => {
      return lazyFolder(
        pane,
        { title: entityTitle(entity), key: `entity:${entity.id}` },
        (folder) => {
          folder
            .addBinding({ bounds: boundsShown(world, entity) }, 'bounds')
            .on('change', ({ value }) => showBounds(world, entity, value));
          buildEntityInspector(folder, entity);
        },
      );
    });
  };

  pane.addButton({ title: 'Refresh list' }).on('click', rebuild);
  rebuild();

  return () => pane.dispose();
}
