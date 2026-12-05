import type { WeatherComponent } from '@ecs/components/environment/WeatherComponent';
import { SliderField, SwitchField } from './ControlFields';

interface WeatherFieldsProps {
  weather: WeatherComponent;
  onChange: () => void;
}

// The rain and the snow on the characters, as the game drives them (they soak and dry, the
// snow builds up and melts, over time), and the preview that shows every character at fixed
// intensities instead
export function WeatherFields({ weather, onChange }: WeatherFieldsProps) {
  const preview = weather.preview;
  const setPreview = (patch: Partial<NonNullable<typeof preview>>) => {
    if (!preview) return;
    weather.preview = { ...preview, ...patch };
    onChange();
  };

  return (
    <div className="hgrp-field-list">
      <SwitchField
        label="Raining"
        checked={weather.raining}
        onCheckedChange={(v) => {
          weather.raining = v;
          if (v && weather.rainIntensity <= 0) weather.rainIntensity = 60;
          onChange();
        }}
      />
      <SliderField
        label="Rain intensity"
        value={weather.rainIntensity}
        min={0}
        max={100}
        step={1}
        onChange={(v) => {
          weather.rainIntensity = v;
          onChange();
        }}
      />
      <SwitchField
        label="Snowing"
        checked={weather.snowing}
        onCheckedChange={(v) => {
          weather.snowing = v;
          if (v && weather.snowIntensity <= 0) weather.snowIntensity = 60;
          onChange();
        }}
      />
      <SliderField
        label="Snow intensity"
        value={weather.snowIntensity}
        min={0}
        max={100}
        step={1}
        onChange={(v) => {
          weather.snowIntensity = v;
          onChange();
        }}
      />
      <SwitchField
        label="Preview"
        checked={preview !== undefined}
        onCheckedChange={(v) => {
          weather.preview = v
            ? { rain: 1, wetGlobal: 1, wet: 0, snow: 0, waterlineY: 0 }
            : undefined;
          onChange();
        }}
      />
      {preview && (
        <>
          <SliderField
            label="Rain"
            value={preview.rain}
            min={0}
            max={1}
            onChange={(v) => setPreview({ rain: v })}
          />
          <SliderField
            label="Wetness"
            value={preview.wetGlobal}
            min={0}
            max={1}
            onChange={(v) => setPreview({ wetGlobal: v })}
          />
          <SliderField
            label="Soak"
            value={preview.wet}
            min={0}
            max={1}
            onChange={(v) => setPreview({ wet: v })}
          />
          <SliderField
            label="Waterline height"
            value={preview.waterlineY}
            min={-2}
            max={10}
            step={0.05}
            onChange={(v) => setPreview({ waterlineY: v })}
          />
          <SliderField
            label="Snow"
            value={preview.snow}
            min={0}
            max={1}
            onChange={(v) => setPreview({ snow: v })}
          />
        </>
      )}
    </div>
  );
}
