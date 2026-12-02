import { World } from '@ecs/core/ecs/World';
import '@radix-ui/themes/styles.css';
import { createRoot } from 'react-dom/client';
import { registerShortcut } from '../shortcuts';
import { installUIVisibility } from '../visibility';
import { WorkbenchApp } from './components/WorkbenchApp';
import { connectHGRPWorkbench, toggleInspector, toggleShortcuts } from './store';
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

  return () => {
    offInspector();
    offHelp();
    root.unmount();
    disconnect();
    host.remove();
  };
}
