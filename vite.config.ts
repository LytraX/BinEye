import { defineConfig } from 'vite';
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
import { uniquePrefix } from './scripts/utils/string';
import { appCfg } from './scripts/utils/app-config';

// `vite build --mode vscode` (`npm run build:vscode`): the app for the VS Code extension, built into
// src-vscode/dist. No PWA (service worker, web manifest) and no `public/` files (favicons, app
// icons): the webview loads only the entry script, its CSS and the fonts
// (docs/en/architecture/HOST.md#loading-the-app)
export default defineConfig(({ mode }) => {
  const vscode = mode === 'vscode';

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
              { name: 'prefixIds', params: { prefix: uniquePrefix } },
            ],
          },
        },
      }),
      react(),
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
        },
      }),
      {
        name: 'postprocess',
        enforce: 'post',
      },
      !vscode &&
        VitePWA({
          registerType: 'autoUpdate',
          injectRegister: false, // Disable service worker - PWA manifest only
          manifest: {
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
    build: {
      outDir: path.resolve(__dirname, vscode ? 'src-vscode/dist' : 'dist'),
      emptyOutDir: true,
      manifest: true,
    },
    server: {
      cors: true,
      // Asset URLs (the fonts in the CSS) with the origin: a page that isn't served from the dev
      // server (the VS Code webview with BINEYE_DEV_SERVER_URL) loads them from here too
      origin: 'http://localhost:5173',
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
