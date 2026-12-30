import { defineConfig } from 'vite';

/** Link previews need full addresses. Netlify gives the site's own in URL. */
const site = process.env.URL ?? 'https://le-kef-games.netlify.app';

export default defineConfig({
  plugins: [{ name: 'site-address', transformIndexHtml: { order: 'pre', handler: (html: string) => html.replaceAll('%SITE%', site) } }],
  // Relative URLs let the build run from any folder or static host.
  base: './',
  assetsInclude: ['**/*.glb'],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    // Two games share one engine: the flight on index.html and the race on race.html.
    rolldownOptions: { input: { flight: 'index.html', race: 'race.html', home: 'home.html' } },
  },
});
