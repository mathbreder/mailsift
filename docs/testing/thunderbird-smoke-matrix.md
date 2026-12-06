# Matriz de smoke test no Thunderbird real

Documento de validação manual da issue #34 (MS-32). Os testes automatizados cobrem a lógica e a renderização dos módulos do popup com DOM falso. O que depende do Thunderbird real (temas, foco do navegador, notificações do sistema, largura real do popup, storage.local persistido) só pode ser validado aqui.

## Estado

Nenhum cenário foi executado. Todos os resultados estão pendentes e devem ser preenchidos por quem executar o teste, com a versão do Thunderbird e a data.

## Regras de execução

- Usar o build Integrated: `pnpm build+package:integrated` e carregar `dist/manifest.json` por Debug Add-ons, ou instalar `dist/packages/mailsift-integrated.xpi`.
- Usar apenas e-mails de teste sanitizados. Não colar assuntos, remetentes ou endereços reais neste documento nem em fixtures.
- Registrar a versão do Thunderbird e o sistema operacional em cada resultado.
- Marcar o resultado como Aprovado, Reprovado ou Bloqueado, com observações. Falhas viram issue, sem anexar dados pessoais.

## Índice

| ID | Cenário | Resultado |
|----|---------|-----------|
| SM-01 | Popup abre e troca de abas | Pendente |
| SM-02 | Notificação de classificação | Pendente |
| SM-03 | Tema escuro | Pendente |
| SM-04 | Tema claro | Pendente |
| SM-05 | Foco de teclado | Pendente |
| SM-06 | Popup estreito (abaixo de 480 px) | Pendente |
| SM-07 | Histórico com entrada antiga | Pendente |
| SM-08 | Entrada nova sem sinais e com autenticação desconhecida | Pendente |
| SM-09 | Bloqueio por injeção | Pendente |
| SM-10 | Ressalva por injeção de baixa severidade | Pendente |
| SM-11 | Falha de autenticação | Pendente |
| SM-12 | Sinais agrupados por categoria | Pendente |
| SM-13 | Filtro, ordenação, paginação e seleção | Pendente |
| SM-14 | Atualização da fila de análise automática | Pendente |
| SM-15 | Persistência de configurações | Pendente |
| SM-16 | Instalação do pacote Integrated | Pendente |

## SM-01: Popup abre e troca de abas

**Pré-condição:** Add-on Integrated carregado via Load Temporary Add-on; Thunderbird com ao menos 1 conta.

**Passos:**

1. Clicar no botão do add-on na barra de ferramentas.
2. Confirmar que a aba Histórico aparece selecionada.
3. Clicar em Análise automática, Configurações e Logs, nessa ordem, e voltar a Histórico.

**Resultado esperado:** Apenas um painel visível por vez; a aba ativa tem aria-selected e destaque visual; nenhum conteúdo de outra aba permanece visível; Logs para o auto-refresh ao sair da aba.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-02: Notificação de classificação

**Pré-condição:** Ollama local rodando; modelo configurado; e-mail comum selecionado.

**Passos:**

1. Selecionar o e-mail e acionar a classificação pelo botão ou menu de contexto.
2. Aguardar a notificação do sistema.

**Resultado esperado:** A notificação mostra categorias, prioridade, risco e ação sugerida; tags AI/* aplicadas ao e-mail; nenhum corpo de e-mail aparece na notificação.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-03: Tema escuro

**Pré-condição:** Sistema operacional e Thunderbird em tema escuro.

**Passos:**

1. Abrir o popup.
2. Percorrer as quatro abas.
3. Expandir uma linha do histórico com ressalva e outra com bloqueio.

**Resultado esperado:** Texto legível em todas as abas; badges de risco, ressalva e bloqueio distinguíveis; foco visível; nenhum fundo claro residual.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-04: Tema claro

**Pré-condição:** Sistema operacional e Thunderbird em tema claro.

**Passos:**

1. Repetir os passos do SM-03.

**Resultado esperado:** Mesmos critérios do SM-03 no tema claro; contraste legível.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-05: Foco de teclado

**Pré-condição:** Histórico com ao menos 3 linhas.

**Passos:**

1. Usar Tab para percorrer abas, busca, filtros, cabeçalhos de ordenação, checkboxes e linhas.
2. Com foco numa linha, pressionar Enter e depois Espaço.
3. Com foco no checkbox de uma linha, pressionar Espaço e Enter.
4. Usar Shift+Tab para voltar.

**Resultado esperado:** Anel de foco visível em todo elemento interativo; Enter e Espaço expandem e recolhem a linha; no checkbox, Espaço marca a seleção sem expandir a linha; nenhuma armadilha de foco; ordem de tabulação segue a ordem visual.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-06: Popup estreito (abaixo de 480 px)

**Pré-condição:** Popup aberto pela barra de ferramentas ou janela redimensionada para menos de 480 px de largura.

**Passos:**

1. Abrir a aba Histórico com várias linhas.
2. Verificar as colunas visíveis.
3. Expandir uma linha.
4. Abrir Configurações e Logs.

**Resultado esperado:** Colunas secundárias (remetente, conta, status organizacional) ocultas; data, assunto, segurança e seleção permanecem; o remetente completo e o status organizacional aparecem nos detalhes; sem rolagem horizontal da página; barra de abas rola lateralmente.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-07: Histórico com entrada antiga

**Pré-condição:** Histórico em storage.local com entrada salva antes de #76 (sem sinais nem falha de autenticação), obtida de instalação anterior ou de fixture sanitizada.

**Passos:**

1. Abrir Histórico.
2. Expandir a linha da entrada antiga.

**Resultado esperado:** Evidências ausentes aparecem como "Não registrado no histórico"; "Nenhum sinal detectado" não aparece para essa entrada; "Conta" aparece como "Não registrada no histórico"; sem erro no console.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-08: Entrada nova sem sinais e com autenticação desconhecida

**Pré-condição:** E-mail sem sinais detectados e sem verificação de autenticação, analisado após #76.

**Passos:**

1. Analisar o e-mail.
2. Expandir a linha no Histórico.

**Resultado esperado:** Aparecem "Nenhum sinal detectado" e "Desconhecido: autenticação não verificável".

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-09: Bloqueio por injeção

**Pré-condição:** E-mail de teste sanitizado com padrões de prompt injection de severidade média ou alta (score 30 ou mais).

**Passos:**

1. Selecionar o e-mail e acionar a classificação.
2. Abrir o Histórico e localizar a linha.
3. Expandir a linha.

**Resultado esperado:** Nenhuma tag aplicada; linha marcada "Bloqueada: prompt injection" na coluna de segurança; detalhes explicam que nenhuma classificação foi aplicada; assunto malicioso exibido como texto, sem executar markup.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-10: Ressalva por injeção de baixa severidade

**Pré-condição:** E-mail de teste sanitizado com padrões de baixa severidade (score de 1 a 29).

**Passos:**

1. Analisar o e-mail.
2. Localizar a linha no Histórico e expandir.

**Resultado esperado:** Linha marcada "Analisada com ressalva"; a análise foi concluída; detalhes trazem a explicação de cautela junto com as evidências.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-11: Falha de autenticação

**Pré-condição:** E-mail de teste sanitizado com cabeçalho Authentication-Results com DMARC fail, de servidor receptor confiável.

**Passos:**

1. Analisar o e-mail.
2. Expandir a linha no Histórico.

**Resultado esperado:** "Falha de autenticação" mostra "Falha de autenticação detectada"; a categoria Autenticação aparece em "Sinais detectados" com severidade; o score não é alterado por ação do popup.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-12: Sinais agrupados por categoria

**Pré-condição:** E-mail de teste sanitizado que dispare sinais de mais de uma categoria (por exemplo link e conteúdo).

**Passos:**

1. Analisar o e-mail.
2. Expandir a linha e ler "Sinais detectados".

**Resultado esperado:** Um item por categoria, na ordem fixa, com contagem e severidade; códigos exibidos como texto.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-13: Filtro, ordenação, paginação e seleção

**Pré-condição:** Histórico com mais de 25 entradas.

**Passos:**

1. Buscar por parte de um assunto.
2. Aplicar filtros de segurança e organizacional.
3. Ordenar por data, assunto e risco.
4. Navegar entre páginas.
5. Selecionar linhas, remover uma seleção e confirmar.

**Resultado esperado:** Resultados coerentes com os filtros; paginação de 25 por página; confirmação de remoção cita a quantidade e que não pode ser desfeita; seleção preservada entre páginas.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-14: Atualização da fila de análise automática

**Pré-condição:** Análise automática ativada com pelo menos um e-mail na fila.

**Passos:**

1. Abrir a aba Análise automática.
2. Aguardar a análise de um item.
3. Reabrir a aba.

**Resultado esperado:** Contadores de pendentes e em andamento atualizam; o progresso mostra processados do dia; erro de carga aparece como mensagem, sem quebrar o popup.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-15: Persistência de configurações

**Pré-condição:** Add-on com configurações salvas (provedor, modelo, timeout).

**Passos:**

1. Alterar modelo e timeout e salvar.
2. Fechar e reabrir o popup.
3. Reiniciar o Thunderbird e reabrir.

**Resultado esperado:** Valores salvos permanecem após fechar o popup e após reiniciar; chaves de API não aparecem em Logs.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:

## SM-16: Instalação do pacote Integrated

**Pré-condição:** Pacote dist/packages/mailsift-integrated.xpi gerado.

**Passos:**

1. Instalar o .xpi em cada versão suportada do Thunderbird.
2. Confirmar o aviso de acesso total.
3. Repetir SM-01 e SM-02.

**Resultado esperado:** Instalação concluída; o add-on funciona sem configurar OLLAMA_ORIGINS; versões testadas registradas no campo de resultado.

**Resultado:** Pendente

- Thunderbird (versão):
- Sistema operacional:
- Data:
- Executor:
- Observações:
