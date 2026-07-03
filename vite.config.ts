import { defineConfig } from 'vite';
import { resolve } from 'path';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'fs';

export default defineConfig({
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
      },
    },
  ],
});
