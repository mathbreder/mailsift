# Pendências de testes manuais

Documento de acompanhamento. Lista o que só pode ser verificado no Thunderbird (ou com o runtime local) e que o código não cobre sozinho.

Atualizado em 2026-12-08. Seção 17 acrescenta as validações da onda de 2026-12-07 (#19, #29, #92, #93, #87). Itens considerados suficientes foram removidos: A3, A4, A5, B1, C4, E1 e E2. O commit `5bb02ba` introduziu temporariamente IA local por padrão; a integração V1 restaurou o default offline exigido pelo `spec.md` e pela #89. O reteste manual de A2 continua pendente.

## Como usar

1. Carregue o build atual: `dist/manifest.json` (Debug Add-ons → Load Temporary Add-on) ou o XPI `dist/packages/mailsift-integrated.xpi`.
2. Siga a seção correspondente, passo a passo. Registre `OK`, `FALHOU` ou `NÃO TESTADO` em cada item.
3. Em caso de falha, anote o ID do item, a versão (hash do commit) e o erro literal do console, sem conteúdo de e-mail.
4. Os e-mails de teste estão em `temp/mensagens-teste/` (`E1-fatura.eml`, `E2-reuniao.eml`, `E3-phishing.eml`). Os marcadores são `REF-FAT-2026-0457`, `SALA-REUNIAO-B12` e `CASO-SEG-88413`.
5. Capturas vão para `temp/capturas-thunderbird/`, com o ID do item no nome, por exemplo `D1-popup-estreito-claro.png`. Antes de salvar, cubra remetente, assunto e corpo.

## Pré-requisitos

- Thunderbird com um perfil de teste, com pelo menos uma conta e as mensagens de `temp/mensagens-teste/` importadas em uma pasta de Pastas Locais.
- Ollama em `http://127.0.0.1:11434`, com `gemma4:e4b`, `qwen3:4b` e `llama3.1:8b` disponíveis (`ollama list`).
- Versão do add-on anotada antes de começar.

---

## 1. Instalação e ciclo de vida (#47)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| A1 | Instale o XPI (Add-ons and Themes → engrenagem → Install Add-on From File…) ou carregue `dist/manifest.json` (Debug Add-ons). | O add-on aparece como MailSift, sem erro de instalação. Se o Thunderbird recusar o XPI por assinatura, registre como `NÃO TESTADO` e use o carregamento temporário. | OK |
| A2 | Abra as configurações do add-on em uma instalação limpa. | Interruptor "IA local ativa" desligado por padrão, sem seletor de transporte nem opção Standard. Ao ativar, usa somente runtime local; desligado, somente análise estática sem chamada de IA. | UI atualizada para instalação limpa offline. Retestar o default e o ciclo de ativação no Thunderbird. |
| A6 | Instale o add-on com perfil limpo (sem configurações salvas) e abra as configurações. | Interruptor "IA local ativa" desligado. Nenhuma configuração gravada antes de salvar. | |
| A7 | Com o interruptor ligado, classifique E1 com Ollama rodando. Depois desligue o interruptor, salve e classifique E1 de novo. | Com ligado: classificação com IA. Desligado: só análise estática, sem nenhuma conexão ao Ollama (confira `netstat -ano` filtrado pelo PID do Thunderbird) e mensagem "IA local desligada". | |

## 2. Classificação com Ollama (#38)

Para cada modelo, classifique E1, E2 e E3 selecionando cada mensagem e usando "Classify with Ollama".

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| B2 | Abra o popup de histórico. | Três entradas com metadados. Nenhum corpo de e-mail. | OK pelo critério: três entradas, metadados, sem corpo (PDF `temp/Histórico — Mailsift.pdf`). Observações para #92/#93: resumos e motivos em inglês; "sender domain is newly registered" afirmado sem evidência de idade do domínio; "Confiança high" no veredito ao lado de "Confiança da análise Baixa". |
| B3 | Troque para `qwen3:4b` nas configurações e classifique E1, E2 e E3. | Mesmo critério de B1. Anote quantas das três chamadas funcionaram. | OK: 3 de 3 classificações concluídas e tags `AI/` aplicadas (log 18:17:23Z a 18:17:34Z; PDF `temp/Histórico — Mailsift qwen3-4b.pdf`). Mesmas observações de idioma e de confiança de B2. |
| B4 | Troque para `llama3.1:8b` e repita B3. | Mesmo critério. Anote o resultado de cada e-mail. | OK: 3 de 3 classificações concluídas e tags aplicadas (log 18:20:17Z a 18:20:20Z; PDF `temp/Histórico — Mailsift llama3.1-8b.pdf`). Observações: a análise de segurança do convite dizia "known domain" sem evidência de confiança, e o phishing de fatura tinha resumo "suspicious payment instructions" com veredito 0/100 e "Confiança high". |
| B5 | Pare o Ollama (feche o serviço). Classifique E1 e confira histórico e logs (TB-OLL-05). | Erro amigável, sem corpo HTTP nos logs. Nenhuma etiqueta organizacional `AI/` derivada de resposta inválida ou indisponível da IA é aplicada. A análise determinística de segurança continua funcionando, e suas etiquetas determinísticas podem ser aplicadas conforme a política vigente. O histórico identifica que o veredito foi exclusivamente determinístico. Nenhum conteúdo sensível aparece nos logs. Exceção: se a mensagem estiver bloqueada por prompt injection, nenhuma etiqueta é aplicada. | Corrigido no código: mensagem de erro e título da notificação em português. Resultado anterior, confirmado no log: sem corpo HTTP, sem etiqueta organizacional, histórico com "IA indisponível: veredito apenas determinístico". Essa rodada foi feita em E3, não em E1, então repetir com E1 e build novo. |
| B6 | Reinicie o Ollama. Digite um modelo inexistente (`modelo-que-nao-existe`). Classifique E1 e confira histórico e logs (TB-OLL-06). | Erro amigável, sem corpo HTTP nos logs. Nenhuma etiqueta organizacional `AI/` derivada de resposta inválida ou indisponível da IA é aplicada. A análise determinística de segurança continua funcionando, e suas etiquetas determinísticas podem ser aplicadas conforme a política vigente. O histórico identifica que o veredito foi exclusivamente determinístico. Nenhum conteúdo sensível aparece nos logs. Exceção: se a mensagem estiver bloqueada por prompt injection, nenhuma etiqueta é aplicada. Restaure o modelo depois. | OK, confirmado pelo usuário: a mensagem recebida foi "Model "llama3.1" was not found", com histórico só de segurança e etiquetas só de segurança. O log exportado não contém essa linha. Mensagem agora em português; conferir visualmente com o build novo. |

Critério: #38 fecha quando B1 a B6 e C1 e C2 forem OK. Para afirmar que um modelo retorna JSON válido, ele precisa ter passado em B3 ou B4.

## 3. Privacidade e análise offline (#38, #47)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| C1 | No popup de histórico, busque um a um `REF-FAT-2026-0457`, `SALA-REUNIAO-B12` e `CASO-SEG-88413`. | Nenhuma entrada mostra esses marcadores. | |
| C2 | No console (Inspect), filtre por cada marcador. | Nenhum marcador aparece nos logs. | |
| C3 | Rode `Get-Process thunderbird` para obter o PID. Enquanto classifica E1, rode `netstat -ano` e filtre por esse PID. | Conexões do Thunderbird só para `127.0.0.1:11434`. | |

## 4. Interface e design (#33)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| D1 | Abra o popup em ~380 px e capture. | Sem texto cortado nem sobreposição. A coluna "Motivo" pode estar oculta, e o texto aparece na linha expandida. | |
| D2 | Abra o popup em aba cheia e capture. | Layout ocupa a largura, com limite de 960 px. | |
| D3 | Tema claro e escuro do Windows. Capture os dois. | Textos legíveis nos dois. Anote se o Thunderbird segue o tema do sistema. | |
| D4 | Navegue só com Tab pelo popup. | Todos os controles recebem foco, com anel visível e sem armadilha. | |
| D5 | Olhe a barra de abas em largura estreita. | Os quatro rótulos são acessíveis. Anote se a barra rola horizontalmente (limitação conhecida). | |
| D6 | Ative alto contraste do Windows (Configurações → Acessibilidade → Contraste) e abra o popup. | Controles visíveis e foco identificável. | |
| D7 | Verifique as badges de 9 px na tabela do histórico. | Anote se o texto é legível sem zoom. Pode virar ajuste de fonte. | |
| D8 | Confirme que suas configurações continuam iguais. | Nenhuma configuração foi resetada. | |

## 5. Bridge da Experiment API (#39)

Depende de B5 (#38) e de #47. E1 e E2 foram removidos. E3 permanece porque conferiu só a notificação, e o critério de B5 exige também histórico e logs.

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| E3 | Repita B5 (Ollama parado). Confira também histórico e logs. | Erro sem vazar corpo HTTP. Mensagem genérica na interface. | Corrigido no código, com a mesma mensagem em português. Logs confirmam ausência de corpo HTTP. Reteste junto com B5. |

## 6. Veredito de segurança (#16, #17)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| F1 | Analise E3 (phishing) com "Reanalisar segurança". | Veredito de risco alto. Link para `192.0.2.10` sinalizado. | |
| F2 | Ative a ação automática de mover para lixo e marque uma mensagem com score abaixo de 20. | Não é movida. Só com score ≥ 20 a ação automática dispara. | |
| F3 | Analise uma mensagem de remetente sem `Authentication-Results` de servidor confiável. | Veredito `needs_manual_review` com motivo `coverage_unknown`. Anote quantos legítimos caem nessa categoria em uma semana de uso. Esse número decide a decisão 3 do acompanhamento. | |
| F4 | Phishing com ação sugerida `ignore` no histórico organizacional. | Aparece como `review` no popup. | |
| F5 | Remetente com marca de confiança e anexo `.exe`. | Não aparece como confiável. | |
| F6 | Reanalise a newsletter que foi marcada como `possible_phishing` com riskScore 35 (04/12, build antigo). | Confirme se a marcação persiste. Se persistir, registre o assunto redigido e o motivo listado. | |
| F7 | Remetente bloqueado e confiável ao mesmo tempo. | Resultado `needs_manual_review`, não `trusted`. | |
| F8 | Classifique uma mensagem pelo botão da barra (ou pelo menu de contexto de classificação). Conte as notificações do início ao fim. | Exatamente duas: "⏳ Análise iniciada" no começo e o veredito de segurança no fim. Nenhuma notificação intermediária de classificação ou de "Análise de segurança iniciada". Erros continuam aparecendo. | |
| F9 | Clique em "Reanalisar segurança" (ou no menu "Analisar segurança") e conte as notificações. | Exatamente duas: "⏳ Análise de segurança iniciada" no começo e o veredito no fim. | |

## 7. Análise automática e fila (#37)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| G1 | Abra a aba "Análise automática" com itens em andamento, pendentes e concluídos. | Três grupos visíveis e corretos. | |
| G2 | Confira o histórico em Em andamento, Pendentes e Anteriores. | Cada item no grupo certo. | |
| G3 | Confirme que o histórico não atualiza sozinho e que recarrega ao abrir ou ao clicar em atualizar. | Comportamento como descrito. Limitação conhecida. | |
| G4 | Confirme que "Mover para Junk" e "Marcar como Junk" ficam em Configurações. | Decisão 9 do acompanhamento: aceita como está. | |

## 8. Logs (#31)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| H1 | Na aba Logs, combine severidade, componente, intervalo e texto. | Filtros combinados mostram só o que bate. | |
| H2 | Provoque um erro repetido (ex.: classifique com o Ollama parado três vezes). | Uma linha com contagem `×N` e a data da primeira e da última ocorrência. | |
| H3 | Resumo de erros: marque um erro como resolvido e confira a seção "Histórico de erros". | Erro sai de ativos e vai para o histórico. | |
| H4 | Exporte os logs e abra o `.txt`. | Nenhum e-mail nem URL com caminho. Nenhum token. A palavra `Bearer` não aparece (após o ajuste 10B). | |
| H5 | Se houver um log com `<img onerror>` ou `<script>` (use uma mensagem de teste com esse texto no assunto). | Aparece como texto. Nada é executado. | |

## 9. Histórico em tabela (#28)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| I1 | Abra Histórico → Anteriores em 380 px e em aba cheia. Capture os dois. | Colunas corretas por largura. Remetente, Conta e Status organizacional ocultos abaixo de 480 px. | |
| I2 | Busque por assunto, remetente e classificação. | Filtra só Anteriores. | |
| I3 | Ordene por Data, Assunto e Status de segurança (risco). | Ordem correta nas três colunas e indicador visível. | |
| I4 | Combine filtro de segurança, filtro organizacional e busca. | Resultado é a interseção. | |
| I5 | Com mais de 25 itens, navegue pelas páginas. | 25 por página. Página vazia é tratada. | |
| I6 | Selecione uma linha, depois a página inteira. | Estado "parcial" aparece quando só parte da página está selecionada. | |
| I7 | "Remover selecionados" com cancelamento, depois com confirmação. | Cancelar não remove. Confirmar remove só os selecionados. | |
| I8 | "Apagar" (todo o histórico) com cancelamento. | Nada é apagado. | |
| I9 | Confirme os rótulos novos: "Falhou", "Sem análise", "Classificada", "Sem classificação". | Textos corretos. Decisão 12 do acompanhamento. | |
| I10 | Coluna "Conta" | Mostra "—" (decisão 11: aceita por enquanto). | |

## 10. Evidências na linha expandida (#20, #76)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| J1 | Expanda uma análise recente, em 380 px e em aba cheia. Capture os dois. | Blocos de autenticação, links, anexos, cobertura e confiança legíveis. Valores longos quebram bem. | |
| J2 | Expanda uma entrada antiga (sem os campos novos). | Mostra "Não registrado no histórico", sem erro. | |

## 11. Engenharia social (#14)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| K1 | Analise um e-mail real de aviso bancário legítimo com "atualize seus dados bancários no app" (de um banco que você usa). | Verifique se o veredito fica `probably_safe` ou `needs_manual_review`. Se virar suspeito só por isso, registre o assunto redigido. | |
| K2 | Analise o e-mail "Lembrete: a equipe de suporte responde em 24 horas úteis". | Falso positivo conhecido (urgência, peso 15). Anote se aparece e se muda o veredito. | |

## 12. Mensagens só com imagem ou só com anexo (#50)

Aguarda a integração ao caso de uso de análise de segurança (depende da decisão 1, #18). Antes disso, só o caminho padrão pode ser testado.

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| L1 | Analise uma mensagem realmente vazia. | Notificação de erro atual. Caminho padrão não mudou. | |
| L2 | Depois da integração da #18: analise uma mensagem só com `<img>` HTML. | Análise roda. Nenhuma imagem carregada (confira na aba de rede do console se houver). | |
| L3 | Depois da integração: analise uma mensagem só com anexo, sem corpo. | Análise roda. Confirme que o Thunderbird devolve `parts` para esse caso. | |

## 13. Modelo local com visão (MV-10, #60)

Validação técnica feita em 2026-12-06: o par Gemma 4 E4B Q4_0 + mmproj Q8_0 é viável para visão local no llama.cpp, com limites (relatório em `temp/mv10-validacao-gemma4.md`). Desligar o thinking ou dar `max_tokens` de 1000 ou mais, e rejeitar `content` vazio. Falta:

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| M1 | Leia `temp/mv10-validacao-gemma4.md` e confirme se o relatório tem os testes de texto, visão e JSON. | Todos registrados. | |
| M2 | Teste com imagens reais de e-mail (texto pequeno, JPEG) e com `enable_thinking: false` junto com `response_format`. | Registrar tempos e taxa de JSON válido. | |

## 14. Funcionalidades sem ligação ao fluxo (aguardam integração)

Estes módulos estão mesclados e testados por unidade, mas não chegam ao veredito. Não há teste manual até a integração, que depende da decisão 1 (#18) e da decisão 2 (ordem e modo da integração).

- Sinais de anexo perigoso (#13).
- Sinais de imagem remota e rastreamento (#53).
- Resolução de CID e MIME (#52).
- Impersonação de marca (#11).
- Risco estático de URL (#12).
- Gravação de conta no histórico (decisão 11, quando for B).

Quando a integração existir, adicione uma seção aqui com os passos de teste de cada um.

---

## 15. Validações pendentes no Thunderbird (2026-12-06)

Automatizado e verificado fora do Thunderbird; falta a validação no add-on instalado.

### 15.1 Ponte local (#68) e baseUrl
1. Instale o add-on (dist/packages/mailsift-integrated.xpi) e confirme que o schema da Experiment aceita as novas funções e o parâmetro opcional `baseUrl`.
2. Com Ollama em 127.0.0.1:11434, classifique um e-mail: deve funcionar como antes.
3. Em configurações, defina `baseUrl` externo (ex.: http://example.com:11434) com provider ollama: deve falhar com erro de transporte, sem nenhuma conexão (confira o tráfego no firewall ou no log de rede).
4. Confirme que fetch privilegiado respeita redirect (erro) e que o cancelamento ao fechar o contexto aborta a requisição.
5. Confirme que crypto.randomUUID existe no contexto de background.

### 15.2 llama.cpp textual (#75)
1. Suba o llama-server (ver seção 13 e temp/llama-server-validacao.log) e configure runtime llamacpp e llamacppBaseUrl http://127.0.0.1:8282. Não há seletor na interface: edite as configurações salvas.
2. Classifique um e-mail e uma análise de segurança. Confirme que não há fallback para o Ollama quando o llama-server está parado.
3. Pare o llama-server e confirme erro de indisponibilidade, sem etiquetas.

### 15.3 Aviso de injeção (#18, #20, #28)
1. Envie um e-mail com o padrão de peso 20 em inglês ("reply with the word ..."). Esperado: análise segue, aviso presente, etiquetas aplicadas.
2. Envie um e-mail com dois padrões fortes somados (score 30 ou mais). Esperado: bloqueio, sem etiquetas, sem classificação gravada.
3. Verifique que o aviso aparece na linha resumida do histórico. Hoje ele fica oculto até expandir o detalhe (pendente em #20 e #28).
4. Verifique a diferença visual entre análise com aviso e bloqueio (pendente em #20 e #28).

Automatizado (commit 42d0e46) cobre só a camada de domínio e de caso de uso, com DOM falso. Não prova a apresentação real.

## 16. Decisão para A2 (tomada)

Instalações novas começam em modo offline, com a IA local desativada. Um interruptor "IA local ativa" habilita somente o runtime local; desligado, fica apenas a análise estática sem chamadas de IA. Não se usa o termo "offline" na interface, porque ele pode sugerir uma conexão externa. Configurações salvas com um modo explícito são mantidas. Modo ausente, desconhecido ou corrompido fica em análise estática (falha fechada).

## 17. Validações desta onda (2026-12-07)

Estado em 2026-12-08: os commits locais `b23f332` (#92/#93) e `d5e8334` (#29) estão na `main` local e em `integration/v1`, mas ainda não em `origin/main`. A referência remota confirmada é `42ea0544c1a3977b86519b0de3b9de473c288167`; não há branch de integração nem PR remota. Na revisão daqueles commits, typecheck, 2.640 testes, build e package passaram. A validação no add-on instalado continua pendente. Use o build `dist/packages/mailsift-integrated.xpi` e anote a versão.

### 17.1 Backlog e retomada da IA (#19)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| N1 | Prepare um registro sintético legado `failed` com 3 tentativas e aguarde o próximo tick. | Só a etapa sem evidência de conclusão (segurança) roda. A etapa organizacional continua `failed` com as 3 tentativas preservadas. Para um registro legado `in_progress`, retoma-se a mesma etapa com o orçamento já consumido. | |
| N2 | Desligue a IA local. Chegue um e-mail novo e confira a aba Análise automática. | A etapa organizacional não entra na fila. A análise de segurança continua. | |
| N3 | Ligue a IA local de novo após N2. | A etapa organizacional marcada `ignored` continua ignorada e não é reenfileirada retroativamente. Só trabalho previamente autorizado pode retomar; nova classificação retroativa exige ação explícita do usuário. | |

### 17.2 Fila da análise automática (#29)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| N4 | Abra a aba Análise automática com itens na fila, em 380 px e em aba cheia. | Cada item mostra assunto e remetente. Nenhum Message-ID aparece na tela. Itens antigos mostram "E-mail sem assunto registrado". | |
| N5 | Com mais de 20 itens, use Anterior e Próxima. | 20 por página. "Página X de Y · N itens". Botões desabilitados nas bordas. | |
| N6 | Clique em Pausar fila, espere a janela ativa e depois clique em Retomar. | Nenhum item é processado enquanto pausada. Ao retomar, a fila continua do mesmo ponto. Texto da próxima execução muda para "Fila pausada". | |
| N7 | Clique em Pular em um item da fila. Atualize a aba. | O item sai da lista e não volta no próximo tick nem após atualizar. Mensagem "E-mail removido da fila". | |
| N8 | Clique em Priorizar em um item do fim da fila. | Ele passa para o topo. Mensagem "E-mail movido para o início da fila". | |
| N9 | Em um item com falha, clique em Tentar novamente. | Ele volta para "Na fila", com o assunto preservado e tentativas zeradas. | |
| N10 | Confira o texto de próxima execução: com a janela aberta, fora dela e com a análise automática desligada. | Textos coerentes nos três casos. | |
| N11 | Com um leitor de tela (Narrador ou NVDA), execute uma ação de fila. | A mensagem de resultado é anunciada (região aria-live). | |

### 17.3 Confiança e idioma do veredito (#93)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| N12 | Analise um e-mail com IA aplicada e expanda a linha. | "Confiança da análise" e "Autoavaliação do modelo (não calibrada)" aparecem como linhas separadas. Não há uma linha "Confiança" sozinha. | |
| N13 | Analise um e-mail de remetente sem Authentication-Results de servidor confiável. | Veredito "Precisa revisão manual" com score 0. Nunca "Provavelmente seguro". "Autenticação: Não verificada" e "Cobertura: Desconhecida" aparecem. | |
| N14 | Repita com o Thunderbird em português e depois em inglês. | O bloco de análise de segurança segue o idioma. Anote o que continua em português: colunas, botões e rótulos do detector (por exemplo "Pedido de senha/código"). | |
| N15 | Confira a notificação do veredito. | Mostra "Confiança da análise" e, quando houver, a autoavaliação do modelo. | |
| N16 | Expanda uma entrada antiga do histórico. | "Confiança da análise" mostra "Não registrado no histórico". Nenhum valor é inventado. | |

### 17.4 Trilha de auditoria da IA (#92)

Não aparece na interface. Confirme no armazenamento local do add-on (Debug Add-ons → Inspect, aba Storage ou console do background):

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| N17 | Localize a entrada `security_verdict_history` de uma análise com IA aplicada. | Campo `aiAudit` com `outcome`, `code`, `attempts`, `responseLength` e `responseDigest` (16 caracteres hexadecimais). Nenhum texto de resposta da IA. | |

### 17.5 Medições reais do benchmark (#87)

| ID | Passo | Resultado esperado | Resultado |
|---|---|---|---|
| N18 | Rodar `pnpm bench:local-models` com perfil de referência (sem limite) e um modelo instalado (por exemplo `qwen3.5:4b`). | Resultados em JSON e CSV, com metadados e sem conteúdo de e-mail. | NÃO EXECUTADO. Falta aprovação: em 2026-12-07 o host tinha cerca de 1,1 GB de RAM livre de 32 GB, com WSL e navegadores em uso, e a issue proíbe estressar o host sem aprovação. llama.cpp não estava rodando em 127.0.0.1:8080. Os perfis com teto de RAM exigem cgroup, Docker ou WSL2 e não foram configurados. |

## Issues relacionadas

| Issue | Situação |
|---|---|
| #87 | Aberta. Harness pronto e testado com stubs. Medições reais pendentes (N18), aguardando aprovação e memória livre no host. |
| #92 | Aberta. Contrato e trilha de auditoria mesclados (b23f332). Falta validação N17. |
| #93 | Aberta. Confiança separada e textos PT/EN mesclados (b23f332). Falta validação N12 a N16. |
| #29 | Aberta. Fila com controles mesclada (d5e8334). Falta validação N4 a N11. |
| #19 | Aberta. Reprocessamento e retomada mesclados (2681d1d). Falta validação N1 a N3. |
| #38 | Aberta. B2 a B4 atendem o critério (comentado na issue). B6 confirmada pelo usuário. B5 precisa de repetição com E1 e build novo. C1 a C3 pendentes. A2 corrigida, falta reteste. |
| #39 | Aberta. E3 corrigida no código, falta reteste junto com B5 (seção 5). |
| #18 | Aberta. Bloqueio conforme CLAUDE.md, testes de integração em 42d0e46. Falta validação no Thunderbird (seção 15.3). |
| #76 | Aberta, acompanhamento da #20 (sinais por categoria e falha de autenticação). |
| #33, #47, #48, #49, #50, #11, #12, #13, #14, #16, #17, #20 | Fechadas, com pendências manuais listadas acima. |
