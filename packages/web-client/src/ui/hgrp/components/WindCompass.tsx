import type { WindComponent } from '@ecs/components/environment/WindComponent';
import { AxisGizmo, cross, dot, projectDirection, type Vec3 } from './AxisGizmo';
import { useMessages } from './messages';
import { useViewBasis } from './hooks';

// Radians per px a drag across the compass turns the wind
const TURN_RATE = 0.012;

const degrees = (radians: number) => Math.round((radians * 180) / Math.PI);

// v turned by `angle` about the unit `axis` (Rodrigues)
function rotate(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = cross(axis, v);
  const d = dot(axis, v) * (1 - c);
  return [
    v[0] * c + k[0] * s + axis[0] * d,
    v[1] * c + k[1] * s + axis[1] * d,
    v[2] * c + k[2] * s + axis[2] * d,
  ];
}

const normalize = (v: Vec3): Vec3 => {
  const length = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / length, v[1] / length, v[2] / length];
};

interface WindCompassProps {
  wind: WindComponent;
  onChange: () => void;
}

/**
 * The wind's direction among the world axes, seen as the camera sees them: dragging the compass
 * turns the wind the way the pointer moves (any direction, up and down too), a click on an axis
 * sets the wind along it.
 */
export function WindCompass({ wind, onChange }: WindCompassProps) {
  const basis = useViewBasis();
  const t = useMessages().weather;
  const direction = wind.direction;
  const set = (next: Vec3) => {
    wind.direction = normalize(next);
    onChange();
  };
  const turn = (dx: number, dy: number) => {
    // The drag as a world vector in the view plane; turning about (toward viewer × drag) moves
    // the tip along the drag
    const toward = cross(basis.right, basis.up);
    const drag: Vec3 = [
      basis.right[0] * dx - basis.up[0] * dy,
      basis.right[1] * dx - basis.up[1] * dy,
      basis.right[2] * dx - basis.up[2] * dy,
    ];
    const length = Math.hypot(dx, dy);
    set(rotate(direction, normalize(cross(toward, drag)), length * TURN_RATE));
  };
  const tip = projectDirection(basis, direction);
  const azimuth = degrees(Math.atan2(direction[0], direction[2]));
  const elevation = degrees(Math.asin(Math.max(-1, Math.min(1, direction[1]))));

  return (
    <div className="hgrp-field-block">
      <div className="hgrp-field-header">
        <span className="hgrp-field-label">{t.windDirection}</span>
        <span className="hgrp-field-value">{t.windAngles(azimuth, elevation)}</span>
      </div>
      <div className="hgrp-wind-compass">
        <AxisGizmo
          basis={basis}
          size={132}
          title={t.windCompassHint}
          onAxis={(axis) => set([...axis.direction])}
          onDrag={turn}
        >
          {(radius) => (
            <g className="hgrp-wind-arrow" opacity={tip.depth < 0 ? 0.55 : 1}>
              <line
                x1={0}
                y1={0}
                x2={tip.x * radius}
                y2={tip.y * radius}
                strokeDasharray={tip.depth < 0 ? '4 3' : undefined}
              />
              <circle cx={tip.x * radius} cy={tip.y * radius} r={4} />
            </g>
          )}
        </AxisGizmo>
        <span className="hgrp-field-hint">{t.windCompassHint}</span>
      </div>
    </div>
  );
}
