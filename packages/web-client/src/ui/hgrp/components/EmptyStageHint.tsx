import { Button } from '@radix-ui/themes';
import { ArrowLeft, Users } from 'lucide-react';
import { setRosterOpen, WorkbenchSnapshot } from '../store';

// The stage opens empty; until a character is on stage (or on its way), the middle of the
// screen says where they come from. It blocks nothing: the roster it points at stays usable.
export function EmptyStageHint({ snapshot }: { snapshot: WorkbenchSnapshot }) {
  if (snapshot.characters.some((character) => character.onStage || character.loading)) {
    return null;
  }
  const rosterOpen = snapshot.layout.rosterOpen;
  return (
    <div className="hgrp-empty-stage" role="status">
      <div className="hgrp-empty-stage-card hgrp-glass-panel">
        <Users size={22} />
        <div className="hgrp-empty-stage-title">No characters on stage</div>
        <div className="hgrp-empty-stage-text">
          {rosterOpen ? (
            <>
              <ArrowLeft size={12} /> Switch characters on in the roster to bring them on stage.
            </>
          ) : (
            'Open the roster and switch characters on to bring them on stage.'
          )}
        </div>
        {!rosterOpen && (
          <Button size="2" variant="soft" onClick={() => setRosterOpen(true)}>
            <Users size={14} /> Open roster
          </Button>
        )}
      </div>
    </div>
  );
}
