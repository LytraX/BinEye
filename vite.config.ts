import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-expect-error
import handlebars from 'vite-plugin-handlebars';
import tsconfigPaths from 'vite-tsconfig-paths';
import rawPlaugin from 'vite-raw-plugin';
import path from 'path';
import pkg from './package.json';
import { appCfg } from './scripts/utils/app-config';

export default defineConfig({
  root: 'src-app',
  base: './',
  plugins: [
    tsconfigPaths(),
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
