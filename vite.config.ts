import { defineConfig } from 'vite';
import { publishFilter } from './tools/publish-filter.mjs';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  base: './',
  plugins: [publishFilter()],
  define: { __VERSION__: JSON.stringify(pkg.version) },
  server: { host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
