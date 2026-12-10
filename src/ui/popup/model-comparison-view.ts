/**
 * View model of the "Qual modelo usar?" comparison in the local model settings (#88).
 *
 * Pure: no DOM and no Thunderbird API, so the rules run under Node. The data comes
 * from the versioned catalog `shared/benchmarks/local-models.json`, which holds the
 * measurements of #87. Recommendation tiers and caveats are identifiers in the
 * catalog; their text comes from one complete table per locale, resolved with the
 * application's display locale (the same mechanism as `security-display-text`).
 *
 * The user's hardware is compared only with the estimated size of the weights. It
 * is not compared with the total memory use of the runtime, so no row is a
 * guarantee of compatibility. Latency is never turned into a requirement, and
 * nothing here selects a model, switches a runtime or starts a download.
 */

import type { DisplayLocale } from '../../domain/security-display-text.js';

export type ComparisonRuntime = 'ollama' | 'llamacpp';
export type DataStatus = 'measured' | 'interrupted' | 'incompatible' | 'not_tested';
export type RecommendationTier =
  | 'recommended'
  | 'fast_alternative'
  | 'resource_intensive'
  | 'low_priority'
  | 'experimental'
  | 'untested';
export type CaveatKey =
  | 'syntheticOnly'
  | 'noRamVramRound'
  | 'noRamVramRoundLogBuffers'
  | 'noLlamacppResult'
  | 'noQualityGain'
  | 'llamacppWeightsInRam'
  | 'latencyCauseUnknown'
  | 'noOutputLimit'
  | 'lowerAccuracyThanE4b'
  | 'unknownOrigin'
  | 'truncatedBeforeDetection'
  | 'notRecommendedUntilReview'
  | 'candidateOnly';

export interface CatalogRun {
  readonly runId: string;
  readonly runtime: ComparisonRuntime;
  readonly modelId: string;
  readonly status: string;
  readonly requests: number | null;
  readonly schemaValidRate: number | null;
  readonly accuracy: number | null;
  readonly accuracyAllRequests: number | null;
  readonly warmP50Ms: number | null;
  readonly warmP95Ms: number | null;
  readonly maxOutputTokens: number | null;
  readonly includeInRanking: boolean;
}

export interface CatalogRecommendation {
  readonly tier: RecommendationTier;
  readonly caveatKeys: readonly CaveatKey[];
}

export interface CatalogModel {
  readonly id: string;
  readonly displayName?: string;
  readonly displayKey?: 'unknownOriginGguf';
  readonly originalFileName?: string;
  readonly quantization: string | null;
  readonly ollama: { readonly tag: string; readonly sizeBytes: number | null } | null;
  readonly llamacpp: { readonly status: string; readonly fileBytes: number | null } | null;
  readonly measurements: { readonly ollama: string | null; readonly llamacpp: string | null };
  readonly recommendation: CatalogRecommendation | null;
}

export interface LocalModelCatalog {
  readonly schemaVersion: 1;
  readonly runs: readonly CatalogRun[];
  readonly models: readonly CatalogModel[];
}

export interface HardwareProfile {
  readonly ramMiB: number | null;
  readonly vramMiB: number | null;
  readonly sharedMemory: boolean;
}

export interface ComparisonFilters {
  readonly runtime: 'all' | ComparisonRuntime;
  readonly measuredOnly: boolean;
  readonly fitsVramOnly: boolean;
}

export interface ComparisonRow {
  readonly key: string;
  readonly displayName: string;
  readonly originalFileName: string | null;
  readonly runtime: ComparisonRuntime;
  readonly quantization: string | null;
  readonly weightsMiB: number | null;
  readonly dataStatus: DataStatus;
  readonly dataNote: string;
  readonly schemaValidRate: number | null;
  readonly accuracy: number | null;
  readonly accuracyAllRequests: number | null;
  readonly warmP50Ms: number | null;
  readonly tierLabel: string | null;
  readonly caveats: readonly string[];
  readonly hardwareNotes: readonly string[];
  readonly measurementRunId: string | null;
}

export interface ComparisonTexts {
  readonly unavailable: string;
  readonly noMatch: string;
  readonly summary: (rows: number, measured: number) => string;
  readonly dataStatus: Record<DataStatus, string>;
  readonly notTestedNote: string;
  readonly interruptedNote: string;
  readonly incompatibleNote: string;
  readonly unknownOriginGguf: string;
  readonly originalFileName: string;
  readonly tierNote: string;
  readonly tier: Record<RecommendationTier, string>;
  readonly caveat: Record<CaveatKey, string>;
  readonly hardware: {
    readonly weightsUnknown: string;
    readonly shared: string;
    readonly vramUnknown: string;
    readonly vramZero: string;
    readonly weightsExceedVram: (weights: number, vram: number) => string;
    readonly weightsWithinVram: (weights: number, vram: number) => string;
    readonly weightsExceedRam: (weights: number, ram: number) => string;
  };
}

const MIB = 1024 * 1024;

const TEXTS: Record<DisplayLocale, ComparisonTexts> = {
  pt: {
    unavailable: 'Comparação indisponível: a fonte de dados desta versão não foi reconhecida.',
    noMatch: 'Nenhuma combinação corresponde aos filtros.',
    summary: (rows, measured) => `${rows} combinações exibidas, ${measured} com medição no ranking.`,
    dataStatus: { measured: 'Medido', interrupted: 'Interrompido', incompatible: 'Incompatível', not_tested: 'Não testado' },
    notTestedNote: 'Sem medição neste runtime.',
    interruptedNote: 'Rodada interrompida: sem resultado para ranking.',
    incompatibleNote: 'Este build do runtime recusa o arquivo.',
    unknownOriginGguf: 'Arquivo GGUF de procedência não verificada',
    originalFileName: 'Nome original do arquivo',
    tierNote: 'Leitura condicional. Compatibilidade não é garantida.',
    tier: {
      recommended: 'Recomendado',
      fast_alternative: 'Alternativa rápida',
      resource_intensive: 'Alto consumo de recursos',
      low_priority: 'Baixa prioridade',
      experimental: 'Experimental',
      untested: 'Não testado',
    },
    caveat: {
      syntheticOnly: 'Só fixtures sintéticas (12 casos).',
      noRamVramRound: 'Sem medição de RAM/VRAM por rodada.',
      noRamVramRoundLogBuffers: 'Sem medição de RAM/VRAM por rodada além dos buffers do log.',
      noLlamacppResult: 'Sem resultado no llama.cpp neste build.',
      noQualityGain: 'Nenhuma melhoria de acurácia observada nesta rodada.',
      llamacppWeightsInRam: 'No llama.cpp, cerca de 16 GiB de pesos ficam mapeados na RAM do sistema.',
      latencyCauseUnknown: 'A causa da latência não foi investigada.',
      noOutputLimit: 'Rodada sem limite de saída definido pelo harness.',
      lowerAccuracyThanE4b: 'Acurácia menor que a do Gemma 4 E4B nas mesmas fixtures.',
      unknownOrigin: 'Procedência não verificada: nome do arquivo não confirmado; os metadados declaram um fine-tune de terceiros.',
      truncatedBeforeDetection: 'Rodada com 256 tokens, antes da detecção de respostas truncadas.',
      notRecommendedUntilReview: 'Não recomendado até que a procedência e a licença sejam revisadas.',
      candidateOnly: 'Candidato não testado: nenhum resultado neste projeto.',
    },
    hardware: {
      weightsUnknown: 'Tamanho estimado dos pesos não registrado.',
      shared: 'Memória compartilhada: não há medição para esse tipo de memória. As latências medidas não se aplicam.',
      vramUnknown: 'VRAM não informada: a comparação com a VRAM não foi feita.',
      vramZero: 'VRAM dedicada informada como 0: não há medição sem GPU dedicada.',
      weightsExceedVram: (w, v) =>
        `Tamanho estimado dos pesos do modelo (${w} MiB) maior que a VRAM informada (${v} MiB). Só esse valor foi comparado; o consumo total de memória do runtime não foi medido.`,
      weightsWithinVram: (w, v) =>
        `Tamanho estimado dos pesos do modelo (${w} MiB) não excede a VRAM informada (${v} MiB). Compatibilidade não é garantida: KV cache, buffers e o consumo total do runtime não foram medidos.`,
      weightsExceedRam: (w, r) =>
        `Tamanho estimado dos pesos do modelo (${w} MiB) maior que a RAM informada (${r} MiB). Só esse valor foi comparado.`,
    },
  },
  en: {
    unavailable: 'Comparison unavailable: this version’s data source was not recognized.',
    noMatch: 'No combination matches the filters.',
    summary: (rows, measured) => `${rows} combinations shown, ${measured} with a ranking measurement.`,
    dataStatus: { measured: 'Measured', interrupted: 'Interrupted', incompatible: 'Incompatible', not_tested: 'Not tested' },
    notTestedNote: 'No measurement on this runtime.',
    interruptedNote: 'Run interrupted: no result for ranking.',
    incompatibleNote: 'This runtime build rejects the file.',
    unknownOriginGguf: 'GGUF file, unverified provenance',
    originalFileName: 'Original file name',
    tierNote: 'Conditional reading. Compatibility is not guaranteed.',
    tier: {
      recommended: 'Recommended',
      fast_alternative: 'Fast alternative',
      resource_intensive: 'Resource-intensive',
      low_priority: 'Lower priority',
      experimental: 'Experimental',
      untested: 'Not tested',
    },
    caveat: {
      syntheticOnly: 'Synthetic fixtures only (12 cases).',
      noRamVramRound: 'No RAM/VRAM measured per run.',
      noRamVramRoundLogBuffers: 'No RAM/VRAM measured per run beyond the log buffers.',
      noLlamacppResult: 'No llama.cpp result with this build.',
      noQualityGain: 'No observed accuracy improvement in this run.',
      llamacppWeightsInRam: 'On llama.cpp, about 16 GiB of weights are mapped to system RAM.',
      latencyCauseUnknown: 'The cause of the latency was not investigated.',
      noOutputLimit: 'Run without an output limit set by the harness.',
      lowerAccuracyThanE4b: 'Lower accuracy than Gemma 4 E4B on the same fixtures.',
      unknownOrigin: 'Unverified provenance: file name not confirmed; the metadata declares a third-party fine-tune.',
      truncatedBeforeDetection: 'Run with 256 tokens, before truncated-response detection.',
      notRecommendedUntilReview: 'Not recommended until provenance and licence are reviewed.',
      candidateOnly: 'Untested candidate: no result in this project.',
    },
    hardware: {
      weightsUnknown: 'Estimated model weight size not recorded.',
      shared: 'Shared memory: there is no measurement for this kind of memory. The measured latencies do not apply.',
      vramUnknown: 'VRAM not entered: the comparison with VRAM was not made.',
      vramZero: 'Dedicated VRAM entered as 0: there is no measurement without a dedicated GPU.',
      weightsExceedVram: (w, v) =>
        `Estimated model weight size (${w} MiB) is larger than the entered VRAM (${v} MiB). Only this value was compared; total runtime memory use was not measured.`,
      weightsWithinVram: (w, v) =>
        `Estimated model weight size (${w} MiB) does not exceed the entered VRAM (${v} MiB). Compatibility is not guaranteed: KV cache, buffers and total runtime memory use were not measured.`,
      weightsExceedRam: (w, r) =>
        `Estimated model weight size (${w} MiB) is larger than the entered RAM (${r} MiB). Only this value was compared.`,
    },
  },
};

export const STATIC_TEXTS: Record<DisplayLocale, Record<string, string>> = {
  pt: {
    'compare.summary': 'Qual modelo usar?',
    'compare.intro': 'Compara os modelos medidos em testes sintéticos. Informe seu hardware para ver leituras condicionais. Nenhuma recomendação é garantia de funcionamento, e nada é baixado ou trocado automaticamente.',
    'compare.hardwareLegend': 'Seu hardware',
    'compare.ramLabel': 'RAM disponível (MiB)',
    'compare.ramPlaceholder': 'ex.: 16384',
    'compare.vramLabel': 'VRAM dedicada (MiB)',
    'compare.vramPlaceholder': 'vazio = desconhecida; 0 = sem GPU dedicada',
    'compare.sharedLabel': 'Memória compartilhada ou unificada',
    'compare.hardwareHint': 'Use MiB. A comparação usa só o tamanho estimado dos pesos do modelo; não estima desempenho.',
    'compare.filtersLegend': 'Filtros',
    'compare.runtimeLabel': 'Runtime',
    'compare.runtimeAll': 'Todos',
    'compare.measuredOnlyLabel': 'Somente com medição no ranking',
    'compare.fitsVramLabel': 'Somente tamanho estimado dos pesos até a VRAM informada',
    'compare.fitsVramHint': 'Compara apenas o tamanho estimado dos pesos do modelo com a VRAM. Não mede nem estima o consumo total do runtime. Compatibilidade não é garantida.',
    'compare.tableCaption': 'Modelos e runtimes medidos ou testados',
    'compare.colModel': 'Modelo',
    'compare.colRuntime': 'Runtime',
    'compare.colData': 'Dados',
    'compare.colWeights': 'Pesos (estimado)',
    'compare.colSchema': 'Schema válido',
    'compare.colAccuracy': 'Acurácia sintética',
    'compare.colLatency': 'p50 quente',
    'compare.colReading': 'Leitura condicional',
    'compare.colAccuracyAllRequests': 'Acurácia (todas as requisições)',
    'compare.tableNote': 'Acurácia com conteúdo = acertos ÷ respostas com conteúdo; em todas as requisições = acertos ÷ requisições, incluindo falhas como erros. Schema válido usa respostas com conteúdo; falhas usam todas as requisições. 12 fixtures sintéticas, 60 requisições por combinação. Resultados versionados em src/shared/benchmarks/local-models.json.',
  },
  en: {
    'compare.summary': 'Which model should I use?',
    'compare.intro': 'Compares the models measured in synthetic tests. Enter your hardware to see conditional readings. No recommendation is a guarantee of working, and nothing is downloaded or switched automatically.',
    'compare.hardwareLegend': 'Your hardware',
    'compare.ramLabel': 'Available RAM (MiB)',
    'compare.ramPlaceholder': 'e.g. 16384',
    'compare.vramLabel': 'Dedicated VRAM (MiB)',
    'compare.vramPlaceholder': 'empty = unknown; 0 = no dedicated GPU',
    'compare.sharedLabel': 'Shared or unified memory',
    'compare.hardwareHint': 'Use MiB. The comparison uses only the estimated model weight size; it does not estimate performance.',
    'compare.filtersLegend': 'Filters',
    'compare.runtimeLabel': 'Runtime',
    'compare.runtimeAll': 'All',
    'compare.measuredOnlyLabel': 'Only measured in the ranking',
    'compare.fitsVramLabel': 'Only estimated weight size up to the entered VRAM',
    'compare.fitsVramHint': 'Compares only the estimated model weight size with the VRAM. It does not measure or estimate total runtime memory use. Compatibility is not guaranteed.',
    'compare.tableCaption': 'Models and runtimes measured or tested',
    'compare.colModel': 'Model',
    'compare.colRuntime': 'Runtime',
    'compare.colData': 'Data',
    'compare.colWeights': 'Weights (estimated)',
    'compare.colSchema': 'Schema valid',
    'compare.colAccuracy': 'Synthetic accuracy',
    'compare.colLatency': 'p50 warm',
    'compare.colReading': 'Conditional reading',
    'compare.colAccuracyAllRequests': 'Accuracy (all requests)',
    'compare.tableNote': 'Accuracy with content = correct answers ÷ responses with content; over all requests = correct answers ÷ requests, with failures counted as incorrect. Schema validity uses responses with content; failures use all requests. 12 synthetic fixtures, 60 requests per combination. Versioned results in src/shared/benchmarks/local-models.json.',
  },
};

export function comparisonTexts(locale: DisplayLocale): ComparisonTexts {
  return TEXTS[locale];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Accepts a non-negative whole number of MiB. Empty input means unknown, and any
 * other text, a negative value or a fraction is rejected as null.
 */
export function parseMiBInput(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/** Shallow structural check of the catalog JSON. Returns null when the shape is unknown. */
export function parseLocalModelCatalog(raw: unknown): LocalModelCatalog | null {
  if (!isRecord(raw) || raw.schemaVersion !== 1) return null;
  if (!Array.isArray(raw.runs) || !Array.isArray(raw.models)) return null;
  for (const run of raw.runs) {
    if (!isRecord(run) || typeof run.runId !== 'string' || typeof run.modelId !== 'string') return null;
  }
  for (const model of raw.models) {
    if (!isRecord(model) || typeof model.id !== 'string') return null;
    if (!isRecord(model.measurements)) return null;
  }
  return raw as unknown as LocalModelCatalog;
}

function toMiB(bytes: number | null | undefined): number | null {
  return typeof bytes === 'number' && Number.isFinite(bytes) ? Math.round(bytes / MIB) : null;
}

export function hardwareNotesFor(
  weightsMiB: number | null,
  hardware: HardwareProfile,
  texts: ComparisonTexts['hardware']
): string[] {
  const notes: string[] = [];
  if (hardware.sharedMemory) notes.push(texts.shared);
  if (hardware.vramMiB === null) {
    notes.push(texts.vramUnknown);
  } else if (hardware.vramMiB === 0) {
    notes.push(texts.vramZero);
  } else if (weightsMiB !== null) {
    notes.push(
      weightsMiB > hardware.vramMiB
        ? texts.weightsExceedVram(weightsMiB, hardware.vramMiB)
        : texts.weightsWithinVram(weightsMiB, hardware.vramMiB)
    );
  }
  if (hardware.ramMiB !== null && weightsMiB !== null && weightsMiB > hardware.ramMiB) {
    notes.push(texts.weightsExceedRam(weightsMiB, hardware.ramMiB));
  }
  if (weightsMiB === null) notes.push(texts.weightsUnknown);
  return notes;
}

function dataStatusFor(
  artifactStatus: string | null,
  run: CatalogRun | undefined,
  texts: ComparisonTexts
): { status: DataStatus; note: string } {
  if (artifactStatus === 'incompatible') return { status: 'incompatible', note: texts.incompatibleNote };
  if (!run) return { status: 'not_tested', note: texts.notTestedNote };
  if (run.includeInRanking && run.requests !== null && run.requests > 0) return { status: 'measured', note: '' };
  return { status: 'interrupted', note: texts.interruptedNote };
}

function rowsForModel(
  model: CatalogModel,
  runs: readonly CatalogRun[],
  hardware: HardwareProfile,
  texts: ComparisonTexts
): ComparisonRow[] {
  const runtimes: ComparisonRuntime[] = [];
  if (model.ollama || model.measurements.ollama) runtimes.push('ollama');
  if (model.llamacpp || model.measurements.llamacpp) runtimes.push('llamacpp');
  const displayName = model.displayKey === 'unknownOriginGguf' ? texts.unknownOriginGguf : model.displayName ?? model.id;
  return runtimes.map((runtime) => {
    const runId = model.measurements[runtime];
    const run = runId === null ? undefined : runs.find((r) => r.runId === runId);
    const artifact = runtime === 'llamacpp' ? model.llamacpp?.status ?? null : null;
    const weightsMiB = toMiB(runtime === 'ollama' ? model.ollama?.sizeBytes : model.llamacpp?.fileBytes);
    const { status, note } = dataStatusFor(artifact, run, texts);
    const caveatKeys = [...(model.recommendation?.caveatKeys ?? [])];
    const caveats = caveatKeys.map((key) => texts.caveat[key]);
    if (status === 'interrupted') caveats.push(texts.interruptedNote);
    return {
      key: `${model.id}/${runtime}`,
      displayName,
      originalFileName: model.originalFileName ?? null,
      runtime,
      quantization: model.quantization,
      weightsMiB,
      dataStatus: status,
      dataNote: note,
      schemaValidRate: status === 'measured' ? run?.schemaValidRate ?? null : null,
      accuracy: status === 'measured' ? run?.accuracy ?? null : null,
      accuracyAllRequests: status === 'measured' ? run?.accuracyAllRequests ?? null : null,
      warmP50Ms: status === 'measured' ? run?.warmP50Ms ?? null : null,
      tierLabel: model.recommendation ? texts.tier[model.recommendation.tier] : null,
      caveats,
      hardwareNotes: hardwareNotesFor(weightsMiB, hardware, texts.hardware),
      measurementRunId: runId,
    };
  });
}

export function buildComparisonRows(
  catalog: LocalModelCatalog,
  hardware: HardwareProfile,
  filters: ComparisonFilters,
  texts: ComparisonTexts
): ComparisonRow[] {
  const rows = catalog.models.flatMap((model) => rowsForModel(model, catalog.runs, hardware, texts));
  return rows.filter((row) => {
    if (filters.runtime !== 'all' && row.runtime !== filters.runtime) return false;
    if (filters.measuredOnly && row.dataStatus !== 'measured') return false;
    if (filters.fitsVramOnly) {
      if (hardware.vramMiB === null || hardware.vramMiB === 0 || hardware.sharedMemory) return false;
      if (row.weightsMiB === null || row.weightsMiB > hardware.vramMiB) return false;
    }
    return true;
  });
}

export function summarizeRows(rows: readonly ComparisonRow[], texts: ComparisonTexts): string {
  const measured = rows.filter((r) => r.dataStatus === 'measured').length;
  return texts.summary(rows.length, measured);
}
