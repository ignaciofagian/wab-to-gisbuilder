import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolve the linked GisBuilder packages to their TypeScript sources instead of `dist`.
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'], externalConditions: ['source'] } },
  test: {
    name: 'wab-to-gisbuilder',
    environment: 'node',
    server: { deps: { inline: [/@ignaciofagian\//] } },
  },
});
