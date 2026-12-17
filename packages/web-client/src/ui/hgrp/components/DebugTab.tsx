import { useState } from 'react';
import { getStageDebugOptions } from '../store';
import { LazyAccordion, SectionDefinition } from './ControlFields';
import { DebugViewFields } from './DebugViewFields';
import { EntityInspector } from './EntityInspector';
import { useMessages } from './messages';

/** What a developer looks into: the shading's debug views and the world's entities. */
export function DebugTab() {
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const m = useMessages();
  const t = m.stage;
  const { sceneSettings } = getStageDebugOptions();
  const sections: SectionDefinition[] = [
    {
      id: 'debug-view',
      title: t.debugView,
      defaultOpen: true,
      badge:
        sceneSettings.debugView.view !== 'off' ||
        sceneSettings.debugView.slot >= 0 ||
        sceneSettings.debugView.term !== 0
          ? t.active
          : undefined,
      render: () => <DebugViewFields onChange={bump} />,
    },
    {
      id: 'entities',
      title: m.scene.entities,
      render: () => <EntityInspector />,
    },
  ];

  return <LazyAccordion sections={sections} />;
}
