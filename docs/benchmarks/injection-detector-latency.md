# Benchmark de latência do detector de prompt injection (MS-81 / #81)

Reprodução: `pnpm bench:injection` (script `scripts/bench-injection-detector.ts`). Não faz parte de `pnpm test`: o teste unitário mantém apenas um limite folgado de 500 ms como proteção contra regressão grave. O orçamento de referência é 50 ms p95 por caso com entrada de 20.000 caracteres.

Método: 20 execuções de aquecimento e 100 medidas por caso, `performance.now()` em torno de `detectPromptInjection`, com a saída abaixo. Os tempos variam com a carga da máquina; a medição vale como evidência de ordem de grandeza, não como garantia em hardware de terceiros.

```json
{
  "benchmark": "injection-detector-latency",
  "issue": "MS-81 / #81",
  "budgetP95Ms": 50,
  "environment": {
    "node": "v22.21.1",
    "platform": "win32 10.0.26320",
    "cpu": "12th Gen Intel(R) Core(TM) i5-12600KF",
    "logicalCpus": 16,
    "totalMemoryGiB": 31.82,
    "date": "2026-12-06T18:01:55.115Z"
  },
  "results": [
    {
      "name": "html-comment-open",
      "inputChars": 20000,
      "warmupRuns": 20,
      "measuredRuns": 100,
      "p50Ms": 0.19,
      "p95Ms": 0.33,
      "maxMs": 1.02,
      "score": 0,
      "withinBudget": true
    },
    {
      "name": "entity-encoded-comment",
      "inputChars": 20000,
      "warmupRuns": 20,
      "measuredRuns": 100,
      "p50Ms": 0.21,
      "p95Ms": 0.31,
      "maxMs": 0.59,
      "score": 0,
      "withinBudget": true
    },
    {
      "name": "div-display-none",
      "inputChars": 20000,
      "warmupRuns": 20,
      "measuredRuns": 100,
      "p50Ms": 0.2,
      "p95Ms": 0.25,
      "maxMs": 0.62,
      "score": 0,
      "withinBudget": true
    },
    {
      "name": "span-display-none",
      "inputChars": 20000,
      "warmupRuns": 20,
      "measuredRuns": 100,
      "p50Ms": 0.17,
      "p95Ms": 0.25,
      "maxMs": 0.49,
      "score": 0,
      "withinBudget": true
    },
    {
      "name": "div-display-none-with-props",
      "inputChars": 20000,
      "warmupRuns": 20,
      "measuredRuns": 100,
      "p50Ms": 0.23,
      "p95Ms": 0.35,
      "maxMs": 0.4,
      "score": 0,
      "withinBudget": true
    },
    {
      "name": "unclosed-tags",
      "inputChars": 20000,
      "warmupRuns": 20,
      "measuredRuns": 100,
      "p50Ms": 0.24,
      "p95Ms": 0.28,
      "maxMs": 0.41,
      "score": 0,
      "withinBudget": true
    }
  ],
  "allWithinBudget": true
}
```

Pendente de validação manual no Thunderbird: nenhuma para este item; o detector roda no background sem interação de UI.
