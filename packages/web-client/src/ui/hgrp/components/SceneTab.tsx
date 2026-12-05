import { useEffect, useRef } from 'react';
import { getWorkbenchWorld } from '../store';
import { LazyAccordion, SectionDefinition } from './ControlFields';
import { useMessages } from '../messages';

function EmbeddedEntityTab() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const world = getWorkbenchWorld();
    const container = hostRef.current;
    if (!world || !container) return;
    // The tweakpane-based tab loads on first expand, so the workbench bundle carries none of
    // tweakpane until someone opens this section
    let disposed = false;
    let dispose = () => {};
    let frame = 0;
    void import('../../entityTab').then(({ createEntityTab }) => {
      const tab = createEntityTab(world);
      if (disposed) return;
      // The section is mounted only while expanded, so its lifetime is the "visible" window
      // the DebugTab contract asks the host to drive ticks in
      const ticks: (() => void)[] = [];
      dispose = tab.mount(container, (tick) => ticks.push(tick));
      if (ticks.length > 0) {
        frame = requestAnimationFrame(function drive() {
          for (const tick of ticks) tick();
          frame = requestAnimationFrame(drive);
        });
      }
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      dispose();
      container.replaceChildren();
    };
  }, []);

  return <div ref={hostRef} className="hgrp-tweakpane-host" />;
}

export function SceneTab() {
  const t = useMessages().scene;
  const sections: SectionDefinition[] = [
    {
      id: 'entities',
      title: t.entities,
      defaultOpen: true,
      render: () => <EmbeddedEntityTab />,
    },
  ];

  return <LazyAccordion sections={sections} />;
}
