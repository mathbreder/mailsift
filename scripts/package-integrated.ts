// NOTE: the installed archiver@8.0.0 is pure ESM and only exports the
// classes `Archiver`/`ZipArchive`/`TarArchive`/`JsonArchive` — there is no
// default export and no callable `archiver('zip', options)` factory (that
// was the v5-v7 CJS API this brief's original snippet assumed). Using
// `new ZipArchive(options)` instead; all other methods (.pipe/.glob/.finalize)
// are unchanged.
import { ZipArchive } from 'archiver';
import { createWriteStream, mkdirSync, existsSync } from 'fs';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

// See scripts/build-standard.ts for why __dirname must be derived from
// import.meta.url here.
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(__dirname, '..');
const distDir = resolve(root, 'dist');
const packagesDir = resolve(distDir, 'packages');
const outputPath = resolve(packagesDir, 'thunderbird-ollama-organizer-integrated.xpi');

async function run(): Promise<void> {
  if (!existsSync(resolve(distDir, 'manifest.json'))) {
    throw new Error('dist/manifest.json not found — run `pnpm build:integrated` first.');
  }
  if (!existsSync(resolve(distDir, 'experiment', 'implementation.js'))) {
    throw new Error('dist/experiment/ not found — run `pnpm build:integrated` first.');
  }

  mkdirSync(packagesDir, { recursive: true });

  await new Promise<void>((resolvePromise, reject) => {
    const output = createWriteStream(outputPath);
    const archive = new ZipArchive({ zlib: { level: 9 } });

    output.on('close', () => resolvePromise());
    archive.on('error', reject);

    archive.pipe(output);
    archive.glob('**/*', {
      cwd: distDir,
      ignore: ['packages/**'],
    });
    archive.finalize();
  });

  console.log(`[package-integrated] ${outputPath}`);
}

run().catch((error) => {
  console.error('[package-integrated] failed:', error);
  process.exit(1);
});
