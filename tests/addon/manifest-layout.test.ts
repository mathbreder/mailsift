import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MANIFESTS_DIR = fileURLToPath(new URL('../../manifests/', import.meta.url));

interface ToolbarButton {
  default_title?: string;
  default_icon?: string;
}

interface Manifest {
  action?: ToolbarButton;
  message_display_action?: ToolbarButton;
}

function readManifest(fileName: string): Manifest {
  const raw = readFileSync(join(MANIFESTS_DIR, fileName), 'utf8');
  return JSON.parse(raw) as Manifest;
}

const MANIFEST_FILES = ['manifest.standard.json', 'manifest.integrated.json'] as const;

describe.each(MANIFEST_FILES)('%s toolbar layout', (fileName) => {
  const manifest = readManifest(fileName);

  it('keeps the Ollama classify label off the main toolbar action', () => {
    const title = manifest.action?.default_title ?? '';
    expect(title).not.toContain('Ollama');
    expect(title).not.toContain('Classify with Ollama');
  });

  it('exposes the classify button on the message display toolbar', () => {
    expect(manifest.message_display_action).toBeDefined();
    expect(manifest.message_display_action?.default_title).toBe('Classify with AI');
  });

  it('exposes the dashboard button on the main toolbar', () => {
    expect(manifest.action).toBeDefined();
    expect(manifest.action?.default_title).toBe('MailSift: Dashboard');
  });
});

describe('manifest toolbar parity', () => {
  const standard = readManifest('manifest.standard.json');
  const integrated = readManifest('manifest.integrated.json');

  it('keeps the action block identical in both builds', () => {
    expect(integrated.action).toEqual(standard.action);
  });

  it('keeps the message_display_action block identical in both builds', () => {
    expect(integrated.message_display_action).toEqual(standard.message_display_action);
  });
});
