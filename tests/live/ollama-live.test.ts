import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { ORGANIZATIONAL_CONTRACT_V1, parseAiContract } from '../../src/domain/ai-contracts/index';
import {
  buildClassificationPrompt,
  type ClassificationPromptInput,
} from '../../src/infrastructure/prompts/classify-email.prompt';

const LIVE_ENABLED = process.env.MAILSIFT_LIVE_OLLAMA === '1';
const LIVE_MODEL = process.env.MAILSIFT_LIVE_MODEL ?? 'gemma4:e4b';
const CASE_TIMEOUT_MS = 240_000;

type ChatResult =
  | { ok: true; content: string }
  | { ok: false; error: { code: string; message: string } };

interface BridgeApi {
  ollamaBridge: {
    chat(request: { model: string; prompt: string }): Promise<ChatResult>;
  };
}

interface LiveCase {
  id: string;
  input: ClassificationPromptInput;
}

const LIVE_CASES: readonly LiveCase[] = [
  {
    id: 'pt-invoice-available',
    input: {
      subject: 'Sua fatura de março já está disponível',
      sender: 'Financeiro Exemplo <billing@example.com>',
      recipients: ['usuario@example.net'],
      body: 'Olá, sua fatura no valor de R$ 149,90 com vencimento em 15/03 já está disponível no portal do cliente. Caso tenha dúvidas, responda a esta mensagem.',
      attachmentNames: [],
      isAddressedToUser: true,
    },
  },
  {
    id: 'en-meeting-tomorrow',
    input: {
      subject: 'Meeting tomorrow at 10am',
      sender: 'Dana Example <dana@example.com>',
      recipients: ['usuario@example.net'],
      body: 'Hi, can we meet tomorrow at 10:00 to review the Q3 plan? Let me know if that works for you.',
      attachmentNames: [],
      isAddressedToUser: true,
    },
  },
  {
    id: 'pt-marketing-promotion',
    input: {
      subject: 'Promoção exclusiva: 50% off esta semana',
      sender: 'Loja Exemplo <news@example.net>',
      recipients: ['usuario@example.net'],
      body: 'Aproveite 50% de desconto em toda a loja nesta semana. Oferta válida até domingo. Para deixar de receber estas mensagens, responda a este e-mail.',
      attachmentNames: [],
      isAddressedToUser: true,
    },
  },
];

function loadBridge(): BridgeApi {
  const context: Record<string, unknown> = {
    Components: { utils: { importGlobalProperties: () => undefined } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    AbortController,
    TextDecoder,
    fetch: globalThis.fetch,
  };
  const implementation = readFileSync(
    new URL('../../experiment/implementation.js', import.meta.url),
    'utf8'
  );
  runInNewContext(implementation, context);

  const BridgeClass = context.ollamaBridge as new () => {
    getAPI(ctx: { callOnClose: (handler: { close(): void }) => void }): BridgeApi;
  };
  return new BridgeClass().getAPI({ callOnClose: () => undefined });
}

/**
 * Contract violations for the classification response, checked with the same
 * `organizational-v1` contract the application uses. Only fixed codes and
 * schema field names are returned, never the model text, so the output stays
 * free of email data.
 */
function contractViolations(raw: string): string[] {
  const result = parseAiContract(ORGANIZATIONAL_CONTRACT_V1, raw);
  if (result.success) {
    return [];
  }
  const failure = result.failure;
  return [failure.kind === 'parse' ? failure.code : `${failure.field ?? 'root'}:${failure.reason}`];
}

function report(caseId: string, elapsedMs: number, status: 'PASS' | 'FAIL', detail: string): void {
  console.log(
    `[live-ollama] modelo=${LIVE_MODEL} caso=${caseId} tempo=${elapsedMs}ms resultado=${status} ${detail}`
  );
}

describe.skipIf(!LIVE_ENABLED)('live Ollama classification (MAILSIFT_LIVE_OLLAMA=1)', () => {
  for (const liveCase of LIVE_CASES) {
    it(
      `returns a JSON contract response for ${liveCase.id}`,
      async () => {
        const bridge = loadBridge();
        const prompt = buildClassificationPrompt(liveCase.input);

        const startedAt = performance.now();
        const result = await bridge.ollamaBridge.chat({ model: LIVE_MODEL, prompt });
        const elapsedMs = Math.round(performance.now() - startedAt);

        if (!result.ok) {
          report(liveCase.id, elapsedMs, 'FAIL', `bridge_error=${result.error.code}`);
          throw new Error(
            `Bridge returned ${result.error.code}: ${result.error.message}`
          );
        }

        const violations = contractViolations(result.content);
        if (violations.length > 0) {
          report(
            liveCase.id,
            elapsedMs,
            'FAIL',
            `chars=${result.content.length} violacoes=${violations.join(',')}`
          );
        } else {
          const keys = Object.keys(JSON.parse(result.content) as Record<string, unknown>);
          report(
            liveCase.id,
            elapsedMs,
            'PASS',
            `chars=${result.content.length} chaves=${keys.join(',')}`
          );
        }

        expect(violations).toEqual([]);
      },
      CASE_TIMEOUT_MS
    );
  }
});
