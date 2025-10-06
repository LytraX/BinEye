import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import handlebars from 'vite-plugin-handlebars';
import tsconfigPaths from 'vite-tsconfig-paths';
import rawPlaugin from 'vite-raw-plugin';
import YAML from 'yaml';
import fs from 'fs';
import path from 'path';
import pkg from './package.json';

const appCfgData = fs.readFileSync(path.resolve(__dirname, 'app.yaml'), 'utf8');
const appCfg = YAML.parse(appCfgData);

export default defineConfig({
  root: 'src-app',
  plugins: [
    tsconfigPaths(),
    react(),
    rawPlaugin({
      fileRegex: /\.md$/,
    }),
    handlebars({
      context: {
        title: pkg.displayName,
        description: pkg.description,
        version: pkg.version,
        app_bgcolor: appCfg.styles.app.bgcolor,
      },
    }),
    {
      name: 'postprocess',
      enforce: 'post',
      generateBundle(options, bundle) {
        bundle['index-prod.html'].fileName = bundle['index-prod.html'].fileName.replace(
          'index-prod.html',
          'index.html'
        );
      },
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
    rollupOptions: {
      input: path.resolve(__dirname, 'src-app/index-prod.html'),
    },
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
