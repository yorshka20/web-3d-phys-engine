import { useState } from 'react';
import { looseProps, setLooseProps, stageWeather } from '../store';
import { LazyAccordion, type SectionDefinition, SliderField, SwitchField } from './ControlFields';
import { useMessages } from './messages';

export function PhysicsTab() {
  const t = useMessages().physics;
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const weather = stageWeather();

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
    ...(weather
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
                    if (v && weather.leafIntensity <= 0) weather.leafIntensity = 60;
                    bump();
                  }}
                />
                <SliderField
                  label={t.leafIntensity}
                  value={weather.leafIntensity}
                  min={0}
                  max={100}
                  step={1}
                  onChange={(v) => {
                    weather.leafIntensity = v;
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
