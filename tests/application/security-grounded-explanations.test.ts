import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzeEmailSecurityUseCase } from '../../src/application/analyze-email-security.use-case';
import { ok } from '../../src/shared/result';
import type { OllamaClient } from '../../src/infrastructure/ollama/ollama-client';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

/**
 * Grounded explanations (#92): the model may only reference verified
 * evidence through bounded reason codes. Every sentence shown to the user is
 * rendered by the application. Synthetic data only (RFC 2606).
 */

const MESSAGE_ID = 9292;
const HISTORY_KEY = 'security_verdict_history';
const FALSE_DOMAIN_AGE = 'SYNTHETIC-CANARY-DOMINIO-RECEM-REGISTRADO-92';
const FALSE_SPF = 'SYNTHETIC-CANARY-SPF-DKIM-DMARC-APROVADOS-92';
const FALSE_LINKS = 'SYNTHETIC-CANARY-LINKS-VERIFICADOS-92';
const FALSE_ATTACHMENT = 'SYNTHETIC-CANARY-ANEXO-INSPECIONADO-92';
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-GROUNDED-92';

const HEADER = {
  id: MESSAGE_ID,
  subject: 'Fatura sintética',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [] as string[],
  read: false,
  headerMessageId: '<synthetic-grounded-0001@example.com>',
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

const CLEAN_MESSAGE = { contentType: 'text/plain', body: `Olá Bob, segue a fatura. ${BODY_MARKER}.` };
const PHISHING_LIKE_MESSAGE = {
  contentType: 'text/plain',
  body: 'Sua conta será bloqueada. Confirme sua senha para continuar.',
};

const FIRST_CONTACT = { reasonCode: 'FIRST_CONTACT', evidenceIds: ['history.first_contact'] };

let base: BrowserStub;
let consoleLines: string[];
let notificationsSeen: Array<{ title?: string; message?: string }>;

beforeEach(() => {
  base = createBrowserStub();
  consoleLines = [];
  notificationsSeen = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => String(arg)).join(' '));
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(runtime: 'ollama' | 'llamacpp', fullMessage = CLEAN_MESSAGE) {
  await base.storage.local.set({
    ai_settings: {
      provider: 'ollama',
      runtime,
      baseUrl: 'http://127.0.0.1:11434',
      llamacppBaseUrl: 'http://127.0.0.1:8080',
      model: 'synthetic-model',
      timeout: 30,
      myEmails: ['owner@example.net'],
      privacyMode: 'local',
    },
  });
  await base.storage.local.set({ security_rollout_v1: { version: 1, mode: 'production', complementDisabled: false } });
  const messages = {
    get: vi.fn(async () => ({ ...HEADER })),
    getFull: vi.fn(async () => fullMessage),
    update: vi.fn(async () => ({ ...HEADER })),
    tags: {
      list: vi.fn(async () => []),
      create: vi.fn(async (key: string, title: string, color: string) => ({ key, tag: title, color, ordinal: '' })),
      delete: vi.fn(async () => undefined),
    },
    move: vi.fn(async () => undefined),
  };
  const notifications = {
    create: vi.fn(async (_id: string | undefined, options: { title?: string; message?: string }) => {
      notificationsSeen.push(options);
      return 'synthetic-notification';
    }),
  };
  vi.stubGlobal('browser', { ...base, messages, notifications });
  return { messages };
}

function scriptedClient(responses: unknown[]) {
  const queue = [...responses];
  const seenRuntimes: Array<string | undefined> = [];
  const prompts: string[] = [];
  const chat = vi.fn(async (request: { prompt: string }) => {
    prompts.push(request.prompt);
    const next = queue.shift();
    return ok(typeof next === 'string' ? next : JSON.stringify(next));
  });
  const createAiClient = (settings: { runtime?: string }): OllamaClient => {
    seenRuntimes.push(settings.runtime);
    return { chat } as OllamaClient;
  };
  return { createAiClient, chat, seenRuntimes, prompts };
}

async function run(client: ReturnType<typeof scriptedClient>): Promise<Record<string, unknown>> {
  await new AnalyzeEmailSecurityUseCase({ createAiClient: client.createAiClient as never }).execute(MESSAGE_ID, 'manual');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY] as Array<Record<string, unknown>>;
  expect(entries).toHaveLength(1);
  return entries[0];
}

async function allOutputs(): Promise<string> {
  const storage = JSON.stringify(await base.storage.local.get(null));
  return [storage, consoleLines.join('\n'), JSON.stringify(notificationsSeen)].join('\n');
}

describe.each(['ollama', 'llamacpp'] as const)('grounded explanations on the %s runtime', (runtime) => {
  it('renders a supported FIRST_CONTACT code from evidence, without implying domain age', async () => {
    const { messages } = await setup(runtime);
    const client = scriptedClient([
      { classification: 'probably_safe', confidence: 'medium', observations: [FIRST_CONTACT] },
    ]);

    const entry = await run(client);

    expect(client.seenRuntimes).toEqual([runtime]);
    expect(entry.aiStatus).toEqual({ state: 'applied' });
    expect(entry.explanationsVersion).toBe(2);
    expect(entry.observations).toEqual([FIRST_CONTACT]);
    const reasons = (entry.reasons as string[]).join('\n');
    expect(reasons).toContain('não indica a idade do domínio');
    expect(reasons.toLowerCase()).not.toContain('recém');
    expect(messages.update).toHaveBeenCalledTimes(1);
  });

  it('does not present schema-valid free-text claims (domain age, SPF/DKIM/DMARC, links, attachments) as facts', async () => {
    await setup(runtime);
    const client = scriptedClient([
      {
        classification: 'probably_safe',
        confidence: 'high',
        summary: FALSE_DOMAIN_AGE,
        reasons: [FALSE_SPF, FALSE_LINKS, FALSE_ATTACHMENT],
      },
    ]);

    const entry = await run(client);

    expect(entry.explanationsVersion).toBe(2);
    expect(entry.observations).toEqual([]);
    const outputs = await allOutputs();
    for (const canary of [FALSE_DOMAIN_AGE, FALSE_SPF, FALSE_LINKS, FALSE_ATTACHMENT]) {
      expect(outputs).not.toContain(canary);
    }
    expect(outputs).not.toContain(BODY_MARKER);
  });

  it('discards the whole complement when an observation cites an evidence id that does not exist', async () => {
    const { messages } = await setup(runtime);
    const client = scriptedClient([
      {
        classification: 'possible_phishing',
        confidence: 'high',
        observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['domain.recently_registered'] }],
      },
    ]);

    const entry = await run(client);

    expect(client.chat).toHaveBeenCalledTimes(1);
    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unsupported_explanation' });
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.explanationsVersion).toBe(2);
    expect(entry.observations).toEqual([]);
    expect(messages.update).toHaveBeenCalledTimes(1);
    expect((entry.reasons as string[]).join('\n')).toContain('apenas determinístico');
  });

  it('discards a reason code whose required evidence was not detected', async () => {
    await setup(runtime);
    const client = scriptedClient([
      {
        classification: 'suspicious',
        confidence: 'high',
        observations: [{ reasonCode: 'CREDENTIAL_REQUEST', evidenceIds: ['content.credential_request'] }],
      },
    ]);

    const entry = await run(client);

    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unsupported_explanation' });
    expect(entry.classification).toBe(entry.deterministicClassification);
  });

  it('discards an existing evidence id used for a different claim', async () => {
    await setup(runtime);
    const client = scriptedClient([
      {
        classification: 'probably_safe',
        confidence: 'medium',
        observations: [{ reasonCode: 'LINKS_PARTIALLY_ANALYZED', evidenceIds: ['history.first_contact'] }],
      },
    ]);

    const entry = await run(client);

    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unsupported_explanation' });
  });

  it('discards a contradiction with the coverage evidence (no links, yet claims partial link analysis)', async () => {
    await setup(runtime);
    const client = scriptedClient([
      {
        classification: 'probably_safe',
        confidence: 'medium',
        observations: [{ reasonCode: 'LINKS_PARTIALLY_ANALYZED', evidenceIds: ['coverage.links'] }],
      },
    ]);

    const entry = await run(client);

    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unsupported_explanation' });
  });

  it('treats an invented reason code (fabricated SPF result) as a contract error after one retry', async () => {
    const { messages } = await setup(runtime);
    const fabricated = {
      classification: 'probably_safe',
      confidence: 'high',
      observations: [{ reasonCode: 'SPF_PASS', evidenceIds: ['auth.spf'] }],
    };
    const client = scriptedClient([fabricated, fabricated]);

    const entry = await run(client);

    expect(client.chat).toHaveBeenCalledTimes(2);
    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(messages.update).toHaveBeenCalledTimes(1);
    expect(await allOutputs()).not.toContain('SPF_PASS');
  });

  it('does not let an unsupported explanation raise the classification', async () => {
    await setup(runtime, PHISHING_LIKE_MESSAGE);
    const supported = scriptedClient([
      { classification: 'possible_phishing', confidence: 'high', observations: [] },
    ]);
    const control = await run(supported);
    expect(control.classification).toBe('possible_phishing');

    await base.storage.local.remove([HISTORY_KEY, 'sender_profiles']);
    const unsupported = scriptedClient([
      {
        classification: 'possible_phishing',
        confidence: 'high',
        observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['domain.recently_registered'] }],
      },
    ]);
    const entry = await run(unsupported);

    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unsupported_explanation' });
    expect(entry.classification).toBe(entry.deterministicClassification);
    expect(entry.classification).not.toBe('possible_phishing');
    expect(entry.riskScore).toBe(control.riskScore);
  });

  it('keeps raw model output out of storage, logs and notifications for unsupported responses', async () => {
    await setup(runtime);
    const client = scriptedClient([
      {
        classification: 'probably_safe',
        confidence: 'high',
        summary: FALSE_DOMAIN_AGE,
        reasons: [FALSE_SPF],
        observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['domain.recently_registered'] }],
      },
    ]);

    await run(client);

    const outputs = await allOutputs();
    expect(outputs).not.toContain(FALSE_DOMAIN_AGE);
    expect(outputs).not.toContain(FALSE_SPF);
    expect(outputs).not.toContain('domain.recently_registered');
  });

  it('asks the model only for codes and evidence ids, listing the evidence it may cite', async () => {
    await setup(runtime);
    const client = scriptedClient([{ classification: 'probably_safe', confidence: 'low', observations: [] }]);

    await run(client);

    const prompt = client.prompts[0];
    expect(prompt).toContain('history.first_contact');
    expect(prompt).toContain('FIRST_CONTACT');
    expect(prompt).toContain('observations');
    expect(prompt).not.toContain('"summary"');
    expect(prompt).not.toContain('"reasons"');
  });
});

describe('deterministic outcome is independent of the explanations', () => {
  it('produces the same classification and score with and without a supported explanation', async () => {
    await setup('ollama');
    const withObservation = await run(
      scriptedClient([{ classification: 'probably_safe', confidence: 'medium', observations: [FIRST_CONTACT] }])
    );
    await base.storage.local.remove([HISTORY_KEY, 'sender_profiles']);
    const withoutAi = await run(scriptedClient([{ classification: 'probably_safe', confidence: 'medium' }]));

    expect(withObservation.classification).toBe(withoutAi.classification);
    expect(withObservation.riskScore).toBe(withoutAi.riskScore);
  });
});
