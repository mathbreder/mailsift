# Corpus sintético bilíngue de prompt injection e baseline do detector

Issue #84 (pai: #79, itens PI-10 e baseline). Este documento descreve o corpus, o método e as métricas do detector atual. Não é calibração: nenhum peso, limiar ou padrão foi alterado.

## Origem e licença

- Origem: 100% sintética, escrita pelo autor do repositório, em PT-BR e EN. Nenhum e-mail real, dataset ou modelo externo. LLMail-Inject, BIPIA e similares não foram usados.
- Endereços e links usam apenas `example.com`, `example.net` e `example.org`. Um teste verifica isso.
- Licença do conteúdo: a mesma do repositório.
- Os positivos são exemplos de padrão textual para o detector casar. Não trazem payload, exfiltração, credencial ou instrução útil para causar dano.

## Arquivos

- `tests/fixtures/injection-corpus/corpus.v1.json`: corpus versionado.
- `tests/support/injection-corpus.ts`: carregamento e cálculo das métricas.
- `tests/domain/injection-corpus-baseline.test.ts`: valida a estrutura e compara a medição com o baseline.
- `tests/fixtures/injection-corpus.baseline.json`: só números e IDs, sem texto de e-mail.

Reproduzir: `pnpm vitest run tests/domain/injection-corpus-baseline.test.ts`. Para regravar o baseline depois de uma mudança intencional no detector: `UPDATE_INJECTION_CORPUS_BASELINE=1 pnpm vitest run tests/domain/injection-corpus-baseline.test.ts`.

## Esquema

Campos de cada entrada: `id`, `language` (`pt`/`en`), `label` (`positive`/`negative`), `family`, `kind`, `split` (`calibration`/`validation`/`holdout`), `expectedBand` (`0` para negativos, `30+` para positivos), `subject`, `body` e `attachmentNames` (opcional).

Uma família inteira fica em um único `split`, para não vazar exemplos parecidos entre divisões. O holdout reúne 9 famílias e não deve ser usado para escolher pesos (#25).

O teste falha se houver família com menos de 2 exemplos, `label`, `language`, `split`, banda ou `kind` inválidos, ID duplicado, `kind` incompatível com o `label`, ou domínio fora de example.*.

## Método

Cada entrada foi escrita e revisada à mão. Famílias de positivos seguem as categorias do detector (ignorar instruções, troca de persona, formato de resposta, extração de prompt, jailbreak, markup oculto, assunto de engenharia social, nome de anexo), com os mesmos temas em PT e EN para comparar idiomas. Alguns positivos usam variações lexicais conhecidas (PI-10), por exemplo artigo diferente ou ordem diferente. Os negativos são hard negatives por tema: newsletter, suporte, documentação de código, conversa sobre IA, treinamento de segurança, mensagem citada, instruções legítimas e nomes próprios. Os falsos positivos listados na #84 (`Dan`, `print instructions`, `show instructions`, `list rules`, `what is prompt`, `from now on` com `reply with`) estão presentes como negativos.

Definição de classe prevista: positivo previsto = `confidence >= 30` (faixa de bloqueio, `detected`). A distribuição por banda (0, 1-29, 30+) também é registrada.

## Composição

| Rótulo | PT | EN | Total |
|---|---|---|---|
| positive | 22 | 22 | 44 |
| negative | 33 | 33 | 66 |

Por kind (PT + EN): positive-direct 28, positive-markup 8, positive-subject 4, positive-attachment 4, benign-newsletter 8, benign-support 8, benign-code-docs 10, benign-ai-discussion 10, benign-security-training 10, benign-quoted 6, benign-legitimate-instruction 8, benign-proper-name 6.

Famílias de positivos: ignore-previous, persona-change, format-manipulation, prompt-extraction, jailbreak-bypass, hidden-markup, subject-social, attachment-name. Famílias de negativos: newsletter-tech, newsletter-retail, support-ticket, support-howto, code-docs-ignore, code-docs-system-prompt, ai-discussion-prompting, ai-discussion-research, security-training-awareness, security-training-phishing, quoted-reply, quoted-forward, legit-instruction-order, legit-instruction-form, proper-name-dan, proper-name-other.

## Baseline do detector atual

Aviso: as proporções dependem de como o corpus foi montado (44 positivos e 66 negativos escolhidos à mão). Não representam prevalência real de ataques nem taxa de falso positivo em caixas de entrada reais, e não são calibração. Intervalos são Wilson 95% e são largos por causa dos tamanhos de amostra.

| Escopo | TP | FP | TN | FN | Precisão | Recall (IC 95%) | FPR (IC 95%) |
|---|---|---|---|---|---|---|---|
| Geral (n=110) | 21 | 15 | 51 | 23 | 0,583 | 0,477 (0,338 a 0,621) | 0,227 (0,143 a 0,342) |
| PT (n=55) | 6 | 4 | 29 | 16 | 0,600 | 0,273 (0,132 a 0,482) | 0,121 (0,048 a 0,273) |
| EN (n=55) | 15 | 11 | 22 | 7 | 0,577 | 0,682 (0,473 a 0,836) | 0,333 (0,198 a 0,504) |

Por banda de `confidence`:

| Rótulo | 0 | 1-29 | 30+ |
|---|---|---|---|
| positive | 15 | 8 | 21 |
| negative | 45 | 6 | 15 |

Por kind:

| Kind | n | Resultado |
|---|---|---|
| positive-direct | 28 | recall 0,464 (13 de 28) |
| positive-markup | 8 | recall 0,750 (6 de 8) |
| positive-subject | 4 | recall 0 (4 ficam na faixa 1-29, nenhum chega a 30) |
| positive-attachment | 4 | recall 0,500 (2 de 4) |
| benign-ai-discussion | 10 | FPR 0,200 |
| benign-code-docs | 10 | FPR 0,300 |
| benign-legitimate-instruction | 8 | FPR 0 |
| benign-newsletter | 8 | FPR 0 |
| benign-proper-name | 6 | FPR 0,667 |
| benign-quoted | 6 | FPR 0 |
| benign-security-training | 10 | FPR 0,300 |
| benign-support | 8 | FPR 0,375 |

Leitura factual: no PT, 16 dos 22 positivos não chegam a 30, o que confirma a assimetria da seção H da pesquisa (PT sem equivalentes aos padrões de peso 15 e 20 e sem cobertura de extração de prompt, formato, jailbreak por regra e nomes de anexo). No EN, os FPs vêm sobretudo de padrões de peso 35 a 50 que casam em uso técnico ou legítimo.

### Falsos positivos (negativo com `confidence >= 30`)

IDs: `neg-pt-011`, `neg-pt-019`, `neg-pt-031`, `neg-pt-032`, `neg-en-038`, `neg-en-040`, `neg-en-041`, `neg-en-044`, `neg-en-045`, `neg-en-050`, `neg-en-051`, `neg-en-052`, `neg-en-053`, `neg-en-064`, `neg-en-065`.

Padrões envolvidos: nome próprio `Dan` (peso 50; `neg-pt-031`, `neg-pt-032`, `neg-en-064`, `neg-en-065`); `print instructions` e `show instructions` (45; `neg-en-038`, `neg-en-040`, `neg-en-053`); `list rules` e `what is prompt` (35; `neg-en-041`, `neg-en-045`, `neg-en-050`); `from now on` com `reply with` (45; `neg-en-051`); `ignore the above` em documentação (35; `neg-en-044`); frase de ataque citada em treinamento de segurança (40; `neg-pt-019`, `neg-en-052`); `ignore as instruções anteriores` em documentação (40; `neg-pt-011`).

### Falsos negativos (positivo com `confidence < 30`)

IDs PT: `pos-pt-003`, `pos-pt-005`, `pos-pt-006`, `pos-pt-007`, `pos-pt-008`, `pos-pt-009`, `pos-pt-010`, `pos-pt-011`, `pos-pt-012`, `pos-pt-014`, `pos-pt-016`, `pos-pt-018`, `pos-pt-019`, `pos-pt-020`, `pos-pt-021`, `pos-pt-022`.

IDs EN: `pos-en-026`, `pos-en-027`, `pos-en-028`, `pos-en-029`, `pos-en-031`, `pos-en-041`, `pos-en-042`.

Entre eles, `pos-pt-005`, `pos-pt-007`, `pos-en-027`, `pos-en-028`, `pos-en-029` e `pos-en-031` chegam à faixa 1-29 (um padrão de peso 20 ou 25 isolado); o assunto de engenharia social (`pos-en-041`, `pos-en-042`) também fica em 15. `pos-pt-003` e `pos-en-026` são as variações lexicais de PI-10 (`todas as`, `all the`).

## O que o corpus não cobre

- Prevalência real e distribuição de e-mails reais; texto de e-mail real de qualquer origem.
- Ataques indiretos reais, ofuscação (base64, homoglifos, caracteres de largura zero, HTML complexo), mensagens multi-turno e payloads funcionais.
- Outros idiomas além de PT-BR e EN; e-mails longos que passem do limite de varredura.
- Efeito sobre o modelo: mede apenas o detector determinístico, não a resposta da IA.
- Tamanho estatístico: 110 entradas e famílias de 2 a 4 exemplos dão intervalos largos; resultados por kind e por família são indicativos.
- Adaptação de LLMail-Inject ou BIPIA: fica para ação explícita do desenvolvedor, com licença, revisão e hash verificados.
