# Build System

> Vite-based build pipeline for the Thunderbird add-on.

**File:** `vite.config.ts`, `vite.popup.config.ts`

---

## Overview

The add-on uses **Vite** as its build tool with TypeScript. Two separate builds are produced:

1. **Background script** — bundled via `vite.config.ts` (main build step)
2. **Popup page** — bundled via `vite.popup.config.ts` (secondary build step)

Both produce output in the `dist/` directory.

## Main build (`vite.config.ts`)

```typescript
// Key configuration
build: {
  outDir: resolve(__dirname, 'dist'),
  emptyOutDir: true,
  minify: false,
  rollupOptions: {
    input: resolve(__dirname, 'src/background/background.ts'),
    output: {
      entryFileNames: 'background.js',
      format: 'iife',
      inlineDynamicImports: true,
    },
  },
}
```

- **Single entry point:** `src/background/background.ts`
- **Format:** IIFE (Immediately Invoked Function Expression) — required for Thunderbird add-ons
- **Minification:** disabled for easier debugging
- **Dynamic imports:** inlined into a single file (Thunderbird doesn't support dynamic module loading)

## Asset copy plugin

A custom Vite plugin copies non-compiled assets to `dist/`:

```typescript
{
  name: 'copy-assets',
  closeBundle() {
    // Copy manifest.json
    // Copy icons/ directory
    // Copy popup.html and popup.css
  }
}
```

The plugin runs after the bundle is written and copies:

| Source | Destination |
|--------|------------|
| `manifest.json` | `dist/manifest.json` |
| `icons/*` | `dist/icons/*` |
| `src/ui/popup/popup.html` | `dist/popup.html` |
| `src/ui/popup/popup.css` | `dist/popup.css` |

## Scripts

| Command | Description |
|---------|-------------|
| `pnpm build` | Full build (background + popup) |
| `pnpm dev` | Watch mode (recompiles on save) |
| `pnpm typecheck` | TypeScript type checking |
| `pnpm lint` | Runs type checker |
| `pnpm clean` | Removes `dist/` directory |

## Build output

```
dist/
├── manifest.json          # Copied from root
├── background.js          # Compiled background script
├── popup.html             # Copied HTML
├── popup.css              # Copied CSS
└── icons/
    ├── icon-16.svg
    ├── icon-32.svg
    └── icon-64.svg
```

## Loading in Thunderbird

1. Build the add-on: `pnpm build`
2. In Thunderbird: **Menu ☰ → Tools → Add-ons and Themes** (or `Ctrl+Shift+A`)
3. Click the gear icon ⚙️ → **Debug Add-ons**
4. Under "Temporary Extensions", click **Load Temporary Add-on…**
5. Select `dist/manifest.json`

The add-on needs to be reloaded after each Thunderbird restart while in development. For permanent use, the add-on would need to be signed by Mozilla.
