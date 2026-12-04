import { defineConfig } from 'vite';
import { resolve } from 'path';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'fs';
import { fileURLToPath } from 'url';

// scripts/build-standard.ts and scripts/build-integrated.ts (Task 12) import
// this config object directly via tsx rather than going through Vite's own
// CLI config loader, which normally shims __dirname/__filename for CJS
// compat. Under plain ESM (this repo's package.json has "type": "module"),
// tsx does NOT provide __dirname, so it must be derived from import.meta.url.
const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  define: {
    __BUILD_TIMESTAMP__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    outDir: resolve(__dirname, 'dist'),
    // false, not true: dist/packages/*.xpi must survive when the OTHER
    // mode is built next (build:standard then build:integrated must
    // leave both .xpi files in place — see Task 12).
    emptyOutDir: false,
    minify: false,
    rollupOptions: {
      input: resolve(__dirname, 'src/addon/background.ts'),
      output: {
        entryFileNames: 'background.js',
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
  plugins: [
    {
      name: 'copy-assets',
      closeBundle() {
        const dist = resolve(__dirname, 'dist');
        const srcDir = resolve(__dirname, 'src');

        mkdirSync(dist, { recursive: true });

        // NOTE: manifest.json is intentionally NOT copied here.
        // scripts/build-standard.ts and scripts/build-integrated.ts
        // each copy their own manifests/*.json after calling `build()`.

        // Copy icons
        const iconsDir = resolve(__dirname, 'icons');
        if (existsSync(iconsDir)) {
          const iconsDist = resolve(dist, 'icons');
          mkdirSync(iconsDist, { recursive: true });
          for (const file of readdirSync(iconsDir)) {
            const srcPath = resolve(iconsDir, file);
            if (statSync(srcPath).isFile()) {
              copyFileSync(srcPath, resolve(iconsDist, file));
            }
          }
        }

        // Copy popup HTML + CSS (built separately)
        copyFileSync(resolve(srcDir, 'ui', 'popup', 'popup.html'), resolve(dist, 'popup.html'));
        copyFileSync(resolve(srcDir, 'ui', 'popup', 'popup.css'), resolve(dist, 'popup.css'));

        // Copy background.html (persistent background page — event pages with
        // "scripts" can be unloaded during long-running Ollama requests,
        // destroying the Experiment API IPC conduit).
        copyFileSync(resolve(srcDir, 'addon', 'background.html'), resolve(dist, 'background.html'));
      },
    },
  ],
});
