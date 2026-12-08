# Issue #89 - rollout e rollback de segurança

**Status:** especificação aprovada pelo proprietário em 2026-12-08; implementação local em `integration/v1`, ainda sujeita a quality gates e validação manual. Não declarar disponível no GitHub até confirmação remota.

## Baseline e arquitetura aprovadas

- Baseline: veredito determinístico atual, calculado antes do complemento opcional de IA.
- Não portar o motor antigo de `origin/main` e não manter dois motores executáveis. `security-v1` é somente contrato de compatibilidade.
- Privacidade e rollout são independentes. Nova instalação: privacidade `offline`, rollout `advisory`; configuração local anterior válida permanece. Ativar IA organizacional não escolhe `production`.
- Estado de rollout desconhecido, inválido, parcialmente gravado ou ilegível falha para segurança determinística, sem IA nem ações. Configuração de privacidade inválida falha para `offline`.
- Alterar configuração não solicita reanálise retroativa.

## Modos

| Modo | Veredito efetivo | Complemento | Ações mover/marcar lixo |
|---|---|---|---|
| `shadow` | Determinístico | Avaliado somente com privacidade local; candidato oculto; diagnóstico local estruturado, sanitizado e limitado; sem etiquetas do candidato | Desativadas |
| `comparison` | Determinístico | Candidato validado em comparação claramente identificada | Desativadas |
| `advisory` | Determinístico | Candidato validado como recomendação separada | Desativadas |
| `production` | Determinístico complementado sob política de evidências existente | Somente resposta validada e fundamentada; preservar evidências críticas | Opt-in e autorização determinística específica |

O piso `ESCALATION_SCORE_FLOOR=20` e os limites de injeção não mudam. Atingir o piso sozinho não autoriza ação. Mover exige veredito determinístico `possible_phishing` e ao menos um sinal high/critical. Marcar lixo exige veredito determinístico `suspicious` ou `possible_phishing` e ao menos um sinal high/critical. Cada ação ainda exige opt-in estrito e sua própria lista de classes. Correção manual e candidato de IA não autorizam efeitos. Etiquetas do veredito determinístico são distintas de mover/marcar lixo.

## Rollback

O controle explícito e reversível desativa chamadas de IA de segurança e ações mover/marcar lixo, mesmo quando IA organizacional local segue autorizada. Preserva configuração armazenada, histórico, etiquetas, correções e proveniência, sem reescrita retroativa. Restaurar `production` exige seleção explícita. Cada operação carrega a geração que a autorizou. Respostas antigas são descartadas e a geração é revalidada no ponto de aplicação de etiquetas, gravação de histórico com complemento, notificação e chamada externa de mover/marcar lixo, inclusive depois de descobertas assíncronas.

O pedido de rollback trava imediatamente o estado efetivo da sessão em segurança determinística e invalida/cancela operações antigas antes de aguardar o serializador ou qualquer gravação. A configuração persistida é um estado separado do latch em memória. A gravação tenta primeiro uma intenção durável de rollback e depois grava `complementDisabled=true`; só então remove a intenção. Se qualquer etapa falhar, o latch permanece ativo, a UI mostra aviso localizado PT-BR/EN e oferece nova tentativa. Não há confirmação de persistência.

Na inicialização, intenção presente, rollout inválido/parcial ou falha de leitura mantêm a política determinística e as ações automáticas bloqueadas. Uma restauração só começa depois de rollback persistido e por ação explícita. A restauração regrava a intenção durável, confirma uma configuração com o complemento desativado, grava o modo escolhido e remove a intenção por último; até a conclusão, o latch continua ativo. Se o armazenamento não aceitar nenhuma gravação durável, a proteção só pode ser garantida durante a sessão atual; não é possível prometer o mesmo após reinicialização.

## Verificação

Cobrir modos e privacidade, transições/migração, dados inválidos e gravação interrompida, runtimes simulados, falhas/timeout, bandas de injeção, cobertura desconhecida, correções, ações específicas, rollback concorrente, reinicialização, concorrência, idempotência, histórico/proveniência e ausência de chamadas não autorizadas/conteúdo bruto em logs. Não executar inferência real, benchmark, pressão de memória ou download. Smoke de Thunderbird e critérios manuais continuam pendentes em #26/#90.
