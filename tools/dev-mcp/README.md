# mailsift-dev (MCP de desenvolvimento)

Servidor MCP local e somente leitura para acompanhar o Mailsift durante o desenvolvimento.

Ele **não expõe conteúdo de e-mails**. Logs passam por uma lista de permissão
(`redact.mjs`): só linhas de metadado aparecem (contagens de varredura, tags,
categorias, erros sem texto livre). Todo o resto é ocultado e apenas contado.
Como segunda barreira, endereços, URLs e `subject=` que sobrem são trocados por marcadores.

## Ferramentas

| Ferramenta | Função |
| --- | --- |
| `log_files` | Lista os logs exportados em `temp/` (nome, tamanho, data). |
| `read_logs` | Últimas linhas filtradas de um log. Aceita `file`, `tail` e `level`. |
| `search_logs` | Busca texto literal nas linhas permitidas. |
| `project_status` | Branch atual, últimos commits e caminhos alterados. |
| `build_info` | Nome, versão, modo e permissões do `dist/manifest.json`. |
| `typecheck` | Executa `pnpm typecheck` e devolve as últimas linhas. |

## Uso

Registrado localmente com:

```
claude mcp add mailsift-dev -- node D:/www/Portfolio/thunderbird-ai/tools/dev-mcp/server.mjs
```

Instalação das dependências: `npm install` dentro de `tools/dev-mcp/`.
