import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import fs from 'fs-extra';
import { resolve } from 'path';
import { defineConfig } from 'vite';
import { gltfLoader, wgslLoader } from '../../scripts/vite-asset-loaders';
import { hgrpAssetManifestDevPlugin } from './hgrpAssets';

const packageJson = fs.readJSONSync(resolve(__dirname, '../../package.json'));

const REACT_VENDOR =
  /[\\/]node_modules[\\/](react|react-dom|scheduler|@radix-ui|@floating-ui|cmdk|lucide-react|use-sync-external-store|react-remove-scroll[^\\/]*|react-style-singleton|use-callback-ref|use-sidecar|aria-hidden|get-nonce|detect-node-es|tslib|classnames|radix-ui)[\\/]/;

// `tailscale cert --cert-file .certs/dev.crt --key-file .certs/dev.key <machine>.<tailnet>.ts.net`
// issues a publicly trusted certificate, so every tailnet device accepts https://<that name>:5173
// DEV_HTTP=1 serves plain http instead, a secure context on localhost only: for a browser
// that cannot take the tailnet name, such as an embedded one
const plainHttp = process.env.DEV_HTTP === '1';
const devCert =
  !plainHttp &&
  fs.existsSync(resolve(__dirname, '.certs/dev.crt')) &&
  fs.existsSync(resolve(__dirname, '.certs/dev.key'))
    ? {
        cert: fs.readFileSync(resolve(__dirname, '.certs/dev.crt')),
        key: fs.readFileSync(resolve(__dirname, '.certs/dev.key')),
      }
    : undefined;

export default defineConfig(({ mode, command }) => {
  return {
    base: '/',
    // Dev server only: SharedArrayBuffer needs a secure context, and plain http is one only on
    // localhost. Chrome withholds cross-origin isolation from a page whose certificate was
    // clicked through, so the cert must be trusted: a `tailscale cert` pair in .certs/ (see
    // below), else a self-signed one that only works on localhost-class origins
    plugins: [
      react(),
      wgslLoader(),
      gltfLoader(),
      hgrpAssetManifestDevPlugin(),
      ...(command === 'serve' && !devCert && !plainHttp ? [basicSsl()] : []),
    ],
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
        output: {
          // The React UI stack changes only with a dependency bump, so it gets a chunk of its
          // own and a deployment that touches the app leaves its cached copy valid. Only
          // third-party code goes here: it never imports the app, so the split cannot form a
          // chunk cycle (the reason ecs and renderer stay unsplit).
          manualChunks(id) {
            if (REACT_VENDOR.test(id)) return 'react-vendor';
            return undefined;
          },
        },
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
        '@animation': resolve(__dirname, '../animation/src'),
        '@hgrp': resolve(__dirname, '../hgrp/src'),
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
      https: devCert,
      allowedHosts: ['.ts.net'],
      headers: {
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Opener-Policy': 'same-origin',
      },
    },
    define: {
      // When the page was built, shown as the site's last update (About)
      'import.meta.env.VITE_BUILD_TIME': JSON.stringify(new Date().toISOString()),
      'import.meta.env.VITE_REPO_URL': JSON.stringify(
        packageJson.repository?.url?.replace('.git', ''),
      ),
    },
  };
});
