import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error
import handlebars from 'vite-plugin-handlebars';
import tsconfigPaths from 'vite-tsconfig-paths';
import rawPlaugin from 'vite-raw-plugin';
import svgr from 'vite-plugin-svgr';
import path from 'path';
import pkg from './package.json';
import { svgIdPrefix } from './scripts/utils/string';
import { appCfg } from './scripts/utils/app-config';
import { bitsmixer } from './scripts/bitsmixer/vite-plugin-bitsmixer.mjs';

// `vite build --mode vscode` (`npm run build:vscode`): the app for the VS Code extension, built into
// src-vscode/dist. No PWA (service worker, web manifest) and no `public/` files (favicons, app
// icons): the webview loads only the entry script, its CSS and the fonts
// (docs/en/architecture/HOST.md#loading-the-app)
export default defineConfig(({ mode }) => {
  const vscode = mode === 'vscode';
  // The dev server's port: BINEYE_DEV_PORT from the environment, else from .env / .env.local at the
  // repo root (the environment wins), else 5173. strictPort: the dev HTML and the desktop app's
  // debug build name this port, so Vite must fail rather than move to the next free one
  const env = loadEnv(mode, __dirname, 'BINEYE_');
  const devPort = Number(env.BINEYE_DEV_PORT || 5173);
  if (!Number.isInteger(devPort) || devPort < 1 || devPort > 65535) {
    throw new Error(`BINEYE_DEV_PORT must be a port number, not "${env.BINEYE_DEV_PORT}"`);
  }
  const devOrigin = `http://localhost:${devPort}`;

  return {
    root: 'src-app',
    base: './',
    publicDir: vscode ? false : 'public',
    plugins: [
      tsconfigPaths(),
      svgr({
        svgrOptions: {
          icon: true,
          svgo: true,
          plugins: ['@svgr/plugin-svgo', '@svgr/plugin-jsx'],
          svgoConfig: {
            plugins: [
              'preset-default',
              // 1) Move CSS from <style> into attributes (so urls are in attributes)
              'inlineStyles', // SVGO v3 plugin
              'convertStyleToAttrs', // still available in v3; harmless if no styles
              // 2) Now prefix IDs and fix all url(#...) references in attributes
              { name: 'prefixIds', params: { prefix: svgIdPrefix } },
            ],
          },
        },
      }),
      react(),
      // BitsMixer's ops registry and its engine's web worker, glue and .wasm (the plugin's header)
      bitsmixer({ vscode }),
      rawPlaugin({
        fileRegex: /\.md$/,
      }),
      handlebars({
        context: {
          isDev: process.env.NODE_ENV !== 'production',
          isProd: process.env.NODE_ENV === 'production',
          title: pkg.displayName,
          description: pkg.description,
          version: pkg.version,
          app_bgcolor: appCfg.styles.app.bgcolor,
          devOrigin,
        },
      }),
      {
        name: 'postprocess',
        enforce: 'post',
      },
      !vscode &&
        // The offline worker (web host only): sw.js precaches the whole app and nothing else. The
        // app registers it (src-app/services/service-worker.tsx; never in the desktop app) and
        // offers a new deploy with a Reload notice: no skipWaiting, the new worker waits for it.
        // docs/en/architecture/HOST.md#web-and-pwa
        VitePWA({
          registerType: 'prompt',
          injectRegister: false,
          // The icons are in globPatterns already
          includeManifestIcons: false,
          workbox: {
            // wasm and mjs: BitsMixer's engine (its .wasm is about 1.6 MB, past workbox's 2 MiB
            // default only with room to grow, so the cap is raised)
            globPatterns: ['**/*.{js,mjs,wasm,css,html,woff2,png,svg,ico}'],
            maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
            // Imported by sw.js, not precached; the .vite manifest isn't part of the app
            globIgnores: ['sw-handoff.js', '.vite/**'],
            importScripts: ['sw-handoff.js'],
            // Navigations offline get the app, except the server's own folders: /downloads and
            // /docs always go to the network (the 2025 worker answered them with the app)
            navigateFallback: 'index.html',
            navigateFallbackDenylist: [/^\/(?:downloads|docs)(?:\/|$)/],
            cleanupOutdatedCaches: true,
            // No runtime caching: the worker fetches only the site's own precached files
            runtimeCaching: [],
          },
          manifest: {
            // The id an install keeps (the one 1.5.x's manifest got from its start_url)
            id: '/',
            name: pkg.displayName,
            short_name: pkg.displayName,
            description: pkg.description,
            theme_color: appCfg.styles.app.bgcolor,
            background_color: appCfg.styles.app.bgcolor,
            display: 'standalone',
            start_url: '.',
            icons: [
              { src: 'app-icons/app-192.png', sizes: '192x192', type: 'image/png' },
              { src: 'app-icons/app-512.png', sizes: '512x512', type: 'image/png' },
            ],
          },
        }),
    ],
    // BitsMixer's engine worker is a module worker: it imports the engine's ES module glue
    worker: { format: 'es' },
    build: {
      outDir: path.resolve(__dirname, vscode ? 'src-vscode/dist' : 'dist'),
      emptyOutDir: true,
      manifest: true,
    },
    server: {
      port: devPort,
      strictPort: true,
      cors: true,
      // Asset URLs (the fonts in the CSS) with the origin: a page that isn't served from the dev
      // server (the VS Code webview with BINEYE_DEV_SERVER_URL) loads them from here too
      origin: devOrigin,
    },
    css: {
      preprocessorOptions: {
        scss: {
          loadPaths: ['./src-app/styles'],
        },
      },
    },
  };
});
