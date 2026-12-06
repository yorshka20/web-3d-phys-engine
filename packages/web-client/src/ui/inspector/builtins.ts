import { Transform3DComponent } from '@ecs/components/physics/Transform3DComponent';
import { MeshRenderComponent } from '@ecs/components/rendering/render/MeshRenderComponent';
import type { ComponentInspector } from './registry';

// `fixed` is editable because it is what makes the position/rotation/scale widgets above it
// do nothing: Transform3D drops every write while it is set.
export const transform3DInspector: ComponentInspector<Transform3DComponent> = {
  componentName: Transform3DComponent.componentName,
  title: 'Transform',
  fields: [
    {
      kind: 'vec3',
      key: 'position',
      get: (component) => component.getPosition(),
      set: (component, value) => component.setPosition(value),
    },
    {
      kind: 'vec3',
      key: 'rotation',
      degrees: true,
      get: (component) => component.getRotation(),
      set: (component, value) => component.setRotation(value),
    },
    {
      kind: 'vec3',
      key: 'scale',
      step: 0.01,
      get: (component) => component.getScale(),
      set: (component, value) => component.setScale(value),
    },
    {
      kind: 'boolean',
      key: 'fixed',
      get: (component) => component.fixed,
      set: (component, value) => {
        component.fixed = value;
      },
    },
  ],
};

export const meshRenderInspector: ComponentInspector<MeshRenderComponent> = {
  componentName: MeshRenderComponent.componentName,
  title: 'Render',
  fields: [
    {
      kind: 'boolean',
      key: 'visible',
      get: (component) => component.visible,
      set: (component, value) => {
        component.visible = value;
      },
    },
    {
      kind: 'boolean',
      key: 'castShadow',
      get: (component) => component.castShadow,
      set: (component, value) => {
        component.castShadow = value;
      },
    },
    {
      kind: 'number',
      key: 'renderOrder',
      step: 1,
      get: (component) => component.renderOrder,
      set: (component, value) => {
        component.renderOrder = value;
      },
    },
  ],
};
