import { defineConfig } from 'vite';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

// See vite.config.ts for why __dirname must be derived from import.meta.url
// here (this config is imported directly by scripts/build-*.ts via tsx).
const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: false,
    minify: false,
    rollupOptions: {
      input: resolve(__dirname, 'src/ui/popup/popup.ts'),
      output: {
        entryFileNames: 'popup.js',
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
});
