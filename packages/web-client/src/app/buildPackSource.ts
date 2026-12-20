import { packReaderOf, type HGRPPackReaderLoader } from '@hgrp/assets/pack';
import type { PackSourcePool } from './buildPackServices';

/**
 * The reader this build opens its sealed packs with: with the pack key, the built-in reader; with
 * none, the set is served as loose files. A build that ships its own reader puts it here and
 * reads through the app workers' `packSource` service.
 */
export function buildPackSource(
  key: string | undefined,
  _workers: PackSourcePool,
): HGRPPackReaderLoader | undefined {
  return packReaderOf({ key });
}
