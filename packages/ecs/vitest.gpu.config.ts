import { gpuTestConfig } from '../../scripts/vitest-gpu.ts';
import base from './vitest.config.ts';

// Here as well as in renderer: these suites check a renderer kernel against the CPU reference of
// a package the renderer may not import.
export default gpuTestConfig(base);
