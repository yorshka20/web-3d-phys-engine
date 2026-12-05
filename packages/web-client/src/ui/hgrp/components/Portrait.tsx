import type { CSSProperties } from 'react';
import type { HGRPPortrait } from '../../../stages/hgrp/roster';

interface PortraitProps {
  portrait: HGRPPortrait | undefined;
  // The box's class: it sets the box's side (`--portrait-size`) and its frame
  className: string;
  // Drawn where there is no card
  fallback?: string;
}

/**
 * A head card in a square box: the middle of the sprite's crop, scaled to the box's height,
 * drawn from the whole texture (workbench.css `.hgrp-portrait`).
 */
export function Portrait({ portrait, className, fallback }: PortraitProps) {
  if (!portrait) {
    return (
      <span className={`hgrp-portrait ${className}`} aria-hidden="true">
        {fallback}
      </span>
    );
  }
  const { url, texture, crop } = portrait;
  const style = {
    backgroundImage: `url("${url}")`,
    '--tex-w': texture.width,
    '--tex-h': texture.height,
    '--crop-x': crop.x,
    '--crop-y': crop.y,
    '--crop-w': crop.width,
    '--crop-h': crop.height,
  } as CSSProperties;
  return <span className={`hgrp-portrait ${className}`} style={style} aria-hidden="true" />;
}
