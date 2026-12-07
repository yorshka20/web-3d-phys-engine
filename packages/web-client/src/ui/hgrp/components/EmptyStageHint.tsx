import { Button } from '@radix-ui/themes';
import { ArrowLeft, Users } from 'lucide-react';
import { setRosterOpen } from '../store';
import { useMessages } from './messages';
import { useWorkbench } from './hooks';

// The stage opens empty; until a character is on stage (or on its way), the middle of the
// screen says where they come from. It blocks nothing: the roster it points at stays usable.
export function EmptyStageHint() {
  const staged = useWorkbench((state) =>
    state.characters.some((character) => character.onStage || character.loading),
  );
  const rosterOpen = useWorkbench((state) => state.layout.rosterOpen);
  const t = useMessages().emptyStage;
  if (staged) {
    return null;
  }
  return (
    <div className="hgrp-empty-stage" role="status">
      <div className="hgrp-empty-stage-card hgrp-glass-panel">
        <Users size={22} />
        <div className="hgrp-empty-stage-title">{t.title}</div>
        <div className="hgrp-empty-stage-text">
          {rosterOpen ? (
            <>
              <ArrowLeft size={12} /> {t.rosterOpen}
            </>
          ) : (
            t.rosterClosed
          )}
        </div>
        {!rosterOpen && (
          <Button size="2" variant="soft" onClick={() => setRosterOpen(true)}>
            <Users size={14} /> {t.openRoster}
          </Button>
        )}
      </div>
    </div>
  );
}
