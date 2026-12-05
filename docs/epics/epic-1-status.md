# Épico #1: Deterministic Phishing Detection, Security Engine V2 e UI/UX

> Status em 2026-12-05. Fonte de verdade do escopo: o corpo do épico em
> https://github.com/mathbreder/mailsift/issues/1. Este documento registra o que
> está na `main`, o que foi verificado e o que depende de teste manual no Thunderbird.

## Objetivo

Motor de segurança offline, baseado em evidências e independente de IA, e modernização da
interface da extensão. Preserva o build Integrated e a classificação organizacional existente.
O build Standard foi aposentado pelo #47.

## Restrições não negociáveis

- Análise passiva não faz busca de URL, consulta DNS, renderização remota nem inspeção de bytes de anexo.
- IA opcional e inteligência de ameaça externa, só com autorização manual, ficam isoladas.
- Evidência de autenticação não prova intenção maliciosa. `unknown` é diferente de `negative`.
- Nenhum corpo de e-mail, prompt, credencial ou token de URL é persistido em relatórios ou logs.
- Ações automáticas são opt-in e nunca são disparadas só pela IA.

## Ondas executadas

Cada item foi validado com `pnpm typecheck`, `pnpm test`, `pnpm build:integrated` e
`pnpm package:integrated` com saída 0, na worktree e de novo na `main` após o merge.

### Fundação e extração

| Issue | Título curto | Estado no GitHub | Merge na `main` |
|---|---|---|---|
| #2 | Testes automatizados e GitHub Actions | fechada | antes da Onda 1 documentada |
| #3 | Contratos de evidência e registro de regras | fechada | antes da Onda 1 documentada |
| #4 | Remover conteúdo sensível de históricos e logs | fechada | `73c02e2` |
| #5 | Isolamento offline e fronteiras de privacidade | fechada | antes da Onda 1 documentada |
| #6 | Extração de MIME e cabeçalhos de autenticação | fechada | antes da Onda 1 documentada |
| #7 | HTML inerte e extração de URL em texto puro | fechada | antes da Onda 1 documentada |
| #8 | Normalização de domínio (PSL e IDNA) | fechada | antes da Onda 1 documentada |
| #9 | Catálogos de referência locais versionados | fechada | antes da Onda 1 documentada |

### Detectores especializados

| Issue | Título curto | Estado no GitHub | Merge na `main` |
|---|---|---|---|
| #10 | Evidência de SPF, DKIM e DMARC | fechada | `5d0aabd` |
| #11 | Impersonação de marca, typosquatting e homoglyphs | aberta | `1838ca6` |
| #12 | Risco estático de URL e interpretação de redirect | aberta | `57e5cf6` |
| #13 | Metadados de anexo perigosos e dupla extensão | aberta | `5668c5f` |
| #14 | Engenharia social bilíngue | aberta | `71d655c` |
| #15 | Reputação de remetente e aprendizado comportamental | fechada | `5ff9e5e` |

### Integração e confiabilidade

| Issue | Título curto | Estado no GitHub | Merge na `main` |
|---|---|---|---|
| #23 | Ações automáticas opt-in com evidência determinística | fechada | antes da Onda 1 documentada |
| #36 | Marcas de confiança por endereço no veredito | fechada | antes da Onda 1 documentada |
| #37 | Restaurar eventos da extensão após inatividade | fechada | `e181ad7` |
| #38 | Pedir respostas JSON estruturadas ao Ollama | aberta | `48d6dbc`, `83a3969`, `259b23d` |
| #47 | Consolidar em um único build Integrated | aberta | `8fec9ee` |
| #48 e #49 | Contratos de resposta da IA e erros sanitizados (iniciativa #39) | abertas | `848d87b` |

### Interface

| Issue | Título curto | Estado no GitHub | Merge na `main` |
|---|---|---|---|
| #27 | Visibilidade do painel de fila | fechada | antes da Onda 1 documentada |
| #32 | Compatibilidade de `messages.list` | fechada | antes da Onda 1 documentada |
| #33 | Design system responsivo e acessível | aberta | `1100977` |

### Modelo padrão

| Mudança | Merge na `main` |
|---|---|
| `FALLBACK_MODEL` passou de `qwen3.5:9b` para `gemma4:e4b` | `b1da5f4` |

## Itens abertos, por motivo

### Código na `main`, aguardando verificação manual no Thunderbird

- **#11, #12, #13**: smoke test no Thunderbird com a versão Integrated.
- **#14**: o módulo de detecção de engenharia social existe e é testado, mas ainda não é
  chamado pelo caso de uso, pelo background nem pelo popup. Fechar a issue exige decidir
  se a integração ao veredito entra agora ou depois de #17 e #35.
- **#33**: capturas nos temas claro e escuro, navegação por teclado, modo de alto contraste
  do Windows, e legibilidade dos badges de 9 px.
- **#38**: teste manual de JSON estruturado com Ollama no Integrated.
- **#39 (#48 e #49)**: o bridge usa `TextDecoder` por `importGlobalProperties` e lê
  `response.body`. A documentação da Mozilla confirma o padrão, mas só o Thunderbird real
  confirma o carregamento. Esse é o principal risco da iniciativa.

### Sem código ainda

- #16 a #20, #22, #24 a #26, #28 a #31, #34, #35: ver a ordem no corpo do épico.

## Verificação automatizada

- Testes live (`MAILSIFT_LIVE_OLLAMA=1` e `MAILSIFT_LIVE_LLAMACPP=1`) são opt-in e ficam
  de fora da suíte normal.
- Com `gemma4:e4b`, o teste live do Ollama passou 3/3 usando o contrato de produção
  (39 s). Isso valida o formato da resposta, não a classificação.
- Llama.cpp passou 6/6 em três rodadas com `response_format: json_object`. A falha
  intermitente anterior não reapareceu, mas a amostra é pequena.

## Benchmarks de classificação (sintéticos)

Os benchmarks rodaram localmente, fora do repositório. Os casos são sintéticos, com domínios
`example.com`, `example.net` e `example.org`. Não são uma estimativa de taxa de erro real.

- **Contrato, 9 modelos, 3 casos fáceis × 2 execuções:** todos os modelos que responderam
  produziram JSON válido, exceto `qwen3.5:4b`, que deu timeout na primeira chamada.
- **Qualidade, 8 modelos, 10 casos difíceis × 1 execução:** `gemma4:e4b` e `gemma4:26b`
  tiveram 9/10 de acerto de rótulo e resistiram aos dois casos de injeção. `gemma4:e4b`
  tem latência mediana de cerca de 12 s; `gemma4:26b`, cerca de 38 s. Nenhum modelo gerou
  falso positivo.
- **Principal fraqueza:** falsos negativos em phishing claro, quando o modelo responde
  `suspicious` ou `normal`. A camada determinística não depende da IA, mas a notificação
  pode mostrar um veredito mais fraco do que o real.
- Repetição de estabilidade (3 execuções extras para `gemma4:e4b`, `gemma4:26b` e
  `qwen3.5:9b`): em andamento. Resultados serão registrados quando concluídos.

Arquivos de apoio (fora do repositório):
`C:/Users/Math/AppData/Local/Temp/claude/s/638407191737/scratchpad/bench-hard/resumo.md`
e `C:/Users/Math/AppData/Local/Temp/claude/s/638407191737/scratchpad/bench-ollama/resumo.md`.

## Próxima onda

**Onda 4: #16 (MS-15), correlação e deduplicação de evidências.** Todas as dependências
(#10 a #15) estão na `main`. #17 (política de veredito determinística) depende de #16.

## Limites conhecidos

- Nenhum teste automatizado exercita o Thunderbird real. O bridge Experiment API só é
  coberto por simulação com `vm` e por testes live opt-in.
- A análise de visão (#59 a #75) não foi implementada. Os modelos Gemma 4 com visão foram
  testados só em texto.
- O `Plans.md` na raiz ainda descreve o estado de antes das Ondas 2 a 4. Este documento é
  a referência atual.
