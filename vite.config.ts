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

export default defineConfig({
  root: 'src-app',
  base: './',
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
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // Network-first strategy for navigation (HTML)
        // When online: always fetch fresh. When offline: use cache
        runtimeCaching: [
          {
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' &&
              !url.pathname.startsWith('/downloads/') &&
              !url.pathname.startsWith('/docs/'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pages',
              networkTimeoutSeconds: 3,
              expiration: {
                maxEntries: 5,
                maxAgeSeconds: 60, // Cache for 1 minute when online
              },
            },
          },
        ],
      },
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
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    manifest: true,
  },
  server: {
    cors: true,
  },
  css: {
    preprocessorOptions: {
      scss: {
        loadPaths: ['./src-app/styles'],
      },
    },
  },
});
