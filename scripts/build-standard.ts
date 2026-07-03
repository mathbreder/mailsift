import { build } from 'vite';
import { resolve } from 'path';
import { copyFileSync, existsSync, rmSync } from 'fs';
import { fileURLToPath } from 'url';
import viteConfig from '../vite.config.js';
import vitePopupConfig from '../vite.popup.config.js';

// This file is run directly by tsx (via `pnpm build:standard`), which does
// not shim __dirname under this repo's "type": "module" ESM setup — it must
// be derived from import.meta.url instead. See vite.config.ts for the same
// issue in the imported config modules.
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(__dirname, '..');

async function run(): Promise<void> {
  await build(viteConfig);
  await build(vitePopupConfig);

  copyFileSync(
    resolve(root, 'manifests', 'manifest.standard.json'),
    resolve(root, 'dist', 'manifest.json')
  );

  // vite.config.ts uses emptyOutDir: false (see Task 11) so dist/packages/
  // survives across builds — but that also means a stray dist/experiment/
  // from a previous `build:integrated` run would otherwise leak into the
  // Standard package. Remove it explicitly so Standard never ships the
  // Experiment API files.
  const experimentDist = resolve(root, 'dist', 'experiment');
  if (existsSync(experimentDist)) {
    rmSync(experimentDist, { recursive: true, force: true });
    console.log('[build-standard] removed stale dist/experiment/ from a previous Integrated build');
  }

  console.log('[build-standard] dist/manifest.json <- manifests/manifest.standard.json');
  console.log('[build-standard] done.');
}

run().catch((error) => {
  console.error('[build-standard] failed:', error);
  process.exit(1);
});
