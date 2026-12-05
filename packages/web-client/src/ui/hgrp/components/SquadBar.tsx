import type { WorkbenchSnapshot } from '../store';
import { switchControl } from '../store';

interface SquadBarProps {
  snapshot: WorkbenchSnapshot;
}

/**
 * The squad in control mode, in the corner the game keeps it: one tile per member, numbered
 * by the key that hands it control, the one under control lit. The export has no character
 * portraits (UI sprites), so a tile shows the character's name where the game shows its head.
 */
export function SquadBar({ snapshot }: SquadBarProps) {
  const squad = snapshot.control.squad;
  if (squad.length === 0) return null;
  return (
    <div className="hgrp-squad" aria-label="Squad">
      {squad.map((member, index) => (
        <button
          key={member.assetId}
          type="button"
          className={`hgrp-squad-member hgrp-glass-panel${member.leader ? ' leader' : ''}`}
          onClick={() => switchControl(index)}
          title={`${member.label} (${index + 1})`}
        >
          <span className="hgrp-squad-key">{index + 1}</span>
          <span className="hgrp-squad-portrait" aria-hidden="true">
            {member.label.slice(0, 1).toUpperCase()}
          </span>
          <span className="hgrp-squad-name">{member.label}</span>
        </button>
      ))}
    </div>
  );
}
