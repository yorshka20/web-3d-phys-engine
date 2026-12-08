import type { VatAnimation } from '@animation/vat/playback';
import type { HGRPFactoryVat } from '../formats/factory';

/** A unit's vertex animation state machine. */
export function readFactoryVat(vat: HGRPFactoryVat): VatAnimation {
  return {
    frameRate: vat.frameRate,
    initial: vat.initial,
    states: new Map(
      Object.entries(vat.states).map(([name, { start, length, loop, speed, next }]) => [
        name,
        {
          start,
          length,
          loop,
          speed,
          next: next && { state: next.state, exitTime: next.exitTime },
        },
      ]),
    ),
  };
}
