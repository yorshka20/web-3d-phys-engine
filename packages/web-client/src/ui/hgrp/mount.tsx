import { World } from '@ecs/core/ecs/World';
import '@radix-ui/themes/styles.css';
import { createRoot } from 'react-dom/client';
import { registerShortcut } from '../shortcuts';
import { installUIVisibility } from '../visibility';
import { WorkbenchApp } from './components/WorkbenchApp';
import { HGRP_SQUAD_SIZE } from '../../stages/hgrp/control';
import {
  connectHGRPWorkbench,
  isControlling,
  isLeadingSquad,
  isTimeStopped,
  switchControl,
  toggleFreeCamera,
  toggleInspector,
  toggleShortcuts,
  toggleTimeStop,
} from './store';
import './styles/controls.css';
import './styles/tokens.css';
import './styles/workbench.css';

export function mountHGRPWorkbench(world: World): () => void {
  installUIVisibility();

  const host = document.createElement('div');
  host.id = 'hgrp-workbench-root';
  document.body.appendChild(host);

  const disconnect = connectHGRPWorkbench(world);
  const root = createRoot(host);
  root.render(<WorkbenchApp />);

  const offInspector = registerShortcut({
    code: 'KeyP',
    key: 'P',
    description: 'Open or close the inspector panel',
    handler: toggleInspector,
  });
  const offHelp = registerShortcut({
    code: 'Question',
    key: '?',
    description: 'Keyboard shortcuts',
    handler: toggleShortcuts,
  });

  const offSquad = Array.from({ length: HGRP_SQUAD_SIZE }, (_, index) =>
    registerShortcut({
      code: `Digit${index + 1}`,
      key: `${index + 1}`,
      description: `Control squad member ${index + 1} (control mode)`,
      handler: () => switchControl(index),
      // A freed camera is the orbit camera, whose views take the digits
      when: isLeadingSquad,
    }),
  );

  const offTimeStop = registerShortcut({
    code: 'KeyZ',
    key: 'Z',
    description: 'Stop or resume time; the camera stays free (control mode)',
    handler: toggleTimeStop,
    when: isControlling,
  });

  const offFreeCamera = registerShortcut({
    code: 'KeyX',
    key: 'X',
    description: 'Free the camera from the character, or give it back (time stopped)',
    handler: toggleFreeCamera,
    when: isTimeStopped,
  });

  return () => {
    offInspector();
    offTimeStop();
    offFreeCamera();
    offHelp();
    for (const off of offSquad) off();
    root.unmount();
    disconnect();
    host.remove();
  };
}
