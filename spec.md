# MailSift — Especificação do produto (spec.md)

Este documento define o contrato de produto do MailSift: o que é correto. Detalhes de implementação ficam no `CLAUDE.md`, na wiki normativa (`docs/wiki/`) e nas issues. Fontes principais: épico [#1](https://github.com/mathbreder/mailsift/issues/1), `CLAUDE.md` da raiz, `docs/wiki/security-overview.md`, `docs/wiki/architecture.md`, e a issue [#47](https://github.com/mathbreder/mailsift/issues/47), concluída, que consolidou o build.

Estado do repositório: #47 está concluída e mesclada na `main`. O build Integrated é o único suportado. Onde o `CLAUDE.md` ou a wiki divergirem deste documento, vale este documento; a seção 10 lista as decisões que este documento registra.

---

## 1. Objetivo do produto

Entregar um motor de segurança para e-mails que seja offline-first, orientado por evidências e independente de IA, integrado ao Thunderbird como extensão MV3. A IA local continua disponível como camada opcional de classificação organizacional. A interface do histórico e das configurações também é modernizada.

## 2. Escopo atual e não-escopo

### 2.1 Escopo atual

- Análise passiva de e-mails selecionados ou novos na caixa de entrada, sem acessar a rede para o conteúdo do e-mail.
- Extração de evidências: MIME e cabeçalhos de autenticação, HTML tratado como inerte, URLs em texto plano, normalização de domínios (PSL e IDNA), catálogos de referência locais versionados.
- Detectores especializados: SPF, DKIM e DMARC confiáveis; impersonation de marca, typosquatting e homoglifos Unicode; risco estático de URL e interpretação de redirecionamentos; metadados perigosos de anexos e dupla extensão; engenharia social bilíngue; reputação de remetente.
- Detecção de prompt injection sobre assunto, corpo, anexos, remetente e destinatários, com normalização Unicode limitada à detecção.
- Correlação e deduplicação de evidências, score de risco determinístico e política de veredito.
- Classificação organizacional por IA local (Ollama ou llama.cpp, selecionado explicitamente), com validação estrita da resposta.
- Ações automáticas (mover, marcar como junk) apenas com opt-in e evidência determinística suficiente.
- Consulta a threat intelligence externa (urlscan, VirusTotal) somente por ação manual do usuário e com chave configurada.
- Histórico e UI modernizados (tabela compacta pesquisável, observabilidade da fila, configurações em seções acessíveis, diagnósticos sanitizados).
- Pesquisa e design da trilha multimodal (#39 a #46): inventário estático de imagens, reutilização apenas de cache, runtime local, sanitização isolada, OCR e QR, integração opcional de visão. A produção depende dos gates da seção 7.

### 2.2 Não-escopo

- Busca de URL, resolução DNS, renderização remota ou inspeção de bytes de anexo na análise passiva.
- Aquisição remota de imagens, inclusive por cache revalidation ou fallback de rede.
- Permissão genérica de fetch privilegiado na bridge.
- Aplicativo auxiliar nativo obrigatório.
- Build Standard e sua seleção de transporte.
- IA externa de qualquer tipo: provedores em nuvem, provedores OpenAI-compatíveis (OpenRouter e DeepSeek, descontinuados), inferência remota genérica, inclusive mediante consentimento do usuário.
- Ação automática dirigida apenas por IA.
- Ativar visão multimodal por padrão.
- Inferência multimodal e implementação de acesso a cache dentro da consolidação de #47.
- Afirmar suporte a llama.cpp visão antes da validação de #69, #70, #72 a #74. Falha de visão do llama.cpp não bloqueia um release somente de texto ou somente Ollama, mas o recurso não deve ser anunciado como suportado.

## 3. Build: Integrated como único build suportado

- Decisão aprovada pelo dono do projeto (#47) e concluída. O Integrated é o único build suportado. O Standard está aposentado.
- Um manifesto (`manifests/manifest.integrated.json`), um fluxo de build e package, um XPI de release e nenhum modo Standard selecionável.
- O ID de extensão Integrated é mantido para preservar configurações, histórico, perfis e fila locais. O produto é renomeado para MailSift.
- A transição de dados do perfil de desenvolvimento deve ser documentada. Não é permitido apagar dados silenciosamente.
- Transporte direto Standard e seletor de transporte removidos, com normalização de configurações legadas. A abstração de provedor e a IA local opcional são preservadas.
- Instruções de `OLLAMA_ORIGINS` removidas, pois deixam de se aplicar.
- Build, package, CI, smoke test e documentação usam somente o Integrated.
- A bridge privilegiada fica restrita a operações autorizadas explicitamente, no runtime local configurado. Não há fetch arbitrário de URL, retorno de imagem remota nem fallback de rede.
- O smoke test no Thunderbird que cobre instalação, classificação, segurança offline e ciclo de vida da bridge continua pendente de execução manual.
- O teste manual de #38 (JSON estruturado) deve ser feito no Integrated.

## 4. Restrições não negociáveis

Estas restrições não são reduzidas por nenhuma entrega.

1. Análise passiva sem busca de URL, sem DNS, sem renderização remota e sem inspeção de bytes de anexo.
2. IA opcional e isolada. Sua indisponibilidade não impede a análise de segurança determinística.
3. Threat intelligence externa (urlscan, VirusTotal) somente com autorização manual do usuário. É um canal separado da análise passiva, que não faz fetch, e tem política própria. Não é IA.
4. Autenticação (SPF, DKIM, DMARC) não é prova de intenção maliciosa.
5. `unknown` (não verificado, não avaliado ou sem cobertura) é diferente de `negative` (verificado e sem problema). Ambos devem ser preservados nos contratos e nos relatórios.
6. Nenhum corpo de e-mail, prompt, credencial ou token de URL em relatórios, histórico persistido ou logs.
7. Ações automáticas são opt-in e nunca são dirigidas só pela IA. O piso determinístico 20 não basta sozinho: a evidência/veredito determinístico deve autorizar cada ação específica; correções manuais também não autorizam movimento ou marcação como lixo.
8. Nenhuma IA externa ou inferência remota, inclusive com consentimento. A IA só roda em loopback, em Ollama ou llama.cpp locais.

## 5. Contratos de evidência

- Evidências são versionadas. Cada regra e fonte de catálogo registra versão, conforme o registro de regras de #3 e os catálogos de #9.
- Cobertura de conteúdo é separada do risco. Por exemplo, a inventariação de imagens de #40 informa o que foi analisado, não a gravidade.
- O veredito é determinístico, produzido pela política de #17 a partir de evidências correlacionadas (#16).
- A IA nunca sozinha decide ação automática. `ESCALATION_SCORE_FLOOR` (20) é necessário, mas não suficiente: mover exige veredito determinístico `possible_phishing` e ao menos um sinal high/critical; marcar como lixo exige `suspicious` ou `possible_phishing` determinístico e ao menos um sinal high/critical. Cada ação também exige opt-in estrito e sua própria lista de classes. Correções manuais nunca autorizam mover ou marcar lixo. Etiquetas determinísticas são distintas dessas ações.
- Resposta de IA inválida não aplica nenhuma tag (validação campo a campo contra `AllowedCategories`, sem aplicação parcial).
- Evidência de imagem só é válida após validação de sanitização (#43) e de OCR/QR (#44), e nunca dirige navegação nem decisão só por IA.
- Prompt injection: score 0 é normal; 1 a 29 gera aviso com análise de ressalva; 30 ou mais bloqueia a classificação, a IA e as etiquetas; entrada malformada falha fechada. Os limiares 30 e 60 não são alterados por decisão técnica sem decisão do dono do projeto.

## 6. Modelo de segurança (resumo)

O modelo completo está no `CLAUDE.md`, seção "Security model", e deve ser seguido em qualquer mudança que toque conteúdo de e-mail ou chamadas de rede. Pontos centrais:

- Conteúdo de e-mail é dado não confiável, nunca instrução. O prompt usa marcadores de dados e `PromptInjectionDetector` roda antes da classificação.
- Corpo truncado, HTML convertido em texto, anexos e imagens remotas não processados. Somente metadados de classificação são persistidos.
- Canais de rede: IA local em loopback (Ollama ou llama.cpp), e threat intel externa somente por ação manual. Não há IA externa nem provedor OpenAI-compatível em nuvem.
- Modos de IA: dois, `offline` (padrão, sem chamada de IA) e `local` (Ollama ou llama.cpp). A restrição a loopback vale na factory e na bridge, independente da interface.
- Rollout de segurança independente da privacidade: instalações novas usam `advisory`, com veredito efetivo determinístico; `shadow`, `comparison` e `advisory` não mudam o veredito efetivo. `production` exige seleção explícita, privacidade local e resposta validada. Rollback explícito mantém somente segurança determinística e preserva a configuração organizacional/histórico.
- Rollback invalida a geração vigente e trava a política efetiva em memória antes de aguardar serialização ou storage. Persistência usa uma intenção durável antes de gravar `complementDisabled`; falha mantém o latch durante a sessão, não confirma sucesso, bloqueia complemento e ações automáticas, e permite retry localizado. Cada operação revalida a geração no ponto de aplicar etiquetas, gravar histórico com complemento, notificar ou chamar efeitos externos, após quaisquer esperas assíncronas. Intenção presente, estado inválido ou erro de leitura na inicialização falham para segurança determinística. Restaurar produção exige rollback persistido e ação explícita; se nenhuma gravação durável for possível, a proteção após reinicialização não pode ser garantida.
- A bridge Integrated executa operações restritas e não é um proxy genérico.

## 7. Ondas e gates de entrega

Resumo. O detalhamento de cada item está no épico [#1](https://github.com/mathbreder/mailsift/issues/1).

| Onda | Trabalhos principais | Gate de saída |
|---|---|---|
| 0 — Consolidação do build | #47 (concluída); verificação manual de #38 | Build Integrated único, CI e smoke test; JSON estruturado validado no transporte mantido |
| 1 — Fundação e pesquisa paralela | #39, #40, #41 (pesquisa somente cache), #42 (spikes de runtime), #43 (desenho de isolamento), #44 (pesquisa OCR/QR), #46 (fixtures); #4, #11, #12, #13, #14, #24, #33, #36 | Contratos, inventário estático e gates de privacidade; resultados de viabilidade com evidência; nenhuma aquisição visual em produção |
| 2 — Aquisição e processamento seguro | #41, provedor de #42, #43; #16 → #17 → #18; #20 e #22 após pré-requisitos | Aquisição local comprovada ou fallback manual local; raster sanitizado; veredito determinístico independente da IA |
| 3 — Evidência visual e pré-requisitos | #44; #19, #20, #22, #35; #28, #29, #30, #31 conforme dependências | OCR, QR e evidência visual validados, sem navegação nem decisão só por IA; contratos de fila, privacidade e UI |
| 4 — Integração visual opcional | #45; #25 e #34 conforme dependências | Recurso desligado por padrão, autorização explícita, runtime local, smoke test no Integrated |
| 5 — Avaliação e release | #46; coordenação com #26 | Regressão de ameaças, avaliação em corpus separado e rollback; sem ciclo de dependência entre #26 e #46 |

Caminho crítico: #39 → #42 → #45 → #46. Em paralelo: #40 → #41 → #43 → #44 → #45. O caminho determinístico #11/#12/#13/#14 → #16 → #17 → #18 → #19 bloqueia a integração de produto. A verificação de privacidade #4 é obrigatória antes de qualquer processamento visual.

Runtimes locais: Ollama e llama.cpp são selecionáveis explicitamente no mesmo build Integrated. Não se exige que ambos estejam instalados, e não há troca automática de provedor. Cada runtime é liberado de forma independente pelos gates de #69, #70 e #72 a #74. O adaptador llama.cpp é #75, rastreado em #42.

## 8. Critérios de aceite do produto

Definition of done do épico #1. O produto só é considerado entregue quando todos os itens forem atendidos:

1. O build Integrated passa em CI, testes de regressão e invariantes offline.
2. As versões e fontes das regras e catálogos estão registradas.
3. As métricas de avaliação são medidas em um corpus representativo separado do corpus de calibração.
4. A UI é acessível e responsiva.
5. Existe rollback disponível.

Critérios de #47 (concluída), registrados como referência:

- Um manifesto, um fluxo de build e package, um XPI de release e nenhum modo Standard selecionável.
- Identidade e dados do Integrated preservados, com transição documentada.
- `pnpm typecheck`, testes, build e package passam. Smoke test no Thunderbird cobre instalação, classificação, segurança offline e ciclo de vida da bridge (pendente de execução manual).
- Nenhum prompt, imagem ou resposta de IA bruta persistido. Resposta inválida nunca aplica tag derivada de IA.
- Testes de invariantes offline e de privilégio mínimo da bridge passam. Nenhuma nova permissão de imagem remota.
- README, wiki, CI e backlog usam terminologia somente Integrated.

Critérios de cada onda estão na tabela da seção 7.

## 9. Decisões em aberto

Itens que ainda dependem do dono do projeto:

1. **Teste manual de #38.** Com Ollama real e JSON estruturado, confirmar que a classificação conclui sem erro de JSON inválido. Deve ser feito no Integrated. A issue continua aberta.
2. **Rotulagem do corpus (#24).** Lote 3 concluído com 120 de 370 itens; 250 restantes. Quem rotula e o critério de rotulagem não estão especificados nas fontes.
3. **Migração de `auth_dmarc_fail`.** Migrar o sinal de `src/domain/security-signal-detector.ts` para `src/domain/authentication/`. É pré-requisito de #16.
4. **Fonte do authserv-id confiável e detecção de encaminhamento.** Hoje são parâmetros do chamador. Definição não especificada.
5. **Runtime padrão.** O código usa Ollama como padrão. A decisão de produto não foi formalizada nas fontes. Confirmar se o padrão deve permanecer.
6. **Fechamento de issues já mescladas.** Manter ou fechar #4, #9, #28, #32 e #36, cujo código existe em `main` sem conferência item a item de critérios. #10 está fechada, mas sem migração de consumidor.

## 10. Decisões definitivas registradas

Decisões tomadas pelo dono do projeto e que valem sem reabertura, salvo nova decisão explícita:

- **D1. Build único.** Integrated é o único build (#47, concluída).
- **D2. IA exclusivamente local.** IA externa removida, inclusive com consentimento. OpenRouter e DeepSeek estão descontinuados e não fazem parte da arquitetura suportada (#22, mesclada). Configurações legadas migram para o modo `offline`, sem credencial.
- **D3. Dois modos de IA.** `offline` (padrão) e `local` (Ollama ou llama.cpp).
- **D4. Threat intel manual.** urlscan e VirusTotal somente por ação manual, com chave configurada. Política própria, distinta de IA.
- **D5. Normalização Unicode só para detecção.** O texto enviado à IA e gravado no histórico não é normalizado (#83, mesclada).
- **D6. Limiares e bandas de injeção.** 30 e 60, e aviso de 1 a 29, sem alteração técnica sem decisão do dono do projeto.
- **D7. Worktrees e branches.** Removidas após a mesclagem na `main`.
- **D8. Fechamento de issues.** Issue só é fechada quando os critérios de aceite estão atendidos ou o escopo foi reduzido com justificativa registrada.
- **D9. Validação manual.** Smoke tests no Thunderbird não são considerados concluídos até serem executados. O checklist rastreável é `docs/testing/thunderbird-manual-checklist.md`.
- **D10. llama-server.** Mantido parado, iniciado somente para uma validação específica.
