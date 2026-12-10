import { useState } from 'react';
import { PROCEDURAL_SHAPE_PARAMS } from '@renderer/material/procedural';
import { LEAF_FALL_PARAMS, type LeafFallSettings } from '../../../stages/hgrp/leafFall';
import { LEAF_PALETTES } from '../../../stages/hgrp/proceduralLooks';
import { leafFall, leafLook, looseProps, setLeafFall, setLooseProps, stageWeather } from '../store';
import { LazyAccordion, PaletteStrip, type SectionDefinition, SwitchField } from './ControlFields';
import { ParamFields } from './ParamFields';

// The leaf shape's parameters shown as its look: the palette is the leaf fall's choice
const LEAF_LOOK_FIELDS = Object.keys(PROCEDURAL_SHAPE_PARAMS.leaf).filter(
  (name) => name !== 'palette',
);
import { useMessages } from './messages';

export function PhysicsTab() {
  const t = useMessages().physics;
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const weather = stageWeather();
  const fall = leafFall();
  const look = leafLook();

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
    ...(weather && fall && look
      ? [
          {
            id: 'leafFall',
            title: t.leafFall,
            render: () => (
              <div className="hgrp-field-list">
                <SwitchField
                  label={t.leavesFalling}
                  checked={weather.leavesFalling}
                  onCheckedChange={(v) => {
                    weather.leavesFalling = v;
                    bump();
                  }}
                />
                <ParamFields
                  schema={LEAF_FALL_PARAMS}
                  values={fall}
                  labels={t}
                  optionLabels={t.palettes}
                  onChange={(name, value) => {
                    setLeafFall(name as keyof LeafFallSettings, value as never);
                    bump();
                  }}
                />
                <PaletteStrip colors={LEAF_PALETTES[fall.palette]} />
              </div>
            ),
          },
          {
            id: 'leafLook',
            title: t.leafLook,
            render: () => (
              <div className="hgrp-field-list">
                <ParamFields
                  schema={PROCEDURAL_SHAPE_PARAMS.leaf}
                  values={look}
                  labels={t}
                  fields={LEAF_LOOK_FIELDS}
                  onChange={(name, value) => {
                    (look as Record<string, unknown>)[name] = value;
                    bump();
                  }}
                />
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="hgrp-section-stack">
      <LazyAccordion sections={sections} />
    </div>
  );
}
