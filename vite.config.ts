import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs let the build run from any folder or static host.
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
