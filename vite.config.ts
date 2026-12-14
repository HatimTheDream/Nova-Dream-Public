import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import pkg from './package.json' with { type: 'json' };
import update from './docs/current-update.json' with { type: 'json' };

const jsxBindings = '\0nova:jsx-bindings';
const reactBindings = '\0nova:react-bindings';

export default defineConfig({
  root: 'apps/client', base: './',
  plugins: [react(), {
    // Bind frequent CommonJS lookups once. Keep React's original default and
    // forward every other named export for components that use less common APIs.
    name: 'nova:jsx-bindings', apply: 'build', enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'react/jsx-runtime' && importer?.endsWith('.tsx')) return jsxBindings;
      if (id === 'react' && importer && /[\\/]apps[\\/]client[\\/]src[\\/].+\.tsx?$/.test(importer)) return reactBindings;
    },
    load(id) {
      if (id === jsxBindings) return "import runtime from 'react/jsx-runtime'; export const { jsx, jsxs, Fragment } = runtime;";
      if (id === reactBindings) return `
        import React from 'react';
        export default React;
        export * from 'react';
        export const { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useId, useReducer, useContext } = React;
      `;
    },
  }],
  resolve: { alias: { '@dreamclaw': fileURLToPath(new URL('./apps/client/src/dreamclaw', import.meta.url)) } },
  define: { __E3_UPDATE_TITLE__: JSON.stringify(update.version === pkg.version ? update.title : ''), __E3_UPDATE_DATE__: JSON.stringify(update.version === pkg.version ? update.date : ''), __E3_VERSION__: JSON.stringify(pkg.version), __E3_BUILD__: JSON.stringify(pkg.edition3.buildVersion) },
  server: { host: '127.0.0.1', port: 4384, strictPort: true, proxy: { '/api': process.env.E3_DEV_API_ORIGIN ?? 'http://127.0.0.1:4383' } },
  build: {
    outDir: '../../dist/client', emptyOutDir: true, sourcemap: false, manifest: true,
    rolldownOptions: {
      output: {
        // Keep the existing transcript renderer in its own deferred dependency.
        // Shared React dependencies form their own complete group first, so the
        // transcript library does not become an entry dependency through React.
        codeSplitting: { groups: [
          { name: 'react-runtime', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/, priority: 20 },
          { name: 'virtual-transcript', test: /node_modules[\\/]react-virtuoso[\\/]/, priority: 10 },
          // Keep these shared startup modules and their schema dependencies together.
          { name: 'shared', test: /[\\/]packages[\\/]domain[\\/](?:contracts|calendar|contacts|direct-agent)\.ts$/, priority: 7 },
          // Combine the remaining static entry imports without pulling in lazy routes.
          { name: 'shell', tags: ['$initial'], priority: 5 },
        ] },
      },
    },
  },
});
