// A texture registered as its texels, uploaded as they are: a table a shader reads with
// textureLoad (a vertex animation's frames), in a format no image file carries.
export interface RawTexture {
  readonly kind: 'raw';
  readonly format: GPUTextureFormat;
  readonly width: number;
  readonly height: number;
  readonly bytesPerTexel: number;
  /** Rows top to bottom, tightly packed. */
  readonly data: Uint8Array;
}

export function isRawTexture(data: unknown): data is RawTexture {
  return (data as RawTexture | undefined)?.kind === 'raw';
}
