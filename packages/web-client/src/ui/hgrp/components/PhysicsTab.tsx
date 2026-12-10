import { useState } from 'react';
import { looseProps, setLooseProps } from '../store';
import { LazyAccordion, type SectionDefinition, SwitchField } from './ControlFields';
import { useMessages } from './messages';

export function PhysicsTab() {
  const t = useMessages().physics;
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);

  const sections: SectionDefinition[] = [
    {
      id: 'props',
      title: t.props,
      defaultOpen: true,
      render: () => (
        <div className="hgrp-field-list">
          <SwitchField
            label={t.looseProps}
            checked={looseProps()}
            onCheckedChange={(v) => {
              setLooseProps(v);
              bump();
            }}
          />
        </div>
      ),
    },
  ];

  return (
    <div className="hgrp-section-stack">
      <LazyAccordion sections={sections} />
    </div>
  );
}
