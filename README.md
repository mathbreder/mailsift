# Thunderbird Ollama Organizer

Classify your emails with local AI via **Ollama**, without sending data to external services.

<p align="center">
  <img src="icons/icon-64.svg" width="64" height="64" alt="Add-on icon">
</p>

## Features

- 🔘 **"Classify with Ollama"** button in the Thunderbird toolbar
- 🤖 Local classification via Ollama (default model: `qwen3.5:9b`)
- 🏷️ Automatic tag application with `AI/` prefix (e.g., `AI/Work`, `AI/Urgent`)
- 🔒 Emails treated as data — the AI **never** follows commands in the email body
- 📋 Notification with summary: categories, priority, risk, and suggested action
- 🛡️ No data leaves your computer

## Escolha seu modo

Este add-on é distribuído em dois builds separados, a partir do mesmo código-base. Escolha um:

| | **Standard** | **Integrated** |
|---|---|---|
| Permissão exibida na instalação | Permissões normais (leitura/tags de e-mail, notificações, armazenamento) | **Acesso completo e irrestrito ao Thunderbird e ao computador** |
| Configuração extra necessária | Sim — `OLLAMA_ORIGINS` (uma vez) | Não |
| Como fala com o Ollama | `fetch` direto do WebExtension | Thunderbird Experiment API (`ollamaBridge`), roda no processo privilegiado |
| Recomendado para | Quem prefere permissões menores e aceita configurar o Ollama uma vez | Quem aceita a permissão forte em troca de instalação mais simples |
| Pacote | `thunderbird-ollama-organizer-standard.xpi` | `thunderbird-ollama-organizer-integrated.xpi` |

### Configurar o Standard Mode no Windows

O Ollama rejeita por padrão requisições vindas de `moz-extension://`. Configure a variável de ambiente uma única vez:

```powershell
setx OLLAMA_ORIGINS "moz-extension://*,chrome-extension://*,safari-web-extension://*"
```

Depois:

1. Feche o Ollama pelo ícone da bandeja do sistema.
2. Abra o Ollama novamente (para que ele releia a variável de ambiente).
3. Recarregue o add-on no Thunderbird (`Ferramentas → Depurar complementos` → remover e carregar novamente).
4. Teste a classificação de um e-mail.

### Integrated Mode

Não precisa de nenhuma configuração de `OLLAMA_ORIGINS`. Basta instalar o add-on e ter o Ollama rodando localmente (`ollama serve`). Em compensação, o Thunderbird exibirá o aviso de **acesso completo e irrestrito ao Thunderbird e ao computador** durante a instalação — isso é esperado, é como o Thunderbird sinaliza o uso de uma Experiment API.

## Prerequisites

- **Thunderbird** 115 or higher
- **Ollama** installed and running at `http://localhost:11434`
- **AI model** downloaded in Ollama (default: `qwen3.5:9b`)
- **pnpm** (package manager)

## Installation

### 1. Install dependencies

```bash
pnpm install
```

### 2. Build

Choose a mode (see "Escolha seu modo" above):

```bash
pnpm build:standard
# or
pnpm build:integrated
```

The `dist/` directory will contain the files ready for Thunderbird. To produce an installable `.xpi` instead of loading a temporary add-on:

```bash
pnpm package:standard
# or
pnpm package:integrated
```

This creates `dist/packages/thunderbird-ollama-organizer-standard.xpi` or `dist/packages/thunderbird-ollama-organizer-integrated.xpi`.

### 3. Load in Thunderbird

1. Open Thunderbird
2. Go to **Menu ☰ → Tools → Add-ons and Themes** (or `Ctrl+Shift+A`)
3. Click the gear icon ⚙️ → **Debug Add-ons**
4. Under "Temporary Extensions", click **Load Temporary Add-on…**
5. Select the `dist/manifest.json` file

The **"Classify with Ollama"** button will appear in the toolbar.

> **Note**: The add-on needs to be reloaded after each Thunderbird restart while in development. For permanent use, see the "Production build" section below.

## How to use

1. Make sure Ollama is running:
   ```bash
   ollama serve
   ```

2. Verify the default model is available:
   ```bash
   ollama pull qwen3.5:9b
   ```

3. In Thunderbird, **select an email** in your inbox
4. Click the **"Classify with Ollama"** toolbar button
5. Wait for the notification with the result

### Example result

```
✅ Email classified with AI
Categories: work, client
Priority: high
Risk: normal
Action: reply

📝 Web development project budget proposal
```

Tags applied to the email:
- `AI/Work`
- `AI/Client`
- `AI/Priority High`

## Project structure

```
thunderbird-ollama-organizer/
├── manifest.json              # Thunderbird add-on manifest
├── package.json               # Dependencies and scripts
├── tsconfig.json              # Strict TypeScript config
├── vite.config.ts             # Vite build config
├── icons/                     # Add-on icons
│   ├── icon-16.svg
│   ├── icon-32.svg
│   └── icon-64.svg
├── public/                    # (reserved for static assets)
├── src/
│   ├── types/
│   │   └── thunderbird.d.ts   # Thunderbird API types
│   ├── shared/
│   │   ├── result.ts          # Result pattern (ok/fail)
│   │   ├── errors.ts          # Application-specific errors
│   │   └── logger.ts          # Minimalist, safe logger
│   ├── domain/
│   │   ├── email-message.ts           # EmailMessage entity
│   │   ├── email-classification.ts    # EmailClassification entity
│   │   ├── allowed-categories.ts      # Allowed values lists
│   │   └── prompt-injection-detector.ts # Injection detection rules
│   ├── application/
│   │   └── classify-selected-email.use-case.ts  # Main use case
│   ├── infrastructure/
│   │   ├── ollama/
│   │   │   └── ollama-client.ts       # HTTP client for Ollama
│   │   ├── prompts/
│   │   │   └── classify-email.prompt.ts  # Classification prompt
│   │   └── thunderbird/
│   │       ├── thunderbird-email-reader.ts       # Email reader
│   │       ├── thunderbird-tag-service.ts        # Tag manager
│   │       └── thunderbird-notification-service.ts # Notifications
│   └── background/
│       └── background.ts         # Background script (entry point)
└── dist/                        # Build output (don't version)
    ├── manifest.json
    ├── background.js
    └── icons/
```

## Architecture

The code follows a layered architecture inspired by Clean Architecture:

```
┌─────────────────────────────────────────────┐
│  background/background.ts                   │
│  (entry point — triggers the use case)       │
├─────────────────────────────────────────────┤
│  application/                               │
│  (orchestrates flow: read → classify →      │
│   validate → apply tags → notify)           │
├─────────────────────────────────────────────┤
│  domain/                                    │
│  (pure entities, business rules,            │
│   allowed values lists)                     │
├─────────────────────────────────────────────┤
│  infrastructure/                            │
│  ├── ollama/    (local AI communication)     │
│  ├── prompts/   (safe prompts)               │
│  └── thunderbird/ (Thunderbird API)          │
├─────────────────────────────────────────────┤
│  shared/                                    │
│  (Result, errors, logger — cross-cutting)   │
└─────────────────────────────────────────────┘
```

**Principles:**
- 📦 Business logic **does not depend** on Thunderbird API
- 🤖 Ollama client **separated** from classification logic
- ✅ AI response is **always validated** before applying tags
- 🛡️ Email is treated as **untrusted content**

## Scripts

| Command | Description |
|---------|-------------|
| `pnpm build` | Compile TypeScript and generate `dist/` |
| `pnpm dev` | Watch mode build (recompiles on save) |
| `pnpm typecheck` | TypeScript type checking |
| `pnpm lint` | Typecheck (expandable to real linter) |
| `pnpm clean` | Remove `dist/` |

## Thunderbird permissions

The add-on requests only the minimum permissions for the MVP:

| Permission | Reason |
|-----------|--------|
| `accountsRead` | Identify the account of the selected email |
| `messagesRead` | Read the selected email content |
| `messagesUpdate` | Apply tags to the email |
| `tags` | Create and manage AI tags |
| `notifications` | Display classification results |
| `storage` | Reserved for future settings |

**The add-on does NOT request permission to:**
- Send emails ✗
- Delete emails ✗
- Move emails ✗
- Archive emails ✗
- Access browsing tabs ✗

## Security

- 🚫 **No data is sent outside of `localhost:11434`**
- 🚫 **No commands in the email body are obeyed** — the prompt explicitly states the content is data for analysis only
- 🚫 **Remote images are not loaded**
- 🚫 **Attachments are not processed**
- 🚫 **Full email bodies are not saved to storage**
- 🚫 **Full email bodies are not logged to the console**
- ✅ Body is **limited to 6000 characters** before sending to AI
- ✅ AI response is **validated against allowed lists**
- 🔍 **Prompt injection detection** — the add-on scans for known injection patterns and blocks classification if detected

## Prompt injection protection

The add-on includes a multi-layer prompt injection detection system that scans email content before sending it to the AI:

- **Instruction override attempts**: "ignore previous instructions", "disregard the system prompt", etc.
- **Persona manipulation**: "act as", "you are now", "from now on"
- **Jailbreak patterns**: "DAN", "do anything now", security bypass
- **Hidden HTML**: `display:none` elements, HTML comments with instructions
- **Social engineering subjects**: suspicious subject lines

### Response behavior

| Severity | Action |
|----------|--------|
| **High** (score ≥ 60) | Classification **blocked**, user alerted |
| **Medium** (score ≥ 30) | Classification **blocked**, user alerted |
| **Low** (patterns found, score < 30) | Classification proceeds, warning shown in result |

## Tags created by the add-on

All tags use the `AI/` prefix for easy identification:

| Category | Tag | Color |
|----------|-----|-------|
| Urgent | `AI/Urgent` | 🔴 Red |
| Work | `AI/Work` | 🔵 Blue |
| Financial | `AI/Financial` | 🟢 Green |
| Client | `AI/Client` | 🟠 Orange |
| Personal | `AI/Personal` | 🟣 Purple |
| Newsletter | `AI/Newsletter` | ⚪ Light gray |
| Advertisement | `AI/Advertisement` | ⚫ Dark gray |
| Billing | `AI/Billing` | 🔴 Dark red |
| Invoice | `AI/Invoice` | 🟢 Dark green |
| Support | `AI/Support` | 🔵 Cyan |
| Schedule | `AI/Schedule` | 🟡 Yellow |
| Needs Reply | `AI/Needs Reply` | 🟩 Teal |
| Low Priority | `AI/Low Priority` | ⚪ Gray |
| Suspicious | `AI/Suspicious` | 🟠 Dark orange |
| Priority High | `AI/Priority High` | 🔴 Red |
| Priority Medium | `AI/Priority Medium` | 🟡 Amber |
| Priority Low | `AI/Priority Low` | ⚪ Gray |
| Possible Phishing | `AI/Possible Phishing` | 🔴 Dark red |

## Troubleshooting

### "Could not connect to Ollama"

1. Check that Ollama is running: `ollama serve`
2. Confirm the URL `http://localhost:11434` is accessible

### "Model X was not found"

Install the model:
```bash
ollama pull qwen3.5:9b
```

### "The AI returned an invalid response"

Some smaller models may struggle with the exact JSON format. Try:
- Using a larger model (e.g., `qwen3.5:9b` instead of `qwen3:4b`)
- Checking if the model supports format instructions

## MVP limitations

- **Fixed model**: uses `qwen3.5:9b` — to change, edit `DEFAULT_MODEL` in `src/infrastructure/ollama/ollama-client.ts`
- **No settings UI**: changing the model requires editing the source code
- **No history**: each classification is independent
- **Tags are only added**: no automatic removal of previous tags
- **Toolbar button**: uses `browser_action` (not `message_display_action`)
- **Temporary add-on**: needs reloading after Thunderbird restart (unless signed)

## Roadmap

### Already implemented

- ✅ **Read full message via `messages.getFull`** — extracts complete email content including multipart MIME structure
- ✅ **HTML→text conversion** — strips tags, scripts, and styles before sending to the AI
- ✅ **Preserve existing tags** — tags are added without removing or altering existing ones; no email moving or deleting

### Next steps (planned)

1. **Auto-classify on new mail** — use `messages.onNewMailReceived` to automatically classify emails as they arrive, with configurable opt-in per folder
2. **Multi-provider support** — abstract the AI provider behind a common interface, supporting Ollama, OpenAI, Google Gemini, Anthropic Claude, Mistral, and DeepSeek
3. **Customizable tags** — let users configure tag names, colors, and which categories map to which tags via a settings UI
4. **Settings UI** — a preferences page to choose model, provider, temperature, language, and auto-classify behavior
5. **Runtime permissions** — use `messenger.permissions.request` to request optional permissions (e.g., accountsRead) only when needed, instead of at install time
6. **Batch classification** — classify multiple selected emails at once
7. **Custom rules** — let users define their own classification categories and override AI suggestions
8. **Classification cache** — avoid re-classifying already processed emails by storing result hashes
9. **Automatic actions** — optional archive, move, or flag based on classification (with user confirmation)
10. **Statistics** — classification dashboard with category distribution and trends
11. **Fallback model** — automatic fallback if the default model is unavailable

## License

MIT
