import { Button, Dialog, Flex, TextField } from '@radix-ui/themes';
import type { EnvironmentSource } from '@renderer/webGPU/renderer/sceneEnvironment';
import { Download, Save, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import {
  deleteSavedLook,
  exportCurrentLook,
  getStageDebugOptions,
  hgrpStage,
  importLookFile,
  saveCurrentLook,
  selectLookPreset,
  setStageGlobalScale,
  WorkbenchSnapshot,
} from '../store';
import {
  ColorField,
  LazyAccordion,
  SectionDefinition,
  SelectField,
  SliderField,
  SwitchField,
  Vec3Field,
} from './ControlFields';
import { WeatherFields } from './WeatherFields';

interface StageTabProps {
  snapshot: WorkbenchSnapshot;
}

export function StageTab({ snapshot }: StageTabProps) {
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [lookName, setLookName] = useState('My look');

  const opts = getStageDebugOptions();
  const {
    sceneSettings,
    sceneEnvironment,
    hgrpEnvironment,
    hdris,
    selectHGRPEnvironment,
    bloomSettings,
    tonemapSettings,
    taaSettings,
    sharpenSettings,
    sceneLights,
    hgrpLightRig,
    lightPages,
    setHGRPLightPage,
    floorSettings,
    applyFloorSettings,
    activeSceneLightCount,
  } = opts;
  const weather = opts.weather();
  const currentLook = snapshot.looks.find((entry) => entry.id === snapshot.activeLookId);
  const canDelete = Boolean(currentLook && !currentLook.builtin);

  const sections: SectionDefinition[] = [
    {
      id: 'look',
      title: 'Look presets',
      defaultOpen: true,
      render: () => (
        <div className="hgrp-field-list">
          <SelectField
            label="Preset"
            value={snapshot.activeLookId}
            options={snapshot.looks.map((preset) => ({
              value: preset.id,
              label: preset.builtin ? preset.label : `${preset.label} (saved)`,
            }))}
            onValueChange={(id) => {
              selectLookPreset(id);
              bump();
            }}
          />
          <div className="hgrp-action-grid">
            <Button size="1" variant="soft" onClick={() => setSaveDialogOpen(true)}>
              <Save size={12} />
              Save as…
            </Button>
            <Button
              size="1"
              variant="soft"
              color="red"
              disabled={!canDelete}
              onClick={() => {
                if (!currentLook) return;
                deleteSavedLook(currentLook.id);
                bump();
              }}
            >
              <Trash2 size={12} />
              Delete
            </Button>
            <Button size="1" variant="soft" color="gray" onClick={exportCurrentLook}>
              <Download size={12} />
              Export
            </Button>
            <Button size="1" variant="soft" color="gray" onClick={importLookFile}>
              <Upload size={12} />
              Import
            </Button>
          </div>
          <SliderField
            label="Global scale"
            value={hgrpStage.globalScale}
            min={0.1}
            max={20}
            step={0.1}
            onChange={(value) => {
              setStageGlobalScale(value);
              bump();
            }}
          />
        </div>
      ),
    },
    {
      id: 'lighting',
      title: 'Lighting & shadow',
      defaultOpen: true,
      render: () => (
        <div className="hgrp-field-list">
          <SliderField
            label="Bangs over brows"
            value={sceneSettings.hairOverBrowOpacity}
            min={0}
            max={1}
            step={0.01}
            onChange={(v) => {
              sceneSettings.hairOverBrowOpacity = v;
              bump();
            }}
          />
          <Vec3Field
            label="Light direction"
            value={sceneSettings.lightDirection}
            min={-1}
            max={1}
            step={0.01}
            onChange={(next) => {
              sceneSettings.lightDirection = next;
              bump();
            }}
          />
          <SliderField
            label="Light intensity"
            value={sceneSettings.lightIntensity}
            min={0}
            max={3}
            step={0.01}
            onChange={(v) => {
              sceneSettings.lightIntensity = v;
              bump();
            }}
          />
          <ColorField
            label="Light color"
            value={sceneSettings.lightColor}
            onChange={(next) => {
              sceneSettings.lightColor = [next[0], next[1], next[2]];
              bump();
            }}
          />
          <SliderField
            label="Ambient intensity"
            value={sceneSettings.ambientIntensity}
            min={0}
            max={1.5}
            step={0.01}
            onChange={(v) => {
              sceneSettings.ambientIntensity = v;
              bump();
            }}
          />
          <SwitchField
            label="Character self-shadow"
            checked={sceneSettings.shadow.enabled}
            onCheckedChange={(v) => {
              sceneSettings.shadow.enabled = v;
              bump();
            }}
          />
          {sceneSettings.shadow.enabled && (
            <>
              <SliderField
                label="Shadow strength"
                value={sceneSettings.shadow.strength}
                min={0}
                max={1}
                step={0.01}
                onChange={(v) => {
                  sceneSettings.shadow.strength = v;
                  bump();
                }}
              />
              <SliderField
                label="Depth bias"
                value={sceneSettings.shadow.depthBias}
                min={0}
                max={0.01}
                step={0.0001}
                onChange={(v) => {
                  sceneSettings.shadow.depthBias = v;
                  bump();
                }}
              />
              <SliderField
                label="Normal bias"
                value={sceneSettings.shadow.normalBias}
                min={0}
                max={6}
                step={0.1}
                onChange={(v) => {
                  sceneSettings.shadow.normalBias = v;
                  bump();
                }}
              />
            </>
          )}
        </div>
      ),
    },
    {
      id: 'backdrop',
      title: 'Backdrop',
      render: () => (
        <div className="hgrp-field-list">
          <ColorField
            label="Background"
            value={sceneSettings.clearColor}
            onChange={(next) => {
              sceneSettings.clearColor = [next[0], next[1], next[2]];
              applyFloorSettings();
              bump();
            }}
          />
          <SelectField
            label="Floor"
            value={floorSettings.mode}
            options={[
              { value: 'checker', label: 'Checker' },
              { value: 'solid', label: 'Solid' },
              { value: 'hidden', label: 'Hidden' },
            ]}
            onValueChange={(value) => {
              floorSettings.mode = value as typeof floorSettings.mode;
              applyFloorSettings();
              bump();
            }}
          />
          {floorSettings.mode !== 'hidden' && (
            <>
              <ColorField
                label={floorSettings.mode === 'checker' ? 'Floor color A' : 'Floor color'}
                value={floorSettings.colorA}
                onChange={(next) => {
                  floorSettings.colorA = [next[0], next[1], next[2]];
                  applyFloorSettings();
                  bump();
                }}
              />
              {floorSettings.mode === 'checker' && (
                <>
                  <ColorField
                    label="Floor color B"
                    value={floorSettings.colorB}
                    onChange={(next) => {
                      floorSettings.colorB = [next[0], next[1], next[2]];
                      applyFloorSettings();
                      bump();
                    }}
                  />
                  <SliderField
                    label="Cell size"
                    value={floorSettings.cellSize}
                    min={0.5}
                    max={20}
                    step={0.5}
                    onChange={(v) => {
                      floorSettings.cellSize = v;
                      applyFloorSettings();
                      bump();
                    }}
                  />
                </>
              )}
              <SliderField
                label="Fade start"
                value={floorSettings.fadeStart}
                min={0}
                max={100}
                step={1}
                onChange={(v) => {
                  floorSettings.fadeStart = v;
                  applyFloorSettings();
                  bump();
                }}
              />
              <SliderField
                label="Fade end"
                value={floorSettings.fadeEnd}
                min={0}
                max={200}
                step={1}
                onChange={(v) => {
                  floorSettings.fadeEnd = v;
                  applyFloorSettings();
                  bump();
                }}
              />
            </>
          )}
        </div>
      ),
    },
    {
      id: 'light-rig',
      title: 'Character light rig',
      badge: `${activeSceneLightCount()} / ${hgrpLightRig.loaded}`,
      render: () => (
        <div className="hgrp-field-list">
          <SwitchField
            label="Rig enabled"
            checked={sceneLights.enabled}
            onCheckedChange={(v) => {
              sceneLights.enabled = v;
              bump();
            }}
          />
          <SelectField
            label="Page"
            value={hgrpLightRig.page}
            options={lightPages.map((page) => ({ value: page, label: page }))}
            onValueChange={(value) => {
              setHGRPLightPage(value as typeof hgrpLightRig.page);
              bump();
            }}
          />
          <SliderField
            label="Intensity scale"
            value={sceneLights.intensityScale}
            min={0}
            max={2}
            step={0.01}
            onChange={(v) => {
              sceneLights.intensityScale = v;
              bump();
            }}
          />
          {(['diffuse', 'ramp', 'specular', 'rim', 'fog'] as const).map((typeKey) => (
            <SwitchField
              key={typeKey}
              label={`Type: ${typeKey}`}
              checked={sceneLights.types[typeKey]}
              onCheckedChange={(v) => {
                sceneLights.types[typeKey] = v;
                bump();
              }}
            />
          ))}
        </div>
      ),
    },
    {
      id: 'environment',
      title: 'Lighting environment (IBL + ambient)',
      render: () => (
        <div className="hgrp-field-list">
          <SelectField
            label="Source"
            value={sceneEnvironment.source}
            options={[
              { value: 'hdri', label: 'HDRI' },
              { value: 'procedural', label: 'Procedural sky' },
            ]}
            onValueChange={(value) => {
              sceneEnvironment.source = value as EnvironmentSource;
              bump();
            }}
          />
          <SelectField
            label="HDRI"
            value={hgrpEnvironment.hdri}
            options={hdris.map((hdri) => ({
              value: hdri.id,
              label: hgrpEnvironment.loading === hdri.id ? `${hdri.label} (loading…)` : hdri.label,
            }))}
            onValueChange={(value) => {
              const done = selectHGRPEnvironment(value as typeof hgrpEnvironment.hdri);
              bump();
              void done.then(bump);
            }}
          />
          <SliderField
            label="Rotation"
            value={sceneEnvironment.yaw}
            min={-180}
            max={180}
            step={1}
            onChange={(v) => {
              sceneEnvironment.yaw = v;
              bump();
            }}
          />
        </div>
      ),
    },
    ...(weather
      ? [
          {
            id: 'weather',
            title: 'Weather',
            badge: weather.preview
              ? 'preview'
              : weather.raining
                ? 'raining'
                : weather.snowing
                  ? 'snowing'
                  : undefined,
            render: () => <WeatherFields weather={weather} onChange={bump} />,
          },
        ]
      : []),
    {
      id: 'post',
      title: 'Post-processing',
      defaultOpen: true,
      render: () => (
        <div className="hgrp-field-list">
          <SliderField
            label="Exposure"
            value={sceneSettings.exposure}
            min={0.1}
            max={4}
            step={0.01}
            onChange={(v) => {
              sceneSettings.exposure = v;
              bump();
            }}
          />
          <SelectField
            label="Anti-aliasing"
            value={sceneSettings.antiAliasing}
            options={opts.aaModes.map((mode) => ({ value: mode, label: mode }))}
            onValueChange={(value) => {
              sceneSettings.antiAliasing = value as typeof sceneSettings.antiAliasing;
              bump();
            }}
          />
          <SliderField
            label="TAA blend"
            value={taaSettings.blend}
            min={0.02}
            max={0.5}
            step={0.01}
            onChange={(v) => {
              taaSettings.blend = v;
              bump();
            }}
          />
          <SwitchField
            label="Sharpen"
            checked={sharpenSettings.enabled}
            onCheckedChange={(value) => {
              sharpenSettings.enabled = value;
              bump();
            }}
          />
          <SliderField
            label="Sharpen amount"
            value={sharpenSettings.amount}
            min={0}
            max={2}
            step={0.01}
            onChange={(v) => {
              sharpenSettings.amount = v;
              bump();
            }}
          />
          <SliderField
            label="Sharpen radius (px)"
            value={sharpenSettings.radius}
            min={0.5}
            max={3}
            step={0.05}
            onChange={(v) => {
              sharpenSettings.radius = v;
              bump();
            }}
          />
          <SliderField
            label="Sharpen threshold"
            value={sharpenSettings.threshold}
            min={0}
            max={0.1}
            step={0.001}
            onChange={(v) => {
              sharpenSettings.threshold = v;
              bump();
            }}
          />
          <SelectField
            label="Sharpen taps"
            value={String(sharpenSettings.taps)}
            options={[
              { value: '1', label: '1 (diagonal)' },
              { value: '2', label: '2 (diagonal pair)' },
              { value: '4', label: '4 (cross)' },
            ]}
            onValueChange={(value) => {
              sharpenSettings.taps = Number(value) as 1 | 2 | 4;
              bump();
            }}
          />
          <SliderField
            label="Contrast"
            value={tonemapSettings.contrast}
            min={0.5}
            max={2}
            step={0.01}
            onChange={(v) => {
              tonemapSettings.contrast = v;
              bump();
            }}
          />
          <SliderField
            label="Saturation"
            value={tonemapSettings.saturation}
            min={0}
            max={2}
            step={0.01}
            onChange={(v) => {
              tonemapSettings.saturation = v;
              bump();
            }}
          />
          <ColorField
            label="Color filter"
            value={tonemapSettings.colorFilter}
            onChange={(next) => {
              tonemapSettings.colorFilter = [next[0], next[1], next[2]];
              bump();
            }}
          />
        </div>
      ),
    },
    {
      id: 'bloom',
      title: 'Bloom',
      render: () => (
        <div className="hgrp-field-list">
          <SliderField
            label="Threshold"
            value={bloomSettings.threshold}
            min={0}
            max={4}
            step={0.01}
            onChange={(v) => {
              bloomSettings.threshold = v;
              bump();
            }}
          />
          <SliderField
            label="Character threshold"
            value={bloomSettings.characterThreshold}
            min={0}
            max={4}
            step={0.01}
            onChange={(v) => {
              bloomSettings.characterThreshold = v;
              bump();
            }}
          />
          <SliderField
            label="Character intensity"
            value={bloomSettings.characterIntensity}
            min={0}
            max={4}
            step={0.01}
            onChange={(v) => {
              bloomSettings.characterIntensity = v;
              bump();
            }}
          />
          <SliderField
            label="Intensity"
            value={bloomSettings.intensity}
            min={0}
            max={4}
            step={0.01}
            onChange={(v) => {
              bloomSettings.intensity = v;
              bump();
            }}
          />
          <SliderField
            label="Subtract"
            value={bloomSettings.subtract}
            min={0}
            max={1}
            step={0.01}
            onChange={(v) => {
              bloomSettings.subtract = v;
              bump();
            }}
          />
          <SliderField
            label="Scatter"
            value={bloomSettings.scatter}
            min={0.05}
            max={0.95}
            step={0.01}
            onChange={(v) => {
              bloomSettings.scatter = v;
              bump();
            }}
          />
          <ColorField
            label="Tint"
            value={bloomSettings.tint}
            onChange={(next) => {
              bloomSettings.tint = [next[0], next[1], next[2]];
              bump();
            }}
          />
          <SliderField
            label="Max iterations"
            value={bloomSettings.maxIterations}
            min={1}
            max={8}
            step={1}
            onChange={(v) => {
              bloomSettings.maxIterations = v;
              bump();
            }}
          />
        </div>
      ),
    },
    {
      id: 'debug-view',
      title: 'Debug view',
      badge:
        sceneSettings.debugView.view !== 'off' ||
        sceneSettings.debugView.slot !== 'off' ||
        sceneSettings.debugView.term !== 'off'
          ? 'ACTIVE'
          : undefined,
      render: () => (
        <div className="hgrp-field-list">
          <SelectField
            label="Lighting term"
            value={sceneSettings.debugView.term}
            options={opts.terms.map((name) => ({ value: name, label: name }))}
            onValueChange={(value) => {
              sceneSettings.debugView.term = value as typeof sceneSettings.debugView.term;
              bump();
            }}
          />
          <SwitchField
            label="Hide shadow shells"
            checked={sceneSettings.debugView.hideShadowShells}
            onCheckedChange={(value) => {
              sceneSettings.debugView.hideShadowShells = value;
              bump();
            }}
          />
          <SliderField
            label="Term gain"
            value={sceneSettings.debugView.termGain}
            min={0.25}
            max={16}
            step={0.25}
            onChange={(v) => {
              sceneSettings.debugView.termGain = v;
              bump();
            }}
          />
          <SelectField
            label="Texture slot"
            value={sceneSettings.debugView.slot}
            options={opts.slots.map((name) => ({ value: name, label: name }))}
            onValueChange={(value) => {
              sceneSettings.debugView.slot = value as typeof sceneSettings.debugView.slot;
              bump();
            }}
          />
          <SelectField
            label="Channel"
            value={sceneSettings.debugView.channel}
            options={opts.channels.map((name) => ({ value: name, label: name }))}
            onValueChange={(value) => {
              sceneSettings.debugView.channel = value as typeof sceneSettings.debugView.channel;
              bump();
            }}
          />
          <SelectField
            label="Frame view"
            value={sceneSettings.debugView.view}
            options={opts.views.map((name) => ({ value: name, label: name }))}
            onValueChange={(value) => {
              sceneSettings.debugView.view = value as typeof sceneSettings.debugView.view;
              bump();
            }}
          />
          <SliderField
            label="Bloom level"
            value={sceneSettings.debugView.bloomLevel}
            min={0}
            max={7}
            step={1}
            onChange={(v) => {
              sceneSettings.debugView.bloomLevel = v;
              bump();
            }}
          />
          <SliderField
            label="Diff gain"
            value={sceneSettings.debugView.diffGain}
            min={1}
            max={64}
            step={1}
            onChange={(v) => {
              sceneSettings.debugView.diffGain = v;
              bump();
            }}
          />
          <div className="hgrp-action-grid">
            <Button size="1" variant="soft" onClick={() => opts.requestFrameHold()}>
              Hold frame again
            </Button>
          </div>
          <div className="hgrp-readout-pill">
            Heat: blue 1/16 · 1/4 · green 1 · yellow 4 · red 16 · white = bloom edge
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="hgrp-section-stack">
      <LazyAccordion sections={sections} />

      <Dialog.Root open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <Dialog.Content maxWidth="360px">
          <Dialog.Title>Save look preset</Dialog.Title>
          <Dialog.Description size="2" mb="3">
            Store the current lighting, environment, and post-processing settings in localStorage.
          </Dialog.Description>
          <TextField.Root
            value={lookName}
            placeholder="Preset name"
            onChange={(event) => setLookName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && lookName.trim()) {
                saveCurrentLook(lookName);
                setSaveDialogOpen(false);
              }
            }}
          />
          <Flex gap="2" mt="4" justify="end">
            <Dialog.Close>
              <Button variant="soft" color="gray">
                Cancel
              </Button>
            </Dialog.Close>
            <Button
              onClick={() => {
                saveCurrentLook(lookName);
                setSaveDialogOpen(false);
              }}
            >
              Save
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
    </div>
  );
}
