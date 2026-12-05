import { Button } from '@radix-ui/themes';
import { Focus, Footprints, LogOut, RotateCcw, ScanFace } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  applyCameraView,
  enterControl,
  exitControl,
  faceCameraSubject,
  frameCameraSubject,
  getActiveCameraComponents,
  resetCameraView,
  useWorkbench,
} from '../store';
import { CAMERA_VIEW_PRESETS } from '../../camera/views';
import {
  LazyAccordion,
  SectionDefinition,
  SelectField,
  SliderField,
  SwitchField,
  Vec3Field,
} from './ControlFields';

export function CameraTab() {
  const controlMode = useWorkbench((state) => state.control);
  const subjectName = useWorkbench((state) => state.subjectName);
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const [selectedView, setSelectedView] = useState('');
  const [bodyType, setBodyType] = useState('');

  // Pull live orbit values only while the Camera tab is mounted
  useEffect(() => {
    let rafId = requestAnimationFrame(function sync() {
      bump();
      rafId = requestAnimationFrame(sync);
    });
    return () => cancelAnimationFrame(rafId);
  }, []);

  const active = getActiveCameraComponents();
  if (!active) {
    return <div className="hgrp-readout-pill">No active camera entity found.</div>;
  }

  const { control, camera, transform } = active;
  const orbitConfig = control.getOrbitConfig();
  const orbitState = control.getOrbitState();
  const pos = transform.getPosition();

  const controlled = controlMode.controlled;
  const sections: SectionDefinition[] = [
    {
      id: 'control',
      title: 'Third-person control',
      defaultOpen: true,
      render: () =>
        controlled ? (
          <div className="hgrp-field-list">
            <div className="hgrp-readout-pill">
              {controlled.name} · {controlled.bodyType} locomotion
            </div>
            <div className="hgrp-readout-pill">
              WASD move · Shift sprint · Ctrl walk / run · mouse turns the camera (click to capture
              the cursor) · hold Alt to free the cursor · wheel to zoom
            </div>
            <Button size="1" variant="soft" onClick={exitControl}>
              <LogOut size={12} />
              Exit control
            </Button>
          </div>
        ) : controlMode.available ? (
          <div className="hgrp-field-list">
            {controlMode.bodyTypes.length > 0 && (
              <SelectField
                label="Locomotion set"
                value={bodyType}
                options={[
                  { value: '', label: 'Choose body type…' },
                  ...controlMode.bodyTypes.map((type) => ({ value: type, label: type })),
                ]}
                onValueChange={setBodyType}
              />
            )}
            <Button
              size="1"
              variant="soft"
              disabled={controlMode.bodyTypes.length > 0 && !bodyType}
              onClick={() => void enterControl(bodyType || undefined)}
            >
              <Footprints size={12} />
              Control {subjectName}
            </Button>
          </div>
        ) : (
          <div className="hgrp-readout-pill">
            The focused character needs an Avatar to be controlled.
          </div>
        ),
    },
    {
      id: 'views',
      title: 'Quick views',
      defaultOpen: true,
      render: () => (
        <div className="hgrp-field-list">
          <SelectField
            label="Preset angle"
            value={selectedView}
            options={[
              { value: '', label: 'Select preset…' },
              ...CAMERA_VIEW_PRESETS.map((view) => ({
                value: view.id,
                label: view.key ? `${view.label} (${view.key})` : view.label,
              })),
            ]}
            onValueChange={(value) => {
              if (!value) return;
              applyCameraView(value);
              setSelectedView('');
            }}
          />
          <div className="hgrp-action-grid">
            <Button size="1" variant="soft" onClick={frameCameraSubject}>
              <Focus size={12} />
              Frame (F)
            </Button>
            <Button size="1" variant="soft" onClick={faceCameraSubject}>
              <ScanFace size={12} />
              Face (G)
            </Button>
            <Button size="1" variant="soft" color="gray" onClick={resetCameraView}>
              <RotateCcw size={12} />
              Reset (Home)
            </Button>
          </div>
        </div>
      ),
    },
  ];

  if (orbitConfig && orbitState) {
    const pushOrbit = (updates: Partial<typeof orbitConfig>) => {
      control.updateConfig({ orbit: { ...control.getOrbitConfig()!, ...updates } });
      bump();
    };

    sections.push({
      id: 'orbit',
      title: 'Orbit state',
      defaultOpen: true,
      render: () => (
        <div className="hgrp-field-list">
          <Vec3Field
            label="Target"
            value={[orbitConfig.target[0], orbitConfig.target[1], orbitConfig.target[2]]}
            step={0.05}
            onChange={(next) => {
              control.updateOrbitState({ target: next });
              bump();
            }}
          />
          <SliderField
            label="Distance"
            value={orbitState.distance}
            min={orbitConfig.minDistance}
            max={orbitConfig.maxDistance}
            step={0.05}
            onChange={(next) => {
              control.updateOrbitState({ distance: next });
              bump();
            }}
          />
          <SliderField
            label="Azimuth (deg)"
            value={(orbitState.azimuth * 180) / Math.PI}
            min={-180}
            max={180}
            step={0.5}
            onChange={(deg) => {
              control.updateOrbitState({ azimuth: (deg * Math.PI) / 180 });
              bump();
            }}
          />
          <SliderField
            label="Elevation (deg)"
            value={(orbitState.elevation * 180) / Math.PI}
            min={-89}
            max={89}
            step={0.5}
            onChange={(deg) => {
              control.updateOrbitState({ elevation: (deg * Math.PI) / 180 });
              bump();
            }}
          />
          <div className="hgrp-readout-pill">
            pos: [{pos[0].toFixed(2)}, {pos[1].toFixed(2)}, {pos[2].toFixed(2)}]
          </div>
        </div>
      ),
    });

    sections.push({
      id: 'controls',
      title: 'Sensitivity & limits',
      render: () => (
        <div className="hgrp-field-list">
          <SliderField
            label="Zoom sensitivity"
            value={orbitConfig.zoomSensitivity}
            min={0.0005}
            max={0.02}
            step={0.0005}
            onChange={(v) => pushOrbit({ zoomSensitivity: v })}
          />
          <SliderField
            label="Rotation sensitivity"
            value={orbitConfig.rotationSensitivity}
            min={0.001}
            max={0.03}
            step={0.001}
            onChange={(v) => pushOrbit({ rotationSensitivity: v })}
          />
          <SliderField
            label="Pan sensitivity"
            value={orbitConfig.panSensitivity}
            min={0.001}
            max={0.05}
            step={0.001}
            onChange={(v) => pushOrbit({ panSensitivity: v })}
          />
          <SliderField
            label="Move speed"
            value={orbitConfig.moveSpeed}
            min={0.5}
            max={60}
            step={0.5}
            onChange={(v) => pushOrbit({ moveSpeed: v })}
          />
          <SwitchField
            label="Enable zoom"
            checked={orbitConfig.enableZoom}
            onCheckedChange={(v) => pushOrbit({ enableZoom: v })}
          />
          <SwitchField
            label="Enable rotation"
            checked={orbitConfig.enableRotation}
            onCheckedChange={(v) => pushOrbit({ enableRotation: v })}
          />
          <SwitchField
            label="Enable pan"
            checked={orbitConfig.enablePan}
            onCheckedChange={(v) => pushOrbit({ enablePan: v })}
          />
          <SliderField
            label="Min distance"
            value={orbitConfig.minDistance}
            min={0.05}
            max={10}
            step={0.05}
            onChange={(v) => pushOrbit({ minDistance: v })}
          />
          <SliderField
            label="Max distance"
            value={orbitConfig.maxDistance}
            min={5}
            max={500}
            step={5}
            onChange={(v) => pushOrbit({ maxDistance: v })}
          />
        </div>
      ),
    });
  }

  sections.push({
    id: 'projection',
    title: 'Projection',
    render: () => (
      <div className="hgrp-field-list">
        <SliderField
          label="Field of view (FOV)"
          value={camera.fov}
          min={20}
          max={120}
          step={1}
          onChange={(v) => {
            camera.fov = v;
            bump();
          }}
        />
        <SliderField
          label="Near clip"
          value={camera.near}
          min={0.001}
          max={5}
          step={0.001}
          onChange={(v) => {
            camera.near = v;
            bump();
          }}
        />
        <SliderField
          label="Far clip"
          value={camera.far}
          min={10}
          max={5000}
          step={10}
          onChange={(v) => {
            camera.far = v;
            bump();
          }}
        />
      </div>
    ),
  });

  return <LazyAccordion sections={sections} />;
}
