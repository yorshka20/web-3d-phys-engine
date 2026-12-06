import type { HGRPShaderVariant } from './descriptor';
import {
  HGRPPermutation,
  hgrpPermutation,
  hgrpPermutationForShaderId,
  hgrpPermutationSuffix,
  hgrpSplitShaderId,
} from './permutation';

// The particle path of an HGRP effect material. A particle system draws its material with a
// vertex stage of its own — the instanced quad / mesh expansion of core/particle_expand.wgsl in
// place of the glTF mesh stage — and the material's fragment stage unchanged. Unity feeds such
// a shader through the ParticleSystemRenderer's vertex streams (m_VertexStreams, the cooked
// VfxRenderer.vertexStreams): position, normal, color and tangent go to their own semantics,
// every other stream is packed in list order, component by component, into TEXCOORD0,
// TEXCOORD1, ... — a stream may straddle two TEXCOORDs (uv + custom1 puts custom1.xy in
// TEXCOORD0.zw and custom1.zw in TEXCOORD1.xy). An effect shader reads TEXCOORD0/1 as float4,
// so the stream list decides what every component it reads means. This file is the one place
// that mapping lives:
//
//   stream        components  source in the particle vertex stage
//   uv            2           ParticleVertex.uv (texture-sheet frame applied)
//   uv2           2           ParticleVertex.uv_next (the next sheet frame)
//   animBlend     1           ParticleVertex.frame_blend
//   animFrame     1           ParticleVertexInput.inst_frame
//   center        3           ParticleVertexInput.inst_position
//   velocity      3           ParticleVertexInput.inst_velocity
//   ageLifetime   1           ParticleVertexInput.inst_age_percent
//   custom1       4           ParticleVertexInput.inst_custom1
//   custom2       4           ParticleVertexInput.inst_custom2
//   custom<n>X    1           its x (Unity's Custom<n>X stream)
//   custom<n>XY   2           its x, y
//   custom<n>XYZ  3           its x, y, z
//
// A component no stream fills reads as the input assembler widens a short attribute: 0 for x,
// y and z, 1 for w. A stream whose width the cooked list does not state (size, rotation,
// random: Unity offers 1-, 2- and 3-component forms) or that the engine does not feed cannot
// be placed, so it is rejected when it falls inside the components the shader reads.
//
// The particle shader id carries the material permutation and the streams that reach the
// read components, so equal layouts share one module:
//
//   hgrp_vfxbase_particle_shader@uv-custom1+sampleTex0+softBlend

export const HGRP_PARTICLE_STREAMS = {
  uv: { components: 2, source: 'particle.uv' },
  uv2: { components: 2, source: 'particle.uv_next' },
  animBlend: { components: 1, source: 'particle.frame_blend' },
  animFrame: { components: 1, source: 'input.inst_frame' },
  center: { components: 3, source: 'input.inst_position' },
  velocity: { components: 3, source: 'input.inst_velocity' },
  ageLifetime: { components: 1, source: 'input.inst_age_percent' },
  custom1: { components: 4, source: 'input.inst_custom1' },
  custom2: { components: 4, source: 'input.inst_custom2' },
  custom1X: { components: 1, source: 'input.inst_custom1.x' },
  custom1XY: { components: 2, source: 'input.inst_custom1' },
  custom1XYZ: { components: 3, source: 'input.inst_custom1' },
  custom2X: { components: 1, source: 'input.inst_custom2.x' },
  custom2XY: { components: 2, source: 'input.inst_custom2' },
  custom2XYZ: { components: 3, source: 'input.inst_custom2' },
} as const satisfies Record<string, { components: number; source: string }>;

export type HGRPParticleStream = keyof typeof HGRP_PARTICLE_STREAMS;

// Streams bound to a semantic of their own, outside the TEXCOORD packing.
const SEMANTIC_STREAMS: ReadonlySet<string> = new Set(['position', 'normal', 'color', 'tangent']);

// TEXCOORD0 and TEXCOORD1, as float4 each: what the effect shaders read.
const READ_COMPONENTS = 8;

const PARTICLE_SHADER_ID_BY_VARIANT: Partial<Record<HGRPShaderVariant, string>> = {
  CharacterNPR_VFX: 'hgrp_vfx_particle_shader',
  VFXBaseV2: 'hgrp_vfxbase_particle_shader',
  VFXRefract: 'hgrp_vfxrefract_particle_shader',
  VFXRadialBlur: 'hgrp_vfxradialblur_particle_shader',
  VFXDitherAlpha: 'hgrp_vfxditheralpha_particle_shader',
  VFXDitherAlphaNoLighting: 'hgrp_vfxditheralphanolighting_particle_shader',
  LitEffect: 'hgrp_liteffect_particle_shader',
  VFXWater: 'hgrp_vfxwater_particle_shader',
};

const STREAMS_SEPARATOR = '@';
const STREAM_JOIN = '-';
const NO_STREAMS = 'none';
const STREAMS_PREFIX = 'generated/hgrp_particle_streams_';

// The streams that reach the read components, in packing order; throws on a stream that
// cannot be placed before them.
export function hgrpParticleTexcoordStreams(
  vertexStreams: readonly string[],
): HGRPParticleStream[] {
  const placed: HGRPParticleStream[] = [];
  let packed = 0;
  for (const stream of vertexStreams) {
    if (packed >= READ_COMPONENTS) {
      break;
    }
    if (SEMANTIC_STREAMS.has(stream)) {
      continue;
    }
    if (!(stream in HGRP_PARTICLE_STREAMS)) {
      throw new Error(
        `HGRP particle streams [${vertexStreams.join(', ')}]: "${stream}" lands in TEXCOORD${Math.floor(
          packed / 4,
        )} and has no known width or source`,
      );
    }
    placed.push(stream as HGRPParticleStream);
    packed += HGRP_PARTICLE_STREAMS[stream as HGRPParticleStream].components;
  }
  return placed;
}

export function hgrpParticleShaderBase(variant: HGRPShaderVariant): string {
  const base = PARTICLE_SHADER_ID_BY_VARIANT[variant];
  if (!base) {
    throw new Error(`HGRP ${variant} materials have no particle path`);
  }
  return base;
}

// The variant a preset's shader path (`HGRP/Effect/VFXBaseV2`) names, when that variant has a
// particle path; undefined for a shader a particle system cannot draw with yet.
export function hgrpParticleVariantForShader(shaderPath: string): HGRPShaderVariant | undefined {
  const name = shaderPath.split('/').pop();
  return name && name in PARTICLE_SHADER_ID_BY_VARIANT ? (name as HGRPShaderVariant) : undefined;
}

function streamsToken(streams: readonly HGRPParticleStream[]): string {
  return streams.length ? streams.join(STREAM_JOIN) : NO_STREAMS;
}

// Shader id of a particle draw of an HGRP material, from the material's permutation id and its
// renderer's vertex streams.
export function hgrpParticleShaderId(
  materialShaderId: string,
  vertexStreams: readonly string[],
): string {
  const permutation = hgrpPermutationForShaderId(materialShaderId);
  return (
    hgrpParticleShaderBase(permutation.variant) +
    STREAMS_SEPARATOR +
    streamsToken(hgrpParticleTexcoordStreams(vertexStreams)) +
    hgrpPermutationSuffix(permutation.enabled)
  );
}

export interface HGRPParticleShader {
  permutation: HGRPPermutation;
  streams: HGRPParticleStream[];
}

function parseStreamsToken(token: string, shaderId: string): HGRPParticleStream[] {
  const streams = token === NO_STREAMS ? [] : hgrpParticleTexcoordStreams(token.split(STREAM_JOIN));
  if (streamsToken(streams) !== token) {
    throw new Error(
      `HGRP particle shader id ${shaderId}: "${token}" is not a canonical stream list`,
    );
  }
  return streams;
}

// Inverse of hgrpParticleShaderId; undefined when the id is not a particle id, throws when it
// is a malformed one.
export function hgrpParticleShaderForId(shaderId: string): HGRPParticleShader | undefined {
  const { base, enabled } = hgrpSplitShaderId(shaderId);
  const at = base.indexOf(STREAMS_SEPARATOR);
  if (at < 0) {
    return undefined;
  }
  const particleBase = base.slice(0, at);
  const variant = (Object.keys(PARTICLE_SHADER_ID_BY_VARIANT) as HGRPShaderVariant[]).find(
    (candidate) => PARTICLE_SHADER_ID_BY_VARIANT[candidate] === particleBase,
  );
  if (!variant) {
    throw new Error(`Unknown HGRP particle shader id: ${shaderId}`);
  }
  const streams = parseStreamsToken(base.slice(at + 1), shaderId);
  return { permutation: hgrpPermutation(variant, enabled), streams };
}

// Fragment path of the TEXCOORD builder for one stream layout.
export function hgrpParticleStreamsFragment(streams: readonly HGRPParticleStream[]): string {
  return `${STREAMS_PREFIX}${streamsToken(streams)}.wgsl`;
}

// `hgrp_particle_texcoords(input, particle)`: TEXCOORD0/1 as the material's shader reads them.
function particleStreamsWgsl(streams: readonly HGRPParticleStream[]): string {
  const components: string[] = [];
  for (const stream of streams) {
    const { components: count, source } = HGRP_PARTICLE_STREAMS[stream];
    for (let i = 0; i < count; i++) {
      components.push(count === 1 ? source : `${source}.${'xyzw'[i]}`);
    }
  }
  const read = Array.from({ length: READ_COMPONENTS }, (_, i) =>
    i < components.length ? components[i] : i % 4 === 3 ? '1.0' : '0.0',
  );
  return [
    `// Generated by material/hgrp/particle.ts for the streams [${streams.join(', ')}].`,
    'struct HGRPParticleTexcoords {',
    '    texcoord0: vec4<f32>,',
    '    texcoord1: vec4<f32>,',
    '}',
    '',
    'fn hgrp_particle_texcoords(input: ParticleVertexInput, particle: ParticleVertex) -> HGRPParticleTexcoords {',
    '    var out: HGRPParticleTexcoords;',
    `    out.texcoord0 = vec4<f32>(${read.slice(0, 4).join(', ')});`,
    `    out.texcoord1 = vec4<f32>(${read.slice(4).join(', ')});`,
    '    return out;',
    '}',
    '',
  ].join('\n');
}

export function hgrpParticleGeneratedFragment(path: string): string | undefined {
  if (!path.startsWith(STREAMS_PREFIX) || !path.endsWith('.wgsl')) {
    return undefined;
  }
  const token = path.slice(STREAMS_PREFIX.length, -'.wgsl'.length);
  return particleStreamsWgsl(parseStreamsToken(token, path));
}
