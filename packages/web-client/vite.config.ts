import react from '@vitejs/plugin-react';
import fs from 'fs-extra';
import { resolve } from 'path';
import { defineConfig } from 'vite';
import { gltfLoader, wgslLoader } from '../../scripts/vite-asset-loaders';
import { hgrpAssetManifestDevPlugin } from './hgrpAssets';

const packageJson = fs.readJSONSync(resolve(__dirname, '../../package.json'));

export default defineConfig(({ mode, command }) => {
  return {
    base: '/',
    plugins: [react(), wgslLoader(), gltfLoader(), hgrpAssetManifestDevPlugin()],
    worker: {
      plugins: () => [wgslLoader(), gltfLoader()],
    },
    esbuild: {
      target: 'es2022',
      keepNames: true,
      // Builds drop the diagnostic logging; warnings and errors stay, the one trace a deployed
      // page leaves when something fails
      pure:
        command === 'build'
          ? ['console.log', 'console.info', 'console.debug', 'console.trace', 'console.table']
          : [],
    },
    publicDir: 'public',
    build: {
      outDir: resolve(__dirname, './dist'),
      emptyOutDir: true,
      assetsDir: 'assets',
      rollupOptions: {
        // `--mode hgrp` builds the HGRP-only page alone (the published site); every other
        // build is the development entry with all stages
        input: resolve(__dirname, mode === 'hgrp' ? 'hgrp.html' : 'index.html'),
      },
    },
    resolve: {
      alias: {
        '@ecs': resolve(__dirname, '../ecs/src'),
        '@ecs/core': resolve(__dirname, '../ecs/src/core'),
        '@ecs/components': resolve(__dirname, '../ecs/src/components'),
        '@ecs/systems': resolve(__dirname, '../ecs/src/systems'),
        '@ecs/entities': resolve(__dirname, '../ecs/src/entities'),
        '@ecs/constants': resolve(__dirname, '../ecs/src/constants'),
        '@ecs/types': resolve(__dirname, '../ecs/src/types'),
        '@renderer': resolve(__dirname, '../renderer/src'),
        '@renderer/*': resolve(__dirname, '../renderer/src'),
      },
    },
    optimizeDeps: {
      include: ['@gltf-transform/core', '@gltf-transform/extensions'],
    },
    json: {
      stringify: true,
    },
    server: {
      port: 5173,
      host: '0.0.0.0',
      headers: {
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Opener-Policy': 'same-origin',
      },
    },
    define: {
      'import.meta.env.VITE_REPO_URL': JSON.stringify(
        packageJson.repository?.url?.replace('.git', ''),
      ),
    },
  };
});
