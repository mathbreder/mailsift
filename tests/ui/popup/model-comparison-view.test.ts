import { readFileSync } from 'node:fs';
import { parse } from 'parse5';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildComparisonRows,
  comparisonTexts,
  hardwareNotesFor,
  parseLocalModelCatalog,
  parseMiBInput,
  STATIC_TEXTS,
  summarizeRows,
  type ComparisonFilters,
  type ComparisonRow,
  type HardwareProfile,
} from '../../../src/ui/popup/model-comparison-view';
import { FALLBACK_MODEL } from '../../../src/infrastructure/ollama/ollama-client';

const catalogJsonPath = fileURLToPath(new URL('../../../src/shared/benchmarks/local-models.json', import.meta.url));
const catalogRaw: unknown = JSON.parse(readFileSync(catalogJsonPath, 'utf8'));
const POPUP_HTML = readFileSync(fileURLToPath(new URL('../../../src/ui/popup/popup.html', import.meta.url)), 'utf8');
const README = readFileSync(fileURLToPath(new URL('../../../README.md', import.meta.url)), 'utf8');
const WIKI_CLASSIFY = readFileSync(
  fileURLToPath(new URL('../../../docs/wiki/application/classify-use-case.md', import.meta.url)),
  'utf8'
);

const catalog = parseLocalModelCatalog(catalogRaw);
if (catalog === null) throw new Error('catalog fixture must parse');

const pt = comparisonTexts('pt');
const en = comparisonTexts('en');
const ALL: ComparisonFilters = { runtime: 'all', measuredOnly: false, fitsVramOnly: false };
const NO_HW: HardwareProfile = { ramMiB: null, vramMiB: null, sharedMemory: false };

function rowsFor(hw: HardwareProfile, filters: ComparisonFilters = ALL, locale = pt): ComparisonRow[] {
  return buildComparisonRows(catalog!, hw, filters, locale);
}

function find(rows: ComparisonRow[], key: string): ComparisonRow {
  const row = rows.find((r) => r.key === key);
  if (!row) throw new Error(`missing row ${key}`);
  return row;
}

describe('parseMiBInput', () => {
  it('treats empty as unknown and accepts whole MiB values', () => {
    expect(parseMiBInput('')).toBeNull();
    expect(parseMiBInput('   ')).toBeNull();
    expect(parseMiBInput('0')).toBe(0);
    expect(parseMiBInput(' 8188 ')).toBe(8188);
  });

  it('rejects negatives, fractions and text', () => {
    expect(parseMiBInput('-1')).toBeNull();
    expect(parseMiBInput('1.5')).toBeNull();
    expect(parseMiBInput('8GB')).toBeNull();
    expect(parseMiBInput('1e3')).toBeNull();
  });
});

describe('parseLocalModelCatalog', () => {
  it('accepts the versioned catalog', () => {
    expect(catalog!.models.length).toBe(6);
    expect(catalog!.runs.length).toBeGreaterThan(0);
  });

  it('rejects unknown shapes instead of guessing', () => {
    expect(parseLocalModelCatalog(null)).toBeNull();
    expect(parseLocalModelCatalog({ schemaVersion: 2, runs: [], models: [] })).toBeNull();
    expect(parseLocalModelCatalog({ schemaVersion: 1, runs: [], models: [{ measurements: {} }] })).toBeNull();
  });
});

describe('recommendation identifiers', () => {
  it('uses the standard identifiers for each model', () => {
    const tiers = Object.fromEntries(catalog!.models.map((m) => [m.id, m.recommendation?.tier]));
    expect(tiers).toEqual({
      'gemma4-e4b': 'recommended',
      'gemma4-26b': 'resource_intensive',
      'qwen3.5-4b': 'low_priority',
      'qwen3-4b': 'fast_alternative',
      'gguf-unknown-origin-qwen35-9b': 'experimental',
      'qwen3.5-9b': 'untested',
    });
  });

  it('shows the same tier in Portuguese and English', () => {
    const ptRow = find(rowsFor(NO_HW, ALL, pt), 'gemma4-26b/ollama');
    const enRow = find(rowsFor(NO_HW, ALL, en), 'gemma4-26b/ollama');
    expect(ptRow.tierLabel).toBe('Alto consumo de recursos');
    expect(enRow.tierLabel).toBe('Resource-intensive');
  });

  it('keeps both locales complete, with the same keys', () => {
    expect(Object.keys(pt.tier).sort()).toEqual(Object.keys(en.tier).sort());
    expect(Object.keys(pt.caveat).sort()).toEqual(Object.keys(en.caveat).sort());
    expect(Object.keys(pt.dataStatus).sort()).toEqual(Object.keys(en.dataStatus).sort());
    expect(Object.keys(pt.hardware).sort()).toEqual(Object.keys(en.hardware).sort());
  });

  it('resolves every caveat key the catalog uses in both locales', () => {
    for (const model of catalog!.models) {
      for (const key of model.recommendation?.caveatKeys ?? []) {
        expect(pt.caveat[key]).toBeTruthy();
        expect(en.caveat[key]).toBeTruthy();
      }
    }
  });
});

describe('buildComparisonRows', () => {
  it('shows one row per runtime that has an artifact, a measurement, or an untested candidate', () => {
    const keys = rowsFor(NO_HW).map((r) => r.key).sort();
    expect(keys).toEqual(
      [
        'gguf-unknown-origin-qwen35-9b/llamacpp',
        'gemma4-26b/llamacpp',
        'gemma4-26b/ollama',
        'gemma4-e4b/llamacpp',
        'gemma4-e4b/ollama',
        'qwen3-4b/ollama',
        'qwen3.5-4b/ollama',
        'qwen3.5-9b/ollama',
      ].sort()
    );
  });

  it('marks the E4B llama.cpp row as incompatible and the 26B llama.cpp row as interrupted', () => {
    const rows = rowsFor(NO_HW);
    expect(find(rows, 'gemma4-e4b/llamacpp').dataStatus).toBe('incompatible');
    const interrupted = find(rows, 'gemma4-26b/llamacpp');
    expect(interrupted.dataStatus).toBe('interrupted');
    expect(interrupted.schemaValidRate).toBeNull();
    expect(interrupted.caveats).toContain(pt.interruptedNote);
  });

  it('reports measured metrics only for rows with a ranking run', () => {
    const e4b = find(rowsFor(NO_HW), 'gemma4-e4b/ollama');
    expect(e4b.dataStatus).toBe('measured');
    expect(e4b.schemaValidRate).toBe(1);
    expect(e4b.accuracy).toBe(1);
    expect(e4b.accuracyAllRequests).toBe(1);
    expect(e4b.warmP50Ms).toBeCloseTo(6898.77, 1);
    expect(e4b.tierLabel).toBe('Recomendado');
  });

  it('shows the untested Qwen3.5 9B candidate with no metrics and no tier above it', () => {
    const row = find(rowsFor(NO_HW), 'qwen3.5-9b/ollama');
    expect(row.dataStatus).toBe('not_tested');
    expect(row.schemaValidRate).toBeNull();
    expect(row.accuracy).toBeNull();
    expect(row.accuracyAllRequests).toBeNull();
    expect(row.warmP50Ms).toBeNull();
    expect(row.tierLabel).toBe('Não testado');
    expect(row.caveats).toContain(pt.caveat.candidateOnly);
  });

  it('does not present the unidentified GGUF as DeepSeek or Qwen3.5 official, and keeps the original name', () => {
    const row = find(rowsFor(NO_HW), 'gguf-unknown-origin-qwen35-9b/llamacpp');
    expect(row.displayName).toBe(pt.unknownOriginGguf);
    expect(row.displayName).not.toMatch(/deepseek|qwen/i);
    expect(row.displayName).toMatch(/procedência não verificada/);
    expect(row.originalFileName).toBe('deepseek-ready-q4_k_m.gguf');
    expect(row.quantization).toBe('Q4_K_M');
    expect(row.tierLabel).toBe('Experimental');
    expect(row.caveats).toContain(pt.caveat.unknownOrigin);
    expect(row.caveats).toContain(pt.caveat.notRecommendedUntilReview);
  });

  it('translates the GGUF label and caveats to English', () => {
    const row = find(rowsFor(NO_HW, ALL, en), 'gguf-unknown-origin-qwen35-9b/llamacpp');
    expect(row.displayName).toBe('GGUF file, unverified provenance');
    expect(row.caveats).toContain(en.caveat.unknownOrigin);
    expect(row.caveats.join(' ')).toMatch(/Unverified provenance/);
  });

  it('filters by runtime', () => {
    const rows = rowsFor(NO_HW, { ...ALL, runtime: 'llamacpp' });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.runtime === 'llamacpp')).toBe(true);
  });

  it('filters to measured rows only', () => {
    const rows = rowsFor(NO_HW, { ...ALL, measuredOnly: true });
    expect(rows.every((r) => r.dataStatus === 'measured')).toBe(true);
    expect(rows.some((r) => r.key === 'qwen3.5-9b/ollama')).toBe(false);
  });

  it('keeps only weights not larger than the entered VRAM when the filter is on', () => {
    const hw: HardwareProfile = { ramMiB: null, vramMiB: 8188, sharedMemory: false };
    const rows = rowsFor(hw, { ...ALL, fitsVramOnly: true });
    expect(rows.some((r) => r.key === 'qwen3-4b/ollama')).toBe(true);
    expect(rows.some((r) => r.key === 'gemma4-26b/ollama')).toBe(false);
    expect(rows.every((r) => r.weightsMiB !== null && r.weightsMiB <= 8188)).toBe(true);
  });

  it('shows no rows for the VRAM filter when VRAM is unknown', () => {
    expect(rowsFor(NO_HW, { ...ALL, fitsVramOnly: true })).toEqual([]);
  });
});

describe('hardwareNotesFor', () => {
  it('says VRAM was not entered when the field is empty', () => {
    expect(hardwareNotesFor(1000, NO_HW, pt.hardware)).toContain(pt.hardware.vramUnknown);
  });

  it('says dedicated VRAM entered as zero is not measured', () => {
    expect(hardwareNotesFor(1000, { ramMiB: null, vramMiB: 0, sharedMemory: false }, pt.hardware)).toContain(pt.hardware.vramZero);
  });

  it('states that only the weights size was compared when weights exceed VRAM', () => {
    const notes = hardwareNotesFor(9163, { ramMiB: null, vramMiB: 4096, sharedMemory: false }, pt.hardware);
    expect(notes).toContain(pt.hardware.weightsExceedVram(9163, 4096));
    expect(notes.join(' ')).toMatch(/consumo total de memória do runtime não foi medido/);
  });

  it('says weights within VRAM are not a guarantee of working', () => {
    const notes = hardwareNotesFor(2499, { ramMiB: null, vramMiB: 8188, sharedMemory: false }, pt.hardware);
    expect(notes.join(' ')).toMatch(/Compatibilidade não é garantida/);
  });

  it('flags weights larger than the entered RAM', () => {
    const notes = hardwareNotesFor(16162, { ramMiB: 8192, vramMiB: null, sharedMemory: false }, pt.hardware);
    expect(notes).toContain(pt.hardware.weightsExceedRam(16162, 8192));
  });

  it('always states that shared memory has no measurement', () => {
    expect(hardwareNotesFor(1000, { ramMiB: null, vramMiB: null, sharedMemory: true }, pt.hardware)).toContain(pt.hardware.shared);
  });

  it('localizes the hardware notes', () => {
    const notes = hardwareNotesFor(9163, { ramMiB: null, vramMiB: 4096, sharedMemory: false }, en.hardware);
    expect(notes).toContain(en.hardware.weightsExceedVram(9163, 4096));
  });
});

describe('wording', () => {
  it('never phrases a note or a label as a guarantee, in either locale', () => {
    for (const locale of [pt, en]) {
      const texts = [
        ...hardwareNotesFor(1000, { ramMiB: 8192, vramMiB: 4096, sharedMemory: false }, locale.hardware),
        ...Object.values(locale.caveat),
        ...Object.values(locale.tier),
        locale.tierNote,
      ];
      for (const text of texts) {
        expect(text).not.toMatch(/\b(garante|garantimos|garantido|guarantees|will run|vai rodar|vai funcionar|works on your)\b/i);
      }
    }
  });
});

describe('summarizeRows', () => {
  it('counts displayed rows and measured rows in each locale', () => {
    const rows = rowsFor(NO_HW);
    const measured = rows.filter((r) => r.dataStatus === 'measured').length;
    expect(summarizeRows(rows, pt)).toBe(`${rows.length} combinações exibidas, ${measured} com medição no ranking.`);
    expect(summarizeRows(rows, en)).toBe(`${rows.length} combinations shown, ${measured} with a ranking measurement.`);
  });
});

describe('versioned data and documentation consistency', () => {
  it('keeps no personal absolute path in the shared catalog', () => {
    expect(readFileSync(catalogJsonPath, 'utf8')).not.toMatch(/Users[\\/]Math/);
  });

  it('keeps the README free of the stale DEFAULT_MODEL reference and of the untested qwen3.5:9b pull', () => {
    expect(README).not.toMatch(/DEFAULT_MODEL/);
    expect(README).not.toMatch(/ollama pull qwen3\.5:9b/);
    expect(README).toMatch(/ollama pull gemma4:e4b/);
  });

  it('documents the fallback model the code actually uses', () => {
    expect(FALLBACK_MODEL).toBe('gemma4:e4b');
    expect(WIKI_CLASSIFY).not.toMatch(/DEFAULT_MODEL/);
  });
});

describe('popup markup for the comparison', () => {
  it('has the controls the DOM module reads, the VRAM hint and links the stylesheet', () => {
    for (const id of [
      'modelCompare',
      'compareRamInput',
      'compareVramInput',
      'compareSharedInput',
      'compareHardwareError',
      'compareRuntimeFilter',
      'compareMeasuredOnly',
      'compareFitsVramOnly',
      'compareFitsVramHint',
      'compareSummary',
      'compareTableBody',
    ]) {
      expect(POPUP_HTML).toContain(`id="${id}"`);
    }
    expect(POPUP_HTML).toContain('href="./model-comparison.css"');
    expect(POPUP_HTML).toMatch(/Compatibilidade não é garantida/);
  });
});

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function childNodes(node: Node): Node[] {
  return 'childNodes' in node ? (node.childNodes as Node[]) : [];
}

function findById(node: Node, id: string): Element | null {
  if (isElement(node) && node.attrs.some((a) => a.name === 'id' && a.value === id)) return node;
  for (const child of childNodes(node)) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

function attr(el: Element, name: string): string | null {
  return el.attrs.find((a) => a.name === name)?.value ?? null;
}

function collectI18nKeys(node: Node, out: string[] = []): string[] {
  if (isElement(node)) {
    const key = attr(node, 'data-i18n');
    if (key) out.push(key);
    const placeholderKey = attr(node, 'data-i18n-placeholder');
    if (placeholderKey) out.push(placeholderKey);
  }
  for (const child of childNodes(node)) collectI18nKeys(child, out);
  return out;
}

function ownText(el: Element): string {
  return el.childNodes
    .filter((n): n is DefaultTreeAdapterTypes.TextNode => n.nodeName === '#text')
    .map((n) => n.value)
    .join('')
    .trim();
}

describe('translation of the comparison section', () => {
  const document = parse(POPUP_HTML);
  const section = findById(document, 'modelCompare');
  if (!section) throw new Error('#modelCompare missing');
  const keys = [...new Set(collectI18nKeys(section))];

  it('has a complete pt and en text for every static key used in the section', () => {
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      expect(STATIC_TEXTS.pt[key], `pt ${key}`).toBeTruthy();
      expect(STATIC_TEXTS.en[key], `en ${key}`).toBeTruthy();
    }
  });

  it('has no unused translation keys', () => {
    expect(Object.keys(STATIC_TEXTS.pt).sort()).toEqual(Object.keys(STATIC_TEXTS.en).sort());
    for (const key of Object.keys(STATIC_TEXTS.pt)) expect(keys).toContain(key);
  });

  it('gives every element with visible text in the section a translation key, except brand names', () => {
    const brandNames = new Set(['Ollama', 'llama.cpp', 'Ollama', 'MiB', '—']);
    const untranslated: string[] = [];
    const visit = (node: Node): void => {
      if (isElement(node)) {
        const text = ownText(node);
        if (text && !attr(node, 'data-i18n') && !brandNames.has(text)) untranslated.push(`<${node.tagName}>${text}`);
      }
      for (const child of childNodes(node)) visit(child);
    };
    visit(section);
    expect(untranslated).toEqual([]);
  });

  it('keeps the English wording for the required terms', () => {
    const en = STATIC_TEXTS.en;
    expect(comparisonTexts('en').tier.recommended).toBe('Recommended');
    expect(comparisonTexts('en').tier.fast_alternative).toBe('Fast alternative');
    expect(comparisonTexts('en').tier.resource_intensive).toBe('Resource-intensive');
    expect(comparisonTexts('en').tier.low_priority).toBe('Lower priority');
    expect(comparisonTexts('en').tier.experimental).toBe('Experimental');
    expect(comparisonTexts('en').tier.untested).toBe('Not tested');
    expect(comparisonTexts('en').hardware.shared).toMatch(/^Shared memory/);
    expect(comparisonTexts('en').caveat.noQualityGain).toMatch(/No observed accuracy improvement/);
    expect(comparisonTexts('en').caveat.unknownOrigin).toMatch(/Unverified provenance/);
    expect(comparisonTexts('en').tierNote).toMatch(/Compatibility is not guaranteed/);
    expect(en['compare.colWeights']).toMatch(/estimated/);
    expect(en['compare.fitsVramLabel']).toMatch(/estimated weight size/);
  });
});

describe('metric denominators', () => {
  it('documents separate content and all-request accuracy denominators', () => {
    const note = STATIC_TEXTS.pt['compare.tableNote'];
    expect(note).toMatch(/acertos ÷ respostas com conteúdo/);
    expect(note).toMatch(/acertos ÷ requisições/);
    expect(note).toMatch(/incluindo falhas como erros/);
    expect(note).toMatch(/12 fixtures sintéticas/);
  });
});

describe('packaged popup assets', () => {
  it('copies every stylesheet the popup links into the extension build', () => {
    const viteConfig = readFileSync(fileURLToPath(new URL('../../../vite.config.ts', import.meta.url)), 'utf8');
    const hrefs = [...POPUP_HTML.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\.\/([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toContain('model-comparison.css');
    for (const href of hrefs) {
      expect(viteConfig, `copy of ${href}`).toContain(`'${href}'`);
    }
  });
});
