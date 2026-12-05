import type { WorkbenchSnapshot } from '../store';
import { Portrait } from './Portrait';
import { switchControl } from '../store';

interface SquadBarProps {
  snapshot: WorkbenchSnapshot;
}

/**
 * The squad in control mode, in the corner the game keeps it: one tile per member, numbered
 * by the key that hands it control, the one under control lit. A tile shows the middle of the
 * character's head card, where the face is (the game's squad bar icon is not in the export); a
 * character without one shows its initial.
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
          className={`hgrp-squad-member${member.leader ? ' leader' : ''}`}
          onClick={() => switchControl(index)}
          title={`${member.name} (${index + 1})`}
        >
          <span className="hgrp-squad-frame">
            <span className="hgrp-squad-key">{index + 1}</span>
            <Portrait
              portrait={member.portrait}
              className="hgrp-squad-card"
              fallback={member.name.slice(0, 1).toUpperCase()}
            />
          </span>
          <span className="hgrp-squad-name">{member.name}</span>
        </button>
      ))}
    </div>
  );
}
