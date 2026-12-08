import '@radix-ui/themes/styles.css';
import { createRoot } from 'react-dom/client';
import type { FactorySession } from '../../stages/factory/session';
import { installUIVisibility } from '../visibility';
import { FactoryApp } from './FactoryApp';
import './factory.css';

export function mountFactoryUI(session: FactorySession): () => void {
  installUIVisibility();
  const host = document.createElement('div');
  host.id = 'factory-ui-root';
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(<FactoryApp session={session} />);
  return () => {
    root.unmount();
    host.remove();
  };
}
