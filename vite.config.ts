import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The installation always runs on the same port, so the browser's
// localStorage (which holds the collective sky) is always the same origin.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: false },
  preview: { port: 4173, strictPort: true },
  build: { outDir: 'dist', assetsInlineLimit: 0, sourcemap: false },
});
