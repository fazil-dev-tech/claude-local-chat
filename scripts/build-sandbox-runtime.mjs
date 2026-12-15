import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const entryFile = resolve(rootDir, 'web/src/sandbox/reactRuntime.ts');
const outDir = resolve(rootDir, 'web/public/vendor');

mkdirSync(outDir, { recursive: true });

await build({
  configFile: false,
  logLevel: 'warn',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  build: {
    outDir,
    emptyOutDir: false,
    sourcemap: false,
    minify: 'esbuild',
    lib: {
      entry: entryFile,
      name: 'SandboxReactRuntime',
      formats: ['iife'],
      fileName: () => 'sandbox-react.js',
    },
  },
});
