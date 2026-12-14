import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

// The kernels package imports no other package; its tests check the kernels against the
// formulas of the physics package, so they resolve that alias too. Node environment: the
// module is instantiated from the prebuilt file.
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    exclude: ['node_modules', 'dist', '.idea', '.git', '.cache'],
    testTimeout: 10000,
  },
  resolve: {
    alias: [
      { find: /^@kernels\/(.*)/, replacement: resolve(import.meta.dirname, 'src/$1') },
      { find: /^@physics\/(.*)/, replacement: resolve(import.meta.dirname, '../physics/src/$1') },
      { find: /^@physics$/, replacement: resolve(import.meta.dirname, '../physics/src') },
    ],
  },
});
