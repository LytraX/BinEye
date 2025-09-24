import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import tsconfigPaths from 'vite-tsconfig-paths';
import rawPlaugin from 'vite-raw-plugin';

export default defineConfig({
  plugins: [
    tsconfigPaths(),
    react(),
    rawPlaugin({
      fileRegex: /\.md$/,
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
      input: 'index-prod.html',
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
