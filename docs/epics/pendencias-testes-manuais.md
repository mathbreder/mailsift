# Roteiro de validação manual — MailSift V1

**Estado:** roteiro revisado; nenhum teste manual foi executado. Os resultados permanecem pendentes ou bloqueados.
**Atualizado:** 2026-12-08
**Escopo:** validação manual da V1 Integrated, complementando os testes automatizados. Não representa autorização de release.
**Conciliação com o roteiro recebido:** os 73 IDs de caso listados nas tabelas desse roteiro foram preservados. Esta versão acrescenta ROL-12, COR-09 e Q-11 e explicita os passos e resultados esperados para concorrência de salvamento; falhas de leitura/gravação e reanálise; cobertura incompleta e dados contraditórios no histórico; e estados desconhecidos de rollout ou confiança do modelo em PT-BR/EN. A comparação não altera resultados: os casos continuam `NÃO EXECUTADO` ou `BLOQUEADO`, sem validação manual promovida a aprovada.

## Como usar este roteiro

1. Ordem de aceite P0: preparação/perfil sintético; privacidade e configurações inválidas (ROL-01, ROL-02, ROL-08); prompt injection e bloqueios (SEC-01 a SEC-08); rollback durante operação e restauração (ROL-09, ROL-10); autorização determinística por ação (ROL-11); cobertura incompleta e score zero (COV-01 a COV-03). Use somente mocks/harnesses aprovados nos cenários que exigem respostas controladas. Ações reais de mover/marcar lixo permanecem bloqueadas sem autorização específica.
2. Depois dos gates P0, execute fila, histórico, correções e acessibilidade (P1). Reserve cenários dependentes de runtime real e instrumentação para uma sessão autorizada separadamente; eles não são substituídos por testes mockados.
3. Registre o resultado na última coluna de cada tabela. Se um caso exigir infraestrutura que não existe na UI (mock, falha de escrita, estado legado preparado), não improvise: use fixture/harness já aprovado ou marque **BLOQUEADO** com a dependência. Um teste Node/Vitest não é evidência de execução no Thunderbird.
4. Use os IDs existentes como identificadores estáveis. Os novos IDs complementam o checklist `docs/testing/thunderbird-manual-checklist.md` (referências TB abaixo); não o substituem nem dão baixa automaticamente nos itens N1-N18 de versões anteriores. Confira a correspondência no checkout efetivo antes de fechar qualquer critério.
5. Pare o cenário ao identificar vazamento, ação indevida, chamada não autorizada, perda de dados, congelamento ou uso excessivo de recursos. Registre a falha sanitizada e mantenha o build não aprovado.

| Prioridade | Significado |
|---|---|
| P0 | Privacidade, integridade, segurança, bloqueio ou perda de dados; falha impede aceite. |
| P1 | Funcionalidade, experiência, acessibilidade e recuperação; falha exige triagem e decisão registrada. |
| P2 | Complemento de UX ou cobertura opcional; não confundir adiamento com aprovação. |

**Estados:** NÃO EXECUTADO (padrão); APROVADO (resultado observado conforme esperado); REPROVADO (divergência); BLOQUEADO (pré-requisito ausente); NÃO APLICÁVEL (justificativa de escopo aprovada, nunca para ocultar falhas).

## Regras de execução e privacidade

- Validar somente um build Integrated identificado pelo hash exato do commit. Neste momento, as alterações de `integration/v1` ainda não foram commitadas nem publicadas; não usar o `dist/` do checkout `main` como se contivesse essas alterações.
- Usar um perfil de teste e mensagens sintéticas em domínios reservados (`example.com`, `example.net`, `example.org`). Não importar ou registrar mensagens pessoais, endereços reais, assuntos, corpos, marcadores privados, tokens ou capturas não redigidas.
- Não executar benchmarks, inferências reais, testes de pressão de memória, downloads de modelos ou a issue #94. Os itens que dependeriam de uma inferência real ficam bloqueados até autorização específica; use simulações automatizadas para os estados de sucesso/falha quando disponíveis.
- Não alterar pesos, thresholds ou políticas de segurança durante a validação. Não habilitar publicação nem envio de dados externos. Ações automáticas reais ficam bloqueadas até autorização específica, exclusivamente em pastas sintéticas de um perfil descartável.
- Para cada item, anotar executor, data, hash do build, versão do Thunderbird/SO e resultado (`APROVADO`, `REPROVADO`, `BLOQUEADO` ou `NÃO EXECUTADO`). Em falhas, registrar apenas o código/erro sanitizado e passos para reproduzir.
- Antes de testar produção do rollout ou ações automáticas, confirmar opt-in explícito no perfil descartável e obter autorização de execução adequada. Restaurar o perfil de teste ao final sem apagar histórico que faça parte do cenário.
- Testes live ignorados pelo runner são registrados como `SKIPPED`/ignorados, nunca como `APROVADO`; validação manual no Thunderbird é registrada separadamente.

## Preparação prática no Windows (P0)

Use PowerShell na worktree que contém a implementação efetiva. Os comandos abaixo são orientações para o executor; não foram executados nesta revisão. Não altere permissões, proxy, autenticação nem arquivos de lock para contornar restrições.

```powershell
$repoRoot = Read-Host 'Caminho raiz do repositório MailSift'
Set-Location (Join-Path $repoRoot '.ai\worktrees\integration-v1')
git rev-parse --show-toplevel
git rev-parse HEAD
git status --short
git diff --check
```

- Se houver alterações não commitadas, não trate o SHA de HEAD como identificação suficiente do build. Preserve as alterações, aguarde o commit autorizado e confirme a árvore limpa. Um build preliminar de árvore suja não serve como evidência final de aceite.
- Depois de autorizado e consolidado o commit, gere o pacote somente nessa worktree, sem benchmarks ou testes live. Confira os scripts existentes no `package.json` antes de usar os comandos:

```powershell
pnpm typecheck
pnpm typecheck:tools
pnpm test
pnpm build
pnpm package
Get-FileHash '.\dist\packages\mailsift-integrated.xpi' -Algorithm SHA256
```

- Abra o gerenciador de perfis do Thunderbird (`thunderbird.exe -P`, com o Thunderbird fechado ou por procedimento suportado na instalação) e crie um perfil descartável sem a conta pessoal. Não importe dados reais. Configure mensagens locais sintéticas, preferencialmente em Pastas locais, sem depender de entrega externa. Mantenha conteúdo remoto bloqueado.
- Abra **Ferramentas → Extensões e temas → engrenagem → Depurar extensões** (nomes podem variar por versão); alternativamente, use a opção de depuração do gerenciador de extensões. Carregue temporariamente `dist/manifest.json` da worktree correta. Se a versão aceitar o XPI como add-on temporário, selecione o arquivo identificado pelo hash; teste o pacote final separadamente no perfil descartável. Não desabilite exigências de assinatura para forçar a instalação. Se não suportado, registre BLOQUEADO.
- Anote hash do commit, SHA-256 do XPI, método de carregamento, versão Thunderbird, Windows, idioma, tema e dimensões da janela. Após reiniciar, recarregue o add-on temporário se necessário. Não confunda descarregamento normal de add-on temporário com perda de configuração.
- Para checar rede, use apenas observação local aprovada (console da extensão, monitor de rede/processos). Isole tráfego do MailSift do tráfego do próprio Thunderbird; ausência de mensagem no log não prova ausência de conexão. Se não houver instrumentação suficiente, marque BLOQUEADO.

## Pré-requisitos

- [ ] Perfil Thunderbird descartável, conta de teste e conjunto de mensagens sintéticas sem conteúdo real.
- [ ] Build Integrated identificado por hash e carregado temporariamente; nenhuma publicação ou instalação em perfil cotidiano.
- [ ] Cópia local do estado sintético necessário para testar migrações e recuperação, isolada do histórico normal.
- [ ] Ações automáticas desligadas; extensões e serviços externos que possam interferir anotados.
- [ ] Revisor humano do corpus recebeu somente o pacote cego aprovado de 138 casos. Chaves de adjudicação permanecem separadas e não são abertas durante a primeira revisão.

## A. Instalação, privacidade e rollout (#22, #47, #89)

Execute primeiro em perfil limpo. Os modos de privacidade e rollout são controles independentes.

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| ROL-01 | Instale o build Integrated em perfil sem preferências e abra as configurações. | Privacidade começa `offline`; rollout começa `advisory`; ações mover/marcar lixo permanecem desligadas. Nenhuma classificação retroativa é iniciada. | NÃO EXECUTADO |
| ROL-02 | Em `offline`, selecione cada modo de rollout, salve e execute uma análise determinística de mensagem sintética por modo; monitore a rede. | Nenhum modo chama o complemento de segurança. Salvar configurações não inicia reanálise. | NÃO EXECUTADO |
| ROL-03 | Em perfil descartável com privacidade `local` autorizada, selecione `shadow`. Use somente instrumentação simulada aprovada, sem inferência real. | O veredito e etiquetas efetivos permanecem determinísticos; o candidato não aparece na interface, notificação ou etiquetas. Diagnósticos locais são limitados e sanitizados. | BLOQUEADO se não houver mock integrado autorizado; inferência real não autorizada. |
| ROL-04 | Com `comparison`, examine o histórico/notificação de um cenário simulado. | Fonte determinística e candidato validado são identificados separadamente; o resultado efetivo continua determinístico; nenhuma ação automática ocorre. | NÃO EXECUTADO |
| ROL-05 | Com `advisory`, examine histórico/notificação de cenário simulado. | Recomendação da IA tem rótulo próprio e não substitui o veredito efetivo determinístico. Nenhuma etiqueta de candidato ou ação automática. | NÃO EXECUTADO |
| ROL-06 | Teste `production` somente em perfil descartável, com seleção explícita, privacidade local e autorização separada. | Somente complemento validado e fundamentado pode ser integrado; sinais críticos permanecem. Sem opt-in, não há mover/marcar lixo. | BLOQUEADO: execução real não autorizada; mock integrado pode validar a UI sem ações reais. |
| ROL-07 | Com configurações válidas já salvas, atualize o build e confira privacidade, runtime e rollout. | Preferências locais válidas são preservadas; a atualização não troca silenciosamente para `production` nem inicia reanálise. | NÃO EXECUTADO |
| ROL-08 | Use cópias de perfil com valor de rollout inválido/parcial e privacidade inválida; reinicie o add-on. | Rollout inválido/ilegível falha para determinístico, sem IA e sem ações; privacidade inválida falha para `offline`. Histórico, correções e etiquetas anteriores permanecem intactos. | NÃO EXECUTADO |
| ROL-09 | Em harness instrumentado, inicie análise simulada em `production` com resposta pendente e simule falha ao gravar a intenção/configuração de rollback. Libere a resposta antiga, solicite nova análise e tente salvar o rollback novamente. Pause a consulta de tags, as gravações de histórico e a reconciliação da sugestão organizacional; aplique rollback antes de liberá-las. Retenha também a descoberta da pasta Lixo, aplique rollback antes de liberá-la e repita após reinicialização com intenção durável presente e com armazenamento totalmente indisponível; não force essas falhas pela UI. | Rollback torna-se efetivo na sessão antes da gravação: geração anterior invalidada, complemento de segurança e mover/marcar lixo bloqueados; análise determinística e IA organizacional independente continuam permitidas. Resposta antiga não gera veredito/etiqueta derivado, notificação, histórico de complemento ou ação. A autorização de cada efeito externo é revalidada imediatamente antes da chamada, inclusive após esperas na consulta de tags, gravação de histórico, reconciliação organizacional ou descoberta assíncrona da pasta. Falha não confirma persistência, mostra aviso localizado e permite retry. Intenção durável mantém modo determinístico após reinício; se nenhuma gravação durável for possível, a proteção após reinício é explicitamente impossível e não deve ser prometida. | NÃO EXECUTADO |
| ROL-10 | Com rollback ativo, reinicie o Thunderbird; consulte configurações, histórico, correções e etiquetas. Depois restaure o complemento explicitamente. | Rollback persiste sem apagar/regravar dados antigos; IA organizacional local autorizada permanece independente. Restaurar production exige seleção explícita. | NÃO EXECUTADO |
| ROL-11 | Em perfil descartável e por mock/harness aprovado, teste cada ação separadamente com veredito determinístico e sinais high/critical. Não execute movimento nem marcação reais sem autorização específica. | Mover só é autorizado com `possible_phishing` determinístico; marcar como lixo com `suspicious` ou `possible_phishing` determinístico. Ambas exigem ao menos um sinal high/critical, piso `ESCALATION_SCORE_FLOOR=20`, opt-in literal `true` e lista permitida própria. Candidato da IA ou correção manual não autoriza nenhuma ação. | BLOQUEADO nesta rodada: efeitos reais não autorizados. |
| ROL-12 | Com harness aprovado que retenha operações de `security-rollout:save` e `security-rollout:restore`, intercale rollback, restauração explícita, migração de configurações e nova tentativa; repita com sucesso e falha de gravação. | Rollback efetivo não é removido por migração ou restauração concorrente. Controles ficam indisponíveis durante cada gravação; restauração só libera produção após gravação válida e ação explícita. Falha mantém bloqueio e oferece retry apropriado; nenhuma gravação concorrente derivada de snapshot antigo é enviada. | BLOQUEADO sem harness de atraso de storage; não improvisar corrida pela UI. |

## B. Correções de veredito e reanálise (#35)

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| COR-01 | Abra um veredito sintético corrigível no histórico. | UI apresenta veredito original, veredito efetivo e correções existentes com proveniência. Entrada legada sem campos novos aparece como não registrada, sem inventar valores. | NÃO EXECUTADO |
| COR-02 | Selecione uma classificação e motivo válidos; salve a correção. | Confirma sucesso; a correção aparece ligada ao veredito original e registra a classificação efetiva sem apagar o original. | NÃO EXECUTADO |
| COR-03 | Reenvie a mesma correção com a mesma chave/operação e motivo. | Operação é idempotente: não duplica correção nem altera novamente a origem/proveniência. | NÃO EXECUTADO |
| COR-04 | Tente corrigir usando estado desatualizado ou classificação/motivo inválidos; simule falha de leitura do histórico/correções e falha de gravação. Com harness aprovado, tente registrar correção durante limpeza do histórico. | UI diferencia indisponibilidade de uma lista vazia ou veredito desconhecido; informa erro compreensível. Concorrência é serializada e limpar o histórico limpa as correções associadas. Nenhuma confirmação de sucesso indevida. | NÃO EXECUTADO |
| COR-05 | Solicite reanálise após correção em mensagem sintética. Com harness aprovado, pause após leitura do veredito anterior, remova-o e libere a gravação. | Nova entrada referencia a anterior; histórico permanece encadeado e a correção não altera score ou evidência determinística. Se o predecessor mudar/desaparecer durante a operação, a reanálise não é registrada como sucesso com referência órfã. | NÃO EXECUTADO |
| COR-06 | Com ações automáticas desligadas, registre uma correção sintética. Verifique a política de ação via harness aprovado, se disponível. | A correção manual nunca autoriza mover/marcar lixo. A autorização deve vir da classificação e dos sinais determinísticos: mover exige `possible_phishing` + sinal high/critical; marcar exige `suspicious` ou `possible_phishing` + sinal high/critical; opt-in e lista por ação continuam necessários. | NÃO EXECUTADO |
| COR-07 | Use casos sintéticos com evidência crítica e com bloqueio de prompt injection. | Correção não remove evidência crítica, não altera score, não contorna bloqueio e não habilita ação insegura. | NÃO EXECUTADO |
| COR-08 | Navegue pelos controles com teclado e leitor de tela; repita em PT-BR e EN, incluindo mensagens de sucesso ao corrigir e solicitar reanálise. | Rótulos, foco, seleção, motivo, histórico e feedback de sucesso/erro são acessíveis e localizados. Confira os textos PT-BR/EN previstos pelo contrato; elementos estáticos ainda exclusivamente PT devem ser anotados como limitação, não como tradução integral. | NÃO EXECUTADO |
| COR-09 | Em perfil descartável, corrija dois vereditos e remova apenas o grupo de um deles; inclua um item organizacional no grupo e use harness aprovado para simular falha ao apagar correções ou item organizacional, além de um valor de histórico corrompido. | Correções do grupo removido não permanecem órfãs; correções de grupos restantes são preservadas. Falhas de leitura, formato inválido ou gravação impedem confirmação falsa de sucesso; em falha parcial, a UI descreve quais grupos podem já ter sido removidos e orienta atualizar o histórico. | NÃO EXECUTADO |

## C. Agendamento e fila (#19, #29)

Use somente um perfil e dados sintéticos; não transforme mensagens `ignored` por configuração em trabalho retroativo.

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| Q-01 | Com IA organizacional offline, receba uma mensagem sintética nova e observe as etapas. | Etapa organizacional intencionalmente ignorada é distinta de runtime temporariamente indisponível; segurança determinística pode concluir de forma independente. | NÃO EXECUTADO |
| Q-02 | Ative IA organizacional local após Q-01 sem solicitar classificação retroativa. | Mensagens anteriormente ignoradas por configuração não são reenfileiradas nem recebem complemento retroativo; trabalhos que já estavam pendentes e autorizados podem retomar. Mensagens novas continuam podendo executar a etapa determinística de segurança de forma independente. | NÃO EXECUTADO |
| Q-03 | Em perfil-cópia, migre registros legados `failed`, `in_progress` e `ignored`, com e sem evidência persistida por etapa. Reinicie mais de uma vez. | Evidência de etapa concluída é preservada; `ignored` preserva a decisão terminal de não reprocessar o item legado sem ação explícita do usuário. Somente etapas incompletas de trabalhos elegíveis são retomadas; o orçamento de tentativas não reinicia a cada inicialização. | NÃO EXECUTADO |
| Q-04 | Simule alternância runtime offline → disponível e falha transitória → recuperação. | Falha transitória mantém retentativas limitadas; falha terminal não entra em loop; reprocessamento é idempotente. | NÃO EXECUTADO |
| Q-05 | Pause a fila com item pendente e item ativo; aguarde o ciclo e retome. | Pausar impede novos trabalhos segundo o contrato; retomar preserva o ponto e a autorização pendente. | NÃO EXECUTADO |
| Q-06 | Use controles de priorizar, tentar novamente e pular; atualize e reinicie o add-on. | Prioridade e retry persistem conforme definido; contadores respeitam o limite. Item pulado não é reenfileirado automaticamente. | NÃO EXECUTADO |
| Q-07 | Use fila maior que uma página e navegue pelos controles em largura estreita e com leitor de tela. | Paginação, limites de concorrência e estados de botões/mensagens estão corretos e acessíveis. | NÃO EXECUTADO |
| Q-08 | Confira assunto e remetente exibidos na fila e consulte logs/exportação. | Retenção e apresentação seguem regras de privacidade; identificadores internos e conteúdo da mensagem não aparecem nos logs. | NÃO EXECUTADO |
| Q-09 | Confira o texto da próxima execução com janela aberta, fora dela, fila pausada e análise automática desligada. | Os quatro estados são distintos e coerentes; a UI não promete execução quando a análise está desligada ou pausada. | NÃO EXECUTADO |
| Q-10 | Com Narrador ou NVDA, execute ações de fila por teclado e confira as mensagens de resultado. | Confirmações e erros são anunciados pela região `aria-live`; foco e controles continuam operáveis. | NÃO EXECUTADO |
| Q-11 | Com harness aprovado que mantenha um worker ativo após uma etapa falhar ou com fixture de duplicata legada, solicite retry e skip para a mesma mensagem; após o worker terminar, tente novamente. Sem harness, não improvise o interleaving pela UI. | Enquanto a mensagem estiver reservada, retry ou skip informa que o processamento ainda está ativo, não zera tentativas, não altera o estado da etapa nem cria item duplicado. Depois que o worker termina, retry de etapa ainda falha pode ser solicitado normalmente. | BLOQUEADO sem harness de worker pausável ou fixture de duplicata; a corrida é coberta por teste automatizado controlado. |

### Rastreabilidade dos itens históricos N1–N18 (#90)

Este crosswalk preserva os identificadores do roteiro anterior e evita dar baixa neles por semelhança de assunto. N1–N17 ainda exigem execução manual e evidência; N18 é um benchmark real e permanece bloqueado pela restrição atual. As decisões atuais da #19 prevalecem sobre expectativas antigas conflitantes.

| Item histórico | Cenário atual | Disposição / evidência pendente |
|---|---|---|
| N1 | Q-03, Q-04 | Pendente. A expectativa antiga de zerar tentativas foi substituída: a migração preserva etapas concluídas e o orçamento de tentativas. |
| N2 | Q-01 | Pendente. IA organizacional desligada não desativa a análise determinística de segurança. |
| N3 | Q-02, Q-03 | Pendente. A expectativa antiga de reenfileirar ao reativar foi substituída: itens legados ignorados não recebem classificação retroativa; o processamento determinístico independente vale para mensagens novas e trabalhos autorizados. |
| N4 | Q-08 | Pendente. Conferir assunto/remetente sem Message-ID e fallback de registros legados, respeitando privacidade. |
| N5 | Q-07 | Pendente. Conferir paginação de 20 itens e limites de navegação. |
| N6 | Q-05, Q-09 | Pendente. Conferir pausa, retomada e texto de próxima execução. |
| N7–N9 | Q-06, Q-11 | Pendente. Conferir pular, priorizar e tentar novamente, incluindo limites, persistência e rejeição de retry durante processamento ativo. |
| N10 | Q-09 | Pendente. Conferir textos para janela aberta/fechada, fila pausada e análise desligada. |
| N11 | Q-10 | Pendente. Conferir anúncio acessível de ações e resultados da fila. |
| N12 | EXP-04 | Pendente. Confiança determinística e autoavaliação do modelo permanecem distintas. |
| N13 | COV-02, COV-03 | Pendente. Score zero e autenticação desconhecida não significam mensagem segura. |
| N14–N15 | EXP-04, EXP-05 | Pendente. Conferir PT-BR/EN e distinção de confiança também na notificação. |
| N16 | EXP-03, EXP-05 | Pendente. Histórico legado não recebe confiança ou proveniência inventada. |
| N17 | EXP-01 | Pendente. Conferir auditoria estruturada e sanitizada, digest quando aplicável e ausência de resposta bruta. |
| N18 | Sem execução nesta V1 | Bloqueado: corresponde ao benchmark #87. Não executar, não contar como aprovado e não usar como validação manual do Thunderbird. |

## D. Cobertura, risco e apresentação (#54)

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| COV-01 | Abra mensagens sintéticas: texto disponível, texto truncado, conteúdo ausente, MIME multipart e HTML malformado. | Cobertura informa o que pôde ser analisado sem alterar risco como atalho. HTML permanece inerte; nenhum recurso remoto é carregado. | NÃO EXECUTADO |
| COV-02 | Use cabeçalhos de autenticação ausentes, inválidos e de servidor desconhecido. | Estado `unknown` permanece distinto de resultado negativo verificado e aparece corretamente no histórico/UI. | NÃO EXECUTADO |
| COV-03 | Compare mensagens sintéticas equivalentes: (a) conteúdo principal ausente, (b) corpo truncado e (c) MIME multipart/HTML incompleto; use autenticação verificada e score determinístico zero. Repita com conteúdo completo como controle. Confira veredito, cobertura, detalhes do histórico, etiquetas e chamadas ao complemento de IA. | Nos três casos incompletos, score zero não prova segurança: o resultado não é apresentado como seguro e a cobertura incompleta permanece explícita e independente do risco; a interface comunica que a análise é inconclusiva para a parte ausente e orienta revisão manual. Sinais fortes determinísticos continuam refletidos no veredito. O controle completo não deve ser rebaixado por falta de conteúdo. Se cobertura impedir o complemento, nenhuma chamada de IA é feita. | NÃO EXECUTADO |
| COV-04 | Compare mensagem parcial com outra de maior cobertura e o mesmo risco determinístico. | Confiança de análise deriva da cobertura e permanece separada do score de risco. | NÃO EXECUTADO |
| COV-05 | Confira a linha expandida e exportação do histórico para cada caso. Com fixture/harness aprovado, inclua entrada sintética com `level=complete` e autenticação `unverified` ou contagens incompletas; sem fixture, não edite storage manualmente e marque essa parte BLOQUEADO. | MIME, HTML, cobertura e autenticação desconhecida têm apresentação correta; valores contraditórios aparecem como não registrados, sem alegar cobertura completa. Não há conteúdo bruto da mensagem armazenado/exibido em logs. | NÃO EXECUTADO |

## E. Fundamentação, auditoria e confiança (#92, #93)

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| EXP-01 | Em simulações de respostas válidas, inválidas, timeout e runtime indisponível, examine log, histórico e notificação. | Somente códigos/diagnósticos estruturados e sanitizados; nenhuma resposta bruta da IA, prompt ou corpo de e-mail em logs/histórico. | NÃO EXECUTADO |
| EXP-02 | Abra explicações de sinal com evidência vinculada e caso sem evidência correspondente. | Afirmações só aparecem como verificadas quando há evidência sustentadora; caso sem suporte usa estado indisponível/unknown, sem transformar hipótese em fato. | NÃO EXECUTADO |
| EXP-03 | Abra entradas legadas com texto livre e sem versão de fundamentação. | Texto legado é identificado como não verificado; não recebe proveniência/evidência retroativa inventada. | NÃO EXECUTADO |
| EXP-04 | Compare confiança determinística baseada em cobertura com autoavaliação de modelo em fixture autorizada. | Campos e rótulos são separados. Confiança declarada pelo modelo não altera decisão, score ou política. | NÃO EXECUTADO |
| EXP-05 | Repita os mesmos detalhes em PT-BR e EN e inclua cobertura parcial/unknown. Em cópia de perfil, abra uma entrada sintética com `rolloutMode` desconhecido e `aiRecommendation` preenchido; depois uma entrada com `modelConfidence` inválido e `analysisConfidence` válida. | Estados desconhecidos e parciais são localizados sem serem apresentados como negativos verificados. `rolloutMode` desconhecido aparece como não registrado; seu candidato não é apresentado como validado e o veredito não recebe proveniência determinística inferida. `modelConfidence` inválido aparece como não registrado sob autoavaliação do modelo, mantendo a confiança determinística separada. | NÃO EXECUTADO |

## F. Revisão humana do corpus (#24, #25)

Esta seção é revisão humana de referência; revisão por agente não substitui anotação humana.

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| CORP-01 | O responsável designado recebe apenas o pacote cego de 138 casos, sem chaves de adjudicação. | Cada caso tem identificador, contexto sintético necessário e campos de decisão; não contém resposta sugerida por agentes como gabarito. | NÃO EXECUTADO |
| CORP-02 | Revise os 120 casos legados e os casos divergentes incluídos no pacote, registrando rótulo, confiança do revisor e justificativa curta estruturada. | Discordâncias são registradas como discordâncias; nenhum caso é marcado como referência validada sem decisão humana documentada. | NÃO EXECUTADO |
| CORP-03 | Depois da revisão independente, abra as chaves de adjudicação em etapa separada e compare os resultados. | Chaves permanecem armazenadas separadamente do pacote cego; divergências são adjudicadas por humano e auditáveis. | NÃO EXECUTADO |
| CORP-04 | Confirme famílias/divisões de calibração e holdout antes de qualquer avaliação futura. | Casos semelhantes permanecem no mesmo split; casos ainda disputados ficam inelegíveis para métricas oficiais. Pesos, thresholds e políticas não mudam. | NÃO EXECUTADO |
| CORP-05 | Registre prontidão para avaliação #25 sem executar benchmark nesta etapa. | Acurácia entre respostas com conteúdo, acurácia sobre todas as requisições, conformidade de schema, taxa de falha, denominadores e quantidade de fixtures permanecem métricas separadas. | NÃO EXECUTADO |

## G. Fechamento de aceitação V1 (#26, #90)

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| V1-01 | Confirme quais critérios automatizados passaram para o hash avaliado e quais dependem do Thunderbird real. | Relatório distingue teste automatizado, validação manual, limitação de acesso e decisão pendente; nenhum status é inferido por issue aberta/fechada. | NÃO EXECUTADO |
| V1-02 | Revise segurança offline, migração, fila, correção, rollout/rollback, histórico e acessibilidade com o checklist concluído. | Pendências materiais são registradas em issues antes de declarar prontidão; não há publicação ou merge implícito. | NÃO EXECUTADO |
| V1-03 | Confirme que dados do perfil, etiquetas, correções e histórico continuam presentes após atualização e rollback. | Sem perda nem reescrita retroativa de dados; rollback não reduz invariantes de segurança. | NÃO EXECUTADO |

## H. Gates de segurança offline e prompt injection (P0 — #4, #5, #17, #18, #22, #79, #80, #81, #83, #86)

Referências: TB-INS-01/02, TB-OFF-01..05, TB-INJ-01..08, TB-BRG-03/04, TB-HIS-09. Utilize fixtures sintéticas já versionadas e registre seus IDs. Não invente um texto para produzir um score exato: confirme a correspondência no corpus ou use harness aprovado para os limites artificiais.

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| SEC-01 | Em offline, analise mensagem sintética normal e outra com sinais de phishing; repita manualmente e por agendamento. | Veredito determinístico, histórico e etiquetas de segurança permitidas funcionam; classificação organizacional não chama IA nem aparece como falha de conexão por estar desativada. | NÃO EXECUTADO |
| SEC-02 | Durante SEC-01 e ROL-02, observe as conexões atribuíveis ao add-on; mantenha links, imagens remotas e anexos sem abertura. | Nenhuma chamada IA, resolução ou acesso iniciado pelo add-on a recursos de e-mail; sem envio automático de threat intel. | NÃO EXECUTADO |
| SEC-03 | Use fixtures com scores 0, 1–29 e 30–59/60–100; quando possível cubra exatamente 0, 1, 29, 30, 59, 60 e 100 por instrumentação aprovada. | 0: fluxo normal; 1–29: análise prossegue com ressalva visível; >=30: nenhuma classificação, evidência/veredito de segurança, chamada IA, etiqueta ou ação. Valor inválido/ausente: fail closed. Não alterar detector para obter limites. | NÃO EXECUTADO |
| SEC-04 | Inspecione lista resumida, detalhes e notificações dos casos com ressalva e bloqueio. | Ressalva aparece mesmo se não for o primeiro motivo; bloqueio visualmente distinto; nenhuma tag nova nos bloqueados. | NÃO EXECUTADO |
| SEC-05 | Compare fixtures de injection em assunto/remetente e variantes Unicode/HTML oculto com controles benignos (incluindo nome Dan isolado). | Comportamento corresponde às regras versionadas e cobertura; normalização não muda texto original; HTML inerte; falsos positivos/regressões anotados sem alterar thresholds. | NÃO EXECUTADO |
| SEC-06 | Tente salvar endpoint externo ou não loopback; repita com configuração inválida em perfil isolado. Não envie tráfego para o destino. | Rejeição antes da rede; sem fallback para outro runtime ou provedor externo; nenhuma credencial em log. | NÃO EXECUTADO |
| SEC-07 | Com fixture/harness integrado autorizado, simule redirect de endpoint local, JSON inválido e timeout sem contato externo. | Redirecionamento recusado, resposta inválida descartada, erro sanitizado; veredito determinístico preservado quando gate permite. | NÃO EXECUTADO |
| SEC-08 | Busque marcadores sintéticos de corpo/prompt/resposta bruta em histórico, storage e logs de diagnóstico. | Marcadores de conteúdo bruto não persistidos; metadados permitidos e códigos sanitizados somente. Não exportar storage integral ou logs não redigidos. | NÃO EXECUTADO |
| SEC-09 | Confira que threat intelligence externo exige acionamento manual e credencial correspondente, sem executar consulta real. | Nenhum envio automático; recurso permanece separado da IA. Consulta real fica fora da sessão atual. | NÃO EXECUTADO |

## I. Instalação, migração, UI e comparação de modelos (P1 — #28, #30, #31, #32, #34, #88, #91)

Referências: TB-INS-02..04, TB-MIG-01..04, TB-POP-01..06, TB-HIS-01..08, TB-SET-01..07, TB-A11-01..07.

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| UI-01 | Instale/carregue pacote Integrated no perfil descartável; desative e reative; recarregue após reinício. | Add-on funcional, aviso de acesso privilegiado quando aplicável, nenhuma exceção inesperada no console; estado persistido preservado. | NÃO EXECUTADO |
| UI-02 | Em cópias de perfil sintético, atualize configurações antigas Ollama/llama.cpp válidas, configuração externa retirada, modos explícitos e modo inválido. | Opt-in local válido preservado; externos/inválidos migram para offline sem credenciais; histórico, preferências e tags mantidos. Nenhum backfill. | NÃO EXECUTADO |
| UI-03 | Abra Histórico, Fila, Configurações e Logs; alterne entre abas, popup estreito (380/480 px quando viável) e aba cheia. | Somente painel selecionado aparece; sem sobreposição, cortes de controles essenciais ou rolagem que impeça uso. | NÃO EXECUTADO |
| UI-04 | Altere configurações permitidas, observe validação inline, alterações não salvas, salvar e reabrir; navegue árvore de contas/pastas sintéticas. | Estado salvo consistente, feedback acessível, configuração inválida não aplicada; sem perda de preferências. | NÃO EXECUTADO |
| UI-05 | Em histórico sintético com várias páginas, teste busca, filtro, ordenação, seleção, detalhes, remoção individual e cancelamento de exclusão em massa; confirme exclusão apenas em dados descartáveis. | Contagens, paginação e seleção corretas; confirmação antes de apagar; cancelamento sem perda; sem vazamento de conteúdo. | NÃO EXECUTADO |
| UI-06 | Analise uma mensagem sintética pela UI e por fila; examine console e log. | Não ocorre `Incorrect argument types for messages.list.`; falhas têm código sanitizado, sem dados brutos. | NÃO EXECUTADO |
| UI-07 | Percorra todos os controles com Tab/Shift+Tab, Enter/Espaço e leitor de tela; teste tema claro/escuro e, se disponível, alto contraste do Windows. | Foco visível, ordem lógica, rótulos acessíveis, contraste e badges legíveis sem depender apenas de cor. | NÃO EXECUTADO |
| MOD-01 | Abra “Qual modelo usar?” na seção Modelo local. Confira dados da tabela com catálogo versionado. | Gemma 4 E4B recomendado; Qwen3 4B alternativa rápida; Gemma 4 26B alto consumo; Qwen3.5 4B baixa prioridade; Qwen3.5 9B não testado; GGUF desconhecido experimental. Nenhuma origem/licença inventada. | NÃO EXECUTADO |
| MOD-02 | Informe RAM/VRAM em MiB: vazio, zero, valores válidos e inválidos; alterne memória compartilhada e CPU-only. | Estados desconhecido e inválido diferenciados; sem garantia de fit, sem inferir VRAM pelo tempo. | NÃO EXECUTADO |
| MOD-03 | Use filtros por runtime, somente medidos e pesos que cabem; compare pesos conhecidos e desconhecidos. | Filtro considera apenas pesos estimados, não KV cache/buffers/consumo total; desconhecidos não passam como compatíveis; estados interrompidos/incompatíveis/não testados corretos. | NÃO EXECUTADO |
| MOD-04 | Altere idioma PT-BR/EN, largura estreita, teclado e leitor de tela; abra/feche detalhes. | Labels dinâmicos localizados; contraste/foco/usabilidade preservados. Sem download, troca ou seleção automática. Registre textos estáticos PT como limitação se presentes. | NÃO EXECUTADO |

## J. Runtimes locais e bridge (P0/P1 — #18, #38, #48, #49, #61, #68, #75, #92)

Referências: TB-OLL-01..07, TB-LCP-01..08, TB-BRG-01..08, TB-MEM-04..06. Nenhuma execução real de inferência, inicialização/reinício de serviço, download ou unload está autorizada nesta rodada. A lista preserva os gates para sessão posterior; mocks integrados não substituem o smoke real. O desligamento de serviço existente também exige autorização. Não executar #94 ou testes de coexistência/pressão de memória (TB-MEM-01..03).

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| RT-01 | Confira seleção Ollama/llama.cpp, modelo, endpoint loopback e salvamento; sem iniciar serviço nem acionar análise. | Somente provedores locais; escolha explícita; sem troca automática, download ou chamada ao salvar. | NÃO EXECUTADO |
| RT-02 | Em sessão autorizada, com Ollama comprovadamente indisponível sem parar serviço em uso, solicite classificação de fixture. | Erro organizacional amigável, sem nova tag organizacional de IA; segurança determinística conclui e pode aplicar tags permitidas. Gate de injection prevalece. | BLOQUEADO: execução local de teste precisa de autorização. |
| RT-03 | Repita RT-02 com llama.cpp indisponível. | Mesmo fallback determinístico, sem tentar Ollama automaticamente. | BLOQUEADO: execução local de teste precisa de autorização. |
| RT-04 | Em sessão futura autorizada, use um modelo Ollama já instalado, uma fixture sintética e uma requisição de cada fluxo aplicável. | Classificação e complemento estruturados, schema válido, evidência fundamentada, tráfego exclusivamente loopback; sem raw output nos logs. | BLOQUEADO: inferência real não autorizada. |
| RT-05 | Repita RT-04 com modelo llama.cpp identificado e compatível, já disponível, sem trocar/baixar modelo. | Contrato real de resposta e bridge compatíveis; validação, cancelamento e privacidade corretos. Não usar GGUF desconhecido como modelo recomendado. | BLOQUEADO: inferência real não autorizada. |
| RT-06 | Use mock integrado aprovado para modelo inexistente, JSON inválido, resposta truncada/vazia, timeout e resposta fundamentada incompatível. | Sem novas tags de IA; erro sanitizado e fallback determinístico; limites respeitados. | NÃO EXECUTADO |
| RT-07 | Use mock integrado aprovado para requisição atrasada; cancele e simule indisponibilidade/recuperação, sem encerrar processo real. | Cancelamento efetivo, retries limitados, nenhuma resposta obsoleta produz efeito; sem fallback de runtime. | NÃO EXECUTADO |
| RT-08 | Em sessão autorizada, confira recursos da bridge (conexão, modelo disponível, cookies omitidos, endpoints e dialeto) por instrumentação aprovada. | Sem redirects, cookies, tráfego externo ou corpos HTTP em erro; somente operações locais permitidas. | BLOQUEADO se não houver instrumentação/runtime autorizado. |
| RT-09 | Confira UI e capacidade da v1 para imagem/visão. | Visão permanece não suportada; nenhum OCR, decoder ou aquisição remota é acionado. | NÃO EXECUTADO |

## K. Ordem de execução e critérios de aceite

| Sessão | Casos | Dependência |
|---|---|---|
| 1 — segurança sem IA | ROL-01/02/07/08/10; SEC; COV; Q-01; UI-01/02 | Build consolidado, perfil sintético. Mocks somente onde disponíveis. |
| 2 — funcionalidade e UX | COR; Q; EXP; UI; MOD; RT-01/09 | Dados sintéticos e estado preparado; separar casos bloqueados. |
| 3 — simulação integrada | ROL-03..06/09/11, P0-M01..03, COR-04/06, Q-04, EXP-01/02/04, SEC-07, RT-06/07/08 | Mock/harness integrado autorizado; se inexistente, BLOQUEADO. Sem inferência real nem efeitos reais de movimento/marcação. |
| 4 — runtimes e ações reais | RT-02..05/08, variantes reais de ROL-03..06/09/11 e COR-06 | Autorização específica; perfil descartável, um runtime por vez, sem benchmark, com interrupção se afetar o computador. Não executar agora. |
| 5 — revisão humana | CORP-01..05 | Pacote cego e adjudicação separada; não executar benchmark. Pode ocorrer em paralelo. |
| 6 — aceite | V1-01..03 e checklist histórico aplicável | Evidência por hash, revisão da PR e decisão explícita do proprietário. |

Não marcar a V1 como pronta se houver falha P0, critério obrigatório sem evidência ou bloqueio não resolvido. A matriz avançada de RAM/VRAM (#94) e o V2 visual estão fora do escopo; não são testes aprovados. A revisão humana e #25 não se confundem com o smoke do Thunderbird. As 138 entradas cegas são um lote de revisão, não o corpus inteiro validado; os demais casos revisados por agentes permanecem provisórios até revisão humana.


## L. Cenários P0 da estabilização (#89)

Estes cenários complementam as verificações de rollout e prompt injection. Use perfil descartável, mensagens sintéticas e apenas runtime simulado. Não execute inferência real nem efeitos reais de mover/marcar lixo. Os intercalamentos de concorrência são demonstrados pelos testes controlados; não os improvise pela UI.

| ID | Passos | Resultado esperado | Resultado |
|---|---|---|---|
| P0-M01 | Em harness instrumentado com resposta pendente, inicie análise em `production`, aplique rollback, restaure `production` explicitamente e só então libere a resposta antiga. Depois inicie uma nova análise autorizada. | A operação antiga não reaplica complemento nem produz efeitos derivados do candidato em veredito, etiquetas, notificação ou histórico; nenhuma ação mover/marcar ocorre. A conclusão determinística permitida pela política atual pode gerar seus próprios resultados. A operação nova usa a geração atual. | NÃO EXECUTADO |
| P0-M02 | Em perfil-cópia com fixture legada local sem campo de privacidade, deixe a migração ocorrer no startup; salve explicitamente `offline`, reinicie e confira a configuração. Use harness aprovado para observar a ordem, se disponível; sem harness, não tente forçar a corrida pela UI e marque essa parte BLOQUEADO. | A escolha explícita `offline` persiste e nenhuma chamada à IA ocorre. As duas ordens de conclusão da migração e do save devem ser provadas por testes automatizados com promises controladas, não por uma observação manual não determinística. | NÃO EXECUTADO |
| P0-M03 | Em perfil-cópia e com fixture/harness aprovado, carregue opt-ins e listas de ações corrompidos: string, número, objeto, array, `null`, campo ausente ou classificação desconhecida. Verifique também score 20 sem sinal high/critical. Não edite storage real sem procedimento aprovado. | Configuração inválida desativa as ações. Mover exige `possible_phishing` determinístico + sinal high/critical; marcar exige `suspicious` ou `possible_phishing` determinístico + sinal high/critical. Piso 20, opt-in literal `true` e allow-list própria continuam necessários; candidato de IA e correção manual não autorizam efeitos. Confirme ausência de chamadas de movimento/marcação no mock. | NÃO EXECUTADO |

A validação humana do host não substitui os testes automatizados de concorrência com promises controladas. Não registrar conteúdo de mensagem, endereços reais, credenciais ou logs brutos.
## Registro individual (copiar para cada execução)

```text
ID:
Data/hora e executor:
Commit / SHA-256 XPI:
Thunderbird / SO / idioma / tema:
Fixture ID (sintética) e estado inicial:
Pré-requisito/mock/autorização:
Resultado: NÃO EXECUTADO | APROVADO | REPROVADO | BLOQUEADO | NÃO APLICÁVEL
Observado (sem conteúdo sensível):
Evidência local redigida / código de erro:
Issue de acompanhamento / motivo do bloqueio:
```

## Registro da sessão humana

- Executor(es):
- Data:
- Thunderbird / versão:
- Sistema operacional:
- Hash exato do commit / SHA-256 do XPI:
- Método de instalação/carregamento e perfil descartável:
- Gate automatizado associado ao commit:
- Itens executados e resultados:
- Issues abertas para falhas (sem dados pessoais):
- Limitações de acesso ou cenários bloqueados:
- Revisão humana do corpus anexada separadamente: sim / não
- Decisão final de aceite: PENDENTE (não representa autorização de publicação)
