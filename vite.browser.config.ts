import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const stub = fileURLToPath(new URL('./src/browser/local-input-stub.ts', import.meta.url));

/**
 * Builds the converter as one self-contained module Web Worker,
 * `dist/worker/converter-worker.js`, for pages that convert apps in the
 * browser (the GisBuilder builder). Reading local files needs Node, so that
 * module is replaced by a stub.
 */
export default defineConfig({
  resolve: { conditions: ['source'] },
  plugins: [
    {
      name: 'wab-to-gisbuilder:browser-local-input',
      enforce: 'pre',
      resolveId(source) {
        return /(^|\/)local-input\.ts$/.test(source) ? stub : null;
      },
    },
  ],
  build: {
    outDir: 'dist/worker',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
    lib: {
      entry: fileURLToPath(new URL('./src/browser/worker.ts', import.meta.url)),
      formats: ['es'],
      fileName: () => 'converter-worker.js',
    },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
