# Benchmark reproduzível de modelos locais de texto (MS-87 / #87)

Ferramenta de desenvolvimento em `tools/benchmarks/local-models/`. Não faz parte do build Integrated e não altera `src/`. Compara Ollama e llama.cpp de forma independente, com e-mails sintéticos (domínios `.example`), apenas em loopback, sem download, sem reiniciar nenhum processo.

## STATUS DAS MEDIÇÕES: PENDENTES

Nenhuma medição real foi executada. Não havia runtime, modelo nem hardware de teste no ambiente de desenvolvimento. Todos os testes usam runtimes simulados (stubs). Pendentes, dependendo de hardware e runtimes pré-instalados:

- cold/warm, p50/p95, taxa de schema e acurácia por runtime e modelo;
- pico de RAM e VRAM em perfis restritos (ao menos um perfil de RAM e um de VRAM/CPU-only por runtime);
- fronteira de OOM e orçamento mínimo observado versus folga recomendada;
- telemetria de GPU (nvidia-smi/NVML): sampler ainda não implementado, picos de VRAM ficam `null` e o cenário `unverified`;
- validação em hardware real de menor memória (os testes aqui só simulam orçamento).

Quando não há runtime acessível, o resultado é `not_run` com motivo `runtime_absent` e o comando sai com código 2: ausência de runtime é bloqueio explícito, nunca aprovação.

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

## Semântica dos resultados

- Rótulo de orçamento: RAM é `enforced` somente quando o limite lido antes e depois da execução (`memory.max`) é igual ao teto declarado e o método é cgroup, docker, wsl2 ou vm. Caso contrário é `simulated`. VRAM é sempre `simulated` (margem de fit ou reserva), nunca um limite físico. Nada é rotulado como medido além dos picos realmente amostrados.
- `fit` (cabe no orçamento) é separado de schema e acurácia. Pico mais folga acima do teto gera `over_budget`. Pico ausente ou amostra velha (idade maior que `staleSampleMs`) nunca é inventado: o cenário vira `unverified` (`no_fresh_memory_samples`).
- `pass_within_budget` exige: pico fresco dentro do orçamento com folga, swap desligado em perfis com teto de RAM, limite verificado coerente, e gates (taxa de schema, taxa de falha, p95 opcional). Baseline sem orçamento nunca é aprovação (`no_budget_declared`).
- Controle não suportado pelo runtime (por exemplo `fit-margin` no Ollama, `gpu-overhead` no llama.cpp) gera `unsupported` sem chamar o runtime.
- Cold: primeira requisição de cada tentativa, marcada `first_request_unverified` porque o modelo pode já estar carregado. `unloadBetweenTrials` usa `keep_alive: 0` somente no Ollama e exige aprovação explícita para runtime compartilhado. llama.cpp não tem unload (exigiria reinício, proibido).

## OOM, timeout e encerramento

- Falhas do runtime viram códigos fixos: `runtime_oom`, `gpu_oom` (a partir do texto de erro, que é descartado), `timeout`, `http_error`, `process_terminated`.
- OOM do SO só é atribuído quando o contador `oom_kill` do cgroup subiu durante o cenário. SIGKILL/137 sem esse contador nem relato do gerenciador fica `unattributed_kill`; relato de reap pelo gerenciador de processos vira `process_manager_reaped`. Limitação: sem `--cgroup-dir` ou observador de processo, o OOM do SO não é distinguível e o cenário fica `unverified`. O observador de processo ainda não tem implementação de produção (somente a interface).
- OOM encerra o cenário sem retentativa e a campanha continua. Retentativas só em timeout, resposta inválida e HTTP 5xx, limitadas por `maxRetries`.
- Watchdog: cada requisição roda sob prazo rígido (`timeoutMs` mais tolerância) e sinal de cancelamento. Ctrl+C cancela, salva o checkpoint dos cenários concluídos e sai com código 3.

## Retomada, privacidade e exportação

O checkpoint é um JSON local, escrito de forma atômica, com hash da configuração; retomar com configuração diferente é recusado. Cenários `not_run` não entram no checkpoint. Exportação JSON/CSV tem `schemaVersion`, data, hardware (CPU, memória, SO real; GPU só se declarada), runtime e versão, revisão do modelo e `realMeasurements` (`pending` ou `recorded`). Uma guarda recusa gravar chaves como prompt, resposta, corpo, assunto ou credenciais, valores com aparência de segredo e textos longos. CSV neutraliza células iniciadas por `=`, `+`, `-`, `@`.

## Limitações

Pico amostrado é limite inferior (picos transitórios podem passar entre amostras). Sem swap desligado, um pass não vale como comparação primária. Resultados não garantem desempenho em outra máquina física. Os arquivos em `tools/` não são checados pelo `tsc` do projeto (não há `@types/node`); a validação é pelos testes vitest.
