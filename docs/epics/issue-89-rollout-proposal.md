# Issue #89 — rollout e rollback (proposta para revisão)

**Status:** proposta, não aprovada e não implementada. Não representa um controle ativo do MailSift nem autorização para alterar a política atual.

## Evidência atual

- O fluxo atual de `AnalyzeEmailSecurityUseCase` produz evidência e veredito determinísticos antes do complemento local e chama `SECURITY_CONTRACT_V2` quando IA está habilitada.
- `security-v1` continua registrado como contrato/schema compatível; não existe um segundo motor V1 executável em paralelo para servir de baseline de rollout.
- O modo de privacidade `offline` bloqueia chamadas de IA. `local` é uma escolha explícita, e configurações locais válidas existentes são preservadas na migração.
- Ações automáticas continuam desativadas por padrão e limitadas pela política determinística existente. Correções do usuário, histórico e evidências permanecem separados.
- #17, #18, #22 e #23 estão em `origin/main`; #18 e #22 continuam abertas para validação manual. #19, #29 e #35 estão na integração local, ainda sem publicação remota.

## Baseline que precisa de decisão

**Opção A — veredito determinístico atual (recomendada para a arquitetura existente):** compara o candidato V2 com o resultado sem complemento de IA. Não exige duplicar o motor antigo e conserva as evidências já calculadas.

**Opção B — motor anterior de `origin/main`:** requer portar e manter um segundo caminho executável. O contrato `security-v1` sozinho não é esse motor. Essa opção amplia a superfície de regressão e precisa de testes próprios de compatibilidade e segurança.

Nenhuma opção está selecionada até o proprietário decidir a baseline.

## Semânticas candidatas, condicionadas à Opção A

| Modo | Resultado efetivo | Apresentação | Ações automáticas |
|---|---|---|---|
| `shadow` | Determinístico | Não expor o candidato V2 na interface | Nenhuma ação baseada no candidato |
| `comparison` | Determinístico | Exibir determinístico e candidato V2 lado a lado, claramente identificados | Nenhuma ação baseada no candidato |
| `advisory` | Determinístico | Mostrar o candidato V2 como recomendação, separado do veredito efetivo | Desativadas |
| `production` | Política de produção atual com V2 aplicado após validação de evidências | Exibir o veredito efetivo e a proveniência | Continuam opt-in, sob os limites determinísticos existentes |

Essas semânticas ainda precisam de aprovação. Em todo modo, `offline` significa nenhuma inferência; qualquer execução V2 exige `local` explicitamente habilitado. A classificação do candidato nunca remove sinais críticos nem muda o gate de prompt injection.

## Requisitos de migração e rollback

1. Ler estado ausente, legado, desconhecido e parcialmente gravado sem apagar preferências, histórico, correções ou proveniência.
2. Fazer migração idempotente e recuperável após interrupção; validar o estado persistido antes de continuar processamento.
3. Fazer downgrade de modo sem reescrever entradas históricas, descartar dados ou autorizar ações. Novas leituras conservam a proveniência e identificam o modo aplicado naquele processamento.
4. Em erro de estado/versão, falhar para o veredito determinístico e manter chamadas de IA bloqueadas quando o modo de privacidade não for explicitamente `local`.
5. Não registrar corpo de email, prompt, resposta bruta do modelo, credenciais ou caminhos pessoais. Diagnósticos usam apenas códigos estruturados e sanitizados.
6. Não alterar pesos, thresholds, política externa, gate de injeção ou defaults de ação automática.

## Testes necessários depois da aprovação

- Transições entre os quatro modos, incluindo valor desconhecido e migração interrompida.
- Em `shadow`/`comparison`/`advisory`, provar que o candidato não altera o veredito efetivo nem dispara ações; em `production`, testar os gates determinísticos e o opt-in de ações.
- Downgrade e recuperação após reinicialização com histórico, correções e provenance preservados.
- Idempotência, concorrência de gravação, falha parcial, reanálise autorizada e offline sem chamadas.
- Typecheck, testes completos, build e package; smoke no Thunderbird permanece separado em #26/#90.
