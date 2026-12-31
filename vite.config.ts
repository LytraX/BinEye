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
import fs from 'fs';
import pkg from './package.json';
import { svgIdPrefix } from './scripts/utils/string';
import { appCfg } from './scripts/utils/app-config';
import { bundledModules } from './scripts/vite/vite-plugin-bundled-modules';
import { bitsmixer } from './scripts/bitsmixer/vite-plugin-bitsmixer.mjs';
import { docs } from './scripts/docs/vite-plugin-docs';
import { startLoaderHtml } from './src-shared/typescript/ui/start-loader-html';
import { ENGINE_CACHE } from './src-shared/typescript/tools/bitsmixer/web/engine-cache';
import {
  isBuiltInFixtures,
  isLibraryProbe,
  isVscodeMode,
} from './src-shared/typescript/tools/bitsmixer/library/probe-mode';

// `vite build --mode vscode` (`npm run build:vscode`): the app for the VS Code extension, built into
// src-vscode/dist. No PWA (service worker, web manifest) and no `public/` files (favicons, app
// icons): the webview loads only the entry script, its CSS and the fonts
// (docs/en/architecture/HOST.md#loading-the-app)
//
// An SSR build (scripts/docs/static-pages.mjs) is a module for Node that draws the documentation's
// pages: the app's own code and styles, with nothing a browser installs
export default defineConfig(({ mode, isSsrBuild }) => {
  const vscode = isVscodeMode(mode);
  const web = !vscode && !isSsrBuild;
  // The dev server's port: BINEYE_DEV_PORT from the environment, else from .env / .env.local at the
  // repo root (the environment wins), else 5173. strictPort: the dev HTML and the desktop app's
  // debug build name this port, so Vite must fail rather than move to the next free one
  const env = loadEnv(mode, __dirname, 'BINEYE_');
  const devPort = Number(env.BINEYE_DEV_PORT || 5173);
  if (!Number.isInteger(devPort) || devPort < 1 || devPort > 65535) {
    throw new Error(`BINEYE_DEV_PORT must be a port number, not "${env.BINEYE_DEV_PORT}"`);
  }
  const devOrigin = `http://localhost:${devPort}`;
  // The engine's .wasm in the bundle (its hashed path), for sw-handoff.js (bineye-sw-engine)
  let engineWasm: string | null = null;

  return {
    root: 'src-app',
    base: './',
    publicDir: vscode ? false : 'public',
    // The chain library's debug handle: only a probe mode's build (probe-mode.ts), never a
    // production one, whatever the environment says
    define: {
      __BM_LIBRARY_PROBE__: JSON.stringify(isLibraryProbe(mode)),
      __BM_BUILTIN_FIXTURES__: JSON.stringify(isBuiltInFixtures(mode)),
    },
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
      // The documentation's pages, from the ops' files, the guides and the install notes
      docs({ vscode }),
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
          app_bgcolor_light: appCfg.styles.app.bgcolorLight,
          // Before the page's first frame, so it can't be one of the app's scripts
          firstPaint: fs
            .readFileSync(path.resolve(__dirname, 'src-app/ui/first-paint.js'), 'utf8')
            .replace(/\/\*[^]*?\*\/\s*/g, ''),
          devOrigin,
          // The start's first stage, drawn by the HTML before any script (task 148), with its own
          // look inline: the dev server's CSS comes through a script, so the markup alone would be
          // plain text until the main module runs
          startLoader: startLoaderHtml(),
          startLoaderCss: fs.readFileSync(
            path.resolve(__dirname, 'src-app/ui/start-loader/start-loader.css'),
            'utf8'
          ),
        },
      }),
      {
        name: 'postprocess',
        enforce: 'post',
      },
      // The start's loader counts BitsMixer's files as they come against their sizes from the
      // build (task 148; src-app/ui/start-loader/start-bytes.ts): written into the bundle here, as
      // Base64 JSON in place of its token, once every file is known
      {
        name: 'bineye-start-sizes',
        apply: 'build',
        enforce: 'post',
        generateBundle(_options, bundle) {
          const TOKEN = '__BINEYE_START_SIZES__';
          const sizes: Record<string, number> = {};
          for (const item of Object.values(bundle)) {
            const bytes =
              item.type === 'chunk'
                ? Buffer.byteLength(item.code)
                : typeof item.source === 'string'
                  ? Buffer.byteLength(item.source)
                  : item.source.byteLength;
            // BitsMixer's chunk: the one that holds bitsmixer.tsx (its facade id is null: the
            // module is a dynamic entry with more than its own exports)
            const bmChunk =
              item.type === 'chunk' &&
              item.moduleIds.some(id =>
                /[\\/]features[\\/]tools[\\/]bitsmixer[\\/]bitsmixer\.tsx$/.test(id)
              );
            if (bmChunk) {
              sizes[item.fileName] = bytes;
              for (const css of item.viteMetadata?.importedCss ?? []) {
                const a = bundle[css];
                if (a?.type === 'asset') {
                  sizes[css] =
                    typeof a.source === 'string'
                      ? Buffer.byteLength(a.source)
                      : a.source.byteLength;
                }
              }
            }
            // The engine's worker, its glue and its .wasm
            if (/(^|\/)(bm-)?engine-worker-[^/]+\.(js|mjs|wasm)$/.test(item.fileName)) {
              sizes[item.fileName] = bytes;
            }
          }
          const encoded = Buffer.from(JSON.stringify(sizes)).toString('base64');
          for (const item of Object.values(bundle)) {
            if (item.type === 'chunk' && item.code.includes(TOKEN)) {
              item.code = item.code.split(TOKEN).join(encoded);
            }
          }
        },
      },
      // sw-handoff.js (a public file, copied as it is) gets the engine's cache name and its .wasm's
      // path, for the update's fetch and the activation's cleanup (task 148 fix 1)
      web && {
        name: 'bineye-sw-engine',
        apply: 'build',
        enforce: 'post',
        generateBundle(_options, bundle) {
          const wasm = Object.keys(bundle).filter(f =>
            /(^|\/)bm-engine-worker-[^/]+\.wasm$/.test(f)
          );
          if (wasm.length > 1) this.error(`more than one engine .wasm: ${wasm.join(', ')}`);
          engineWasm = wasm[0] ?? null;
        },
        writeBundle(options) {
          const file = path.join(options.dir ?? '', 'sw-handoff.js');
          const tokens = {
            "'__BINEYE_ENGINE_CACHE__'": JSON.stringify(ENGINE_CACHE),
            "'__BINEYE_ENGINE_WASM__'": JSON.stringify(engineWasm),
          };
          let code = fs.readFileSync(file, 'utf8');
          for (const [token, value] of Object.entries(tokens)) {
            if (!code.includes(token)) this.error(`sw-handoff.js has no ${token}`);
            code = code.split(token).join(value);
          }
          fs.writeFileSync(file, code);
        },
      },
      // VS Code has no start screen: its page gets no example, nor their pictures
      vscode && {
        name: 'bineye-no-examples',
        enforce: 'pre',
        load: (id: string) =>
          /[\\/]features[\\/]examples[\\/]examples-library\.ts$/.test(id)
            ? 'export const examples = [];'
            : null,
      },
      web &&
        // The offline worker (web host only): sw.js precaches the whole app but the engine's .wasm. The
        // app registers it (src-app/services/service-worker.tsx; never in the desktop app) and
        // offers a new deploy with a Reload notice: no skipWaiting, the new worker waits for it.
        // docs/en/architecture/HOST.md#web-and-pwa
        VitePWA({
          registerType: 'prompt',
          injectRegister: false,
          // The icons are in globPatterns already
          includeManifestIcons: false,
          workbox: {
            // mjs: BitsMixer's engine glue. Not its .wasm (5 MB, task 148 fix 1): a visit that
            // never opens BitsMixer doesn't download it; the page keeps it at BitsMixer's first
            // start, and sw-handoff.js refreshes it at an update (bineye-sw-engine below). The cap
            // is above workbox's 2 MiB default for the app's own chunks to grow
            globPatterns: ['**/*.{js,mjs,css,html,woff2,png,svg,ico}'],
            maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
            // Imported by sw.js, not precached; the .vite manifest isn't part of the app
            globIgnores: ['sw-handoff.js', '.vite/**'],
            importScripts: ['sw-handoff.js'],
            // Navigations offline get the app, except the server's own folders: /downloads and
            // /docs always go to the network (the 2025 worker answered them with the app)
            navigateFallback: 'index.html',
            navigateFallbackDenylist: [/^\/(?:downloads|docs)(?:\/|$)/],
            cleanupOutdatedCaches: true,
            // No runtime caching: the page keeps the engine's .wasm itself (wasm-cache.ts)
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
      !isSsrBuild && bundledModules(vscode ? 'vscode' : 'web', __dirname),
    ],
    // BitsMixer's engine worker is a module worker: it imports the engine's ES module glue
    worker: {
      format: 'es',
      plugins: () => [bundledModules(`${vscode ? 'vscode' : 'web'}-worker`, __dirname)],
    },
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
