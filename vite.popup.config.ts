import { defineConfig } from 'vite';
import { resolve } from 'path';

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
