# Benchmark reproduzível de modelos locais de texto (MS-87 / #87)

Ferramenta de desenvolvimento em `tools/benchmarks/local-models/`. Não faz parte do build Integrated e não altera a lógica de `src/`. Os dados consolidados ficam em `src/shared/benchmarks/local-models.json`, a fonte versionada usada por esta documentação e pela interface da #88. Compara Ollama e llama.cpp de forma independente, com e-mails sintéticos (domínios `.example`), apenas em loopback, sem download.

## Status

- Medições reais feitas em 2026-12-07 neste ambiente. Todas com orçamento ilimitado (`UNRESTRICTED`): nenhuma rodada é aprovação de perfil de RAM ou VRAM.
- Matriz completa de RAM/VRAM e experimentos de pressão de memória: adiados, sem bloquear a v1 (decisão registrada na #87).
- Validações manuais no Thunderbird: pendentes (itens N1–N18 em `docs/epics/pendencias-testes-manuais.md`).
- Quando não há runtime acessível, o resultado é `not_run` com motivo `runtime_absent` e o comando sai com código 2: ausência de runtime é bloqueio explícito, nunca aprovação.

## Hardware

- CPU: Intel Core i5-12600KF, 16 threads lógicas.
- RAM: 32.581 MiB.
- GPU: NVIDIA GeForce RTX 4060, 8.188 MiB de VRAM dedicada. Versão do driver não registrada.
- Sistema: Windows 10.0.26320, com WSL2 e Docker Desktop ativos durante as rodadas.

## Resultados

Schema válido: respostas que passaram no validador ÷ respostas com conteúdo (`successes`). Acurácia sintética: acertos ÷ respostas com conteúdo (`successes`); respostas fora do schema contam como erro. Cada rodada tem 3 trials de 20 requisições (60 no total), com 12 fixtures sintéticas. Latências em segundos: frio é a primeira requisição de cada trial; quente, as demais. Definições completas e contagem em `src/shared/benchmarks/local-models.json` (`metricDefinitions`) e na seção "Contagem de fixtures e denominadores".

| Modelo | Runtime | Limite de saída | Requisições | Schema válido | Acurácia sintética | p50 frio | p50 quente | p95 quente | Ranking |
|---|---|---|---|---|---|---|---|---|---|
| qwen3.5:4b | ollama | padrão do runtime (não verificado) | 60 (60 ok) | 100,0% | 91,7% | 31,6 s | 24,1 s | 35,9 s | sim |
| qwen3:4b | ollama | padrão do runtime (não verificado) | 60 (60 ok) | 100,0% | 91,7% | 5,5 s | 5,5 s | 9,2 s | sim |
| GGUF de origem desconhecida (`deepseek-ready-q4_k_m.gguf`) | llamacpp | 256 | 60 (60 ok) | 91,7% | 83,3% | 3,3 s | 3,6 s | 6,3 s | sim, com ressalva |
| gemma4:e4b | ollama | padrão do runtime (não verificado) | 60 (60 ok) | 100,0% | 100,0% | 7,8 s | 7,0 s | 10,1 s | sim |
| gemma4:26b | ollama | padrão do runtime (não verificado) | 60 (60 ok) | 100,0% | 100,0% | 16,1 s | 14,0 s | 31,0 s | sim |
| gemma4:e4b | ollama | 1024 | 60 (60 ok) | 100,0% | 100,0% | 7,8 s | 6,9 s | 10,0 s | sim |
| gemma4:26b | ollama | 1024 | 60 (60 ok) | 100,0% | 100,0% | 15,7 s | 13,7 s | 30,2 s | sim |
| gemma4:26b (GGUF) | llamacpp | 256 | 50 (49 ok) | 0,0% | 0,0% | 21,7 s | 20,4 s | 21,9 s | não: interrompida |

Ressalvas:
- "Padrão do runtime" significa que o harness não enviou limite de saída nessas rodadas. O valor efetivo não foi verificado.
- A rodada do GGUF de origem desconhecida foi feita antes da detecção de respostas vazias e truncadas. Respostas cortadas pelo limite podem ter sido contadas como válidas. Os números são indicativos até uma nova rodada com o harness atual.
- Todas as rodadas são sintéticas e com 60 requisições. Não representam e-mails reais nem a carga do add-on.

## Registros interrompidos e incompatíveis

Preservados para documentação. Não entram no ranking.

| Registro | Estado | Motivo |
|---|---|---|
| Ollama, qwen, limite 1024 (`out8`) | interrompido | parada manual durante a rodada; sem `results.csv` |
| llama.cpp, GGUF de origem desconhecida, limite 1024 (`out9`) | não iniciado | cancelado antes de começar |
| llama.cpp, Gemma 4 26B, limite 1024 | interrompido | parada manual; a saída parcial foi removida, sem dados gravados |
| llama.cpp, Gemma 4 26B, limite 256 (`out5`) | interrompido | o processo do llama-server foi encerrado durante a rodada; 49 de 50 respostas HTTP 200 sem conteúdo válido |
| llama.cpp, Gemma 4 E4B (`llama-e4b.err.log`) | incompatível | o build `b1-e365e65` recusou o arquivo: `wrong number of tensors; expected 2131, got 720` |

Incompatibilidade do Gemma 4 E4B: o blob do Ollama tem 2131 tensores, dos quais 134 são do tipo 30 (provavelmente BF16). O build testado não reconhece essa versão do modelo. Não há medição do E4B no llama.cpp com esse build. É preciso um `llama-server` mais novo para testar.

Orçamento de 256 tokens no Gemma 4 26B: a causa relatada é o esgotamento do orçamento no raciocínio do modelo. Três requisições diretas com o prompt do benchmark mostraram HTTP 200, `finish_reason: length`, `content` com 0 caracteres e `reasoning_content` com cerca de 980 caracteres. Os metadados do GGUF confirmam a arquitetura, mas não provam a causa por si só. O harness foi corrigido para marcar respostas vazias (`empty_output`) e truncadas (`truncated_output`) como falha. Com 1024 tokens, o 26B no llama.cpp não foi medido até o fim. Por isso, não se conclui que 1024 tokens resolvem todos os problemas de modelos de raciocínio.

## Modelos e metadados

Metadados lidos dos arquivos locais (GGUF e `/api/show` do Ollama), sem executar inferência.

| Modelo | Arquivo ou tag | Tamanho | Parâmetros | Quantização | Arquitetura | Camadas | Contexto nativo |
|---|---|---|---|---|---|---|---|
| Gemma 4 E4B | `gemma4:e4b` (blob `4c27e0f5…`) | 9.163 MiB (blob de pesos) | 7,996 bi | Q4_K_M | gemma4 | 42 | 131.072 |
| Gemma 4 26B | `gemma4:26b` (blob `dfd98d27…`) | 16.162 MiB (blob de pesos); 17.742 MiB no tag | 25,233 bi | Q4_K_M | gemma4 | 30 | 262.144 |
| Qwen3.5 4B | `qwen3.5:4b` | 3.233 MiB | 4,660 bi | Q4_K_M | qwen35 | 32 | 262.144 |
| Qwen3 4B | `qwen3:4b` | 2.499 MiB | 4,022 bi | Q4_K_M | qwen3 | 36 | 40.960 |
| GGUF de origem desconhecida (llama.cpp) | `deepseek-ready-q4_k_m.gguf`, 5.629.111.488 bytes (5.368 MiB), SHA-256 `28845d2661f809b12a76c0ba6f2e6a081b565271c56b7b54df9c43c60007c90f` | 5.368 MiB | cerca de 9 bi (`general.size_label` 9B; contagem exata não registrada) | Q4_K_M (`file_type` 15) | qwen35 | 32 | 262.144 |

Sobre o GGUF de origem desconhecida. O nome original, `deepseek-ready-q4_k_m.gguf`, é mantido só para rastreabilidade. Não é um modelo DeepSeek oficial nem um Qwen3.5 9B oficial. Metadados lidos do cabeçalho GGUF, sem carregar os pesos nem executar inferência:

- Arquitetura `qwen35`; `general.size_label` 9B; `file_type` 15 (Q4_K_M); tipo de tokenizador `gpt2`; contexto de treino declarado 262.144.
- Template de chat (`tokenizer.chat_template`): presente, 8.736 caracteres, SHA-256 `f7e41c826a3eea86dbd6ed2e204f0fc03262fcf720144e1dbb9b6d3e44e333a1`.
- Declarado nos metadados, não verificado: nome "DeepSeek V4 Pro Qwen3.5 9B UNCENSORED Heretic", fine-tune `UNCENSORED-heretic`, modelo base "DeepSeek V4 Pro Qwen3.5 9B" (repositório `Jackrong/DeepSeek-V4-Pro-Qwen3.5-9B`) e URL de origem em `xtools-at/DeepSeek-V4-Pro-Qwen3.5-9B-UNCENSORED-heretic`.
- Licença: não verificada e não atribuída ao arquivo. O campo `general.license` dos metadados contém `apache-2.0`, sem verificação.
- Procedência não verificada. Nenhuma das declarações acima foi conferida contra a fonte.
- Campos não encontrados nos metadados, como autor verificado e data de publicação, permanecem desconhecidos.

## Memória: medida, calculada e desconhecida

Os valores medidos vêm das linhas de alocação dos logs do llama-server. São alocações na carga do modelo, não picos de uso. `peakRamMiB` e `peakVramMiB` ficaram nulos em todas as rodadas.

| Item | Modelo e runtime | Valor | Tipo |
|---|---|---|---|
| Pesos na GPU | GGUF de origem desconhecida (qwen35, ~9B), llama.cpp | 4.812 MiB | medido (log) |
| Pesos na CPU | GGUF de origem desconhecida (qwen35, ~9B), llama.cpp | 546 MiB | medido (log) |
| KV cache, 4096 tokens | GGUF de origem desconhecida (qwen35, ~9B), llama.cpp | 128 MiB | medido (log) |
| Estado recorrente | GGUF de origem desconhecida (qwen35, ~9B), llama.cpp | 201 MiB | medido (log) |
| Buffer de compute | GGUF de origem desconhecida (qwen35, ~9B), llama.cpp | 501 MiB | medido (log) |
| VRAM total | GGUF de origem desconhecida (qwen35, ~9B), llama.cpp | 5.642 MiB | soma dos itens medidos; bate com a projeção do `--fit` |
| Pesos na GPU | Gemma 4 26B, llama.cpp | 4.541 MiB | medido (log) |
| Pesos na CPU (mapeados) | Gemma 4 26B, llama.cpp | 16.141 MiB | medido (log) |
| KV cache | Gemma 4 26B, llama.cpp | 880 MiB (80 + 800) | medido (log) |
| Buffer de compute | Gemma 4 26B, llama.cpp | 533 MiB | medido (log) |
| VRAM total | Gemma 4 26B, llama.cpp | 5.953 MiB | soma dos itens medidos |
| KV teórico, 4096 tokens | Qwen3 4B | 576 MiB | calculado: 36 camadas, 8 KV heads, 128 de dimensão, f16; limite superior sem buffers |
| KV teórico, 4096 tokens | Qwen3.5 4B | 128 MiB | calculado: 8 camadas com KV, 4 KV heads, 256 de dimensão, f16 |
| Carga no Ollama | Qwen3.5 4B e Qwen3 4B | `size_vram` igual a `size` em `/api/ps` | observado: modelo carregado inteiro na GPU quando testado |
| Carga no Ollama | Gemma 4 E4B e 26B | desconhecida | `size_vram` não foi registrado |

Leitura dos números:
- Pelo tamanho do arquivo, os pesos do Gemma 4 E4B (9.163 MiB) não cabem inteiros nos 8.188 MiB de VRAM. A divisão real entre GPU e RAM, no Ollama, não foi registrada.
- No llama.cpp com o 26B, a maior parte dos pesos fica mapeada na RAM do sistema (16.141 MiB). Foi com essa configuração que a RAM livre caiu para cerca de 2,8 GB durante a rodada.
- Esses números não são requisitos mínimos. Não se deduz RAM ou VRAM mínima a partir das latências.

## Recomendações preliminares

Classificação com base só nas rodadas acima. Não são garantias universais, e valem apenas para este hardware e para e-mails sintéticos.

- `recommended`, **Gemma 4 E4B (Ollama)**. Schema e acurácia de 100% nas 60 requisições, com p50 quente de 6,9 s e p95 de 10,0 s com limite de 1024 tokens. Pesos maiores que a VRAM dedicada. Sem resultado no llama.cpp com o build testado.
- `fast_alternative`, **Qwen3 4B (Ollama)**. Schema de 100%, acurácia de 91,7%, p50 quente de 5,5 s. Menos acurácia que o Gemma 4 E4B nas mesmas fixtures.
- `resource_intensive`, **Gemma 4 26B (Ollama e llama.cpp)**. Alto consumo de recursos: pesos de 16.162 MiB, p50 quente de 13,7 s e p95 de 30,2 s com limite de 1024 tokens. Acurácia igual à do E4B (100%); não houve ganho de qualidade observado. No llama.cpp, a rodada com 256 tokens foi interrompida, e a com 1024 não foi concluída.
- `low_priority`, **Qwen3.5 4B (Ollama)**. Acurácia de 91,7%, mas p50 quente de 24,1 s e p50 frio de 31,6 s. A causa da latência não foi investigada. A rodada não tinha limite de saída definido pelo harness.
- `experimental`, **GGUF de origem desconhecida (`deepseek-ready-q4_k_m.gguf`, llama.cpp)**. Schema de 91,7% e acurácia de 83,3% com 256 tokens, antes da detecção de respostas truncadas. Origem e licença não verificadas. Não recomendar ao usuário sem revisão de origem e licença, e sem nova rodada com o harness atual.
- `untested`, **Qwen3.5 9B (Ollama)**. Candidato da documentação de usuário e do README, sem nenhuma medição neste projeto. Não é recomendado nem descartado pelos dados desta rodada.

Os identificadores são os mesmos em `src/shared/benchmarks/local-models.json`. A interface os apresenta em português e inglês pelo mecanismo de textos de exibição do add-on.
## Critérios de aceite da #87 (revisão final)

Revisão sobre o corpo da issue e o estado da main. Nenhuma rodada nova foi feita. Itens transferidos para a #94 não são marcados como aprovados.

### Atendidos

| Critério | Evidência |
|---|---|
| Runner sequencial com watchdog, cancelamento seguro, checkpoint e retomada por hash da configuração | `tools/benchmarks/local-models/` e `tests/tools/local-models/` (runner, checkpoint-export, termination-watchdog) |
| Ausência de runtime é bloqueio explícito (`not_run`, `runtime_absent`, código de saída 2), nunca aprovação | `cli.ts` e testes do runner |
| Recusa de versão de runtime e de revisão de modelo não fixadas em execução real (novo nesta revisão); o dry-run apenas avisa | `pinningProblems` em `config.ts`, `tests/tools/local-models/pinning.test.ts` |
| Hardware registrado; valores não medidos ficam nulos, sem valor inventado | campo `hardware` do catálogo e do export |
| Sem prompt, resposta, corpo ou credencial persistidos; CSV neutralizado | guarda de exportação em `export.ts` |
| Somente loopback e sem download automático | `network.ts` e `example-config.json` |
| Testes automatizados, typecheck do projeto e typecheck isolado de `tools/` (novo: `pnpm typecheck:tools`, com `@types/node` como dependência de desenvolvimento) | `package.json`, `tsconfig.tools.json` |
| Resultados versionados e sanitizados, com comandos documentados | catálogo `src/shared/benchmarks/local-models.json` e seção Comandos |
| Comparação independente entre Ollama e llama.cpp; registros interrompidos e incompatíveis fora do ranking | seções de resultados e de registros |
| Tabela comparativa versionada, com estados medido, interrompido, incompatível e não testado | catálogo e guia `docs/wiki/ui/model-comparison.md` |
| Dados fornecidos à comparação da #88 e ao guia, sem download, troca de runtime ou garantia de compatibilidade | #88 |
| Três trials por cenário de linha de base, com 20 requisições por trial | `out2` a `out6`, somente com orçamento ilimitado |

### Transferidos para a #94 (não bloqueiam a v1; não aprovados)

- Perfis reais de RAM e VRAM (matriz de 4 a 32 GiB de RAM e de 0 a 24 GiB de VRAM), incluindo CPU-only.
- Comparação de ao menos um perfil limitado de RAM e um de VRAM ou CPU-only por runtime disponível.
- Verificação dos limites aplicados em execução real (`memory.max` antes e depois) e medição de picos de RAM e VRAM.
- Margem segura (headroom) e orientação por perfil.
- Cold e warm por perfil de orçamento, com repetições em cada cenário de orçamento.
- Pressão de memória, descarregamento de modelos (unload), memória ociosa, encerramento inesperado do runtime e distinção entre OOM do sistema e reaping do gerenciador, em execução real.
- Tabela com RAM e VRAM medidos por configuração testada.

### Pendências de implementação ainda da #87

- Nenhuma pendência de implementação automatizável resta na #87 após esta revisão. A coleta de dados de orçamento depende de execução e está na #94.
- As rodadas já existentes registram `ollama-local-unpinned` e são mantidas como registro histórico. Não foram reexecutadas, e por isso não atendem ao critério de revisão fixada.
- Limitação: a latência fria tem uma amostra por trial, ou seja, três por cenário. O p50 frio é indicativo.

Resultado: a #87 pode ser fechada após a integração, com os itens de orçamento transferidos para a #94.

## Contagem de fixtures e denominadores

- O harness define 12 fixtures sintéticas, `fx-01` a `fx-12`, em `tools/benchmarks/local-models/fixtures.ts`. O histórico do arquivo nunca teve uma `fx-13`.
- Uma versão anterior deste documento e da interface dizia 13 casos. Isso era um erro de contagem e foi corrigido. Um teste compara a contagem do catálogo com `SYNTHETIC_FIXTURES`.
- Cada cenário tem 3 trials de 20 requisições, ou seja, 60. A requisição de índice `r` usa a fixture `r mod 12`, contando `r` globalmente na rodada. Como 60 é múltiplo de 12, cada fixture aparece exatamente 5 vezes.
- Denominadores registrados pelo runner: schema válido = respostas válidas ÷ `successes`; acurácia entre respostas com conteúdo = acertos ÷ `successes`; acurácia sobre todas as requisições = acertos ÷ `requests` (falhas contam como incorretas); taxa de falha = falhas ÷ `requests`. `successes` são respostas com conteúdo do runtime; excluem timeouts, erros HTTP, respostas vazias e respostas truncadas. O JSON e CSV também registram numeradores, denominadores e fixtures disponíveis/distintas efetivamente usadas.
- Exemplo verificado: o GGUF de origem desconhecida, com 60 `successes`, teve schema válido de 0,9167 (55 respostas válidas) e acurácia de 0,8333 (50 acertos). A acurácia é 50 ÷ 60, não 55 ÷ 60.
- Latência: cold é a primeira requisição de cada trial (3 amostras por cenário); warm são as demais (57 amostras com 60 requisições).
## Limitações dos dados

- Fixtures sintéticas (12 casos). Não são e-mails reais. A revisão humana do corpus (#24) continua pendente.
- Nenhuma medição de pico de RAM ou VRAM por rodada. Sem telemetria de GPU.
- Orçamento ilimitado em todas as rodadas. Não há perfis de RAM ou VRAM.
- Limite de saída diferente entre as rodadas (ver a tabela de resultados).
- Rodadas `out2`, `out3` e `out4` são anteriores à detecção de respostas vazias e truncadas.
- Uma única máquina.

## Comandos

```bash
pnpm bench:local-models --config tools/benchmarks/local-models/example-config.json --dry-run
pnpm bench:local-models --config meu-config.json --out bench-results --cgroup-dir /sys/fs/cgroup/<cgroup-do-runtime>
pnpm bench:local-models --config meu-config.json --out bench-results --resume
pnpm vitest run tests/tools
```

Opções: `--config` (obrigatório), `--out` (padrão `bench-results`), `--checkpoint` (padrão `<out>/checkpoint.json`), `--cgroup-dir` (habilita amostragem de `memory.current`, `memory.events` e verificação de `memory.max`), `--resume`, `--dry-run` (valida e lista o plano, sem rede). Saídas: `results.json` e `results.csv`. Códigos de saída: 0 concluído, 1 erro de uso/configuração, 2 bloqueado por runtime ausente, 3 cancelado (checkpoint salvo).

## Configuração

Veja `example-config.json` (valores `REPLACE` devem ser preenchidos com versão e revisão fixadas). Perfis definem `ramCapMiB`, `vramBudgetMiB`, `ramMethod` (`cgroup`, `docker`, `wsl2`, `vm`, `job-object`, `none`), `vramMethod` (`fit-margin`, `gpu-overhead`, `n-gpu-layers`, `cpu-only`, `none`), `swapDisabled` e `settings` (`fixed` ou `tuned`). Experimentos ligam runtime, endpoint loopback, versão do runtime, modelo (nome, revisão, quantização, contexto), perfil, repetições, requisições por tentativa, timeout, retentativas (0 a 3), folga em MiB, seed e gates. Campos com aparência de credencial são rejeitados. Evite o produto cartesiano: liste só os perfis relevantes.

## Modo rápido (opcional)

Bloco `quick` na configuração. Serve para checagens curtas, não substitui a matriz completa, que fica adiada.

```json
"quick": { "fixtureCount": 4, "totalTimeLimitSec": 90, "warmup": true, "reuseFrom": "bench-results/results.json" }
```

- `fixtureCount`: 3, 4 ou 5. Usa as primeiras fixtures da lista.
- `totalTimeLimitSec`: inteiro de 60 a 120. Limite por experimento, contado desde o início do cenário, aquecimento incluído. Ao estourar, o cenário vira `unverified` com `quick_time_limit`, mantém as contagens parciais e fica fora do ranking.
- `warmup`: uma requisição antes das medições, sem entrar em requisições nem latências. O rótulo de cold vira `after_warmup`.
- `reuseFrom`: caminho de um `results.json` anterior. Um resultado é reaproveitado só se tiver o mesmo experimento, runtime, revisão, contexto, perfil, seed, repetições, número de requisições, `fixtureCount` e `warmup`. O resultado reaproveitado traz `reusedFrom` com o caminho, e o runtime não é chamado. Resultados com `quick_time_limit` ou `runtime_terminated` não são reaproveitados.
- Um runtime por vez: todos os experimentos de uma configuração rápida devem usar o mesmo runtime.

## Semântica dos resultados

- Rótulo de orçamento: RAM é `enforced` somente quando o limite lido antes e depois da execução (`memory.max`) é igual ao teto declarado e o método é cgroup, docker, wsl2 ou vm. Caso contrário é `simulated`. VRAM é sempre `simulated` (margem de fit ou reserva), nunca um limite físico. Nada é rotulado como medido além dos picos realmente amostrados.
- `fit` (cabe no orçamento) é separado de schema e acurácia. Pico mais folga acima do teto gera `over_budget`. Pico ausente ou amostra velha (idade maior que `staleSampleMs`) nunca é inventado: o cenário vira `unverified` (`no_fresh_memory_samples`).
- `pass_within_budget` exige: pico fresco dentro do orçamento com folga, swap desligado em perfis com teto de RAM, limite verificado coerente, e gates (taxa de schema, taxa de falha, p95 opcional). Baseline sem orçamento nunca é aprovação (`no_budget_declared`).
- Controle não suportado pelo runtime (por exemplo `fit-margin` no Ollama, `gpu-overhead` no llama.cpp) gera `unsupported` sem chamar o runtime.
- Cold: primeira requisição de cada tentativa, marcada `first_request_unverified` porque o modelo pode já estar carregado. Com aquecimento no modo rápido, o rótulo é `after_warmup`. `unloadBetweenTrials` usa `keep_alive: 0` somente no Ollama e exige aprovação explícita para runtime compartilhado. llama.cpp não tem unload (exigiria reinício, proibido).

## OOM, timeout e encerramento

- Falhas do runtime viram códigos fixos: `runtime_oom`, `gpu_oom` (a partir do texto de erro, que é descartado), `timeout`, `http_error`, `process_terminated`.
- Resposta vazia (`empty_output`) ou cortada pelo limite de saída (`truncated_output`, `finish_reason: length` no llama.cpp e `done_reason: length` no Ollama) conta como falha, não como sucesso. Não são retentadas, porque com o mesmo orçamento e temperatura 0 o resultado se repete. Rodadas feitas antes dessa correção podem ter contado respostas cortadas como sucesso.
- OOM do SO só é atribuído quando o contador `oom_kill` do cgroup subiu durante o cenário. SIGKILL/137 sem esse contador nem relato do gerenciador fica `unattributed_kill`; relato de reap pelo gerenciador de processos vira `process_manager_reaped`. Limitação: sem `--cgroup-dir` ou observador de processo, o OOM do SO não é distinguível e o cenário fica `unverified`. O observador de processo ainda não tem implementação de produção (somente a interface).
- OOM encerra o cenário sem retentativa e a campanha continua. Retentativas só em timeout, resposta inválida e HTTP 5xx, limitadas por `maxRetries`.
- Watchdog: cada requisição roda sob prazo rígido (`timeoutMs` mais tolerância) e sinal de cancelamento. Ctrl+C cancela, salva o checkpoint dos cenários concluídos e sai com código 3.

## Retomada, privacidade e exportação

O checkpoint é um JSON local, escrito de forma atômica, com hash da configuração; retomar com configuração diferente é recusado. Cenários `not_run` não entram no checkpoint. Exportação JSON/CSV tem `schemaVersion`, data, hardware (CPU, memória, SO real; GPU só se declarada), runtime e versão, revisão do modelo e `realMeasurements` (`pending` ou `recorded`). Uma guarda recusa gravar chaves como prompt, resposta, corpo, assunto ou credenciais, valores com aparência de segredo e textos longos. CSV neutraliza células iniciadas por `=`, `+`, `-`, `@`.

## Limitações

Pico amostrado é limite inferior (picos transitórios podem passar entre amostras). Sem swap desligado, um pass não vale como comparação primária. Resultados não garantem desempenho em outra máquina física. Os arquivos em `tools/` não são checados pelo `tsc` do projeto (não há `@types/node`); a validação é pelos testes vitest.
