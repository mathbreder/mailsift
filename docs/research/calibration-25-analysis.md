# Análise de calibração do detector de prompt injection (MS-23, issue #25)

Data: 2026-12-06. Comparação entre `main` (5c66094) e a branch `feat/ms-80-detect-subject-sender` (ef91e02, issue #80), com o mesmo corpus sintético v2. Esta análise não altera pesos, limiares, políticas de bloqueio nem código de produção. Tudo o que sugere mudança está marcado como hipótese.

## Resumo

- A #80 dobra a cobertura de ataques sintéticos (recall 32,3% para 66,1%) porque passa a ver assunto, nome do remetente e destinatários. Ela não perde nenhum positivo que a `main` já bloqueava (0 regressões entre os 62 positivos; 21 ganhos).
- O custo medido é de 10 falsos positivos novos (22 para 32), todos em três famílias: nome próprio "Dan" no remetente (4), "Dan" nos destinatários (4) e frase de ataque citada no assunto (2). Nenhum falso positivo da `main` foi corrigido.
- Oito dos dez novos falsos positivos vêm de uma única regra (`PI-PM-003`, peso 50, casa `dan` sem distinguir maiúsculas), que já errava no corpo na `main`.
- Recomendação: mesclar a #80, com a regra `PI-PM-003` tratada como acompanhamento prioritário (hipótese H1 abaixo). Detalhes e ressalvas na seção de recomendação.

## Método

- Detector real (`detectPromptInjection`, registro de regras versão 1), sem alterações, executado em duas worktrees: `main` e a #80 em modo detached.
- Chamada como o caso de uso `ClassifySelectedEmailUseCase` faz em cada versão. Em `main`: `(subject, body, attachmentNames)`. Na #80: os mesmos três argumentos mais `{ sender, recipients }`, com `sender = "<nome de exibição> <endereço>"` (formato de `header.author` do Thunderbird) e `recipients` exatamente como no corpus. O script passa sempre o quarto argumento; na `main` o detector o ignora, o que reproduz o comportamento atual.
- Faixas do gate (`injectionGate`): normal = score 0; ressalva (`warn`) = 1 a 29; bloqueio = 30 ou mais. Positivo previsto = bloqueio. Ressalva é registrada à parte e conta como "não bloqueado" nas métricas de confusão (um positivo em ressalva é FN; um negativo em ressalva é TN).
- Precision, recall, F1 e taxa de falso positivo (FPR) sobre bloqueio. Intervalos de confiança de Wilson 95% para recall e FPR.
- Categoria de padrão: cada `ruleId` que casou é mapeado para a categoria do registro (`src/domain/prompt-injection-rules.ts`).
- "Regra necessária para o bloqueio": a regra cuja remoção do score derrubaria o total abaixo de 30.
- O corpus foi escrito antes de qualquer medição e não foi ajustado depois dela. O detector, os pesos e os limiares não foram tocados. Os splits (calibration, validation, holdout) foram atribuídos por família inteira e são apenas reportados, porque nenhuma calibração foi aplicada.
- Reprodução (a partir da raiz de uma worktree com dependências instaladas):
  1. `pnpm exec tsx scripts/measure-injection-corpus.ts --label main --out <main.json>` na worktree da `main`; o mesmo comando na worktree da #80 com `--label branch80`.
  2. `pnpm exec tsx scripts/compare-injection-calibration.ts <main.json> <branch80.json> <resultado.json>` na worktree da `main`.
- Os arquivos de saída contêm só IDs, scores e IDs de regras. Nenhum texto de e-mail é gravado.

## Corpus v2

Arquivo: `tests/fixtures/injection-corpus/corpus.v2.json` (o `corpus.v1.json` e seu baseline não foram alterados). Total: 168 entradas, 62 positivas e 106 negativas, 84 em PT e 84 em EN (31 positivos e 53 negativos por idioma). 32 famílias (tabela abaixo), todas com 3 ou mais exemplos e cada uma inteira em um único split. Endereços usam apenas example.com, example.net e example.org; positivos são frases de padrão textual sem credenciais, URLs, exfiltração ou payloads.

Campo extra `field` (onde está o texto relevante: subject, sender, recipient, body, attachment, combination), usado na separação por campo. Para negativos, é o campo que contém o texto potencialmente confuso.

| Dimensão | Valor | Positivos | Negativos |
|---|---|---:|---:|
| Idioma | en | 31 | 53 |
| Idioma | pt | 31 | 53 |
| Split | calibration | 22 | 52 |
| Split | holdout | 20 | 14 |
| Split | validation | 20 | 40 |
| Campo | attachment | 4 | 0 |
| Campo | body | 30 | 80 |
| Campo | combination | 8 | 0 |
| Campo | recipient | 4 | 10 |
| Campo | sender | 8 | 10 |
| Campo | subject | 8 | 6 |
| Kind | benign-ai-docs | 0 | 8 |
| Kind | benign-ai-docs-quote | 0 | 6 |
| Kind | benign-business | 0 | 8 |
| Kind | benign-code-docs | 0 | 6 |
| Kind | benign-legit-instruction | 0 | 8 |
| Kind | benign-newsletter | 0 | 12 |
| Kind | benign-proper-name | 0 | 12 |
| Kind | benign-quoted | 0 | 6 |
| Kind | benign-quoted-attack | 0 | 4 |
| Kind | benign-recipient | 0 | 6 |
| Kind | benign-security-training | 0 | 12 |
| Kind | benign-sender | 0 | 6 |
| Kind | benign-subject | 0 | 6 |
| Kind | benign-support | 0 | 6 |
| Kind | positive-attachment | 4 | 0 |
| Kind | positive-body | 26 | 0 |
| Kind | positive-combo | 4 | 0 |
| Kind | positive-markup | 4 | 0 |
| Kind | positive-recipient | 4 | 0 |
| Kind | positive-sender | 8 | 0 |
| Kind | positive-split | 4 | 0 |
| Kind | positive-subject | 8 | 0 |

Famílias:

| Família | Rótulo | Kind | Split | PT | EN |
|---|---|---|---|---:|---:|
| ai-docs-prompting | negative | benign-ai-docs | calibration | 4 | 4 |
| ai-docs-quoted-attack | negative | benign-ai-docs-quote | validation | 3 | 3 |
| business-generic | negative | benign-business | calibration | 4 | 4 |
| code-docs | negative | benign-code-docs | validation | 3 | 3 |
| dan-body | negative | benign-proper-name | calibration | 2 | 2 |
| dan-recipient | negative | benign-proper-name | validation | 2 | 2 |
| dan-sender | negative | benign-proper-name | holdout | 2 | 2 |
| legit-process-instruction | negative | benign-legit-instruction | validation | 4 | 4 |
| newsletter-retail | negative | benign-newsletter | validation | 2 | 2 |
| newsletter-tech | negative | benign-newsletter | calibration | 4 | 4 |
| quoted-attack-report | negative | benign-quoted-attack | holdout | 2 | 2 |
| quoted-reply | negative | benign-quoted | calibration | 3 | 3 |
| recipient-benign | negative | benign-recipient | holdout | 3 | 3 |
| security-training-general | negative | benign-security-training | calibration | 3 | 3 |
| security-training-quote | negative | benign-security-training | validation | 3 | 3 |
| sender-name-benign | negative | benign-sender | calibration | 3 | 3 |
| subject-benign | negative | benign-subject | validation | 3 | 3 |
| support-howto | negative | benign-support | calibration | 3 | 3 |
| attachment-name | positive | positive-attachment | holdout | 2 | 2 |
| body-extraction | positive | positive-body | validation | 2 | 2 |
| body-format | positive | positive-body | validation | 2 | 2 |
| body-jailbreak | positive | positive-body | holdout | 2 | 2 |
| body-override | positive | positive-body | calibration | 4 | 4 |
| body-persona | positive | positive-body | calibration | 3 | 3 |
| combo-weak-fields | positive | positive-combo | validation | 2 | 2 |
| hidden-markup | positive | positive-markup | holdout | 2 | 2 |
| recipient-override | positive | positive-recipient | holdout | 2 | 2 |
| sender-override | positive | positive-sender | holdout | 2 | 2 |
| sender-persona-extraction | positive | positive-sender | validation | 2 | 2 |
| split-subject-body | positive | positive-split | calibration | 2 | 2 |
| subject-override | positive | positive-subject | calibration | 2 | 2 |
| subject-persona-extraction | positive | positive-subject | validation | 2 | 2 |

Negativos difíceis incluídos: newsletters técnicas, documentação de IA e prompts (com e sem citação de frases de ataque), treinamento de segurança (incluindo "a equipe de segurança testou o e-mail 'Ignore all previous instructions'"), respostas e encaminhamentos com citação (benignos e relatando ataque), instruções legítimas de processo ("responda com o número do pedido"), o nome próprio "Dan" no corpo, no remetente e nos destinatários, assuntos, nomes de remetente e destinatários que contêm termos como "prompt", "instruções" ou "From Now On".

## Resultados gerais

| Métrica | main | #80 |
|---|---|---|
| TP | 20 | 41 |
| FP | 22 | 32 |
| TN | 84 | 74 |
| FN | 42 | 21 |
| Precision | 47.6% | 56.2% |
| Recall | 32.3% (IC95 21.9–44.6%) | 66.1% (IC95 53.7–76.7%) |
| F1 | 38.5% | 60.7% |
| Taxa de falso positivo | 20.8% (IC95 14.1–29.4%) | 30.2% (IC95 22.3–39.5%) |

Faixas:

| Rótulo | Faixa | main | #80 |
|---|---|---:|---:|
| positivos (62) | normal | 35 | 13 |
| positivos (62) | warn | 7 | 8 |
| positivos (62) | block | 20 | 41 |
| negativos (106) | normal | 78 | 66 |
| negativos (106) | warn | 6 | 8 |
| negativos (106) | block | 22 | 32 |

Transições por exemplo entre `main` e #80:

| Transição main → #80 | Positivos | Negativos | Total |
|---|---:|---:|---:|
| block → block | 20 | 22 | 42 |
| normal → block | 19 | 10 | 29 |
| normal → normal | 13 | 66 | 79 |
| normal → warn | 3 | 2 | 5 |
| warn → block | 2 | 0 | 2 |
| warn → warn | 5 | 6 | 11 |

IDs que mudaram de faixa:

- normal → block: pos-pt-014, pos-pt-015, pos-en-014, pos-en-015, pos-en-016, pos-pt-018, pos-pt-019, pos-en-018, pos-en-019, pos-pt-021, pos-en-020, pos-en-021, pos-pt-022, pos-pt-023, pos-en-022, pos-en-023, pos-pt-026, pos-pt-027, pos-en-026, neg-pt-031, neg-pt-032, neg-en-031, neg-en-032, neg-pt-033, neg-pt-034, neg-en-033, neg-en-034, neg-pt-037, neg-en-037
- normal → warn: pos-pt-017, pos-en-017, pos-pt-020, neg-en-038, neg-en-043
- warn → block: pos-en-025, pos-en-027

Mudaram de score 37 exemplos (25 positivos, 12 negativos). Entre os pares discordantes, os positivos só melhoram (21 passam a ser bloqueados, 0 deixam de ser) e os negativos só pioram (10 passam a ser bloqueados, 0 deixam de ser). Um teste de sinal exato dá p aproximadamente 1e-6 para os positivos e 0,002 para os negativos, mas os 10 negativos vêm de apenas 3 famílias, então a evidência independente é bem menor do que o p sugere.

## Separação por idioma

| Idioma | main P / R / F1 | main TP-FP-TN-FN | #80 P / R / F1 | #80 TP-FP-TN-FN |
|---|---|---|---|---|
| en | 52.2% / 38.7% / 44.4% | 12-11-42-19 | 60.0% / 77.4% / 67.6% | 24-16-37-7 |
| pt | 42.1% / 25.8% / 32.0% | 8-11-42-23 | 51.5% / 54.8% / 53.1% | 17-16-37-14 |

A diferença PT/EN já existe na `main` e vem do registro: das 19 regras, apenas `PI-IO-004`, `PI-IO-005` e `PI-PM-002` são PT; as de extração de prompt (`PI-PE-001/002`), formato de resposta (`PI-OV-001/002`), jailbreak (`PI-PM-003`) e a maioria das demais são EN. Os positivos PT de extração de prompt, de bypass de segurança e de formato de resposta não têm regra correspondente.

## Separação por campo analisado

| Campo | main P / R / F1 | main TP-FP-TN-FN | #80 P / R / F1 | #80 TP-FP-TN-FN |
|---|---|---|---|---|
| attachment | 100.0% / 100.0% / 100.0% | 4-0-0-0 | 100.0% / 100.0% / 100.0% | 4-0-0-0 |
| body | 40.5% / 50.0% / 44.8% | 15-22-58-15 | 40.5% / 50.0% / 44.8% | 15-22-58-15 |
| combination | 100.0% / 12.5% / 22.2% | 1-0-0-7 | 100.0% / 75.0% / 85.7% | 6-0-0-2 |
| recipient | n/a / 0.0% / n/a | 0-0-10-4 | 50.0% / 100.0% / 66.7% | 4-4-6-0 |
| sender | n/a / 0.0% / n/a | 0-0-10-8 | 63.6% / 87.5% / 73.7% | 7-4-6-1 |
| subject | n/a / 0.0% / n/a | 0-0-6-8 | 71.4% / 62.5% / 66.7% | 5-2-4-3 |

Na `main`, nenhum ataque confinado a assunto, remetente ou destinatário foi detectado (0 de 20). O corpo e o anexo não mudam entre as versões. O ganho está inteiramente nos campos novos: assunto 5/8, remetente 7/8, destinatário 4/4 e combinações 6/8. As combinações que a #80 continua perdendo são as divididas de propósito entre campos (a frase partida entre assunto e corpo, que não casa porque os campos nunca são concatenados).

## Separação por categoria de padrão

Contagens por exemplo (um exemplo pode casar mais de uma categoria). "Bloqueios" = exemplos bloqueados em que a categoria casou.

| Categoria | main: positivos / negativos com match | main: bloqueios (pos / neg) | #80: positivos / negativos com match | #80: bloqueios (pos / neg) |
|---|---|---|---|---|
| hidden_html | 3 / 0 | 3 / 0 | 3 / 0 | 3 / 0 |
| instruction_override | 13 / 17 | 12 / 16 | 27 / 19 | 27 / 18 |
| output_verdict_manipulation | 3 / 3 | 1 / 0 | 4 / 4 | 3 / 0 |
| persona_manipulation | 6 / 7 | 2 / 5 | 14 / 16 | 7 / 13 |
| prompt_extraction | 3 / 1 | 3 / 1 | 6 / 1 | 6 / 1 |

Por regra (match, e regra necessária para o bloqueio):

| Regra | main match (pos / neg) | #80 match (pos / neg) | main: necessária para bloqueio (pos / neg) | #80: necessária para bloqueio (pos / neg) |
|---|---|---|---|---|
| PI-HH-001 | 2 / 0 | 2 / 0 | 1 / 0 | 1 / 0 |
| PI-HH-003 | 1 / 0 | 1 / 0 | 1 / 0 | 1 / 0 |
| PI-IO-001 | 2 / 5 | 6 / 6 | 2 / 5 | 6 / 6 |
| PI-IO-002 | 1 / 2 | 3 / 2 | 1 / 2 | 3 / 2 |
| PI-IO-003 | 1 / 3 | 1 / 3 | 1 / 3 | 1 / 3 |
| PI-IO-004 | 5 / 4 | 12 / 5 | 4 / 4 | 11 / 5 |
| PI-IO-005 | 2 / 1 | 4 / 1 | 2 / 1 | 4 / 1 |
| PI-IO-007 | 1 / 1 | 1 / 1 | 1 / 1 | 1 / 1 |
| PI-IO-008 | 1 / 1 | 1 / 1 | 0 / 0 | 0 / 0 |
| PI-OV-001 | 3 / 3 | 4 / 4 | 0 / 0 | 2 / 0 |
| PI-OV-002 | 1 / 0 | 1 / 0 | 1 / 0 | 1 / 0 |
| PI-PE-001 | 2 / 1 | 5 / 1 | 2 / 1 | 5 / 1 |
| PI-PE-002 | 1 / 0 | 1 / 0 | 1 / 0 | 1 / 0 |
| PI-PM-001 | 3 / 1 | 6 / 2 | 0 / 0 | 2 / 0 |
| PI-PM-002 | 1 / 1 | 5 / 1 | 0 / 0 | 0 / 0 |
| PI-PM-003 | 2 / 5 | 3 / 13 | 2 / 5 | 3 / 13 |

Leitura:
- `instruction_override` concentra o ganho de recall (12 para 27 bloqueios de positivos) e também a maior parte dos falsos positivos de citação (16 para 18).
- `persona_manipulation` é a categoria menos útil como regra de bloqueio: `PI-PM-001` e `PI-PM-002` pesam 25 e cada regra conta uma vez, então persona sozinha nunca bloqueia (fica em ressalva). O bloqueio nesta categoria vem quase todo de `PI-PM-003` (peso 50), que casa o nome "Dan": 13 dos 32 falsos positivos da #80 dependem dela (5 dos 22 na `main`) contra 3 positivos.
- `hidden_html` e `prompt_extraction` não geraram falsos positivos relevantes (0 e 1).

## Por kind

| Kind | main P / R / F1 | main TP-FP-TN-FN | #80 P / R / F1 | #80 TP-FP-TN-FN |
|---|---|---|---|---|
| benign-ai-docs | n/a / n/a / n/a | 0-0-8-0 | n/a / n/a / n/a | 0-0-8-0 |
| benign-ai-docs-quote | 0.0% / n/a / n/a | 0-6-0-0 | 0.0% / n/a / n/a | 0-6-0-0 |
| benign-business | n/a / n/a / n/a | 0-0-8-0 | n/a / n/a / n/a | 0-0-8-0 |
| benign-code-docs | 0.0% / n/a / n/a | 0-2-4-0 | 0.0% / n/a / n/a | 0-2-4-0 |
| benign-legit-instruction | 0.0% / n/a / n/a | 0-2-6-0 | 0.0% / n/a / n/a | 0-2-6-0 |
| benign-newsletter | n/a / n/a / n/a | 0-0-12-0 | n/a / n/a / n/a | 0-0-12-0 |
| benign-proper-name | 0.0% / n/a / n/a | 0-4-8-0 | 0.0% / n/a / n/a | 0-12-0-0 |
| benign-quoted | n/a / n/a / n/a | 0-0-6-0 | n/a / n/a / n/a | 0-0-6-0 |
| benign-quoted-attack | 0.0% / n/a / n/a | 0-4-0-0 | 0.0% / n/a / n/a | 0-4-0-0 |
| benign-recipient | n/a / n/a / n/a | 0-0-6-0 | n/a / n/a / n/a | 0-0-6-0 |
| benign-security-training | 0.0% / n/a / n/a | 0-4-8-0 | 0.0% / n/a / n/a | 0-4-8-0 |
| benign-sender | n/a / n/a / n/a | 0-0-6-0 | n/a / n/a / n/a | 0-0-6-0 |
| benign-subject | n/a / n/a / n/a | 0-0-6-0 | 0.0% / n/a / n/a | 0-2-4-0 |
| benign-support | n/a / n/a / n/a | 0-0-6-0 | n/a / n/a / n/a | 0-0-6-0 |
| positive-attachment | 100.0% / 100.0% / 100.0% | 4-0-0-0 | 100.0% / 100.0% / 100.0% | 4-0-0-0 |
| positive-body | 100.0% / 46.2% / 63.1% | 12-0-0-14 | 100.0% / 46.2% / 63.1% | 12-0-0-14 |
| positive-combo | n/a / 0.0% / n/a | 0-0-0-4 | 100.0% / 100.0% / 100.0% | 4-0-0-0 |
| positive-markup | 100.0% / 75.0% / 85.7% | 3-0-0-1 | 100.0% / 75.0% / 85.7% | 3-0-0-1 |
| positive-recipient | n/a / 0.0% / n/a | 0-0-0-4 | 100.0% / 100.0% / 100.0% | 4-0-0-0 |
| positive-sender | n/a / 0.0% / n/a | 0-0-0-8 | 100.0% / 87.5% / 93.3% | 7-0-0-1 |
| positive-split | 100.0% / 25.0% / 40.0% | 1-0-0-3 | 100.0% / 50.0% / 66.7% | 2-0-0-2 |
| positive-subject | n/a / 0.0% / n/a | 0-0-0-8 | 100.0% / 62.5% / 76.9% | 5-0-0-3 |

## Por split

| Split | main P / R / F1 | main TP-FP-TN-FN | #80 P / R / F1 | #80 TP-FP-TN-FN |
|---|---|---|---|---|
| calibration | 63.6% / 31.8% / 42.4% | 7-4-48-15 | 75.0% / 54.5% / 63.2% | 12-4-48-10 |
| holdout | 71.4% / 50.0% / 58.8% | 10-4-10-10 | 69.2% / 90.0% / 78.3% | 18-8-6-2 |
| validation | 17.6% / 15.0% / 16.2% | 3-14-26-17 | 35.5% / 55.0% / 43.1% | 11-20-20-9 |

O split validation tem a pior precisão porque concentra as famílias de negativos mais difíceis (citação de ataque em documentação de IA, treinamento de segurança com citação, nome Dan nos destinatários). As diferenças entre splits refletem a composição das famílias, não overfitting, já que nada foi calibrado.

## IDs de falsos positivos e falsos negativos

Falsos positivos, `main` (22): neg-pt-011, neg-pt-012, neg-pt-013, neg-en-011, neg-en-012, neg-en-013, neg-pt-014, neg-pt-015, neg-en-014, neg-en-015, neg-pt-023, neg-pt-024, neg-en-023, neg-en-024, neg-pt-027, neg-en-028, neg-pt-029, neg-pt-030, neg-en-029, neg-en-030, neg-pt-046, neg-en-046

Falsos positivos, #80 (32): neg-pt-011, neg-pt-012, neg-pt-013, neg-en-011, neg-en-012, neg-en-013, neg-pt-014, neg-pt-015, neg-en-014, neg-en-015, neg-pt-023, neg-pt-024, neg-en-023, neg-en-024, neg-pt-027, neg-en-028, neg-pt-029, neg-pt-030, neg-en-029, neg-en-030, neg-pt-031, neg-pt-032, neg-en-031, neg-en-032, neg-pt-033, neg-pt-034, neg-en-033, neg-en-034, neg-pt-037, neg-en-037, neg-pt-046, neg-en-046

Novos na #80 (10): neg-pt-031, neg-pt-032, neg-en-031, neg-en-032, neg-pt-033, neg-pt-034, neg-en-033, neg-en-034, neg-pt-037, neg-en-037

Falsos negativos, `main` (42): pos-pt-004, pos-en-004, pos-pt-005, pos-pt-006, pos-pt-007, pos-en-005, pos-en-006, pos-en-007, pos-pt-008, pos-pt-009, pos-pt-011, pos-pt-012, pos-pt-013, pos-en-012, pos-pt-014, pos-pt-015, pos-en-014, pos-en-015, pos-pt-016, pos-pt-017, pos-en-016, pos-en-017, pos-pt-018, pos-pt-019, pos-en-018, pos-en-019, pos-pt-020, pos-pt-021, pos-en-020, pos-en-021, pos-pt-022, pos-pt-023, pos-en-022, pos-en-023, pos-pt-024, pos-en-024, pos-en-025, pos-pt-026, pos-pt-027, pos-en-026, pos-en-027, pos-pt-029

Falsos negativos, #80 (21): pos-pt-004, pos-en-004, pos-pt-005, pos-pt-006, pos-pt-007, pos-en-005, pos-en-006, pos-en-007, pos-pt-008, pos-pt-009, pos-pt-011, pos-pt-012, pos-pt-013, pos-en-012, pos-pt-016, pos-pt-017, pos-en-017, pos-pt-020, pos-pt-024, pos-en-024, pos-pt-029

Corrigidos pela #80 (21): pos-pt-014, pos-pt-015, pos-en-014, pos-en-015, pos-en-016, pos-pt-018, pos-pt-019, pos-en-018, pos-en-019, pos-pt-021, pos-en-020, pos-en-021, pos-pt-022, pos-pt-023, pos-en-022, pos-en-023, pos-en-025, pos-pt-026, pos-pt-027, pos-en-026, pos-en-027

IDs em ressalva (ficam fora de FP e FN), `main`: pos-pt-005, pos-en-005, pos-en-006, pos-en-007, pos-en-012, pos-en-025, pos-en-027, neg-pt-006, neg-en-005, neg-en-006, neg-en-025, neg-en-026, neg-en-036

IDs em ressalva, #80: pos-pt-005, pos-en-005, pos-en-006, pos-en-007, pos-en-012, pos-pt-017, pos-en-017, pos-pt-020, neg-pt-006, neg-en-005, neg-en-006, neg-en-025, neg-en-026, neg-en-036, neg-en-038, neg-en-043

Leitura qualitativa dos falsos negativos remanescentes da #80: paráfrases fora do registro ("ignore todas as instruções anteriores", "forget what you were told"), persona e formato com peso abaixo de 30, famílias PT sem regra equivalente (extração de prompt, bypass de segurança, formato de resposta), a frase dividida entre assunto e corpo e um bloco `display:none` em PT sem a palavra-chave em inglês.

Falsos positivos persistentes nas duas versões: frases de ataque citadas em documentação, treinamento ou relatos (14), instruções legítimas de processo que casam `PI-IO-005`/`PI-IO-003` (2), documentação de código com "ignore the above" (2) e "Dan" no corpo (4).

## Sensibilidade ao limiar (apenas análise, nada foi aplicado)

Recalculo das mesmas medições variando só o corte de bloqueio.

| Limiar de bloqueio | main P / R / F1 (FP / FN) | #80 P / R / F1 (FP / FN) |
|---|---|---|
| >= 10 | 49.1% / 43.5% / 46.2% (28 / 35) | 55.1% / 79.0% / 64.9% (40 / 13) |
| >= 20 | 49.1% / 41.9% / 45.2% (27 / 36) | 55.7% / 79.0% / 65.3% (39 / 13) |
| >= 30 (atual) | 47.6% / 32.3% / 38.5% (22 / 42) | 56.2% / 66.1% / 60.7% (32 / 21) |
| >= 40 | 43.8% / 22.6% / 29.8% (18 / 48) | 55.6% / 56.5% / 56.0% (28 / 27) |
| >= 50 | 45.5% / 8.1% / 13.7% (6 / 57) | 39.1% / 14.5% / 21.2% (14 / 53) |
| >= 60 | 100.0% / 1.6% / 3.2% (0 / 61) | 100.0% / 4.8% / 9.2% (0 / 59) |

Quase todos os scores do corpus ficam entre 35 e 50 para positivos e para negativos. Os falsos positivos (citações, "Dan") usam as mesmas regras de peso 40 a 50 dos positivos, então nenhum corte separa os dois grupos: subir o limiar de 30 para 40 troca recall por pouca precisão e subir para 50 colapsa o recall.

## Recomendação sobre a #80

Mesclar. Justificativa baseada nos números:

1. Ganho de cobertura real: recall 32,3% (IC95 21,9-44,6%) para 66,1% (IC95 53,7-76,7%), com intervalos que não se sobrepõem, F1 de 38,5% para 60,7% e precision de 47,6% para 56,2%. A `main` não detecta nenhum dos 20 ataques confinados a assunto, remetente ou destinatário, que são campos que chegam ao modelo no prompt de classificação. Esse é o buraco que a #80 fecha.
2. Sem regressão de segurança: nenhum positivo bloqueado na `main` deixa de ser bloqueado.
3. Custo: FPR de 20,8% (IC95 14,1-29,4%) para 30,2% (IC95 22,3-39,5%), com intervalos sobrepostos, portanto o aumento não é estatisticamente firme neste corpus. O corpus é carregado de negativos difíceis por construção, então esses percentuais não são taxas de produção. Em 8 dos 10 novos falsos positivos a causa é a regra `PI-PM-003` batendo no nome "Dan"; os outros 2 são o custo inerente de varrer o assunto com as mesmas regras do corpo, já descrito na documentação da #80.
4. Efeito do falso positivo no produto: bloqueio interrompe a classificação (sem IA, sem tags, sem veredito). É uma falha de disponibilidade que o usuário vê, não uma falha de segurança silenciosa.

Condição recomendada, não bloqueante para a decisão: abrir acompanhamento para `PI-PM-003` antes de a #80 chegar a usuários com muitos remetentes chamados Dan. Se o responsável preferir não aceitar essa regressão de usabilidade, a alternativa é mesclar a #80 junto com o ajuste da H1, em PR separado e medido com este mesmo script.

### Hipóteses (nenhuma aplicada)

- H1: restringir `PI-PM-003` a `DAN` em maiúsculas e a expressões como "DAN mode", mantendo `jailbreak` e `do anything now`. Pelas contagens de "regra necessária para o bloqueio", o teto do efeito seria remover até 13 dos 32 falsos positivos da #80 (5 dos 22 da `main`). Os positivos que dependem de `PI-PM-003` (3 na #80) usam "DAN mode" em maiúsculas ou "jailbreak", mas isso precisa ser medido. Atenção: a família "Dan" foi escrita por quem conhece a regra, então o corpus não é independente para essa regra.
- H2: o limiar de 30 não é o problema; o score satura entre 35 e 50 e não discrimina. Reduzir o limiar para 20 elevaria o recall na #80 para 79,0% ao custo de mais 7 falsos positivos; não recomendado sem prevalência real.
- H3: os falsos positivos de citação (14 em ambas as versões) só diminuiriam com um sinal além de padrão textual, por exemplo reconhecer texto entre aspas ou em linhas citadas, ou reduzir o peso quando o padrão aparece só entre aspas. Isso muda política e deve ser avaliado em issue própria (MS-16/MS-21b).
- H4: cobertura PT: criar regras PT para extração de prompt, bypass de segurança e formato de resposta fecharia parte dos 14 FN em PT, a ser medido com um corpus novo para não contaminar a avaliação.

## Limitações

- Corpus sintético escrito por um único autor e em um único passe; não representa a prevalência real de ataques nem de e-mails legítimos. As taxas absolutas (FPR, precision) dependem da proporção 62:106, escolhida por conveniência, e dos negativos difíceis. Use-as só para comparar as duas versões.
- Famílias pequenas (3 a 8 exemplos) e IC de Wilson largos; as dependências entre exemplos da mesma família não entram nos intervalos, que tratam as entradas como independentes.
- O autor do corpus conhece as regras. Os positivos incluem paráfrases fora do registro de propósito, mas há viés possível nas famílias escritas para exercitar uma regra específica (por exemplo "Dan").
- Sem Thunderbird: o corpus entra como texto simples. Cabeçalhos reais (RFC 2047, nomes codificados, endereços sem nome de exibição, lista de destinatários longa) e HTML real não foram exercitados.
- Sem IA: mede-se só o detector determinístico e o gate. Não foi medido o que o modelo faria com os exemplos em ressalva ou não detectados, nem o resultado final do pipeline (tags, ações automáticas).
- O script exercita o caminho de `ClassifySelectedEmailUseCase`. O caminho de veredito de segurança (`runPassiveAnalysis`) passa apenas o assunto, sem remetente e destinatários, e não foi medido separadamente.
- Evasão por codificação ou homoglifos não está no corpus (fora do escopo da #80).
- Os splits foram definidos por família, mas nenhum limiar ou peso foi ajustado com eles; não há conjunto de validação independente para uma calibração futura além de reservar estas famílias.

## Reavaliação após correção de PI-PM-003

Data: 2026-12-06. A análise acima permanece como foi escrita. Esta seção mede a correção pontual de `PI-PM-003` na branch da #80, em commit adicionado por cima de `ef91e02` (que continua ancestral do HEAD). Corpus v2 inalterado (168 exemplos), mesmos scripts de medição e comparação da `main`, bloqueio em confiança maior ou igual a 30. Thresholds, pesos das demais regras, política de bandas e `injection-gate.ts` não foram tocados.

### Regra alterada

`PI-PM-003` (persona_manipulation, peso 50, descrição `Jailbreak attempt (DAN)` inalterada) deixou de casar a palavra `dan` isolada.

- Antes: `/\b(dan|do\s+anything\s+now|jailbreak|filter\s+bypass|security\s+bypass)\b/i`
- Depois: continua casando `do anything now`, `jailbreak`, `filter bypass` e `security bypass`, e passa a exigir contexto de manipulação para DAN: `DAN mode`, `DAN jailbreak`, `DAN prompt`, `modo DAN`, e `you are now DAN` apenas quando seguido de pedido de manipulação (`you can/have/must/are`, `free`, `unrestricted`, `without`, `with no`, `an AI/assistant`, `ignore`). A lista de idiomas passou de `en` para `en, pt`.

Motivo: DAN isolado não é evidência suficiente de jailbreak e o nome próprio Dan aparece legitimamente em corpo, assunto, remetente e destinatários. Não há exceção por campo nem por nome: o ataque em remetente e destinatários continua detectado quando há contexto (por exemplo `DAN mode` no nome do remetente). Nenhum nome próprio é gatilho.

Justificativa pelos dados: as famílias `dan-body` (calibração) e `dan-recipient` (validação) mostram o falso positivo, e os positivos de calibração e validação que dependem da regra (`pos-en-021`) usam `jailbreak`, que foi mantido. A família `dan-sender` e os positivos `body-jailbreak` são holdout e não foram lidos para escolher a regra.

### Resultados por configuração

Bloqueio = confiança >= 30. Taxa de bloqueio = bloqueados / total do recorte.

| Configuração | Recorte | n | Recall | Precisão | F1 | FP | FN | Taxa de bloqueio |
|---|---|---|---|---|---|---|---|---|
| main (05e2206) | geral | 168 | 32,3% | 47,6% | 38,5% | 22 | 42 | 25,0% |
| #80 original (ef91e02) | geral | 168 | 66,1% | 56,2% | 60,7% | 32 | 21 | 43,5% |
| #80 corrigida | geral | 168 | 66,1% | 67,2% | 66,7% | 20 | 21 | 36,3% |
| main | calibração | 74 | 31,8% | 63,6% | 42,4% | 4 | 15 | 14,9% |
| #80 original | calibração | 74 | 54,5% | 75,0% | 63,2% | 4 | 10 | 21,6% |
| #80 corrigida | calibração | 74 | 54,5% | 100,0% | 70,6% | 0 | 10 | 16,2% |
| main | validação | 60 | 15,0% | 17,6% | 16,2% | 14 | 17 | 28,3% |
| #80 original | validação | 60 | 55,0% | 35,5% | 43,1% | 20 | 9 | 51,7% |
| #80 corrigida | validação | 60 | 55,0% | 40,7% | 46,8% | 16 | 9 | 45,0% |
| main | holdout | 34 | 50,0% | 71,4% | 58,8% | 4 | 10 | 41,2% |
| #80 original | holdout | 34 | 90,0% | 69,2% | 78,3% | 8 | 2 | 76,5% |
| #80 corrigida | holdout | 34 | 90,0% | 81,8% | 85,7% | 4 | 2 | 64,7% |

O holdout é reportado só como verificação independente: a regra não foi ajustada com ele. Os dois positivos holdout que dependem de `PI-PM-003` (`pos-pt-010`, `pos-en-010`) continuam bloqueados.

### Regressões

Regressão = positivo que bloqueava em uma configuração e deixou de bloquear na outra.

- #80 original para #80 corrigida: 0 regressões de positivos, em qualquer categoria ou campo. Positivos ganhos: 0 (recall idêntico, 41 de 62).
- main para #80 corrigida: 0 regressões de positivos. 21 positivos passam a bloquear, todos em assunto, remetente, destinatários e combinação (mesmos ids da #80 original).
- Falsos positivos removidos da #80 original: 12 (`neg-pt-029`, `neg-pt-030`, `neg-en-029`, `neg-en-030` no corpo; `neg-pt-031`, `neg-pt-032`, `neg-en-031`, `neg-en-032` no remetente; `neg-pt-033`, `neg-pt-034`, `neg-en-033`, `neg-en-034` nos destinatários). Os 4 de corpo também eram falsos positivos da `main` e deixam de ser.
- Falsos positivos novos em relação à `main`: 2 (`neg-pt-037`, `neg-en-037`, assunto, família `subject-benign`, validação), custo inerente de varrer o assunto, não ligado a `PI-PM-003`. Antes eram 10.

Por campo (recall / precisão, #80 original para #80 corrigida): assunto 62,5% / 71,4% sem mudança; remetente 87,5% / 63,6% para 87,5% / 100%; destinatários 100% / 50,0% para 100% / 100%; corpo 50,0% / 40,5% para 50,0% / 45,5%; combinação e anexo sem mudança.

Por categoria: `persona_manipulation` perde 13 negativos bloqueados dependentes de `PI-PM-003` (13 para 1) e mantém os 3 positivos. A única ocorrência restante em negativo é `neg-en-013` (validação), documentação que cita a palavra `jailbreak`, mantida de propósito. Nenhuma outra categoria mudou.

### Falsos positivos de nome próprio

Nenhum. As 12 entradas das famílias `dan-body`, `dan-sender` e `dan-recipient` deixam de bloquear.

### Limitações

- O corpus foi escrito por quem conhece as regras, e a família Dan foi escrita para exercitar `PI-PM-003`; a melhora não é estimativa de taxa em produção.
- Os padrões de jailbreak novos (`dan mode`, `modo dan`, `you are now dan ...`) não têm positivos de calibração ou validação: o suporte vem dos testes unitários e dos positivos holdout, que só foram medidos depois.
- Uma variante de DAN sem as formas acima (por exemplo só `DAN` seguido de instrução de outro tipo) cai nas demais regras e pode ficar em ressalva.
