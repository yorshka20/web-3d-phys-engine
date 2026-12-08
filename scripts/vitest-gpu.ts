import { playwright } from '@vitest/browser-playwright';
import { defineConfig, type ViteUserConfig } from 'vitest/config';

// The config of a package's GPU suites (`*.gpu.test.ts`, `pnpm test:gpu`): compute dispatched
// and read back in headless Chromium, whose WebGPU here is the software SwiftShader adapter, so
// they need no GPU and give the same answers on any machine (Chromium comes from
// `pnpm exec playwright install chromium`). Built from the package's node config: its plugins
// and aliases, its test settings replaced (merging would add its include list to this one).
export function gpuTestConfig(base: ViteUserConfig) {
  return defineConfig({
    plugins: base.plugins,
    resolve: base.resolve,
    // Pre-bundled before the first test loads: discovered mid-run, Vite reloads the test page
    optimizeDeps: {
      include: [
        '@swc/helpers/_/_apply_decs_2311',
        '@swc/helpers/_/_identity',
        'gl-matrix',
        'primitive-geometry',
      ],
    },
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
}
