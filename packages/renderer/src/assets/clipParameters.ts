import type { GLTFAnimationSampler } from './GltfModel';
import { sampleGLTFSampler } from './gltfAnimations';

/**
 * A clip's Animator float parameters (`extras.HGRP_parameters`): curves the game's scripts read
 * alongside the pose — `WeaponHide` hides the weapon, `Deco<n>Hide` a Character Info prop — keyed
 * by CRC32 of the name, named where the converter knows the name. Every clip may carry them,
 * humanoid or generic.
 */
export interface GLTFClipParameter {
  name?: string;
  hash: number;
  sampler: GLTFAnimationSampler;
}

interface ParameterExtrasJson {
  name?: string;
  hash: number;
  sampler: number;
}

/** Read `extras.HGRP_parameters` of an animation; an empty list for a clip without any. */
export function readClipParameterExtras(
  extras: unknown,
  samplers: readonly GLTFAnimationSampler[],
): GLTFClipParameter[] {
  const json = (extras as { HGRP_parameters?: ParameterExtrasJson[] } | undefined)?.HGRP_parameters;
  return (json ?? []).map((p) => {
    const sampler = samplers[p.sampler];
    if (!sampler) {
      throw new Error(
        `HGRP_parameters: ${p.name ?? p.hash} names sampler ${p.sampler}, which does not exist`,
      );
    }
    return { name: p.name, hash: p.hash, sampler };
  });
}

const scratch = new Float32Array(1);

/**
 * The clip's Animator parameters at `time`, by hash — Animator.StringToHash(name), the identity
 * the Animator itself keys them by, so a consumer finds a parameter whether or not the clip's
 * converter knew its name. `out` is cleared first: a parameter the clip does not carry has no
 * value, which is how a clip without a WeaponHide curve leaves the weapon shown.
 */
export function sampleClipParameters(
  parameters: readonly GLTFClipParameter[],
  time: number,
  out: Map<number, number>,
): void {
  out.clear();
  for (const parameter of parameters) {
    sampleGLTFSampler(parameter.sampler, time, 1, false, scratch, 0);
    out.set(parameter.hash, scratch[0]);
  }
}

/** One parameter of the clip at `time`; undefined when the clip does not carry it. */
export function sampleClipParameter(
  parameters: readonly GLTFClipParameter[],
  hash: number,
  time: number,
): number | undefined {
  const parameter = parameters.find((candidate) => candidate.hash === hash);
  if (!parameter) return undefined;
  sampleGLTFSampler(parameter.sampler, time, 1, false, scratch, 0);
  return scratch[0];
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Animator.StringToHash: the CRC-32 (IEEE) of the name's UTF-8 bytes, the key a parameter is stored by. */
export function animatorHash(name: string): number {
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(name)) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
