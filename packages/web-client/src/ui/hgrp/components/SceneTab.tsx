import { useEffect, useRef } from 'react';
import { createEntityTab } from '../../entityTab';
import { createSpawnTab } from '../../spawnTab';
import { getWorkbenchWorld } from '../store';
import { LazyAccordion, SectionDefinition } from './ControlFields';

interface EmbeddedDebugTabProps {
  kind: 'entities' | 'spawn';
}

function EmbeddedDebugTab({ kind }: EmbeddedDebugTabProps) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const world = getWorkbenchWorld();
    const container = hostRef.current;
    if (!world || !container) return;
    const tab = kind === 'entities' ? createEntityTab(world) : createSpawnTab(world);
    // The section is mounted only while expanded, so its lifetime is the "visible" window
    // the DebugTab contract asks the host to drive ticks in
    const ticks: (() => void)[] = [];
    const dispose = tab.mount(container, (tick) => ticks.push(tick));
    let frame = 0;
    if (ticks.length > 0) {
      frame = requestAnimationFrame(function drive() {
        for (const tick of ticks) tick();
        frame = requestAnimationFrame(drive);
      });
    }
    return () => {
      cancelAnimationFrame(frame);
      dispose();
      container.replaceChildren();
    };
  }, [kind]);

  return <div ref={hostRef} className="hgrp-tweakpane-host" />;
}

export function SceneTab() {
  const sections: SectionDefinition[] = [
    {
      id: 'entities',
      title: 'ECS Entities',
      defaultOpen: true,
      render: () => <EmbeddedDebugTab kind="entities" />,
    },
    {
      id: 'spawn',
      title: 'Spawn geometry',
      render: () => <EmbeddedDebugTab kind="spawn" />,
    },
  ];

  return <LazyAccordion sections={sections} />;
}
