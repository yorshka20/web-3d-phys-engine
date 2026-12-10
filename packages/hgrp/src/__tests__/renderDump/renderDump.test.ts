import fs from 'node:fs';
import path from 'node:path';
import { mat4 } from 'gl-matrix';
import { describe, it } from 'vitest';
import type { FrameData, ParticleBatch, RenderData } from '@renderer/frame/types';
import { noScreenEffects, PARTICLE_INSTANCE_FLOATS } from '@renderer/frame/types';
import { createGltfQuad } from '@renderer/geometry/gltfQuad';
import {
  createHGRPMaterialFromPreset,
  type HGRPMaterialDescriptor,
  type HGRPShaderVariant,
} from '../../render/material';
import type { HGRPPresetMaterial } from '../../formats/preset';
import { createRecordingGPU, installRecordingGPU } from './recordingGPU';

/**
 * HGRP_RENDER_OUT=<dir> writes what the renderer asks the GPU for when it draws every material of
 * the local asset set: each render / compute pipeline's state (blend, depth, stencil, vertex
 * layout, bind group layouts, the shader source's hash) and the command stream of one frame. Two
 * builds that write the same files draw the same picture as far as pipeline state and encode
 * order go; the shader sources themselves are compared through HGRP_WGSL_OUT (renderer
 * shaderCatalog test). Needs the converted set in web-client/assets/hgrp; no GPU.
 */
const ASSETS = path.resolve(import.meta.dirname, '../../../../web-client/assets/hgrp');

const PARTICLE_VARIANTS = new Set<HGRPShaderVariant>([
  'CharacterNPR_VFX',
  'VFXBaseV2',
  'VFXRefract',
  'VFXRadialBlur',
  'VFXDitherAlpha',
  'VFXDitherAlphaNoLighting',
  'LitEffect',
  'VFXWater',
]);

function presetFiles(): string[] {
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 2 && entry.name !== 'textures' && entry.name !== 'clips') walk(full, depth + 1);
      } else if (entry.name === 'preset.json' || entry.name.endsWith('.preset.json')) {
        files.push(full);
      }
    }
  };
  walk(ASSETS, 0);
  return files.sort();
}

function loadMaterials(): HGRPMaterialDescriptor[] {
  const byKey = new Map<string, HGRPMaterialDescriptor>();
  for (const file of presetFiles()) {
    const preset = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      character: string;
      materials: Record<string, HGRPPresetMaterial>;
    };
    for (const [name, entry] of Object.entries(preset.materials)) {
      // Every optional layer on: its draws are what the dump is for
      const material = createHGRPMaterialFromPreset(preset.character, name, entry, (f) => f, {
        maxPotential: true,
      });
      if (!byKey.has(material.materialKey)) byKey.set(material.materialKey, material);
    }
  }
  return [...byKey.values()].sort((a, b) => (a.materialKey < b.materialKey ? -1 : 1));
}

function frameOf(materials: HGRPMaterialDescriptor[]): FrameData {
  const quad = createGltfQuad();
  const renderables: RenderData[] = materials.map((material, i) => ({
    entityId: 1 + (i % 7),
    type: 'gltf',
    geometryId: 'quad',
    geometryData: quad,
    uniformKey: `draw${i}`,
    worldMatrix: mat4.fromTranslation(mat4.create(), [0, 0, -2 - (i % 13)]) as Float32Array,
    normalMatrix: mat4.create() as Float32Array,
    material,
    materialKey: material.materialKey,
    renderOrder: 0,
    castShadow: true,
  }));
  const particles: ParticleBatch[] = materials
    .filter((m) => PARTICLE_VARIANTS.has(m.variant))
    .map((material, i) => ({
      batchKey: `batch${i}`,
      entityId: -1,
      materialKey: material.materialKey,
      material,
      mode: 'billboard',
      alignment: 'view',
      pivot: [0, 0, 0],
      flip: [0, 0, 0],
      lengthScale: 1,
      velocityScale: 0,
      sheetTiles: [1, 1],
      vertexStreams: ['position', 'normal', 'color', 'uv'],
      count: 1,
      instances: new Float32Array(PARTICLE_INSTANCE_FLOATS),
      sortingOrder: 0,
      sortingFudge: 0,
      center: [0, 0, -3 - (i % 11)],
      worldMatrix: mat4.create(),
    }));
  const identity = mat4.create() as Float32Array;
  const projection = mat4.perspective(mat4.create(), 0.8, 16 / 9, 0.1, 100) as Float32Array;
  return {
    scene: {
      camera: {
        viewMatrix: identity,
        projectionMatrix: projection,
        viewProjectionMatrix: projection,
        inverseViewMatrix: identity,
        inverseProjectionMatrix: mat4.invert(mat4.create(), projection) as Float32Array,
        position: [0, 0, 0],
        target: [0, 0, -1],
        forward: [0, 0, -1],
        up: [0, 1, 0],
        right: [1, 0, 0],
        fov: 45,
        aspect: 16 / 9,
        near: 0.1,
        far: 100,
      },
      lights: [],
      environment: { ambientColor: [1, 1, 1], ambientIntensity: 1 },
      colorAdjustment: { scale: [1, 1, 1], saturation: 1 },
      screenEffects: noScreenEffects(),
    },
    renderables,
    particles,
    instances: [],
    cloth: [],
    factories: [],
    config: {
      viewport: { x: 0, y: 0, width: 1280, height: 720 },
      renderMode: '3D',
      enableFrustumCulling: false,
      enableOcclusion: false,
      maxDrawCalls: 100000,
    },
    globalUniforms: {
      time: 1,
      deltaTime: 1 / 60,
      frameCount: 1,
      screenSize: [1280, 720],
      pixelRatio: 1,
    },
  } as unknown as FrameData;
}

describe('render dump', () => {
  it.runIf(process.env.HGRP_RENDER_OUT && fs.existsSync(ASSETS))(
    'writes the pipeline state and the command stream of every HGRP material',
    async () => {
      const out = process.env.HGRP_RENDER_OUT!;
      fs.mkdirSync(out, { recursive: true });
      const gpu = createRecordingGPU();
      const canvas = installRecordingGPU(gpu);
      const quiet = ['log', 'warn', 'info'] as const;
      const saved = quiet.map((k) => console[k]);
      quiet.forEach((k) => (console[k] = () => {}));
      try {
        const { WebGPURenderer } = await import('@renderer/webGPU/renderer/WebGPURenderer');
        const { createHGRPMaterialFamily } = await import('../../render/family');
        const renderer = await WebGPURenderer.create(
          canvas as unknown as HTMLElement,
          'dump',
          canvas,
          { materialFamilies: [createHGRPMaterialFamily()] },
        );
        const frame = frameOf(loadMaterials());
        await renderer.preload(frame);
        gpu.takeCommands();
        await renderer.render(1 / 60, frame);
        const commands = gpu.takeCommands();

        const pipelines = gpu
          .pipelines()
          .map((p) => JSON.stringify(p))
          .sort();
        fs.writeFileSync(path.join(out, 'pipelines.jsonl'), [...new Set(pipelines)].join('\n'));
        fs.writeFileSync(
          path.join(out, 'commands.jsonl'),
          commands.map((c) => JSON.stringify(c)).join('\n'),
        );
        const modules = path.join(out, 'modules');
        fs.mkdirSync(modules, { recursive: true });
        for (const [hash, code] of gpu.shaderSources()) {
          fs.writeFileSync(path.join(modules, `${hash}.wgsl`), code);
        }
      } finally {
        quiet.forEach((k, i) => (console[k] = saved[i]));
      }
    },
    120000,
  );
});
