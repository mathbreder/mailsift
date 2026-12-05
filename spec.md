# MailSift — Especificação do produto (spec.md)

Este documento define o contrato de produto do MailSift: o que é correto. Detalhes de implementação ficam no `CLAUDE.md`, na wiki (`docs/wiki/`) e nas issues. Fontes principais: épico [#1](https://github.com/mathbreder/mailsift/issues/1), `CLAUDE.md` da raiz, `docs/wiki/security-overview.md`, `docs/wiki/architecture.md`, e a issue [#47](https://github.com/mathbreder/mailsift/issues/47), consultada para a decisão de build.

Estado do repositório: este spec descreve o alvo. Até a conclusão de #47, o código e o `CLAUDE.md` ainda descrevem dois builds (Standard e Integrated). Onde houver diferença, vale este documento para o alvo e o código atual para o estado presente.

---

## 1. Objetivo do produto

Entregar um motor de segurança para e-mails que seja offline-first, orientado por evidências e independente de IA, integrado ao Thunderbird como extensão MV3. A IA local continua disponível como camada opcional de classificação organizacional. A interface do histórico e das configurações também é modernizada.

## 2. Escopo atual e não-escopo

### 2.1 Escopo atual

- Análise passiva de e-mails selecionados ou novos na caixa de entrada, sem acessar a rede para o conteúdo do e-mail.
- Extração de evidências: MIME e cabeçalhos de autenticação, HTML tratado como inerte, URLs em texto plano, normalização de domínios (PSL e IDNA), catálogos de referência locais versionados.
- Detectores especializados: SPF, DKIM e DMARC confiáveis; impersonation de marca, typosquatting e homoglifos Unicode; risco estático de URL e interpretação de redirecionamentos; metadados perigosos de anexos e dupla extensão; engenharia social bilíngue; reputação de remetente.
- Correlação e deduplicação de evidências, score de risco determinístico e política de veredito.
- Classificação organizacional por IA local (Ollama ou llama.cpp, conforme configurado), com validação estrita da resposta.
- Ações automáticas (mover, marcar como junk) apenas com opt-in e evidência determinística suficiente.
- Consulta a threat intelligence externa somente por ação manual do usuário e com chave configurada.
- Histórico e UI modernizados (tabela compacta pesquisável, observabilidade da fila, configurações em seções acessíveis, diagnósticos sanitizados).
- Pesquisa e design da trilha multimodal (#39 a #46): inventário estático de imagens, reutilização apenas de cache, runtime local, sanitização isolada, OCR e QR, integração opcional de visão. A produção depende dos gates da seção 7.

### 2.2 Não-escopo

- Busca de URL, resolução DNS, renderização remota ou inspeção de bytes de anexo na análise passiva.
- Aquisição remota de imagens, inclusive por cache revalidation ou fallback de rede.
- Permissão genérica de fetch privilegiado na bridge.
- Aplicativo auxiliar nativo obrigatório.
- Build Standard e sua seleção de transporte.
- Ação automática dirigida apenas por IA.
- Ativar visão multimodal por padrão.
- Inferência multimodal e implementação de acesso a cache dentro da consolidação de #47.
- Afirmar suporte a llama.cpp visão antes da validação de #69, #70, #72 a #74. Falha de visão do llama.cpp não bloqueia um release somente de texto ou somente Ollama, mas o recurso não deve ser anunciado como suportado.

## 3. Build: Integrated como único build suportado

- Decisão aprovada pelo dono do projeto (#47): o Integrated é o único build suportado. O Standard está aposentado.
- Alvo: um manifesto, um fluxo de build e package, um XPI de release e nenhum modo Standard selecionável.
- O ID de extensão Integrated é mantido para preservar configurações, histórico, perfis e fila locais. O produto é renomeado para MailSift.
- A transição de dados do perfil de desenvolvimento deve ser documentada. Não é permitido apagar dados silenciosamente.
- Remover o transporte direto Standard e o seletor de transporte, normalizando configurações legadas. A abstração de provedor e a IA local opcional são preservadas.
- Remover instruções de `OLLAMA_ORIGINS`, que deixam de se aplicar.
- Build, package, CI, smoke test e documentação passam a usar somente o Integrated.
- A bridge privilegiada fica restrita a operações autorizadas explicitamente, no runtime local configurado. Não há fetch arbitrário de URL, retorno de imagem remota nem fallback de rede.
- Em #47, a verificação de instalação, classificação, segurança offline e ciclo de vida da bridge no Thunderbird é exigida como smoke test.
- O teste manual de #38 (JSON estruturado) deve ser feito no Integrated, após a consolidação.

## 4. Restrições não negociáveis

Estas restrições não são reduzidas por nenhuma entrega.

1. Análise passiva sem busca de URL, sem DNS, sem renderização remota e sem inspeção de bytes de anexo.
2. IA opcional e isolada. Sua indisponibilidade não impede a análise de segurança determinística.
3. Threat intelligence externa (urlscan, VirusTotal) somente com autorização manual do usuário. É um canal separado da análise passiva, que não faz fetch.
4. Autenticação (SPF, DKIM, DMARC) não é prova de intenção maliciosa.
5. `unknown` (não verificado, não avaliado ou sem cobertura) é diferente de `negative` (verificado e sem problema). Ambos devem ser preservados nos contratos e nos relatórios.
6. Nenhum corpo de e-mail, prompt, credencial ou token de URL em relatórios, histórico persistido ou logs.
7. Ações automáticas são opt-in e nunca são dirigidas só pela IA.

## 5. Contratos de evidência

- Evidências são versionadas. Cada regra e fonte de catálogo registra versão, conforme o registro de regras de #3 e os catálogos de #9.
- Cobertura de conteúdo é separada do risco. Por exemplo, a inventariação de imagens de #40 (Static Image Inventory and Content Coverage) informa o que foi analisado, não a gravidade.
- O veredito é determinístico, produzido pela política de #17 a partir de evidências correlacionadas (#16).
- A IA nunca sozinha decide ação automática. Em estado atual, há uma lacuna conhecida: quando o score ultrapassa `ESCALATION_SCORE_FLOOR` (20), a classificação que escolhe a ação ainda pode vir da IA. A política completa de evidência é tratada em #17 e #35.
- Resposta de IA inválida não aplica nenhuma tag (validação campo a campo contra `AllowedCategories`, sem aplicação parcial).
- Evidência de imagem só é válida após validação de sanitização (#43) e de OCR/QR (#44), e nunca dirige navegação nem decisão só por IA.

## 6. Modelo de segurança (resumo)

O modelo completo está no `CLAUDE.md`, seção "Security model", e deve ser seguido em qualquer mudança que toque conteúdo de e-mail ou chamadas de rede. Pontos centrais:

- Conteúdo de e-mail é dado não confiável, nunca instrução. O prompt usa marcadores de dados e `PromptInjectionDetector` roda antes da classificação.
- Corpo truncado, HTML convertido em texto, anexos e imagens remotas não processados. Somente metadados de classificação são persistidos.
- Canais de rede: IA local (Ollama ou llama.cpp), provedores OpenAI-compatíveis configurados (conforme `CLAUDE.md`, ver seção 9), e threat intel externa somente manual.
- A bridge Integrated executa operações restritas e não é um proxy genérico.
- A wiki (`docs/wiki/security-overview.md`) está desatualizada em relação ao `CLAUDE.md`: afirma que só há conexão com `localhost:11434` e que o único transporte é Ollama. Esses trechos não devem ser usados como referência de contrato.

## 7. Ondas e gates de entrega

Resumo. O detalhamento de cada item está no épico [#1](https://github.com/mathbreder/mailsift/issues/1).

| Onda | Trabalhos principais | Gate de saída |
|---|---|---|
| 0 — Consolidação do build | [#47](https://github.com/mathbreder/mailsift/issues/47); verificação manual de [#38](https://github.com/mathbreder/mailsift/issues/38) | Build Integrated único, CI e smoke test; JSON estruturado validado no transporte mantido |
| 1 — Fundação e pesquisa paralela | #39, #40, #41 (pesquisa somente cache), #42 (spikes de runtime), #43 (desenho de isolamento), #44 (pesquisa OCR/QR), #46 (fixtures); #4, #11, #12, #13, #14, #24, #33, #36 | Contratos, inventário estático e gates de privacidade; resultados de viabilidade com evidência; nenhuma aquisição visual em produção |
| 2 — Aquisição e processamento seguro | #41, provedor de #42, #43; #16 → #17 → #18; #20 e #22 após pré-requisitos | Aquisição local comprovada ou fallback manual local; raster sanitizado; veredito determinístico independente da IA |
| 3 — Evidência visual e pré-requisitos | #44; #19, #20, #22, #35; #28, #29, #30, #31 conforme dependências | OCR, QR e evidência visual validados, sem navegação nem decisão só por IA; contratos de fila, privacidade e UI |
| 4 — Integração visual opcional | #45; #25 e #34 conforme dependências | Recurso desligado por padrão, autorização explícita, runtime local, smoke test no Integrated |
| 5 — Avaliação e release | #46; coordenação com #26 | Regressão de ameaças, avaliação em corpus separado e rollback; sem ciclo de dependência entre #26 e #46 |

Caminho crítico: #47 → #39 → #42 → #45 → #46. Em paralelo: #40 → #41 → #43 → #44 → #45. O caminho determinístico #11/#12/#13/#14 → #16 → #17 → #18 → #19 bloqueia a integração de produto. A verificação de privacidade #4 é obrigatória antes de qualquer processamento visual.

Runtimes locais: Ollama e llama.cpp são selecionáveis explicitamente no mesmo build Integrated. Não se exige que ambos estejam instalados, e não há troca automática de provedor. Cada runtime é liberado de forma independente pelos gates de #69, #70 e #72 a #74. O adaptador llama.cpp é #75, rastreado em #42.

## 8. Critérios de aceite do produto

Definition of done do épico #1. O produto só é considerado entregue quando todos os itens forem atendidos:

1. O build Integrated passa em CI, testes de regressão e invariantes offline.
2. As versões e fontes das regras e catálogos estão registradas.
3. As métricas de avaliação são medidas em um corpus representativo separado do corpus de calibração.
4. A UI é acessível e responsiva.
5. Existe rollback disponível.

Critérios adicionais de #47 (consolidação do build), referenciados e não duplicados:

- Um manifesto, um fluxo de build e package, um XPI de release e nenhum modo Standard selecionável.
- Identidade e dados do Integrated preservados, com transição documentada.
- `pnpm typecheck`, testes, build e package passam. Smoke test no Thunderbird cobre instalação, classificação, segurança offline e ciclo de vida da bridge.
- Nenhum prompt, imagem ou resposta de IA bruta persistido. Resposta inválida nunca aplica tag derivada de IA.
- Testes de invariantes offline e de privilégio mínimo da bridge passam. Nenhuma nova permissão de imagem remota.
- README, wiki, CI e backlog usam terminologia somente Integrated.

Critérios de cada onda estão na tabela da seção 7.

## 9. Decisões em aberto

Itens que dependem do usuário:

1. **Teste manual de #38.** Com Ollama real e JSON estruturado, confirmar que a classificação conclui sem erro de JSON inválido. O roteiro original usa o build Standard; após #47, deve ser refeito no Integrated. A issue continua aberta.
2. **Rotulagem do corpus (#24).** Lote 3 concluído com 120 de 370 itens; 250 restantes. Quem rotula e o critério de rotulagem não estão especificados nas fontes.
3. **Remoção de worktrees.** Decisão citada como pendente pelo usuário. As fontes mencionam validação em worktree, mas não definem critério nem prazo para remoção. Não especificado.
4. **Fechamento de issues já mescladas.** Manter ou fechar #4, #9, #28, #32 e #36, cujo código existe em `main` sem conferência item a item de critérios. #10 está fechada, mas sem migração de consumidor.
5. **Migração de `auth_dmarc_fail`.** Migrar o sinal de `src/domain/security-signal-detector.ts` para `src/domain/authentication/`. É pré-requisito de #16.
6. **Fonte do authserv-id confiável e detecção de encaminhamento.** Hoje são parâmetros do chamador. Definição não especificada.
7. **Provedores OpenAI-compatíveis (OpenRouter, DeepSeek).** O `CLAUDE.md` os descreve, mas a wiki não. Não há decisão nas fontes sobre mantê-los após #47 nem sobre seu tratamento no modelo de rede. Não especificado.
8. **Runtime padrão.** Não especificado se Ollama ou llama.cpp será o padrão.
9. **Status de #47.** Aprovada pelo dono do projeto, mas a issue continua aberta e a implementação não foi iniciada nas fontes consultadas.
