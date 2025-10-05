import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import handlebars from 'vite-plugin-handlebars';
import tsconfigPaths from 'vite-tsconfig-paths';
import rawPlaugin from 'vite-raw-plugin';
import path from 'path';
import pkg from './package.json';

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
        app_bgcolor: '#0f1214',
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
