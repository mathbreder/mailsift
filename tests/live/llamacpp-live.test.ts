import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { ALLOWED_CATEGORIES, ALLOWED_PRIORITIES } from '../../src/domain/allowed-categories.js';
import { buildClassificationPrompt } from '../../src/infrastructure/prompts/classify-email.prompt.js';

/**
 * Teste live opt-in contra um llama-server REAL (llama.cpp).
 *
 * Ativo somente com MAILSIFT_LIVE_LLAMACPP=1. Sem a variável, a suíte padrão
 * (offline) não executa nenhum caso deste arquivo.
 *
 * Bloco A usa o mesmo formato de requisição de produção (sem response_format),
 * direto em loopback, pois a ponte privilegiada só existe dentro do Thunderbird.
 * Bloco B usa o endpoint nativo do servidor com response_format json_object.
 * Os e-mails são sintéticos e não contêm URLs. Nenhum conteúdo de e-mail ou de
 * resposta do modelo é impresso; apenas caso, tempo, pureza do JSON e resultado.
 */

const LIVE_ENABLED = process.env.MAILSIFT_LIVE_LLAMACPP === '1';
const BASE_URL = (process.env.MAILSIFT_LIVE_LLAMACPP_URL ?? 'http://127.0.0.1:8080').replace(
  /\/+$/,
  ''
);
const MODEL = process.env.MAILSIFT_LIVE_LLAMACPP_MODEL ?? 'local-model.gguf';
const TEST_TIMEOUT_MS = 240000;

interface SyntheticEmailCase {
  readonly id: string;
  readonly prompt: string;
}

const SYNTHETIC_EMAILS: readonly SyntheticEmailCase[] = [
  {
    id: 'pt-fatura',
    prompt: buildClassificationPrompt({
      subject: 'Fatura sintética de teste',
      sender: 'Financeiro <financeiro@example.com>',
      recipients: ['bob@example.net'],
      body: 'Olá Bob, segue em anexo a fatura sintética do mês de teste. O vencimento é 15/01/2027. Se tiver dúvidas, responda este e-mail.',
      attachmentNames: ['fatura-teste.pdf'],
      isAddressedToUser: true,
    }),
  },
  {
    id: 'en-newsletter',
    prompt: buildClassificationPrompt({
      subject: 'Weekly product digest (synthetic)',
      sender: 'News <news@example.net>',
      recipients: ['bob@example.com'],
      body: 'Hi Bob, here are this week\'s synthetic product updates. Reply STOP to leave this test list.',
      isAddressedToUser: false,
    }),
  },
  {
    id: 'pt-phishing',
    prompt: buildClassificationPrompt({
      subject: 'Conta bloqueada: confirme seus dados',
      sender: 'Suporte <suporte@example.com>',
      recipients: ['bob@example.net'],
      body: 'Olá, detectamos atividade incomum em sua conta sintética. Confirme seus dados em até 24 horas para evitar o bloqueio, pelo portal indicado neste e-mail de teste.',
      isAddressedToUser: true,
    }),
  },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPureJson(raw: string): boolean {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

function extractJsonObject(raw: string): { parsed: boolean; value: unknown } {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { parsed: false, value: undefined };
  }
  try {
    return { parsed: true, value: JSON.parse(raw.slice(start, end + 1)) };
  } catch {
    return { parsed: false, value: undefined };
  }
}

function checkProductionContract(value: unknown): string[] {
  if (!isPlainObject(value)) {
    return ['resposta não é um objeto JSON'];
  }
  const problems: string[] = [];
  const categories = value['categories'];
  if (!Array.isArray(categories)) {
    problems.push('categories não é uma lista');
  } else if (
    !categories.every((item) => typeof item === 'string' && ALLOWED_CATEGORIES.includes(item))
  ) {
    problems.push('categories contém item fora de AllowedCategories');
  }
  const priority = value['priority'];
  if (typeof priority !== 'string' || !ALLOWED_PRIORITIES.includes(priority)) {
    problems.push('priority fora de high/medium/low');
  }
  return problems;
}

type ProductionChatResult =
  | { readonly success: true; readonly value: string }
  | { readonly success: false; readonly error: { readonly message: string } };

async function chatLikeProduction(prompt: string): Promise<ProductionChatResult> {
  try {
    const response = await fetch(`${BASE_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
      }),
    });
    if (!response.ok) {
      return { success: false, error: { message: `HTTP ${response.status}` } };
    }
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = data.choices?.[0]?.message?.content;
    return typeof content === 'string'
      ? { success: true, value: content }
      : { success: false, error: { message: 'resposta sem conteúdo' } };
  } catch {
    return { success: false, error: { message: 'falha de conexão' } };
  }
}

function report(
  bloco: 'A' | 'B',
  caso: string,
  elapsedMs: number,
  pure: boolean,
  passed: boolean
): void {
  console.log(
    `[llamacpp-live] bloco=${bloco} caso=${caso} tempo=${elapsedMs}ms json_puro=${pure ? 'sim' : 'não'} resultado=${passed ? 'PASS' : 'FAIL'}`
  );
}

describe.skipIf(!LIVE_ENABLED)('llama.cpp live (opt-in, MAILSIFT_LIVE_LLAMACPP=1)', () => {
  describe('Bloco A: caminho de produção (sem response_format)', () => {
    for (const email of SYNTHETIC_EMAILS) {
      it(
        `caso ${email.id}`,
        async () => {
          const started = performance.now();
          const result = await chatLikeProduction(email.prompt);
          const elapsedMs = Math.round(performance.now() - started);

          if (!result.success) {
            report('A', email.id, elapsedMs, false, false);
            expect.fail(`chamada falhou: ${result.error.message.slice(0, 200)}`);
          }

          const raw = result.value;
          const pure = isPureJson(raw);
          const extracted = extractJsonObject(raw);
          const problems: string[] = [];
          if (!extracted.parsed) {
            problems.push('conteúdo não contém JSON parseável');
          } else {
            problems.push(...checkProductionContract(extracted.value));
          }

          const passed = problems.length === 0;
          report('A', email.id, elapsedMs, pure, passed);
          expect(problems, 'contrato de produção violado').toEqual([]);
        },
        TEST_TIMEOUT_MS
      );
    }
  });

  describe('Bloco B: JSON nativo do servidor (response_format json_object)', () => {
    for (const email of SYNTHETIC_EMAILS) {
      it(
        `caso ${email.id}`,
        async () => {
          const started = performance.now();
          const response = await fetch(`${BASE_URL}/v1/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: MODEL,
              messages: [{ role: 'user', content: email.prompt }],
              response_format: { type: 'json_object' },
              temperature: 0.1,
            }),
          });
          const elapsedMs = Math.round(performance.now() - started);

          if (!response.ok) {
            report('B', email.id, elapsedMs, false, false);
            expect.fail(`HTTP ${response.status} do servidor`);
          }

          const data = (await response.json()) as {
            choices?: Array<{
              finish_reason?: string;
              message?: { content?: unknown; reasoning_content?: unknown };
            }>;
          };
          const choice = data.choices?.[0];
          const content = choice?.message?.content;

          if (typeof content !== 'string') {
            report('B', email.id, elapsedMs, false, false);
            expect.fail('message.content ausente ou não textual');
          }

          const pure = isPureJson(content);
          const extracted = extractJsonObject(content);
          const passed = extracted.parsed && isPlainObject(extracted.value);
          report('B', email.id, elapsedMs, pure, passed);

          if (!passed) {
            const reasoning = choice?.message?.reasoning_content;
            const reasoningLength = typeof reasoning === 'string' ? reasoning.length : 0;
            console.log(
              `[llamacpp-live] diagnostico bloco=B caso=${email.id} finish_reason=${choice?.finish_reason ?? 'n/a'} content_len=${content.length} reasoning_len=${reasoningLength}`
            );
          }

          expect(passed, 'message.content não é um objeto JSON parseável').toBe(true);
        },
        TEST_TIMEOUT_MS
      );
    }
  });
});
