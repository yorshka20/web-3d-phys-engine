import { expose } from 'comlink';
import { LocalPropBackend } from './backend';

// The prop simulation's worker: the main thread's PropWorldSystem calls it through comlink
expose(new LocalPropBackend());
