import { build } from 'vite';
import { resolve } from 'path';
import { copyFileSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import viteConfig from '../vite.config.js';
import vitePopupConfig from '../vite.popup.config.js';

// tsx does not shim __dirname under this repo's ESM setup, so it is derived
// from import.meta.url.
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(__dirname, '..');

async function run(): Promise<void> {
  await build(viteConfig);
  await build(vitePopupConfig);

  copyFileSync(
    resolve(root, 'manifests', 'manifest.integrated.json'),
    resolve(root, 'dist', 'manifest.json')
  );

  const experimentDist = resolve(root, 'dist', 'experiment');
  mkdirSync(experimentDist, { recursive: true });
  copyFileSync(
    resolve(root, 'experiment', 'schema.json'),
    resolve(experimentDist, 'schema.json')
  );
  copyFileSync(
    resolve(root, 'experiment', 'implementation.js'),
    resolve(experimentDist, 'implementation.js')
  );

  console.log('[build-integrated] dist/manifest.json <- manifests/manifest.integrated.json');
  console.log('[build-integrated] dist/experiment/ <- experiment/');
  console.log('[build-integrated] done.');
}

run().catch((error) => {
  console.error('[build-integrated] failed:', error);
  process.exit(1);
});
