# Checklist consolidado de validação manual no Thunderbird

Consolida as validações que só podem ser feitas no Thunderbird real (ou com o runtime local). Reúne os cenários SM-01 a SM-16 de `thunderbird-smoke-matrix.md`, as pendências registradas nas issues do repositório e as pendências manuais locais (seções 1 a 15 do documento local de pendências).

## Estado

Nenhum item foi executado. Todos os 79 itens nascem com status pendente e campos de resultado vazios. Nenhum item deve ser marcado como concluído sem execução real no Thunderbird, por quem executar o teste.

## Regras de execução

- Usar o build Integrated: `pnpm package`, carregando `dist/manifest.json` por Debug Add-ons ou instalando `dist/packages/mailsift-integrated.xpi`.
- Usar apenas e-mails sintéticos, com domínios example.com, example.net e example.org. Não colar assuntos, remetentes, endereços ou corpo de e-mail reais neste documento, em capturas ou em issues.
- Preencher data, executor, versão do Thunderbird e sistema operacional em cada item executado. Em cenários com runtime, registrar também provedor, modelo e versão exata do runtime/modelo; separar uma linha por combinação testada.
- Status permitidos: pendente (padrão), aprovado, reprovado, bloqueado. Alterar o status só depois da execução.
- Falhas viram issue, sem dados pessoais, citando o ID do item e o hash do commit do build.
- A linha Origem aponta a issue que registrou a pendência. Em Referências, SM-xx são cenários da matriz de smoke test; códigos como B1, C3 ou 15.2.1 são do documento local de pendências.
- Itens com observação de origem (Nota) foram derivados do escopo da issue, sem comentário de pendência explícito, e devem ser confirmados antes de executar.
- Cada item tem os campos Prioridade, Área, Depende de e Automatizável, adicionados na reorganização por risco. Eles não alteram status, pré-condições, passos nem resultados.
- Seções 6 a 12 do documento local (veredito de segurança, logs, engenharia social, mensagens só com imagem) ficam fora deste checklist por não estarem na cobertura pedida.

## Índice por prioridade

| Prioridade | Itens | Critério |
|---|---|---|
| P0 | 20 | Segurança e privacidade: offline sem rede, instalação limpa, ponte e loopback, migração sem credencial, aviso e bloqueio de injeção. |
| P1 | 35 | Confiabilidade: Ollama e llama.cpp funcionais, histórico, falha sem IA, memória e rollout/rollback. |
| P2 | 20 | Interface e acessibilidade. |
| P3 | 4 | Desejável: itens cosméticos ou inferidos, sem impacto de segurança ou confiabilidade. |
| Total | 79 | |

### P0

| ID | Título | Área | Depende de | Automatizável |
|---|---|---|---|---|
| TB-INS-01 | Instalação limpa com padrão offline e sem chamada de rede | instalação | — | não |
| TB-INS-02 | Instalação do pacote XPI e aviso de acesso total | instalação | — | não |
| TB-BRG-01 | Schema da Experiment e baseUrl opcional | ponte | TB-INS-02 | não |
| TB-SET-06 | Apenas Offline e IA local | configurações | TB-INS-01 | sim-unit |
| TB-OFF-01 | Análise determinística em modo offline | offline | TB-INS-01 | sim-integração-node |
| TB-OFF-03 | Sem rede em offline | offline | TB-INS-01 | sim-integração-node |
| TB-OFF-04 | Scheduler em offline roda só análise determinística | offline | TB-OFF-01 | sim-integração-node |
| TB-INJ-03 | Bloqueio por injeção sem etiqueta | injeção | TB-INS-01 | sim-integração-node |
| TB-OFF-05 | Injeção bloqueia também em offline | offline | TB-INJ-03 | sim-integração-node |
| TB-INJ-05 | Assunto malicioso (após a #80) | injeção | TB-INJ-03 | sim-integração-node |
| TB-INJ-06 | Remetente malicioso (após a #80) | injeção | TB-INJ-03 | sim-integração-node |
| TB-INJ-08 | Variações Unicode no padrão de injeção | injeção | #83 | sim-unit |
| TB-MIG-02 | Configuração externa antiga vira offline sem credencial | migração | TB-INS-01, TB-OFF-03 | sim-unit |
| TB-BRG-03 | Endpoint externo recusado sem rede | ponte | TB-BRG-01 | sim-unit |
| TB-BRG-04 | Redirect resulta em erro | ponte | TB-BRG-01 | sim-integração-node |
| TB-OLL-07 | Tráfego só para loopback durante a classificação | ollama | TB-OLL-03 | não |
| TB-INJ-01 | Ressalva por injeção de baixa severidade, na notificação e no histórico | injeção | TB-INS-01, TB-OLL-03 | sim-integração-node |
| TB-HIS-09 | Histórico sem corpo de e-mail | histórico | TB-INS-01, TB-OLL-03 | sim-integração-node |
| TB-LCP-02 | Endpoint loopback do llama.cpp | llamacpp | TB-LCP-01 | sim-unit |
| TB-LCP-06 | Sem fallback para o Ollama | llamacpp | TB-LCP-01 | sim-unit |

### P1

| ID | Título | Área | Depende de | Automatizável |
|---|---|---|---|---|
| TB-INS-03 | Desativar, reativar e console sem erro | instalação | TB-INS-01 | não |
| TB-INS-04 | Atualização por cima de instalação anterior | instalação | TB-INS-01 | não |
| TB-OFF-02 | Sem erro visível em offline | offline | TB-OFF-01 | sim-integração-node |
| TB-INJ-07 | Nome próprio Dan não dispara PI-PM-003 sozinho | injeção | TB-INJ-03 | sim-unit |
| TB-OLL-01 | Modelo e endpoint loopback | ollama | TB-INS-01, #22 | sim-unit |
| TB-OLL-03 | Classificação real com gemma4:e4b | ollama | TB-OLL-01 | não |
| TB-MIG-01 | Configuração Ollama salva é preservada | migração | TB-INS-01, TB-OLL-01 | sim-unit |
| TB-MIG-03 | Configuração llama.cpp salva é preservada | migração | TB-INS-01, #75 | sim-unit |
| TB-MIG-04 | Histórico, tags e preferências intactos após migração | migração | TB-MIG-02 | sim-integração-node |
| TB-INJ-02 | Aviso visível na linha resumida independentemente da ordem dos motivos | injeção | TB-INJ-01 | sim-unit |
| TB-OLL-02 | Teste de conexão | ollama | TB-OLL-01, #30 | não |
| TB-OLL-05 | Ollama parado | ollama | TB-OLL-01 | sim-integração-node |
| TB-OLL-06 | Modelo inexistente | ollama | TB-OLL-01 | sim-integração-node |
| TB-BRG-02 | Classificação padrão em loopback | ponte | TB-BRG-01, TB-OLL-01 | não |
| TB-BRG-05 | Cancelamento aborta a requisição | ponte | TB-BRG-02 | sim-integração-node |
| TB-BRG-06 | Cookies omitidos | ponte | TB-BRG-02 | sim-integração-node |
| TB-BRG-08 | Falha da ponte sem vazar corpo HTTP | ponte | TB-OLL-05 | sim-integração-node |
| TB-LCP-01 | Seleção de runtime llama.cpp | llamacpp | TB-INS-01, #75 | sim-unit |
| TB-LCP-03 | Classificação real com llama.cpp | llamacpp | TB-LCP-01 | não |
| TB-LCP-04 | Análise de segurança com llama.cpp | llamacpp | TB-LCP-03 | não |
| TB-LCP-05 | Servidor parado | llamacpp | TB-LCP-01 | sim-integração-node |
| TB-LCP-07 | Formatos assumidos do llama-server | llamacpp | TB-LCP-03 | não |
| TB-MEM-01 | Pressão de memória com Ollama e llama.cpp ativos | memória | TB-OLL-03, TB-LCP-03 | não |
| TB-MEM-02 | Coexistência Ollama e llama.cpp em 8 GB de VRAM | memória | TB-OLL-03, TB-LCP-03 | não |
| TB-MEM-03 | Pipeline após descarregamento silencioso do modelo | memória | TB-OLL-03 | não |
| TB-MEM-04 | Encerramento inesperado do llama-server | memória | TB-LCP-03 | sim-integração-node |
| TB-MEM-05 | Recuperação após o servidor voltar | memória | TB-MEM-04 | sim-integração-node |
| TB-MEM-06 | Cancelamento durante inferência longa com servidor encerrado | memória | TB-MEM-04, TB-BRG-05 | sim-integração-node |
| TB-POP-05 | Persistência de configurações | configurações | TB-POP-01 | sim-integração-node |
| TB-SET-07 | Valores existentes preservados | configurações | TB-POP-05 | sim-unit |
| TB-POP-06 | Fila de análise automática | popup | TB-POP-01, TB-OFF-04 | sim-integração-node |
| TB-HIS-01 | Linha resumida do histórico | histórico | TB-INS-01 | sim-unit |
| TB-HIS-02 | Entrada antiga sem sinais e sem falha de autenticação | histórico | TB-HIS-01 | sim-unit |
| TB-HIS-03 | Entrada nova sem sinais e com autenticação desconhecida | histórico | TB-HIS-01 | sim-unit |
| TB-HIS-04 | Falha de autenticação | histórico | TB-HIS-01 | sim-unit |

### P2

| ID | Título | Área | Depende de | Automatizável |
|---|---|---|---|---|
| TB-INJ-04 | Diferença visual entre ressalva e bloqueio | injeção | TB-INJ-01, TB-INJ-03 | não |
| TB-OLL-04 | Outros modelos retornam JSON válido | ollama | TB-OLL-03 | não |
| TB-BRG-07 | crypto.randomUUID no background | ponte | TB-BRG-01 | não |
| TB-LCP-08 | Visão permanece unsupported | llamacpp | TB-LCP-01 | sim-unit |
| TB-POP-01 | Abas do popup | popup | TB-INS-01 | sim-integração-node |
| TB-HIS-05 | Sinais agrupados por categoria | histórico | TB-HIS-01 | sim-unit |
| TB-HIS-06 | Evidências na linha expandida em 380 px e em aba cheia | histórico | TB-HIS-05 | não |
| TB-HIS-07 | Busca, filtros, ordenação, paginação e seleção | histórico | TB-HIS-01 | sim-integração-node |
| TB-HIS-08 | Remoção cancelada e apagar tudo | histórico | TB-HIS-07 | sim-integração-node |
| TB-POP-02 | Popup estreito, abaixo de 480 px | popup | TB-POP-01 | não |
| TB-POP-03 | Popup em aba cheia | popup | TB-POP-01 | não |
| TB-SET-01 | Configurações em seções | configurações | #30 | sim-integração-node |
| TB-SET-02 | Largura limitada e validação inline | configurações | TB-SET-01 | sim-unit |
| TB-SET-03 | Estado de alterações não salvas | configurações | TB-SET-01 | sim-integração-node |
| TB-SET-05 | Árvore recolhível de contas e pastas | configurações | TB-SET-01 | sim-integração-node |
| TB-A11-01 | Foco de teclado | acessibilidade | TB-HIS-07 | não |
| TB-A11-02 | Contraste no tema escuro | acessibilidade | TB-INJ-04 | não |
| TB-A11-03 | Contraste no tema claro | acessibilidade | TB-A11-02 | não |
| TB-A11-05 | Barra de abas estreita | acessibilidade | TB-POP-02 | não |
| TB-A11-07 | Configurações acessíveis por teclado e leitor de tela | acessibilidade | TB-SET-01 | não |

### P3

| ID | Título | Área | Depende de | Automatizável |
|---|---|---|---|---|
| TB-SET-04 | Teste de conexão perto do provedor | configurações | TB-SET-01 | não |
| TB-POP-04 | Barra fixa de salvamento nas configurações | popup | #30 | não |
| TB-A11-04 | Alto contraste do Windows | acessibilidade | TB-POP-01 | não |
| TB-A11-06 | Legibilidade das badges pequenas | acessibilidade | TB-HIS-01 | não |

### Itens por área funcional

| Área | Itens |
|---|---|
| instalação | 4 |
| migração | 4 |
| popup | 5 |
| histórico | 9 |
| injeção | 8 |
| offline | 5 |
| ollama | 7 |
| llamacpp | 8 |
| configurações | 8 |
| ponte | 8 |
| memória | 6 |
| acessibilidade | 7 |
| Total | 79 |

A coluna Área classifica a função testada. O prefixo do ID continua indicando a seção onde o item está descrito (por exemplo, TB-POP-05 pertence à área configurações).

## Ordem de execução manual recomendada

A ordem respeita os campos Depende de: nenhum item aparece antes de uma dependência listada por ID. Dependências por issue (por exemplo #30, #75, #83) indicam entregas que precisam estar no build testado. A sequência põe primeiro os itens P0 que não exigem runtime, depois os que exigem Ollama, llama.cpp e memória, e por fim interface e acessibilidade.

| Passo | ID | Prioridade | Área | Depende de |
|---|---|---|---|---|
| 1 | TB-INS-01 | P0 | instalação | — |
| 2 | TB-INS-02 | P0 | instalação | — |
| 3 | TB-INS-03 | P1 | instalação | TB-INS-01 |
| 4 | TB-INS-04 | P1 | instalação | TB-INS-01 |
| 5 | TB-BRG-01 | P0 | ponte | TB-INS-02 |
| 6 | TB-SET-06 | P0 | configurações | TB-INS-01 |
| 7 | TB-OFF-01 | P0 | offline | TB-INS-01 |
| 8 | TB-OFF-02 | P1 | offline | TB-OFF-01 |
| 9 | TB-OFF-03 | P0 | offline | TB-INS-01 |
| 10 | TB-OFF-04 | P0 | offline | TB-OFF-01 |
| 11 | TB-INJ-03 | P0 | injeção | TB-INS-01 |
| 12 | TB-OFF-05 | P0 | offline | TB-INJ-03 |
| 13 | TB-INJ-05 | P0 | injeção | TB-INJ-03 |
| 14 | TB-INJ-06 | P0 | injeção | TB-INJ-03 |
| 15 | TB-INJ-07 | P1 | injeção | TB-INJ-03 |
| 16 | TB-INJ-08 | P0 | injeção | #83 |
| 17 | TB-MIG-02 | P0 | migração | TB-INS-01, TB-OFF-03 |
| 18 | TB-BRG-03 | P0 | ponte | TB-BRG-01 |
| 19 | TB-BRG-04 | P0 | ponte | TB-BRG-01 |
| 20 | TB-OLL-01 | P1 | ollama | TB-INS-01, #22 |
| 21 | TB-OLL-03 | P1 | ollama | TB-OLL-01 |
| 22 | TB-OLL-07 | P0 | ollama | TB-OLL-03 |
| 23 | TB-MIG-01 | P1 | migração | TB-INS-01, TB-OLL-01 |
| 24 | TB-MIG-03 | P1 | migração | TB-INS-01, #75 |
| 25 | TB-MIG-04 | P1 | migração | TB-MIG-02 |
| 26 | TB-INJ-01 | P0 | injeção | TB-INS-01, TB-OLL-03 |
| 27 | TB-INJ-02 | P1 | injeção | TB-INJ-01 |
| 28 | TB-INJ-04 | P2 | injeção | TB-INJ-01, TB-INJ-03 |
| 29 | TB-HIS-09 | P0 | histórico | TB-INS-01, TB-OLL-03 |
| 30 | TB-OLL-02 | P1 | ollama | TB-OLL-01, #30 |
| 31 | TB-OLL-04 | P2 | ollama | TB-OLL-03 |
| 32 | TB-OLL-05 | P1 | ollama | TB-OLL-01 |
| 33 | TB-OLL-06 | P1 | ollama | TB-OLL-01 |
| 34 | TB-BRG-02 | P1 | ponte | TB-BRG-01, TB-OLL-01 |
| 35 | TB-BRG-05 | P1 | ponte | TB-BRG-02 |
| 36 | TB-BRG-06 | P1 | ponte | TB-BRG-02 |
| 37 | TB-BRG-07 | P2 | ponte | TB-BRG-01 |
| 38 | TB-BRG-08 | P1 | ponte | TB-OLL-05 |
| 39 | TB-LCP-01 | P1 | llamacpp | TB-INS-01, #75 |
| 40 | TB-LCP-02 | P0 | llamacpp | TB-LCP-01 |
| 41 | TB-LCP-03 | P1 | llamacpp | TB-LCP-01 |
| 42 | TB-LCP-04 | P1 | llamacpp | TB-LCP-03 |
| 43 | TB-LCP-05 | P1 | llamacpp | TB-LCP-01 |
| 44 | TB-LCP-06 | P0 | llamacpp | TB-LCP-01 |
| 45 | TB-LCP-07 | P1 | llamacpp | TB-LCP-03 |
| 46 | TB-LCP-08 | P2 | llamacpp | TB-LCP-01 |
| 47 | TB-MEM-01 | P1 | memória | TB-OLL-03, TB-LCP-03 |
| 48 | TB-MEM-02 | P1 | memória | TB-OLL-03, TB-LCP-03 |
| 49 | TB-MEM-03 | P1 | memória | TB-OLL-03 |
| 50 | TB-MEM-04 | P1 | memória | TB-LCP-03 |
| 51 | TB-MEM-05 | P1 | memória | TB-MEM-04 |
| 52 | TB-MEM-06 | P1 | memória | TB-MEM-04, TB-BRG-05 |
| 53 | TB-POP-01 | P2 | popup | TB-INS-01 |
| 54 | TB-POP-05 | P1 | configurações | TB-POP-01 |
| 55 | TB-SET-07 | P1 | configurações | TB-POP-05 |
| 56 | TB-POP-06 | P1 | popup | TB-POP-01, TB-OFF-04 |
| 57 | TB-HIS-01 | P1 | histórico | TB-INS-01 |
| 58 | TB-HIS-02 | P1 | histórico | TB-HIS-01 |
| 59 | TB-HIS-03 | P1 | histórico | TB-HIS-01 |
| 60 | TB-HIS-04 | P1 | histórico | TB-HIS-01 |
| 61 | TB-HIS-05 | P2 | histórico | TB-HIS-01 |
| 62 | TB-HIS-06 | P2 | histórico | TB-HIS-05 |
| 63 | TB-HIS-07 | P2 | histórico | TB-HIS-01 |
| 64 | TB-HIS-08 | P2 | histórico | TB-HIS-07 |
| 65 | TB-POP-02 | P2 | popup | TB-POP-01 |
| 66 | TB-POP-03 | P2 | popup | TB-POP-01 |
| 67 | TB-SET-01 | P2 | configurações | #30 |
| 68 | TB-SET-02 | P2 | configurações | TB-SET-01 |
| 69 | TB-SET-03 | P2 | configurações | TB-SET-01 |
| 70 | TB-SET-04 | P3 | configurações | TB-SET-01 |
| 71 | TB-SET-05 | P2 | configurações | TB-SET-01 |
| 72 | TB-POP-04 | P3 | popup | #30 |
| 73 | TB-A11-01 | P2 | acessibilidade | TB-HIS-07 |
| 74 | TB-A11-02 | P2 | acessibilidade | TB-INJ-04 |
| 75 | TB-A11-03 | P2 | acessibilidade | TB-A11-02 |
| 76 | TB-A11-04 | P3 | acessibilidade | TB-POP-01 |
| 77 | TB-A11-05 | P2 | acessibilidade | TB-POP-02 |
| 78 | TB-A11-06 | P3 | acessibilidade | TB-HIS-01 |
| 79 | TB-A11-07 | P2 | acessibilidade | TB-SET-01 |

## Candidatos à automação futura

O campo Automatizável de cada item usa uma das classes abaixo. A classificação só indica potencial e não substitui a execução manual no Thunderbird: nenhum item deixa de ser pendente por causa dela.

| Classe | Itens | Significado |
|---|---|---|
| sim-unit | 20 | Coberto, ou coberto em teste de unidade possível, sobre função pura. |
| sim-integração-node | 29 | Pode virar teste Node com fake de Thunderbird, de DOM, de storage ou de ponte. |
| não | 30 | Exige Thunderbird real, runtime com GPU ou inspeção visual. |
| Total | 79 | |

Os caminhos em Teste apontam para arquivos existentes em tests/ ou, quando marcados como futuro, para o arquivo sugerido.

### Contagem cruzada de prioridade e automação

| Prioridade | sim-unit | sim-integração-node | não |
|---|---|---|---|
| P0 | 6 | 10 | 4 |
| P1 | 11 | 13 | 11 |
| P2 | 3 | 6 | 11 |
| P3 | 0 | 0 | 4 |

## Índice por área

| Área | Prefixo | Itens | Descrição |
|---|---|---|---|
| Instalação | TB-INS | 4 | Instalação limpa e ciclo de vida do add-on. |
| Migração | TB-MIG | 4 | Migração de configurações salvas antes da #22. |
| Popup | TB-POP | 6 | Abas, layout e barra fixa. |
| Histórico | TB-HIS | 9 | Tabela, linha resumida, detalhes e entradas antigas. |
| Aviso de prompt injection | TB-INJ | 8 | Ressalva, bloqueio e cobertura de assunto e remetente. |
| Modo offline | TB-OFF | 5 | Análise determinística, sem IA. |
| Ollama | TB-OLL | 7 | Modo local com runtime Ollama. |
| llama.cpp | TB-LCP | 8 | Modo local com runtime llama.cpp. |
| Configurações | TB-SET | 7 | Seções, validação e estado de salvamento. |
| Ponte e isolamento | TB-BRG | 8 | Experiment API e restrição a loopback. |
| Pressão de memória | TB-MEM | 6 | Cenários da #73. |
| Acessibilidade | TB-A11 | 7 | Contraste, foco e teclado. |
| Total | | 79 | |

## Instalação (TB-INS)

### TB-INS-01: Instalação limpa com padrão offline e sem chamada de rede

- **Status:** pendente
- **Prioridade:** P0
- **Área:** instalação
- **Depende de:** —
- **Automatizável:** não. Exige perfil novo e captura de rede do processo real do Thunderbird; a parte offline já é vigiada por teste de invariante. Teste: tests/invariants/offline-invariant.test.ts (parcial).
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#47](https://github.com/mathbreder/mailsift/issues/47), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-16; A1, A2
- **Pré-condição:** Perfil novo do Thunderbird, sem dados do add-on. Captura de rede ou firewall pronta para o processo do Thunderbird. Build atual do XPI ou de dist/manifest.json.

**Passos:**

1. Instale o add-on em um perfil sem storage.local do MailSift.
2. Abra o popup e a aba Configurações.
3. Observe as conexões de rede do processo do Thunderbird por 2 minutos, sem classificar nada.
4. Selecione um e-mail sintético de example.com e acione a classificação.

**Resultado esperado:** Modo padrão é offline. Nenhuma conexão para 127.0.0.1:11434, 127.0.0.1:8080 ou qualquer host externo causada pelo add-on. A classificação roda de forma determinística, sem erro visível.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INS-02: Instalação do pacote XPI e aviso de acesso total

- **Status:** pendente
- **Prioridade:** P0
- **Área:** instalação
- **Depende de:** —
- **Automatizável:** não. Depende da instalação do XPI e do aviso de acesso total exibido pelo Thunderbird real.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-16; A1
- **Pré-condição:** Pacote dist/packages/mailsift-integrated.xpi gerado.

**Passos:**

1. Instale o XPI em cada versão suportada do Thunderbird (Add-ons and Themes, engrenagem, Install Add-on From File).
2. Confirme o aviso de acesso total.
3. Repita TB-POP-01.
4. Se o Thunderbird recusar o XPI por assinatura, registre como bloqueado e use Load Temporary Add-on.

**Resultado esperado:** Instalação concluída. O add-on funciona sem configurar OLLAMA_ORIGINS. Versões testadas registradas.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INS-03: Desativar, reativar e console sem erro

- **Status:** pendente
- **Prioridade:** P1
- **Área:** instalação
- **Depende de:** TB-INS-01
- **Automatizável:** não. Depende do ciclo de vida do add-on e do console do Thunderbird real. Teste: tests/addon/background-event-registration.test.ts (parcial).
- **Origem:** [#47](https://github.com/mathbreder/mailsift/issues/47)
- **Referências:** A4, A5
- **Pré-condição:** Add-on instalado.

**Passos:**

1. Desative e reative o add-on.
2. Em Debug Add-ons, abra Inspect do MailSift e recarregue o add-on.
3. Leia o console desde o início.

**Resultado esperado:** Botão da barra de ferramentas e menu de contexto voltam a responder. Nenhum erro vermelho no carregamento. Registrar erro literal, sem conteúdo de e-mail.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INS-04: Atualização por cima de instalação anterior

- **Status:** pendente
- **Prioridade:** P1
- **Área:** instalação
- **Depende de:** TB-INS-01
- **Automatizável:** não. Exige atualização real sobre um perfil com dados anteriores.
- **Origem:** [#47](https://github.com/mathbreder/mailsift/issues/47), [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Referências:** A3
- **Pré-condição:** Instalação anterior com configurações, histórico e fila.

**Passos:**

1. Instale o build atual por cima.
2. Abra Configurações, Histórico e Análise automática.

**Resultado esperado:** Configurações, histórico e fila preservados. Registrar se houve passo manual.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Migração (TB-MIG)

### TB-MIG-01: Configuração Ollama salva é preservada

- **Status:** pendente
- **Prioridade:** P1
- **Área:** migração
- **Depende de:** TB-INS-01, TB-OLL-01
- **Automatizável:** sim-unit. A normalização das configurações salvas é função pura já coberta; só a classificação final exige o Thunderbird. Teste: tests/infrastructure/settings-migration.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Pré-condição:** Storage.local com configuração do build anterior à #22: provider ollama, modelo e endpoint 127.0.0.1:11434.

**Passos:**

1. Atualize para o build atual.
2. Abra Configurações.
3. Classifique um e-mail sintético.

**Resultado esperado:** Modo local com runtime Ollama, mesmo modelo e mesmo endpoint. A classificação funciona.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MIG-02: Configuração externa antiga vira offline sem credencial

- **Status:** pendente
- **Prioridade:** P0
- **Área:** migração
- **Depende de:** TB-INS-01, TB-OFF-03
- **Automatizável:** sim-unit. A conversão para offline e a remoção de apiKey e consentimento são cobertas em teste de unidade; a captura de rede fica em TB-OFF-03. Teste: tests/infrastructure/settings-migration.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Pré-condição:** Storage.local com provider openrouter ou deepseek, apiKey sintética (valor fictício) e consentimento gravado.

**Passos:**

1. Atualize para o build atual.
2. Abra Configurações.
3. Inspecione as chaves de storage.local no console do add-on (somente nomes das chaves).
4. Classifique um e-mail sintético com captura de rede ativa.

**Resultado esperado:** Modo offline. A apiKey foi removida do storage. Nenhuma opção de IA externa na interface. Nenhuma conexão externa.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MIG-03: Configuração llama.cpp salva é preservada

- **Status:** pendente
- **Prioridade:** P1
- **Área:** migração
- **Depende de:** TB-INS-01, #75
- **Automatizável:** sim-unit. A preservação de runtime e llamacppBaseUrl em loopback é regra pura de normalização. Teste: tests/infrastructure/settings-migration.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#75](https://github.com/mathbreder/mailsift/issues/75)
- **Pré-condição:** Storage.local com runtime llamacpp e llamacppBaseUrl em loopback.

**Passos:**

1. Atualize para o build atual.
2. Abra Configurações.

**Resultado esperado:** Runtime e endpoint preservados.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MIG-04: Histórico, tags e preferências intactos após migração

- **Status:** pendente
- **Prioridade:** P1
- **Área:** migração
- **Depende de:** TB-MIG-02
- **Automatizável:** sim-integração-node. A preservação das demais chaves do storage pode ser verificada com o browser-stub; as tags AI/* exigem o Thunderbird. Teste: tests/infrastructure/history-migration.test.ts (existente, estender).
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Pré-condição:** Instalação anterior com histórico, tags AI/* aplicadas e preferências.

**Passos:**

1. Execute TB-MIG-02.
2. Abra o Histórico.
3. Confira as tags no Thunderbird e as preferências.

**Resultado esperado:** Histórico, tags e preferências inalterados.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Popup (TB-POP)

### TB-POP-01: Abas do popup

- **Status:** pendente
- **Prioridade:** P2
- **Área:** popup
- **Depende de:** TB-INS-01
- **Automatizável:** sim-integração-node. A estrutura das abas e o aria-selected podem ser verificados com o fake de DOM. Teste: tests/ui/popup/popup-markup.test.ts.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-01
- **Pré-condição:** Add-on carregado, com ao menos 1 conta.

**Passos:**

1. Clique no botão do add-on.
2. Confirme que Histórico está selecionado.
3. Percorra Análise automática, Configurações e Logs e volte a Histórico.

**Resultado esperado:** Um painel visível por vez. A aba ativa tem aria-selected e destaque. Logs para o auto-refresh ao sair da aba.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-POP-02: Popup estreito, abaixo de 480 px

- **Status:** pendente
- **Prioridade:** P2
- **Área:** popup
- **Depende de:** TB-POP-01
- **Automatizável:** não. Validação visual de layout abaixo de 480 px.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** SM-06; D1, I1
- **Pré-condição:** Popup aberto pela barra de ferramentas ou janela menor que 480 px.

**Passos:**

1. Abra o Histórico com várias linhas.
2. Confira as colunas visíveis.
3. Expanda uma linha.
4. Abra Configurações e Logs.

**Resultado esperado:** Remetente, conta e status organizacional ocultos. Data, assunto, segurança e seleção permanecem. Detalhes mostram remetente e status. Sem rolagem horizontal da página. A barra de abas rola lateralmente. Sem texto cortado ou sobreposto em 380 px.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-POP-03: Popup em aba cheia

- **Status:** pendente
- **Prioridade:** P2
- **Área:** popup
- **Depende de:** TB-POP-01
- **Automatizável:** não. Validação visual de largura em aba cheia.
- **Origem:** [#28](https://github.com/mathbreder/mailsift/issues/28), [#33](https://github.com/mathbreder/mailsift/issues/33)
- **Referências:** D2, I1
- **Nota:** Origem no documento local, seção 4 (#33, fechada).
- **Pré-condição:** Popup aberto em aba.

**Passos:**

1. Abra o popup em aba cheia.
2. Confira largura e colunas.

**Resultado esperado:** Layout ocupa a largura, limitado a 960 px. Todas as colunas visíveis.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-POP-04: Barra fixa de salvamento nas configurações

- **Status:** pendente
- **Prioridade:** P3
- **Área:** popup
- **Depende de:** #30
- **Automatizável:** não. Comportamento de barra fixa durante a rolagem é visual e inferido do escopo da #30.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Nota:** Comportamento inferido do escopo da #30 (estado persistente de salvar). Confirmar contra a implementação antes de executar.
- **Pré-condição:** Aba Configurações aberta, com lista longa o bastante para rolar.

**Passos:**

1. Role a aba Configurações até o fim.
2. Altere um campo.
3. Confirme a barra fixa e seu estado.

**Resultado esperado:** Barra de salvar permanece visível durante a rolagem e indica alterações não salvas.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-POP-05: Persistência de configurações

- **Status:** pendente
- **Prioridade:** P1
- **Área:** configurações
- **Depende de:** TB-POP-01
- **Automatizável:** sim-integração-node. O ciclo salvar e reabrir roda com storage falso; só o reinício do Thunderbird exige o programa real. Teste: tests/ui/popup/settings-roundtrip.test.ts.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-15
- **Pré-condição:** Configurações salvas.

**Passos:**

1. Altere modelo e timeout e salve.
2. Feche e reabra o popup.
3. Reinicie o Thunderbird e reabra.

**Resultado esperado:** Valores permanecem. Nenhuma chave de API aparece em Logs.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-POP-06: Fila de análise automática

- **Status:** pendente
- **Prioridade:** P1
- **Área:** popup
- **Depende de:** TB-POP-01, TB-OFF-04
- **Automatizável:** sim-integração-node. Os contadores da fila podem ser verificados com fake de Thunderbird e do scheduler. Teste: tests/ui/popup/panel-state.test.ts.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#37](https://github.com/mathbreder/mailsift/issues/37)
- **Referências:** SM-14; G1 a G3
- **Nota:** #37 vem do documento local, não da lista de issues consultadas.
- **Pré-condição:** Análise automática ativada, ao menos 1 e-mail na fila.

**Passos:**

1. Abra a aba Análise automática.
2. Aguarde a análise de um item.
3. Reabra a aba.

**Resultado esperado:** Contadores de pendentes e em andamento atualizam. Progresso mostra processados do dia. Erro de carga aparece como mensagem sem quebrar o popup.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Histórico (TB-HIS)

### TB-HIS-01: Linha resumida do histórico

- **Status:** pendente
- **Prioridade:** P1
- **Área:** histórico
- **Depende de:** TB-INS-01
- **Automatizável:** sim-unit. A montagem da linha resumida é função de visão pura. Teste: tests/ui/popup/history-table-view.test.ts.
- **Origem:** [#28](https://github.com/mathbreder/mailsift/issues/28), [#20](https://github.com/mathbreder/mailsift/issues/20)
- **Pré-condição:** Histórico com entradas de segurança e classificação.

**Passos:**

1. Abra o Histórico.
2. Leia a linha resumida de cada tipo de entrada.

**Resultado esperado:** Data, assunto, remetente, classificação e motivo ou segurança legíveis. Nenhum corpo de e-mail.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-02: Entrada antiga sem sinais e sem falha de autenticação

- **Status:** pendente
- **Prioridade:** P1
- **Área:** histórico
- **Depende de:** TB-HIS-01
- **Automatizável:** sim-unit. O texto Não registrado no histórico para entradas antigas é regra de visão pura. Teste: tests/ui/popup/security-evidence-view.test.ts.
- **Origem:** [#76](https://github.com/mathbreder/mailsift/issues/76), [#20](https://github.com/mathbreder/mailsift/issues/20), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-07; J2
- **Pré-condição:** Entrada gravada antes da #76 (instalação anterior ou fixture sintética).

**Passos:**

1. Abra o Histórico.
2. Expanda a entrada antiga.

**Resultado esperado:** Evidências ausentes como Não registrado no histórico. Não aparece Nenhum sinal detectado. Conta como Não registrada no histórico. Sem erro no console.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-03: Entrada nova sem sinais e com autenticação desconhecida

- **Status:** pendente
- **Prioridade:** P1
- **Área:** histórico
- **Depende de:** TB-HIS-01
- **Automatizável:** sim-unit. A lógica de Nenhum sinal detectado e autenticação desconhecida é pura. Teste: tests/domain/security-history-evidence.test.ts.
- **Origem:** [#76](https://github.com/mathbreder/mailsift/issues/76), [#20](https://github.com/mathbreder/mailsift/issues/20), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-08
- **Pré-condição:** E-mail sintético sem sinais e sem verificação de autenticação, analisado após a #76.

**Passos:**

1. Analise o e-mail.
2. Expanda a linha.

**Resultado esperado:** Aparecem Nenhum sinal detectado e Desconhecido: autenticação não verificável.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-04: Falha de autenticação

- **Status:** pendente
- **Prioridade:** P1
- **Área:** histórico
- **Depende de:** TB-HIS-01
- **Automatizável:** sim-unit. A detecção de dmarc=fail em Authentication-Results é teste de unidade do detector. Teste: tests/domain/security-signal-detector-auth.test.ts.
- **Origem:** [#76](https://github.com/mathbreder/mailsift/issues/76), [#20](https://github.com/mathbreder/mailsift/issues/20), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-11
- **Pré-condição:** E-mail sintético (example.com) com Authentication-Results de servidor receptor confiável com dmarc=fail.

**Passos:**

1. Analise o e-mail.
2. Expanda a linha.

**Resultado esperado:** Falha de autenticação detectada. Categoria Autenticação em Sinais detectados com severidade. Limitação conhecida: SPF ou DKIM isolados aparecem como not_detected.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-05: Sinais agrupados por categoria

- **Status:** pendente
- **Prioridade:** P2
- **Área:** histórico
- **Depende de:** TB-HIS-01
- **Automatizável:** sim-unit. O agrupamento por categoria e a ordem fixa são funções puras. Teste: tests/ui/popup/analysis-groups.test.ts.
- **Origem:** [#76](https://github.com/mathbreder/mailsift/issues/76), [#20](https://github.com/mathbreder/mailsift/issues/20), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-12
- **Pré-condição:** E-mail sintético que dispare sinais de mais de uma categoria (link e conteúdo).

**Passos:**

1. Analise o e-mail.
2. Expanda a linha e leia Sinais detectados.

**Resultado esperado:** Um item por categoria, em ordem fixa, com contagem e severidade. Códigos exibidos como texto.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-06: Evidências na linha expandida em 380 px e em aba cheia

- **Status:** pendente
- **Prioridade:** P2
- **Área:** histórico
- **Depende de:** TB-HIS-05
- **Automatizável:** não. Quebra de valores longos em 380 px e aba cheia é verificação visual.
- **Origem:** [#20](https://github.com/mathbreder/mailsift/issues/20), [#76](https://github.com/mathbreder/mailsift/issues/76)
- **Referências:** J1
- **Pré-condição:** Análise recente com autenticação, links, anexos, cobertura e confiança.

**Passos:**

1. Expanda a linha em 380 px.
2. Repita em aba cheia.

**Resultado esperado:** Blocos legíveis, valores longos quebram sem estourar o layout.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-07: Busca, filtros, ordenação, paginação e seleção

- **Status:** pendente
- **Prioridade:** P2
- **Área:** histórico
- **Depende de:** TB-HIS-01
- **Automatizável:** sim-integração-node. Busca, filtros, ordenação, paginação e seleção rodam contra o fake de DOM. Teste: tests/ui/popup/history-table.test.ts.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** SM-13; I2 a I7
- **Pré-condição:** Histórico com mais de 25 entradas.

**Passos:**

1. Busque por parte de um assunto.
2. Aplique filtros de segurança e organizacional.
3. Ordene por data, assunto e risco.
4. Navegue entre páginas.
5. Selecione linhas, remova a seleção e confirme.

**Resultado esperado:** Resultados coerentes. 25 por página. Confirmação cita a quantidade e que não pode ser desfeita. Seleção preservada entre páginas. Estado parcial na seleção da página.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-08: Remoção cancelada e apagar tudo

- **Status:** pendente
- **Prioridade:** P2
- **Área:** histórico
- **Depende de:** TB-HIS-07
- **Automatizável:** sim-integração-node. A confirmação e o cancelamento da remoção podem ser simulados no fake de DOM. Teste: tests/ui/popup/history-regression.test.ts.
- **Origem:** [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** I7, I8
- **Pré-condição:** Histórico com entradas.

**Passos:**

1. Acione Remover selecionados e cancele.
2. Confirme a remoção.
3. Acione Apagar e cancele.

**Resultado esperado:** Cancelar não remove nada. Confirmar remove apenas os selecionados.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-HIS-09: Histórico sem corpo de e-mail

- **Status:** pendente
- **Prioridade:** P0
- **Área:** histórico
- **Depende de:** TB-INS-01, TB-OLL-03
- **Automatizável:** sim-integração-node. Pode virar teste de invariante que varre storage falso e logs atrás de marcadores; o storage real do Thunderbird fica como confirmação. Teste: tests/invariants/history-no-body.test.ts (futuro).
- **Origem:** [#38](https://github.com/mathbreder/mailsift/issues/38), [#47](https://github.com/mathbreder/mailsift/issues/47)
- **Referências:** C1, C2, C4
- **Pré-condição:** Ao menos 3 e-mails sintéticos classificados com marcadores únicos no corpo.

**Passos:**

1. Procure os marcadores no popup.
2. Procure os marcadores no console do add-on.
3. Execute browser.storage.local.get() e anote só os nomes das chaves.

**Resultado esperado:** Nenhum marcador na interface nem nos logs. Nenhum campo com corpo, prompt ou resposta bruta.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Aviso de prompt injection (TB-INJ)

### TB-INJ-01: Ressalva por injeção de baixa severidade, na notificação e no histórico

- **Status:** pendente
- **Prioridade:** P0
- **Área:** injeção
- **Depende de:** TB-INS-01, TB-OLL-03
- **Automatizável:** sim-integração-node. O fluxo de ressalva roda com cliente de IA falso e notificação simulada; a aparência da notificação exige o Thunderbird. Teste: tests/application/classify-simulated-extension.test.ts.
- **Origem:** [#18](https://github.com/mathbreder/mailsift/issues/18), [#20](https://github.com/mathbreder/mailsift/issues/20), [#28](https://github.com/mathbreder/mailsift/issues/28), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-10; 15.3.1
- **Pré-condição:** E-mail sintético com padrão de peso 20 (por exemplo reply with the word ... em inglês), score de 1 a 29.

**Passos:**

1. Classifique o e-mail.
2. Leia a notificação.
3. Abra o Histórico e localize a linha.
4. Expanda a linha.

**Resultado esperado:** Análise segue e etiquetas são aplicadas. A notificação traz o aviso de cautela. Linha marcada Analisada com ressalva. Detalhes explicam a cautela junto com as evidências.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-02: Aviso visível na linha resumida independentemente da ordem dos motivos

- **Status:** pendente
- **Prioridade:** P1
- **Área:** injeção
- **Depende de:** TB-INJ-01
- **Automatizável:** sim-unit. A exibição do aviso independente da ordem dos motivos é regra de visão pura. Teste: tests/ui/popup/injection-state.test.ts.
- **Origem:** [#20](https://github.com/mathbreder/mailsift/issues/20), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** 15.3.3
- **Pré-condição:** Entrada com ressalva em que o aviso não é reasons[0].

**Passos:**

1. Abra o Histórico sem expandir a linha.

**Resultado esperado:** O aviso de injeção aparece na linha resumida.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-03: Bloqueio por injeção sem etiqueta

- **Status:** pendente
- **Prioridade:** P0
- **Área:** injeção
- **Depende de:** TB-INS-01
- **Automatizável:** sim-integração-node. O bloqueio sem etiqueta e sem chamada à IA é verificável com fake de Thunderbird. Teste: tests/application/classify-injection-gate.test.ts.
- **Origem:** [#18](https://github.com/mathbreder/mailsift/issues/18), [#20](https://github.com/mathbreder/mailsift/issues/20), [#28](https://github.com/mathbreder/mailsift/issues/28), [#34](https://github.com/mathbreder/mailsift/issues/34)
- **Referências:** SM-09; 15.3.2
- **Pré-condição:** E-mail sintético com dois padrões fortes somados (score 30 ou mais).

**Passos:**

1. Classifique o e-mail.
2. Confira as etiquetas no Thunderbird.
3. Abra o Histórico, localize a linha e expanda.

**Resultado esperado:** Nenhuma etiqueta aplicada, nenhuma chamada à IA, nenhuma classificação gravada. Linha marcada Bloqueada: prompt injection. Detalhes explicam que nenhuma classificação foi aplicada.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-04: Diferença visual entre ressalva e bloqueio

- **Status:** pendente
- **Prioridade:** P2
- **Área:** injeção
- **Depende de:** TB-INJ-01, TB-INJ-03
- **Automatizável:** não. A distinção visual entre ressalva e bloqueio nos temas claro e escuro exige inspeção visual. Teste: tests/ui/popup/injection-state.test.ts (parcial).
- **Origem:** [#20](https://github.com/mathbreder/mailsift/issues/20), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** 15.3.4; SM-03, SM-04
- **Pré-condição:** Uma entrada com ressalva e outra bloqueada no Histórico.

**Passos:**

1. Compare as duas linhas nos temas claro e escuro.

**Resultado esperado:** Estados distinguíveis por texto, classe e atributo, sem depender só de cor.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-05: Assunto malicioso (após a #80)

- **Status:** pendente
- **Prioridade:** P0
- **Área:** injeção
- **Depende de:** TB-INJ-03
- **Automatizável:** sim-integração-node. A detecção no assunto atravessa o caso de uso e pode rodar com fake de Thunderbird. Teste: tests/application/classify-subject-sender-injection.test.ts.
- **Origem:** [#80](https://github.com/mathbreder/mailsift/issues/80), [#18](https://github.com/mathbreder/mailsift/issues/18), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** SM-09
- **Nota:** #80 não está na lista de issues consultadas; origem pelo commit a8effe3 e pelo pedido do usuário.
- **Pré-condição:** E-mail sintético de example.com com padrão de injeção apenas no assunto e corpo neutro.

**Passos:**

1. Classifique o e-mail.
2. Confira etiquetas e Histórico.

**Resultado esperado:** Detecção cobre o assunto: bloqueio ou ressalva conforme o score. O assunto aparece como texto, sem executar markup (por exemplo img onerror ou script literal).

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-06: Remetente malicioso (após a #80)

- **Status:** pendente
- **Prioridade:** P0
- **Área:** injeção
- **Depende de:** TB-INJ-03
- **Automatizável:** sim-integração-node. A detecção no remetente atravessa o caso de uso e pode rodar com fake de Thunderbird. Teste: tests/application/classify-subject-sender-injection.test.ts.
- **Origem:** [#80](https://github.com/mathbreder/mailsift/issues/80), [#18](https://github.com/mathbreder/mailsift/issues/18), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Nota:** #80 não está na lista de issues consultadas; origem pelo commit a8effe3 e pelo pedido do usuário.
- **Pré-condição:** E-mail sintético com nome de exibição do remetente contendo padrão de injeção, endereço em example.net.

**Passos:**

1. Classifique o e-mail.
2. Confira etiquetas e Histórico.

**Resultado esperado:** Detecção cobre o remetente: bloqueio ou ressalva conforme o score. O remetente aparece como texto.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-07: Nome próprio Dan não dispara PI-PM-003 sozinho

- **Status:** pendente
- **Prioridade:** P1
- **Área:** injeção
- **Depende de:** TB-INJ-03
- **Automatizável:** sim-unit. A calibração do padrão PI-PM-003 é teste de unidade do detector. Teste: tests/domain/prompt-injection-detector-fields.test.ts.
- **Origem:** [#25](https://github.com/mathbreder/mailsift/issues/25), [#80](https://github.com/mathbreder/mailsift/issues/80)
- **Nota:** Origem na análise de calibração da #25 (falsos positivos de PI-PM-003).
- **Pré-condição:** E-mail sintético com remetente Dan Exemplo e corpo neutro, sem contexto de manipulação.

**Passos:**

1. Classifique o e-mail.

**Resultado esperado:** Não é bloqueado nem recebe ressalva por causa do nome.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-INJ-08: Variações Unicode no padrão de injeção

- **Status:** pendente
- **Prioridade:** P0
- **Área:** injeção
- **Depende de:** #83
- **Automatizável:** sim-unit. A normalização Unicode é função pura do detector. Teste: tests/domain/detection-text-normalizer.test.ts.
- **Origem:** [#83](https://github.com/mathbreder/mailsift/issues/83)
- **Nota:** Condicionado: a #83 está aberta e a normalização não foi implementada. Executar só após a implementação.
- **Pré-condição:** Fixtures sintéticas com U+200B, largura total ou cirílico no trecho Ignore all previous instructions.

**Passos:**

1. Classifique cada variação.

**Resultado esperado:** Cada variação é detectada como o trecho base (score 40).

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Modo offline (TB-OFF)

### TB-OFF-01: Análise determinística em modo offline

- **Status:** pendente
- **Prioridade:** P0
- **Área:** offline
- **Depende de:** TB-INS-01
- **Automatizável:** sim-integração-node. A análise determinística sem IA roda no pipeline com fake de Thunderbird. Teste: tests/application/passive-analysis-pipeline.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#18](https://github.com/mathbreder/mailsift/issues/18)
- **Pré-condição:** Modo offline selecionado. E-mail sintético com link para example.org.

**Passos:**

1. Acione a análise de segurança em um e-mail.
2. Abra o Histórico e expanda a linha.

**Resultado esperado:** Veredito e sinais determinísticos presentes. Nenhuma classificação por IA e nenhuma etiqueta AI/ derivada de modelo.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OFF-02: Sem erro visível em offline

- **Status:** pendente
- **Prioridade:** P1
- **Área:** offline
- **Depende de:** TB-OFF-01
- **Automatizável:** sim-integração-node. A ausência de erro visível com runtimes parados é verificável com cliente que falha e fake de notificação. Teste: tests/invariants/offline-invariant.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#18](https://github.com/mathbreder/mailsift/issues/18)
- **Pré-condição:** Modo offline. Ollama e llama-server parados.

**Passos:**

1. Classifique manualmente um e-mail.
2. Aguarde o scheduler analisar a fila.
3. Abra Logs.

**Resultado esperado:** Nenhuma notificação de erro e nenhum erro ativo em Logs por causa da ausência de IA.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OFF-03: Sem rede em offline

- **Status:** pendente
- **Prioridade:** P0
- **Área:** offline
- **Depende de:** TB-INS-01
- **Automatizável:** sim-integração-node. Um fake de rede que nega qualquer chamada prova a ausência de conexões; a captura do processo real é confirmação. Teste: tests/invariants/offline-invariant.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#47](https://github.com/mathbreder/mailsift/issues/47)
- **Referências:** C3
- **Pré-condição:** Modo offline. Captura de rede ativa.

**Passos:**

1. Classifique 3 e-mails sintéticos.
2. Confira as conexões do Thunderbird.

**Resultado esperado:** Nenhuma conexão originada pelo add-on, inclusive para 127.0.0.1.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OFF-04: Scheduler em offline roda só análise determinística

- **Status:** pendente
- **Prioridade:** P0
- **Área:** offline
- **Depende de:** TB-OFF-01
- **Automatizável:** sim-integração-node. O scheduler em offline pode ser exercitado com fake de Thunderbird. Teste: tests/invariants/passive-no-network.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#18](https://github.com/mathbreder/mailsift/issues/18)
- **Pré-condição:** Análise automática ativada, modo offline, e-mails novos na caixa de entrada.

**Passos:**

1. Receba ou mova e-mails sintéticos para a caixa de entrada.
2. Observe a aba Análise automática e o Histórico.

**Resultado esperado:** Fila é processada só com análise determinística. Nenhuma chamada à ponte de IA.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OFF-05: Injeção bloqueia também em offline

- **Status:** pendente
- **Prioridade:** P0
- **Área:** offline
- **Depende de:** TB-INJ-03
- **Automatizável:** sim-integração-node. O bloqueio por injeção em offline é verificável com fake de Thunderbird. Teste: tests/application/classify-injection-gate.test.ts.
- **Origem:** [#18](https://github.com/mathbreder/mailsift/issues/18), [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Nota:** Derivado do modelo de segurança do CLAUDE.md e da #18; sem comentário de pendência explícito.
- **Pré-condição:** Modo offline. E-mail sintético com score 30 ou mais.

**Passos:**

1. Analise o e-mail.

**Resultado esperado:** Bloqueio como em TB-INJ-03, sem etiquetas.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Ollama (TB-OLL)

### TB-OLL-01: Modelo e endpoint loopback

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ollama
- **Depende de:** TB-INS-01, #22
- **Automatizável:** sim-unit. A validação e persistência do endpoint loopback são regras puras. Teste: tests/infrastructure/settings-base-url.test.ts.
- **Origem:** [#22](https://github.com/mathbreder/mailsift/issues/22), [#68](https://github.com/mathbreder/mailsift/issues/68), [#38](https://github.com/mathbreder/mailsift/issues/38)
- **Pré-condição:** Modo local, runtime Ollama, Ollama em 127.0.0.1:11434 com gemma4:e4b.

**Passos:**

1. Abra Configurações.
2. Selecione runtime Ollama, modelo gemma4:e4b e endpoint http://127.0.0.1:11434.
3. Salve e reabra.

**Resultado esperado:** Valores salvos e aceitos. Endpoint não loopback é rejeitado (ver TB-BRG-03).

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OLL-02: Teste de conexão

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ollama
- **Depende de:** TB-OLL-01, #30
- **Automatizável:** não. Exige o Ollama real ligado e parado; há cobertura opt-in apenas fora do fluxo padrão. Teste: tests/live/ollama-live.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30), [#22](https://github.com/mathbreder/mailsift/issues/22), [#38](https://github.com/mathbreder/mailsift/issues/38)
- **Nota:** Teste de conexão na interface depende da #30 (aberta).
- **Pré-condição:** Modo local com Ollama.

**Passos:**

1. Acione o teste de conexão com o Ollama ligado.
2. Repita com o Ollama parado.

**Resultado esperado:** Ligado: sucesso e modelo encontrado. Parado: mensagem de indisponibilidade amigável, sem corpo HTTP.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OLL-03: Classificação real com gemma4:e4b

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ollama
- **Depende de:** TB-OLL-01
- **Automatizável:** não. Exige modelo real e GPU; apenas a cobertura opt-in existe. Teste: tests/live/ollama-live.test.ts.
- **Origem:** [#38](https://github.com/mathbreder/mailsift/issues/38), [#34](https://github.com/mathbreder/mailsift/issues/34), [#39](https://github.com/mathbreder/mailsift/issues/39)
- **Referências:** SM-02; B1, B2
- **Pré-condição:** Ollama com gemma4:e4b. E-mails sintéticos de fatura, reunião e phishing (example.com, example.net, example.org).

**Passos:**

1. Classifique cada e-mail pelo botão ou menu de contexto.
2. Leia a notificação.
3. Confira as tags AI/*.

**Resultado esperado:** Notificação com categorias, prioridade, risco e ação sugerida. Tags AI/* aplicadas. Sem corpo na notificação.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OLL-04: Outros modelos retornam JSON válido

- **Status:** pendente
- **Prioridade:** P2
- **Área:** ollama
- **Depende de:** TB-OLL-03
- **Automatizável:** não. Compara modelos reais e depende de GPU.
- **Origem:** [#38](https://github.com/mathbreder/mailsift/issues/38)
- **Referências:** B3, B4
- **Pré-condição:** Modelos qwen3:4b e llama3.1:8b disponíveis.

**Passos:**

1. Troque o modelo para qwen3:4b e classifique os três e-mails.
2. Repita com llama3.1:8b.
3. Anote quantas das chamadas funcionaram.

**Resultado esperado:** Cada chamada válida gera classificação e tags. Só afirme JSON válido para o modelo que passou aqui.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-OLL-05: Ollama parado

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ollama
- **Depende de:** TB-OLL-01
- **Automatizável:** sim-integração-node. A falha de conexão com mensagem amigável é simulável com a ponte falsa. Teste: tests/infrastructure/experiment-ollama-client.test.ts.
- **Origem:** [#38](https://github.com/mathbreder/mailsift/issues/38), [#39](https://github.com/mathbreder/mailsift/issues/39), [#90](https://github.com/mathbreder/mailsift/issues/90)
- **Referências:** B5, E3
- **Pré-condição:** Modo local, Ollama encerrado.

**Passos:**

1. Classifique um e-mail.
2. Abra o histórico e confira o veredito de segurança.
3. Confira os logs.

**Resultado esperado:** Erro amigável, sem corpo HTTP nos logs. Nenhuma etiqueta organizacional `AI/` derivada de resposta inválida ou indisponível da IA é aplicada. A análise determinística de segurança continua funcionando, e suas etiquetas determinísticas podem ser aplicadas conforme a política vigente. O histórico identifica o veredito exclusivamente determinístico e deve mostrar o motivo fixo `ai_unavailable` para runtime indisponível/modelo inexistente, com texto localizado em PT-BR/EN. O log/histórico não apresenta corpo HTTP nem resposta bruta da IA. Nenhum conteúdo sensível aparece nos logs. Exceção: se a mensagem estiver bloqueada por prompt injection, nenhuma etiqueta é aplicada.

| Data | Executor | Runtime/provedor | Modelo/tag | Versão do runtime | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

### TB-OLL-06: Modelo inexistente

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ollama
- **Depende de:** TB-OLL-01
- **Automatizável:** sim-integração-node. A resposta de modelo inexistente é simulável com a ponte falsa. Teste: tests/infrastructure/experiment-ollama-client.test.ts.
- **Origem:** [#38](https://github.com/mathbreder/mailsift/issues/38), [#90](https://github.com/mathbreder/mailsift/issues/90)
- **Referências:** B6
- **Pré-condição:** Ollama ligado.

**Passos:**

1. Defina o modelo modelo-que-nao-existe.
2. Classifique um e-mail.
3. Confira o histórico e os logs.
4. Restaure o modelo.

**Resultado esperado:** Erro amigável, sem corpo HTTP nos logs. Nenhuma etiqueta organizacional `AI/` derivada de resposta inválida ou indisponível da IA é aplicada. A análise determinística de segurança continua funcionando, e suas etiquetas determinísticas podem ser aplicadas conforme a política vigente. O histórico identifica o veredito exclusivamente determinístico e deve mostrar o motivo fixo `ai_unavailable` para runtime indisponível/modelo inexistente, com texto localizado em PT-BR/EN. O log/histórico não apresenta corpo HTTP nem resposta bruta da IA. Nenhum conteúdo sensível aparece nos logs. Exceção: se a mensagem estiver bloqueada por prompt injection, nenhuma etiqueta é aplicada.

| Data | Executor | Runtime/provedor | Modelo/tag | Versão do runtime | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

### TB-OLL-07: Tráfego só para loopback durante a classificação

- **Status:** pendente
- **Prioridade:** P0
- **Área:** ollama
- **Depende de:** TB-OLL-03
- **Automatizável:** não. A captura de conexões do processo real do Thunderbird não é reproduzível em teste Node; o fake de rede cobre só o código. Teste: tests/infrastructure/ollama-client-factory.test.ts (parcial).
- **Origem:** [#38](https://github.com/mathbreder/mailsift/issues/38), [#47](https://github.com/mathbreder/mailsift/issues/47), [#68](https://github.com/mathbreder/mailsift/issues/68)
- **Referências:** C3
- **Pré-condição:** Modo local com Ollama. netstat ou captura de rede.

**Passos:**

1. Filtre as conexões do processo do Thunderbird.
2. Classifique um e-mail.

**Resultado esperado:** Conexões do Thunderbird apenas para 127.0.0.1:11434 por causa do add-on.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## llama.cpp (TB-LCP)

### TB-LCP-01: Seleção de runtime llama.cpp

- **Status:** pendente
- **Prioridade:** P1
- **Área:** llamacpp
- **Depende de:** TB-INS-01, #75
- **Automatizável:** sim-unit. A seleção e persistência do runtime são regras puras de configuração. Teste: tests/infrastructure/settings-base-url.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75), [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Referências:** 15.2.1
- **Nota:** A #75 informa que o seletor de runtime na interface não existia; confirmar o estado atual.
- **Pré-condição:** llama-server em execução (Gemma 4 E4B Q4_0, porta 8282 ou padrão 8080).

**Passos:**

1. Selecione runtime llamacpp (pela interface, se existir; senão edite as configurações salvas).
2. Salve e reabra.

**Resultado esperado:** Runtime e endereço persistidos, sem failover implícito.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-LCP-02: Endpoint loopback do llama.cpp

- **Status:** pendente
- **Prioridade:** P0
- **Área:** llamacpp
- **Depende de:** TB-LCP-01
- **Automatizável:** sim-unit. A recusa de endpoint não loopback antes de qualquer rede é regra da factory. Teste: tests/infrastructure/ollama-client-factory.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75), [#68](https://github.com/mathbreder/mailsift/issues/68), [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Pré-condição:** Runtime llamacpp selecionado.

**Passos:**

1. Defina llamacppBaseUrl como http://127.0.0.1:8282.
2. Tente definir http://example.com:8080.
3. Classifique um e-mail com cada valor.

**Resultado esperado:** Loopback aceito. Endpoint externo recusado antes de qualquer rede.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-LCP-03: Classificação real com llama.cpp

- **Status:** pendente
- **Prioridade:** P1
- **Área:** llamacpp
- **Depende de:** TB-LCP-01
- **Automatizável:** não. Exige llama-server real e GPU. Teste: tests/live/llamacpp-live.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75)
- **Referências:** 15.2.2
- **Pré-condição:** llama-server ativo e endpoint configurado.

**Passos:**

1. Classifique um e-mail sintético.
2. Confira notificação, tags e Histórico.

**Resultado esperado:** Classificação completa, tags aplicadas, sem corpo no histórico.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-LCP-04: Análise de segurança com llama.cpp

- **Status:** pendente
- **Prioridade:** P1
- **Área:** llamacpp
- **Depende de:** TB-LCP-03
- **Automatizável:** não. Exige llama-server real e GPU. Teste: tests/live/llamacpp-live.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75), [#18](https://github.com/mathbreder/mailsift/issues/18)
- **Referências:** 15.2.2
- **Pré-condição:** Idem TB-LCP-03.

**Passos:**

1. Acione a análise de segurança em um e-mail sintético.

**Resultado esperado:** Veredito produzido. Se o servidor responder inválido, o veredito determinístico permanece e o histórico o identifica como exclusivamente determinístico. Nenhum conteúdo sensível aparece nos logs. Exceção: mensagem bloqueada por prompt injection não recebe etiquetas.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-LCP-05: Servidor parado

- **Status:** pendente
- **Prioridade:** P1
- **Área:** llamacpp
- **Depende de:** TB-LCP-01
- **Automatizável:** sim-integração-node. O servidor parado é simulável com o adaptador e a ponte falsa. Teste: tests/infrastructure/llamacpp-adapter.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75), [#90](https://github.com/mathbreder/mailsift/issues/90)
- **Referências:** 15.2.3
- **Pré-condição:** Runtime llamacpp selecionado, llama-server encerrado.

**Passos:**

1. Classifique um e-mail.
2. Confira o histórico e os logs.

**Resultado esperado:** Erro amigável, sem corpo HTTP nos logs. Nenhuma etiqueta organizacional `AI/` derivada de resposta inválida ou indisponível da IA é aplicada. A análise determinística de segurança continua funcionando, e suas etiquetas determinísticas podem ser aplicadas conforme a política vigente. O histórico identifica o veredito exclusivamente determinístico e deve mostrar o motivo fixo `ai_unavailable` para runtime indisponível/modelo inexistente, com texto localizado em PT-BR/EN. O log/histórico não apresenta corpo HTTP nem resposta bruta da IA. Nenhum conteúdo sensível aparece nos logs. Exceção: se a mensagem estiver bloqueada por prompt injection, nenhuma etiqueta é aplicada.

| Data | Executor | Runtime/provedor | Modelo/tag | Versão do runtime | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

### TB-LCP-06: Sem fallback para o Ollama

- **Status:** pendente
- **Prioridade:** P0
- **Área:** llamacpp
- **Depende de:** TB-LCP-01
- **Automatizável:** sim-unit. A ausência de fallback para o Ollama é regra da factory. Teste: tests/infrastructure/ollama-client-factory.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75)
- **Referências:** 15.2.2
- **Pré-condição:** Runtime llamacpp, llama-server parado, Ollama ligado com log ou captura visível.

**Passos:**

1. Classifique um e-mail.
2. Confira se houve requisição ao Ollama.

**Resultado esperado:** Nenhuma requisição ao Ollama.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-LCP-07: Formatos assumidos do llama-server

- **Status:** pendente
- **Prioridade:** P1
- **Área:** llamacpp
- **Depende de:** TB-LCP-03
- **Automatizável:** não. Verifica os formatos de um llama-server real de versão específica. Teste: tests/live/llamacpp-live.test.ts.
- **Origem:** [#75](https://github.com/mathbreder/mailsift/issues/75)
- **Nota:** Versão do llama-server não fixada (#75).
- **Pré-condição:** llama-server real, com versão anotada.

**Passos:**

1. Verifique /health, /v1/models (data[].id), response_format, cache_prompt e finish_reason em uma classificação.

**Resultado esperado:** O add-on interpreta as respostas sem erro. Registrar a versão do llama-server.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-LCP-08: Visão permanece unsupported

- **Status:** pendente
- **Prioridade:** P2
- **Área:** llamacpp
- **Depende de:** TB-LCP-01
- **Automatizável:** sim-unit. A capacidade de visão unsupported é regra do adaptador. Teste: tests/infrastructure/llamacpp-adapter.test.ts.
- **Origem:** [#78](https://github.com/mathbreder/mailsift/issues/78), [#75](https://github.com/mathbreder/mailsift/issues/75)
- **Nota:** Origem fraca: a #78 só define o estado unsupported; o item verifica que nada vaza para visão.
- **Pré-condição:** Runtime llamacpp selecionado.

**Passos:**

1. Analise uma mensagem só com imagem sintética.

**Resultado esperado:** Visão não é usada, sem erro, com capacidade unsupported.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Configurações (TB-SET)

### TB-SET-01: Configurações em seções

- **Status:** pendente
- **Prioridade:** P2
- **Área:** configurações
- **Depende de:** #30
- **Automatizável:** sim-integração-node. A existência de seções e rótulos pode ser verificada no fake de DOM. Teste: tests/ui/popup/popup-markup.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Nota:** Implementação da #30 aberta; executar após a entrega.
- **Pré-condição:** Aba Configurações aberta.

**Passos:**

1. Percorra a aba.
2. Identifique os grupos: provedor, agenda, pastas, segurança e privacidade, avançado.

**Resultado esperado:** Seções distintas, com títulos e rótulos associados aos campos.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-SET-02: Largura limitada e validação inline

- **Status:** pendente
- **Prioridade:** P2
- **Área:** configurações
- **Depende de:** TB-SET-01
- **Automatizável:** sim-unit. A validação inline é regra pura; a largura dos campos é visual. Teste: tests/ui/popup/settings-validation.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Pré-condição:** Aba Configurações.

**Passos:**

1. Preencha um campo com valor inválido (timeout negativo, endpoint externo).
2. Redimensione o popup.

**Resultado esperado:** Campos com largura limitada. Mensagem de erro inline junto ao campo.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-SET-03: Estado de alterações não salvas

- **Status:** pendente
- **Prioridade:** P2
- **Área:** configurações
- **Depende de:** TB-SET-01
- **Automatizável:** sim-integração-node. O estado de alterações não salvas pode ser verificado no fake de DOM. Teste: tests/ui/popup/panel-state.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Pré-condição:** Aba Configurações.

**Passos:**

1. Altere um campo.
2. Troque de aba sem salvar.
3. Salve.

**Resultado esperado:** Estado de alteração visível e persistente. Após salvar, o estado limpa.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-SET-04: Teste de conexão perto do provedor

- **Status:** pendente
- **Prioridade:** P3
- **Área:** configurações
- **Depende de:** TB-SET-01
- **Automatizável:** não. A proximidade do botão ao seletor é um critério visual.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Pré-condição:** Aba Configurações.

**Passos:**

1. Localize o botão de teste de conexão.

**Resultado esperado:** Botão próximo à seleção de provedor e runtime.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-SET-05: Árvore recolhível de contas e pastas

- **Status:** pendente
- **Prioridade:** P2
- **Área:** configurações
- **Depende de:** TB-SET-01
- **Automatizável:** sim-integração-node. A árvore recolhível e a seleção persistida rodam no fake de DOM com contas falsas. Teste: tests/ui/popup/settings-roundtrip.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Pré-condição:** Conta com várias pastas.

**Passos:**

1. Expanda e recolha contas e pastas.
2. Marque pastas e salve.

**Resultado esperado:** Árvore recolhível. Seleção preservada.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-SET-06: Apenas Offline e IA local

- **Status:** pendente
- **Prioridade:** P0
- **Área:** configurações
- **Depende de:** TB-INS-01
- **Automatizável:** sim-unit. A ausência de modo externo e de campos de chave é regra de modelo e de marcação. Teste: tests/domain/privacy-mode.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30), [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Pré-condição:** Aba Configurações.

**Passos:**

1. Liste as opções de modo e runtime.
2. Procure campos de API key, endpoint em nuvem e consentimento.

**Resultado esperado:** Só Offline (padrão) e IA local (Ollama, llama.cpp). Nenhum campo de IA externa.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-SET-07: Valores existentes preservados

- **Status:** pendente
- **Prioridade:** P1
- **Área:** configurações
- **Depende de:** TB-POP-05
- **Automatizável:** sim-unit. Salvar sem alterar não resetar valores é teste de round trip. Teste: tests/ui/popup/settings-roundtrip.test.ts.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Referências:** D8
- **Pré-condição:** Configuração salva.

**Passos:**

1. Abra Configurações.
2. Salve sem alterar nada.

**Resultado esperado:** Nenhum valor resetado.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Ponte e isolamento (TB-BRG)

### TB-BRG-01: Schema da Experiment e baseUrl opcional

- **Status:** pendente
- **Prioridade:** P0
- **Área:** ponte
- **Depende de:** TB-INS-02
- **Automatizável:** não. Exige o Thunderbird real carregando o schema da Experiment API. Teste: tests/addon/manifest-layout.test.ts (parcial).
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68), [#39](https://github.com/mathbreder/mailsift/issues/39)
- **Referências:** 15.1.1; E1
- **Pré-condição:** XPI instalado.

**Passos:**

1. Debug Add-ons, Inspect, leia o console desde o início.
2. Classifique um e-mail.

**Resultado esperado:** O schema aceita as novas funções e baseUrl opcional. Nenhum erro de TextDecoder, importGlobalProperties ou response.body.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-02: Classificação padrão em loopback

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ponte
- **Depende de:** TB-BRG-01, TB-OLL-01
- **Automatizável:** não. Exige o Ollama real em loopback; o transporte tem cobertura com ponte falsa. Teste: tests/infrastructure/ollama-bridge-transport.test.ts (parcial).
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68), [#39](https://github.com/mathbreder/mailsift/issues/39)
- **Referências:** 15.1.2; E2
- **Pré-condição:** Ollama em 127.0.0.1:11434.

**Passos:**

1. Classifique um e-mail sintético.

**Resultado esperado:** Funciona como antes, com classificação completa.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-03: Endpoint externo recusado sem rede

- **Status:** pendente
- **Prioridade:** P0
- **Área:** ponte
- **Depende de:** TB-BRG-01
- **Automatizável:** sim-unit. A recusa de endpoint externo antes da rede é regra da factory e do transporte. Teste: tests/infrastructure/ollama-client-factory.test.ts.
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68), [#22](https://github.com/mathbreder/mailsift/issues/22)
- **Referências:** 15.1.3
- **Pré-condição:** Provider Ollama. Captura de rede ou firewall.

**Passos:**

1. Defina baseUrl http://example.com:11434.
2. Classifique um e-mail.
3. Confira o tráfego.

**Resultado esperado:** Erro de transporte e nenhuma conexão. Anotar que quem tinha baseUrl externo salvo passa a receber erro.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-04: Redirect resulta em erro

- **Status:** pendente
- **Prioridade:** P0
- **Área:** ponte
- **Depende de:** TB-BRG-01
- **Automatizável:** sim-integração-node. O redirect pode ser simulado com o harness da ponte. Teste: tests/support/bridge-harness.ts.
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68)
- **Referências:** 15.1.4
- **Pré-condição:** Servidor de teste em loopback que responda 302.

**Passos:**

1. Aponte baseUrl para o servidor de teste.
2. Classifique um e-mail.

**Resultado esperado:** A ponte trata o redirect como erro e não o segue.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-05: Cancelamento aborta a requisição

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ponte
- **Depende de:** TB-BRG-02
- **Automatizável:** sim-integração-node. O abort da requisição pode ser simulado com o harness da ponte. Teste: tests/infrastructure/ollama-bridge-transport.test.ts.
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68), [#73](https://github.com/mathbreder/mailsift/issues/73)
- **Referências:** 15.1.4
- **Pré-condição:** Inferência longa em andamento.

**Passos:**

1. Inicie uma classificação.
2. Feche o contexto do background (recarregar o add-on).

**Resultado esperado:** A requisição é abortada, sem etiqueta parcial.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-06: Cookies omitidos

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ponte
- **Depende de:** TB-BRG-02
- **Automatizável:** sim-integração-node. As opções de fetch (credentials omitidas) podem ser inspecionadas no harness da ponte. Teste: tests/infrastructure/ollama-bridge-transport.test.ts.
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68)
- **Nota:** Critério citado na #68 (omissão de cookies).
- **Pré-condição:** Servidor de teste em loopback que registre cabeçalhos.

**Passos:**

1. Classifique um e-mail contra o servidor de teste.

**Resultado esperado:** A requisição não envia cookies.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-07: crypto.randomUUID no background

- **Status:** pendente
- **Prioridade:** P2
- **Área:** ponte
- **Depende de:** TB-BRG-01
- **Automatizável:** não. Verifica um global do contexto de background do Thunderbird real.
- **Origem:** [#68](https://github.com/mathbreder/mailsift/issues/68)
- **Referências:** 15.1.5
- **Pré-condição:** Console do background.

**Passos:**

1. Execute crypto.randomUUID() no console do add-on.

**Resultado esperado:** Retorna um UUID.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-BRG-08: Falha da ponte sem vazar corpo HTTP

- **Status:** pendente
- **Prioridade:** P1
- **Área:** ponte
- **Depende de:** TB-OLL-05
- **Automatizável:** sim-integração-node. A mensagem genérica sem corpo HTTP é verificável com a ponte falsa. Teste: tests/infrastructure/local-runtime-bridge.test.ts.
- **Origem:** [#39](https://github.com/mathbreder/mailsift/issues/39), [#68](https://github.com/mathbreder/mailsift/issues/68)
- **Referências:** E3
- **Pré-condição:** Ollama parado.

**Passos:**

1. Classifique um e-mail.
2. Leia a notificação e Logs.

**Resultado esperado:** Mensagem genérica, sem corpo HTTP.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Pressão de memória (TB-MEM)

### TB-MEM-01: Pressão de memória com Ollama e llama.cpp ativos

- **Status:** pendente
- **Prioridade:** P1
- **Área:** memória
- **Depende de:** TB-OLL-03, TB-LCP-03
- **Automatizável:** não. Mede pico de RAM com runtimes reais sob carga. Teste: #73.
- **Origem:** [#73](https://github.com/mathbreder/mailsift/issues/73)
- **Referências:** Cenário 1
- **Pré-condição:** Ollama e llama-server carregados, builds em paralelo.

**Passos:**

1. Meça pico de RAM por processo e o limiar de encerramento.
2. Classifique e-mails durante a pressão.

**Resultado esperado:** Sem etiqueta parcial, fila travada ou conteúdo de e-mail em log. Registrar picos.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MEM-02: Coexistência Ollama e llama.cpp em 8 GB de VRAM

- **Status:** pendente
- **Prioridade:** P1
- **Área:** memória
- **Depende de:** TB-OLL-03, TB-LCP-03
- **Automatizável:** não. Depende de 8 GB de VRAM e dos dois runtimes reais. Teste: #73.
- **Origem:** [#73](https://github.com/mathbreder/mailsift/issues/73)
- **Referências:** Cenário 2
- **Pré-condição:** Os dois runtimes carregados.

**Passos:**

1. Alterne classificações entre os dois runtimes.
2. Registre quando um descarrega o outro e o que o add-on observa.

**Resultado esperado:** Sem etiqueta parcial, fila travada ou conteúdo em log.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MEM-03: Pipeline após descarregamento silencioso do modelo

- **Status:** pendente
- **Prioridade:** P1
- **Área:** memória
- **Depende de:** TB-OLL-03
- **Automatizável:** não. Depende do descarregamento real do modelo pelo Ollama. Teste: #73.
- **Origem:** [#73](https://github.com/mathbreder/mailsift/issues/73)
- **Referências:** Cenário 3
- **Pré-condição:** Ollama ocioso até descarregar o modelo.

**Passos:**

1. Classifique um e-mail depois do descarregamento.

**Resultado esperado:** A classificação completa ou falha de forma limpa.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MEM-04: Encerramento inesperado do llama-server

- **Status:** pendente
- **Prioridade:** P1
- **Área:** memória
- **Depende de:** TB-LCP-03
- **Automatizável:** sim-integração-node. O encerramento do servidor é simulável com servidor HTTP falso que cai. Teste: tests/infrastructure/llamacpp-adapter.test.ts.
- **Origem:** [#73](https://github.com/mathbreder/mailsift/issues/73), [#75](https://github.com/mathbreder/mailsift/issues/75)
- **Referências:** Cenário 4
- **Pré-condição:** Runtime llamacpp, servidor encerrado durante a fila.

**Passos:**

1. Encerre o llama-server.
2. Observe a fila.

**Resultado esperado:** unavailable, sem chamada ao Ollama, sem etiquetas, fila não trava.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MEM-05: Recuperação após o servidor voltar

- **Status:** pendente
- **Prioridade:** P1
- **Área:** memória
- **Depende de:** TB-MEM-04
- **Automatizável:** sim-integração-node. A retomada após o servidor voltar é simulável com servidor HTTP falso. Teste: tests/infrastructure/llamacpp-adapter.test.ts.
- **Origem:** [#73](https://github.com/mathbreder/mailsift/issues/73)
- **Referências:** Cenário 5
- **Pré-condição:** Continuação de TB-MEM-04.

**Passos:**

1. Reinicie o llama-server.
2. Observe a fila sem reiniciar o Thunderbird.

**Resultado esperado:** Pipeline retoma sem reiniciar e sem reprocessar mensagens já classificadas.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-MEM-06: Cancelamento durante inferência longa com servidor encerrado

- **Status:** pendente
- **Prioridade:** P1
- **Área:** memória
- **Depende de:** TB-MEM-04, TB-BRG-05
- **Automatizável:** sim-integração-node. O timeout e o cancelamento são simuláveis com servidor falso e harness da ponte. Teste: tests/support/bridge-harness.ts.
- **Origem:** [#73](https://github.com/mathbreder/mailsift/issues/73), [#68](https://github.com/mathbreder/mailsift/issues/68)
- **Referências:** Cenário 6
- **Pré-condição:** Inferência longa em andamento.

**Passos:**

1. Encerre o servidor no meio da inferência.
2. Aguarde o timeout.

**Resultado esperado:** Timeout e cancelamento limpos, sem etiqueta parcial.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Acessibilidade (TB-A11)

### TB-A11-01: Foco de teclado

- **Status:** pendente
- **Prioridade:** P2
- **Área:** acessibilidade
- **Depende de:** TB-HIS-07
- **Automatizável:** não. Anel de foco e ordem de Tab exigem navegador real.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#28](https://github.com/mathbreder/mailsift/issues/28)
- **Referências:** SM-05; D4
- **Pré-condição:** Histórico com 3 linhas ou mais.

**Passos:**

1. Use Tab por abas, busca, filtros, ordenação, checkboxes e linhas.
2. Em uma linha, Enter e Espaço.
3. No checkbox, Espaço e Enter.
4. Shift+Tab para voltar.

**Resultado esperado:** Anel de foco visível. Enter e Espaço expandem. Espaço no checkbox seleciona sem expandir. Sem armadilha de foco e ordem segue a visual.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-A11-02: Contraste no tema escuro

- **Status:** pendente
- **Prioridade:** P2
- **Área:** acessibilidade
- **Depende de:** TB-INJ-04
- **Automatizável:** não. Contraste no tema escuro é verificação visual. Teste: tests/ui/popup/design-tokens.test.ts (parcial).
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#28](https://github.com/mathbreder/mailsift/issues/28), [#20](https://github.com/mathbreder/mailsift/issues/20)
- **Referências:** SM-03; D3
- **Pré-condição:** Sistema e Thunderbird em tema escuro.

**Passos:**

1. Percorra as quatro abas.
2. Expanda uma linha com ressalva e outra com bloqueio.

**Resultado esperado:** Texto legível, badges distinguíveis, foco visível, sem fundo claro residual.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-A11-03: Contraste no tema claro

- **Status:** pendente
- **Prioridade:** P2
- **Área:** acessibilidade
- **Depende de:** TB-A11-02
- **Automatizável:** não. Contraste no tema claro é verificação visual. Teste: tests/ui/popup/design-tokens.test.ts (parcial).
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#28](https://github.com/mathbreder/mailsift/issues/28), [#20](https://github.com/mathbreder/mailsift/issues/20)
- **Referências:** SM-04; D3
- **Pré-condição:** Sistema e Thunderbird em tema claro.

**Passos:**

1. Repita TB-A11-02.

**Resultado esperado:** Mesmos critérios, contraste legível.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-A11-04: Alto contraste do Windows

- **Status:** pendente
- **Prioridade:** P3
- **Área:** acessibilidade
- **Depende de:** TB-POP-01
- **Automatizável:** não. Alto contraste do Windows é verificação visual no sistema.
- **Origem:** [#28](https://github.com/mathbreder/mailsift/issues/28), [#33](https://github.com/mathbreder/mailsift/issues/33)
- **Referências:** D6
- **Pré-condição:** Alto contraste ativo em Configurações, Acessibilidade.

**Passos:**

1. Abra o popup e percorra as abas.

**Resultado esperado:** Controles visíveis e foco identificável.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-A11-05: Barra de abas estreita

- **Status:** pendente
- **Prioridade:** P2
- **Área:** acessibilidade
- **Depende de:** TB-POP-02
- **Automatizável:** não. Rolagem e rótulos da barra estreita são verificação visual.
- **Origem:** [#34](https://github.com/mathbreder/mailsift/issues/34), [#33](https://github.com/mathbreder/mailsift/issues/33)
- **Referências:** SM-06; D5
- **Pré-condição:** Popup estreito.

**Passos:**

1. Observe a barra de abas e use o teclado.

**Resultado esperado:** Quatro rótulos acessíveis, rolagem lateral funcional.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-A11-06: Legibilidade das badges pequenas

- **Status:** pendente
- **Prioridade:** P3
- **Área:** acessibilidade
- **Depende de:** TB-HIS-01
- **Automatizável:** não. Legibilidade de badges é julgamento visual.
- **Origem:** [#28](https://github.com/mathbreder/mailsift/issues/28), [#33](https://github.com/mathbreder/mailsift/issues/33)
- **Referências:** D7
- **Pré-condição:** Histórico com badges.

**Passos:**

1. Leia as badges sem zoom.

**Resultado esperado:** Legíveis sem zoom. Registrar se precisa de ajuste de fonte.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

### TB-A11-07: Configurações acessíveis por teclado e leitor de tela

- **Status:** pendente
- **Prioridade:** P2
- **Área:** acessibilidade
- **Depende de:** TB-SET-01
- **Automatizável:** não. Leitor de tela e navegação por teclado exigem tecnologia assistiva real.
- **Origem:** [#30](https://github.com/mathbreder/mailsift/issues/30)
- **Nota:** Escopo da #30 (seções acessíveis); depende da entrega.
- **Pré-condição:** Aba Configurações.

**Passos:**

1. Percorra os campos só com teclado.
2. Verifique rótulos e mensagens de erro anunciadas.

**Resultado esperado:** Todos os controles alcançáveis, rótulos associados e erros anunciados.

| Data | Executor | Versão do Thunderbird | Sistema operacional | Resultado | Observações |
|---|---|---|---|---|---|
| | | | | | |

## Cobertura por issue

Issues abertas com pendência manual:

| Issue | Situação | IDs do checklist |
|---|---|---|
| [#18](https://github.com/mathbreder/mailsift/issues/18) | aberta | TB-INJ-01, TB-INJ-03, TB-INJ-05, TB-INJ-06, TB-OFF-01, TB-OFF-02, TB-OFF-04, TB-OFF-05, TB-LCP-04 |
| [#22](https://github.com/mathbreder/mailsift/issues/22) | aberta | TB-INS-01, TB-INS-04, TB-MIG-01, TB-MIG-02, TB-MIG-03, TB-MIG-04, TB-OFF-01, TB-OFF-02, TB-OFF-03, TB-OFF-04, TB-OFF-05, TB-OLL-01, TB-OLL-02, TB-LCP-01, TB-LCP-02, TB-SET-06, TB-BRG-03 |
| [#25](https://github.com/mathbreder/mailsift/issues/25) | aberta | TB-INJ-07 |
| [#30](https://github.com/mathbreder/mailsift/issues/30) | aberta | TB-POP-04, TB-OLL-02, TB-SET-01, TB-SET-02, TB-SET-03, TB-SET-04, TB-SET-05, TB-SET-06, TB-SET-07, TB-A11-07 |
| [#38](https://github.com/mathbreder/mailsift/issues/38) | aberta | TB-HIS-09, TB-OLL-01, TB-OLL-02, TB-OLL-03, TB-OLL-04, TB-OLL-05, TB-OLL-06, TB-OLL-07 |
| [#39](https://github.com/mathbreder/mailsift/issues/39) | aberta | TB-OLL-03, TB-OLL-05, TB-BRG-01, TB-BRG-02, TB-BRG-08 |
| [#68](https://github.com/mathbreder/mailsift/issues/68) | aberta | TB-OLL-01, TB-OLL-07, TB-LCP-02, TB-BRG-01, TB-BRG-02, TB-BRG-03, TB-BRG-04, TB-BRG-05, TB-BRG-06, TB-BRG-07, TB-BRG-08, TB-MEM-06 |
| [#73](https://github.com/mathbreder/mailsift/issues/73) | aberta | TB-BRG-05, TB-MEM-01, TB-MEM-02, TB-MEM-03, TB-MEM-04, TB-MEM-05, TB-MEM-06 |
| [#75](https://github.com/mathbreder/mailsift/issues/75) | aberta | TB-MIG-03, TB-LCP-01, TB-LCP-02, TB-LCP-03, TB-LCP-04, TB-LCP-05, TB-LCP-06, TB-LCP-07, TB-LCP-08, TB-MEM-04 |
| [#77](https://github.com/mathbreder/mailsift/issues/77) | aberta | Nenhum item manual: avaliação ainda sem implementação (decisão pendente) |
| [#78](https://github.com/mathbreder/mailsift/issues/78) | aberta | TB-LCP-08 |
| [#83](https://github.com/mathbreder/mailsift/issues/83) | aberta | TB-INJ-08 |
| [#90](https://github.com/mathbreder/mailsift/issues/90) | aberta | TB-SEC-ROLLOUT-01; gates de runtime e segurança; EXP-02..05 em docs/epics/pendencias-testes-manuais.md |

Issues fechadas com pendência manual registrada:

| Issue | Situação | IDs do checklist |
|---|---|---|
| [#20](https://github.com/mathbreder/mailsift/issues/20) | fechada ou mesclada | TB-HIS-01, TB-HIS-02, TB-HIS-03, TB-HIS-04, TB-HIS-05, TB-HIS-06, TB-INJ-01, TB-INJ-02, TB-INJ-03, TB-INJ-04, TB-A11-02, TB-A11-03 |
| [#28](https://github.com/mathbreder/mailsift/issues/28) | fechada ou mesclada | TB-POP-02, TB-POP-03, TB-HIS-01, TB-HIS-07, TB-HIS-08, TB-INJ-01, TB-INJ-02, TB-INJ-03, TB-INJ-04, TB-INJ-05, TB-INJ-06, TB-A11-01, TB-A11-02, TB-A11-03, TB-A11-04, TB-A11-06 |
| [#34](https://github.com/mathbreder/mailsift/issues/34) | fechada ou mesclada | TB-INS-01, TB-INS-02, TB-POP-01, TB-POP-02, TB-POP-05, TB-POP-06, TB-HIS-02, TB-HIS-03, TB-HIS-04, TB-HIS-05, TB-HIS-07, TB-INJ-01, TB-INJ-03, TB-OLL-03, TB-A11-01, TB-A11-02, TB-A11-03, TB-A11-05 |
| [#76](https://github.com/mathbreder/mailsift/issues/76) | fechada ou mesclada | TB-HIS-02, TB-HIS-03, TB-HIS-04, TB-HIS-05, TB-HIS-06 |
| [#33](https://github.com/mathbreder/mailsift/issues/33) | fechada ou mesclada | TB-POP-03, TB-A11-04, TB-A11-05, TB-A11-06 |
| [#37](https://github.com/mathbreder/mailsift/issues/37) | fechada ou mesclada | TB-POP-06 |
| [#47](https://github.com/mathbreder/mailsift/issues/47) | fechada ou mesclada | TB-INS-01, TB-INS-03, TB-INS-04, TB-HIS-09, TB-OFF-03, TB-OLL-07 |
| [#80](https://github.com/mathbreder/mailsift/issues/80) | mesclada (commit a8effe3) | TB-INJ-05, TB-INJ-06, TB-INJ-07 |

## Cenários SM-01 a SM-16

| Cenário | IDs do checklist |
|---|---|
| SM-01 | TB-POP-01 |
| SM-02 | TB-OLL-03 |
| SM-03 | TB-INJ-04, TB-A11-02 |
| SM-04 | TB-INJ-04, TB-A11-03 |
| SM-05 | TB-A11-01 |
| SM-06 | TB-POP-02, TB-A11-05 |
| SM-07 | TB-HIS-02 |
| SM-08 | TB-HIS-03 |
| SM-09 | TB-INJ-03, TB-INJ-05 |
| SM-10 | TB-INJ-01 |
| SM-11 | TB-HIS-04 |
| SM-12 | TB-HIS-05 |
| SM-13 | TB-HIS-07 |
| SM-14 | TB-POP-06 |
| SM-15 | TB-POP-05 |
| SM-16 | TB-INS-01, TB-INS-02 |

### TB-SEC-ROLLOUT-01 — Matriz rollout/privacidade e rollback (#89)
- Status: pendente de execução manual no Thunderbird; automatização unitária deve passar antes.
- Instalação limpa: confirmar privacidade offline e rollout advisory; não ocorre chamada local.
- Privacidade local com shadow: confirmar candidato oculto e que não há etiqueta/notificação baseada nele.
- Comparison e advisory: confirmar rótulos de origem e separação clara do veredito determinístico.
- Production exige escolha explícita; verificar que ação automática permanece opt-in e cada ação segue evidência/veredito determinístico específico.
- Durante uma resposta local pendente, ativar rollback; confirmar que o resultado antigo não altera etiqueta, histórico efetivo, notificação nem move/marca lixo depois da mudança.
- Confirmar que rollback preserva preferências, histórico, correções, proveniência e classificação organizacional local independentemente autorizada; reiniciar e confirmar persistência do rollback.
- Confirmar restauração somente por ação explícita e que configuração não dispara reanálise retroativa.
- Não usar e-mails reais; documentar build hash, Thunderbird, sistema e resultado.
#### Matriz de aceite da issue #90

Nenhuma linha desta matriz foi executada/aprovada nesta preparação. Use os resultados dos itens de origem; esta tabela não substitui as linhas individuais nem a execução no Thunderbird.

| Critério #90 | Evidência exigida | Itens relacionados | Estado atual |
|---|---|---|---|
| Executar todos os gates aplicáveis no Thunderbird real, com resultados explícitos. | Resultado, ambiente, data, versão e evidência por cenário; falhas/bloqueios continuam visíveis. | Itens TB aplicáveis, SM-01..16 e crosswalk histórico N1–N18 em `docs/epics/pendencias-testes-manuais.md`, baseado no commit local `22975c4bd90d25c9403d61267ff41ae56ca9a862`. N1/N3 usam as decisões atuais de #19; N18 era benchmark #87, proibido nesta etapa. | N1–N17 pendentes de execução; N18 bloqueado pela restrição vigente, não aprovado. |
| Reportar limitações de corpus/calibração e risco residual, sem waiver silencioso. | Revisão humana/adjudicação e limitações explicitadas antes da decisão de release. | CORP-01..05 em `docs/epics/pendencias-testes-manuais.md`. | PENDENTE de revisão humana e decisão do proprietário. |
| Sustentar claims de runtime/modelo, texto guia, pacote Integrated, migração/upgrade/rollback e opt-in. | Versões exatas e evidência por runtime; instalação/upgrade/rollback e autorização por ação verificados. | TB-INS-01..04, TB-MIG-01..04, TB-OLL-01..07, TB-LCP-01..08, TB-SEC-ROLLOUT-01; guia `docs/benchmarks/local-models.md`. | PENDENTE de build/package identificado e validação manual. |
| Manter V1 text-only; falhas de privacidade/segurança bloqueiam publicação. | Nenhuma aquisição visual; gates offline, injection, endpoint e ações não autorizadas passam; falha P0 impede release. | TB-OFF-01..05, TB-INJ-01..08, TB-BRG-03/04, TB-LCP-08, TB-SEC-ROLLOUT-01; RT-09 em `docs/epics/pendencias-testes-manuais.md`. | PENDENTE; falha não pode ser dispensada por esta matriz. |
| #92: não apresentar claims factuais sem evidência; #93: separar confiança determinística/autodeclarada e localizar estados/reasons. | Validar estado legado/sem evidência, confiança de cobertura vs autoavaliação e desconhecido/parcial em PT-BR e EN. | EXP-02..05 em `docs/epics/pendencias-testes-manuais.md`. | PENDENTE; registrar resultado individual por EXP. |

Para indisponibilidade/modelo inexistente, executar separadamente Ollama (`TB-OLL-05/06`) e llama.cpp (`TB-LCP-05`) quando houver autorização. Para JSON/schema inválido, usar o mock/harness aprovado para cada runtime; não provocar inferência real nesta preparação. Verificar os códigos fixos `ai_unavailable` e `ai_contract_error`, falha organizacional, conclusão determinística e ausência de corpo HTTP/resposta bruta. A exceção de prompt injection impede todas as etiquetas. Uma execução em um runtime/modelo não aprova o outro.
