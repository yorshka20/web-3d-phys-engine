import type { WeatherComponent } from '@ecs/components/environment/WeatherComponent';
import type { WindComponent } from '@ecs/components/environment/WindComponent';
import { SliderField, SwitchField } from './ControlFields';
import { useMessages } from './messages';
import { WindCompass } from './WindCompass';

interface WeatherFieldsProps {
  weather: WeatherComponent;
  wind: WindComponent | undefined;
  onChange: () => void;
}

// The rain and the snow on the characters, as the weather drives them (they soak and dry, the snow
// builds up and melts, over time), and the preview that shows every character at fixed intensities
// instead
export function WeatherFields({ weather, wind, onChange }: WeatherFieldsProps) {
  const t = useMessages().weather;
  const preview = weather.preview;
  const setPreview = (patch: Partial<NonNullable<typeof preview>>) => {
    if (!preview) return;
    weather.preview = { ...preview, ...patch };
    onChange();
  };

  return (
    <div className="hgrp-field-list">
      <SwitchField
        label={t.raining}
        checked={weather.raining}
        onCheckedChange={(v) => {
          weather.raining = v;
          if (v && weather.rainIntensity <= 0) weather.rainIntensity = 60;
          onChange();
        }}
      />
      <SliderField
        label={t.rainIntensity}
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
        label={t.snowing}
        checked={weather.snowing}
        onCheckedChange={(v) => {
          weather.snowing = v;
          if (v && weather.snowIntensity <= 0) weather.snowIntensity = 60;
          onChange();
        }}
      />
      <SliderField
        label={t.snowIntensity}
        value={weather.snowIntensity}
        min={0}
        max={100}
        step={1}
        onChange={(v) => {
          weather.snowIntensity = v;
          onChange();
        }}
      />
      {wind && (
        <>
          <SliderField
            label={t.windSpeed}
            value={wind.speed}
            min={0}
            max={20}
            step={0.1}
            onChange={(v) => {
              wind.speed = v;
              onChange();
            }}
          />
          <WindCompass wind={wind} onChange={onChange} />
        </>
      )}
      <SwitchField
        label={t.preview}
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
            label={t.rain}
            value={preview.rain}
            min={0}
            max={1}
            onChange={(v) => setPreview({ rain: v })}
          />
          <SliderField
            label={t.wetness}
            value={preview.wetGlobal}
            min={0}
            max={1}
            onChange={(v) => setPreview({ wetGlobal: v })}
          />
          <SliderField
            label={t.soak}
            value={preview.wet}
            min={0}
            max={1}
            onChange={(v) => setPreview({ wet: v })}
          />
          <SliderField
            label={t.waterline}
            value={preview.waterlineY}
            min={-2}
            max={10}
            step={0.05}
            onChange={(v) => setPreview({ waterlineY: v })}
          />
          <SliderField
            label={t.snow}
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
