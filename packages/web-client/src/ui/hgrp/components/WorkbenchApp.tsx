import { Theme } from '@radix-ui/themes';
import { useSyncExternalStore } from 'react';
import { getWorkbenchSnapshot, setAboutOpen, setShortcutsOpen, subscribeWorkbench } from '../store';
import { AboutDialog } from './AboutDialog';
import { EmptyStageHint } from './EmptyStageHint';
import { InspectorDrawer } from './InspectorDrawer';
import { LoadToast } from './LoadProgress';
import { RosterPanel } from './RosterPanel';
import { ShortcutsDialog } from './ShortcutsDialog';
import { SquadBar } from './SquadBar';
import { StateMachinePanel } from './StateMachinePanel';
import { TopBar } from './TopBar';
import { TransportBar } from './TransportBar';

export function WorkbenchApp() {
  const snapshot = useSyncExternalStore(subscribeWorkbench, getWorkbenchSnapshot);

  // Unmounting rather than relying on the visibility CSS alone: popovers and dialogs portal
  // into <body>, outside the root that CSS hides
  if (snapshot.hidden) {
    return null;
  }

  return (
    <Theme appearance="dark" accentColor="amber" grayColor="slate" radius="medium" scaling="90%">
      <div className="hgrp-workbench">
        <TopBar snapshot={snapshot} />
        <LoadToast />
        <EmptyStageHint snapshot={snapshot} />
        <RosterPanel snapshot={snapshot} />
        <InspectorDrawer snapshot={snapshot} onOpenShortcuts={() => setShortcutsOpen(true)} />
        {/* Under control the graph plays what the keys ask for: the transport has nothing to
            drive, the state machine is what there is to see */}
        {snapshot.control.controlled ? (
          <StateMachinePanel snapshot={snapshot} />
        ) : (
          <TransportBar snapshot={snapshot} />
        )}
        <SquadBar snapshot={snapshot} />
        <ShortcutsDialog open={snapshot.shortcutsOpen} onOpenChange={setShortcutsOpen} />
        <AboutDialog open={snapshot.aboutOpen} onOpenChange={setAboutOpen} />
      </div>
    </Theme>
  );
}
