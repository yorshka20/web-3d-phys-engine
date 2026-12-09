import { useEffect, useRef } from 'react';
import { HGRP_SCENERY, type HGRPSceneryId, selectHGRPScenery } from '../../../stages/hgrp/scenery';
import { getWorkbenchWorld } from '../store';
import { LazyAccordion, SectionDefinition, SelectField } from './ControlFields';
import { useScenery } from './hooks';
import { useMessages } from './messages';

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

const SCENERY_OPTIONS: readonly (HGRPSceneryId | 'none')[] = [
  'none',
  ...HGRP_SCENERY.map((entry) => entry.id),
];

function SceneryFields() {
  const t = useMessages().scene;
  const selected = useScenery((state) => state.selected);
  const loading = useScenery((state) => state.loading);

  return (
    <div className="hgrp-field-list">
      <SelectField
        label={t.set}
        value={selected}
        options={SCENERY_OPTIONS.map((id) => ({
          value: id,
          label: loading === id ? t.setLoading(t.sets[id]) : t.sets[id],
        }))}
        onValueChange={(value) => {
          const world = getWorkbenchWorld();
          if (world) void selectHGRPScenery(world, value as HGRPSceneryId | 'none');
        }}
      />
    </div>
  );
}

export function SceneTab() {
  const t = useMessages().scene;
  const sections: SectionDefinition[] = [
    {
      id: 'scenery',
      title: t.scenery,
      defaultOpen: true,
      render: () => <SceneryFields />,
    },
    {
      id: 'entities',
      title: t.entities,
      defaultOpen: true,
      render: () => <EmbeddedEntityTab />,
    },
  ];

  return <LazyAccordion sections={sections} />;
}
