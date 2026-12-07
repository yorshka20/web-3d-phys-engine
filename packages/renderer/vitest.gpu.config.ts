import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import base from './vitest.config.ts';

// The suites that need a GPUDevice (`*.gpu.test.ts`): compute kernels dispatched and read back.
// They run in headless Chromium, whose WebGPU here is the software SwiftShader adapter, so they
// need no GPU and give the same answers on any machine. Run with `pnpm test:gpu` (Chromium
// comes from `pnpm exec playwright install chromium`).
// The node config's plugins and aliases, its test settings replaced (merging would add its
// include list to this one)
export default defineConfig({
  plugins: base.plugins,
  resolve: base.resolve,
  test: {
    globals: true,
    include: ['src/**/*.gpu.test.ts'],
    testTimeout: 30000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          args: [
            '--enable-unsafe-webgpu',
            '--use-webgpu-adapter=swiftshader',
            '--enable-features=Vulkan',
          ],
        },
      }),
      instances: [{ browser: 'chromium' }],
    },
  },
});
