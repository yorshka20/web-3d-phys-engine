import { decodeRadianceHDR } from '@renderer/assets/hdr';
import { sceneEnvironment } from '@renderer/webGPU/renderer/sceneEnvironment';

/**
 * Fetches and decodes the stage's HDRI into the scene environment. Not awaited by the stage:
 * the procedural sky stands in until the image arrives, and a failed fetch leaves it there.
 */
export async function loadHGRPEnvironment(url = import.meta.env.VITE_HGRP_HDRI_URL): Promise<void> {
  if (!url) return;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }
    sceneEnvironment.hdri = decodeRadianceHDR(await response.arrayBuffer());
  } catch (error) {
    console.warn(`[hgrp] environment HDRI ${url} not loaded; the procedural sky stays`, error);
  }
}
