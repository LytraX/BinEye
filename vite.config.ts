import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],

  // Build into a top-level dist/ folder:
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: 'index-prod.html',
    },
  },

  // (Optional) Aliases so you can import from '@/…'
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src-app'),
    },
  },
  server: {
    cors: true,
  },
});
