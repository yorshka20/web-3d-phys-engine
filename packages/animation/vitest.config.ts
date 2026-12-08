import { resolve } from 'path';
import { defineConfig } from 'vitest/config';

// The animation package imports nothing of the other packages, so it resolves only its own
// alias (also declared in the root tsconfig, web-client's vite config and the ecs / renderer
// vitest configs). Node environment: animation is pure data code.
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['src/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    exclude: ['node_modules', 'dist', '.idea', '.git', '.cache'],
    testTimeout: 10000,
    // The VMD parser ships ES modules without declaring them (no "type": "module", extensionless
    // specifiers), which Node cannot load; Vite transforms it like source instead.
    server: { deps: { inline: ['@noname0310/mmd-parser'] } },
  },
  resolve: {
    alias: [
      { find: /^@animation\/(.*)/, replacement: resolve(import.meta.dirname, 'src/$1') },
      { find: /^@animation$/, replacement: resolve(import.meta.dirname, 'src') },
    ],
  },
});
