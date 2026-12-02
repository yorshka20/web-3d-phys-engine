import { PMXMeshComponent, Transform3DComponent, Vec3, WebGPU3DRenderComponent } from '@ecs';
import { World } from '@ecs/core/ecs/World';
import { pmxAssetRegistry } from '@renderer/webGPU/core/PMXAssetRegistry';
import { PMXLoader } from '@renderer/webGPU/core/PMXLoader';
import { endministratorDescriptor } from './zzz/descriptors/endministrator';
import { nahidaDescriptor } from './zzz/descriptors/nahida';
import { perlicaDescriptor } from './zzz/descriptors/perlica';

import endministratorModel from '../../assets/endministrator/endministrator.pmx?url';
import nahidaModel from '../../assets/nahida/nahida.pmx?url';
import perlicaModel from '../../assets/perlica/perlica.pmx?url';
import { registerDebugTab } from '../ui/debugPanel';
import { createPMXShadingTab } from '../ui/shadingPanel';

export async function createPMXModelStage(world: World) {
  // The PMX shading params only exist while a PMX model is loaded, so the tab is this
  // stage's to contribute rather than something main mounts unconditionally.
  registerDebugTab(createPMXShadingTab());

  createPMXEntity(world, { name: 'endministrator', position: [0, 0, -10], rotation: [0, 0, 0] });
  createPMXEntity(world, {
    name: 'nahida',
    position: [10, 0, 0],
    rotation: [0, -Math.PI / 2, 0],
  });
  createPMXEntity(world, {
    name: 'perlica',
    position: [0, 0, 10],
    rotation: [0, Math.PI / 2, 0],
  });

  // Register asset descriptors
  pmxAssetRegistry.register(endministratorDescriptor);
  pmxAssetRegistry.register(nahidaDescriptor);
  pmxAssetRegistry.register(perlicaDescriptor);

  // Load PMX models (this will also load PMX-specified textures with namespace isolation)
  await PMXLoader.loadModelFromURL(endministratorModel, 'endministrator');
  await PMXLoader.loadModelFromURL(nahidaModel, 'nahida');
  await PMXLoader.loadModelFromURL(perlicaModel, 'perlica');
}

interface PMXModel {
  name: string;
  position: Vec3;
  rotation: Vec3;
}

function createPMXEntity(world: World, pmxModel: PMXModel) {
  const entity = world.createEntity('object');
  entity.setLabel('pmx');

  entity.addComponent(world.createComponent(PMXMeshComponent, pmxModel.name));
  entity.addComponent(
    world.createComponent(Transform3DComponent, {
      position: pmxModel.position,
      rotation: pmxModel.rotation,
    }),
  );
  entity.addComponent(world.createComponent(WebGPU3DRenderComponent, {}));

  world.addEntity(entity);
  return entity;
}
