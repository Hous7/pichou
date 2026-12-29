import { defineConfig } from 'vite';

export default defineConfig({
  // Relative URLs let the build run from any folder or static host.
  base: './',
  assetsInclude: ['**/*.glb'],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    // Two games share one engine: the flight on index.html and the race on race.html.
    rolldownOptions: { input: { flight: 'index.html', race: 'race.html' } },
  },
});
