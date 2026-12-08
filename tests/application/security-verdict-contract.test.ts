import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnalyzeEmailSecurityUseCase } from '../../src/application/analyze-email-security.use-case';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

/**
 * Security verdict flow against a simulated Ollama and Thunderbird. Checks
 * the `security-v1` contract end to end: one retry on a contract failure,
 * no security tags for an invalid verdict, and no transport body in outputs.
 * Every address and URL is synthetic (RFC 2606).
 */

const OLLAMA_CHAT_URL = 'http://127.0.0.1:11434/api/chat';
const MESSAGE_ID = 5151;
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-SECVERDICT-3C';
const SUMMARY_CANARY = 'SYNTHETIC-CANARY-SECVERDICT-SUMMARY-71';
const ERROR_BODY_CANARY = 'SYNTHETIC-CANARY-SECVERDICT-BODY-72';
const HISTORY_KEY = 'security_verdict_history';
const ORGANIZATIONAL_HISTORY_KEY = 'ollama_classification_history';

const PHISHING_LIKE_MESSAGE = {
  contentType: 'text/plain',
  body: 'Sua conta será bloqueada. Confirme sua senha para continuar.',
};

const VALID_VERDICT = {
  classification: 'probably_safe',
  confidence: 'medium',
  summary: 'Resumo sintético do veredito de segurança.',
  reasons: ['Remetente sintético sem sinais de risco'],
};

const SYNTHETIC_HEADER = {
  id: MESSAGE_ID,
  subject: 'Relatório sintético de segurança',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [] as string[],
  read: false,
  headerMessageId: '<synthetic-sec-0001@example.com>',
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

const SYNTHETIC_FULL_MESSAGE = {
  contentType: 'text/plain',
  body: `Olá Bob, relatório sintético. ${BODY_MARKER}.`,
};

const SYNTHETIC_SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'synthetic-model',
  timeout: 30,
  myEmails: ['owner@example.net'],
  privacyMode: 'local',
};

let base: BrowserStub;
let consoleLines: string[];

beforeEach(async () => {
  base = createBrowserStub();
  consoleLines = [];
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => String(arg)).join(' '));
    });
  }
  await base.storage.local.set({ ai_settings: SYNTHETIC_SETTINGS });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function chatEnvelope(content: string): Response {
  return new Response(
    JSON.stringify({ model: 'synthetic-model', message: { role: 'assistant', content }, done: true }),
    { status: 200 }
  );
}

function scriptedOllama(responses: Array<() => Response>) {
  const queue = [...responses];
  return vi.fn(async (input: string | URL | Request) => {
    if (String(input) !== OLLAMA_CHAT_URL) {
      throw new Error(`Unexpected network request in test: ${String(input)}`);
    }
    const next = queue.shift();
    if (!next) {
      throw new Error('No scripted Ollama response left.');
    }
    return next();
  });
}

function loadOllamaBridge(fakeFetch: (input: string, init?: RequestInit) => Promise<Response>) {
  const context: Record<string, unknown> = {
    Components: { utils: { importGlobalProperties: () => undefined } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    AbortController,
    TextDecoder,
    fetch: fakeFetch,
  };
  const implementation = readFileSync(
    new URL('../../experiment/implementation.js', import.meta.url),
    'utf8'
  );
  runInNewContext(implementation, context);
  const api = new (context.ollamaBridge as new () => {
    getAPI(ctx: { callOnClose: (handler: { close(): void }) => void }): unknown;
  })().getAPI({ callOnClose: () => undefined }) as {
    ollamaBridge: { chat(request: { model: string; prompt: string }): Promise<unknown> };
  };
  return api.ollamaBridge;
}

function installSimulatedThunderbird(
  fakeFetch: (input: string, init?: RequestInit) => Promise<Response>,
  fullMessage: typeof SYNTHETIC_FULL_MESSAGE = SYNTHETIC_FULL_MESSAGE
) {
  const mailbox = {
    messageTags: [] as string[],
    notifications: [] as Array<{ title?: string; message?: string }>,
  };
  const messages = {
    get: vi.fn(async (id: number) => {
      if (id !== MESSAGE_ID) {
        throw new Error(`Unknown synthetic message ${id}.`);
      }
      return { ...SYNTHETIC_HEADER, tags: [...mailbox.messageTags] };
    }),
    getFull: vi.fn(async () => fullMessage),
    update: vi.fn(async (_id: number, properties: { tags?: string[] }) => {
      mailbox.messageTags = [...(properties.tags ?? [])];
      return { ...SYNTHETIC_HEADER, tags: [...mailbox.messageTags] };
    }),
    tags: {
      list: vi.fn(async () => []),
      create: vi.fn(async (key: string, title: string, color: string) => ({ key, tag: title, color, ordinal: '' })),
      delete: vi.fn(async () => undefined),
    },
    move: vi.fn(async () => undefined),
  };
  const notifications = {
    create: vi.fn(async (_id: string | undefined, options: { title?: string; message?: string }) => {
      mailbox.notifications.push(options);
      return 'synthetic-notification';
    }),
  };
  const ollamaBridge = loadOllamaBridge(fakeFetch);
  vi.stubGlobal('browser', { ...base, messages, notifications, ollamaBridge });
  return { messages, mailbox };
}

async function runSecurityAnalysis(): Promise<void> {
  await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function securityHistory(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

describe('security verdict flow: security-v1 contract', () => {
  it('shows a start notification before the verdict on manual analysis', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(mailbox.notifications.length).toBeGreaterThanOrEqual(2);
    expect(mailbox.notifications[0].title).toContain('iniciada');
    expect(mailbox.notifications[1].title).not.toContain('iniciada');
  });

  it('does not show the security start notification when the combined flow already announced the start', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock);

    await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'manual', { announceStart: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mailbox.notifications.some((n) => n.title?.includes('iniciada'))).toBe(false);
    expect(mailbox.notifications.length).toBeGreaterThanOrEqual(1);
  });

  it('does not show the start notification on automatic analysis', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { mailbox } = installSimulatedThunderbird(fetchMock);

    await new AnalyzeEmailSecurityUseCase().execute(MESSAGE_ID, 'auto');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mailbox.notifications.some((n) => n.title?.includes('iniciada'))).toBe(false);
  });

  it('applies the verdict once on a valid response', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    expect(history[0].success).toBe(true);
    expect(history[0].classification).toBe('needs_manual_review');
    expect(history[0].analysisConfidence).toBe('low');
    expect(history[0].coverage).toMatchObject({ level: 'unknown', authentication: 'unverified' });
  });

  it('downgrades an unmarked trusted verdict and never leaves it as a safety claim without coverage', async () => {
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'trusted', confidence: 'high' })),
    ]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(messages.update).toHaveBeenCalledTimes(1);
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    expect(history[0].classification).toBe('needs_manual_review');
    expect(history[0].reasons).toContain(
      'Classificação ajustada: autenticação não verificável; sem marca do usuário, não há base para considerar a mensagem segura.'
    );
  });

  it('recovers with one retry after an invalid classification', async () => {
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'definitely_safe' })),
      () => chatEnvelope(JSON.stringify(VALID_VERDICT)),
    ]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(messages.update).toHaveBeenCalledTimes(1);
  });

  it('keeps the deterministic verdict and records the contract failure when both attempts are invalid (MS-17)', async () => {
    const invalid = JSON.stringify({ ...VALID_VERDICT, summary: SUMMARY_CANARY, confidence: 'certain' });
    const fetchMock = scriptedOllama([() => chatEnvelope(invalid), () => chatEnvelope(invalid)]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    expect(history[0].success).toBe(true);
    expect(history[0].classification).toBe('needs_manual_review');
    expect(history[0].aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
    expect(String(history[0].summary)).not.toContain(SUMMARY_CANARY);

    const storageDump = JSON.stringify(await base.storage.local.get(null));
    const logs = consoleLines.join('\n');
    const notifications = JSON.stringify(mailbox.notifications);
    for (const output of [storageDump, logs, notifications]) {
      expect(output).not.toContain(SUMMARY_CANARY);
      expect(output).not.toContain(BODY_MARKER);
    }
  });

  it('never retries a transport failure and keeps the error body out of outputs', async () => {
    const fetchMock = scriptedOllama([
      () => new Response(`upstream said ${ERROR_BODY_CANARY}`, { status: 500 }),
      () => chatEnvelope(JSON.stringify(VALID_VERDICT)),
    ]);
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const storageDump = JSON.stringify(await base.storage.local.get(null));
    expect(storageDump).not.toContain(ERROR_BODY_CANARY);
    expect(consoleLines.join('\n')).not.toContain(ERROR_BODY_CANARY);
    expect(JSON.stringify(mailbox.notifications)).not.toContain(ERROR_BODY_CANARY);
  });
});

describe('security verdict flow: AI independence (MS-17)', () => {
  const CLEAN_CLASSIFICATION = 'needs_manual_review';

  async function latestSecurityEntry(): Promise<Record<string, unknown>> {
    const history = await securityHistory();
    expect(history).toHaveLength(1);
    return history[0];
  }

  it('produces the complete deterministic verdict when the AI is unreachable', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('synthetic connection refused');
    });
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(messages.update).toHaveBeenCalledTimes(1);
    const entry = await latestSecurityEntry();
    expect(entry.success).toBe(true);
    expect(entry.classification).toBe(CLEAN_CLASSIFICATION);
    expect(entry.deterministicClassification).toBe(CLEAN_CLASSIFICATION);
    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unavailable' });
    expect(entry.reasons).toContain('IA indisponível: veredito apenas determinístico.');
    expect(entry.summary).toBe(
      'A análise não foi conclusiva; revise a mensagem manualmente.'
    );
  });

  it('produces the same deterministic verdict on a contract error as on an unreachable AI', async () => {
    const invalid = JSON.stringify({ ...VALID_VERDICT, classification: 'definitely_safe' });
    installSimulatedThunderbird(scriptedOllama([() => chatEnvelope(invalid), () => chatEnvelope('not json')]));
    await runSecurityAnalysis();
    const onContractError = await latestSecurityEntry();

    await base.storage.local.remove([HISTORY_KEY, 'sender_profiles']);
    installSimulatedThunderbird(
      vi.fn(async () => {
        throw new TypeError('synthetic connection refused');
      })
    );
    await runSecurityAnalysis();
    const onUnavailable = await latestSecurityEntry();

    expect(onContractError.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
    expect(onUnavailable.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_unavailable' });
    expect(onContractError.classification).toBe(onUnavailable.classification);
    expect(onContractError.riskScore).toBe(onUnavailable.riskScore);
    expect(onContractError.summary).toBe(onUnavailable.summary);
    expect((onContractError.reasons as string[]).slice(0, -1)).toEqual(
      (onUnavailable.reasons as string[]).slice(0, -1)
    );
  });

  it('never calls the transport when the AI is disabled in settings', async () => {
    await base.storage.local.set({ ai_settings: { ...SYNTHETIC_SETTINGS, securityAiEnabled: false } });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(messages.update).toHaveBeenCalledTimes(1);
    const entry = await latestSecurityEntry();
    expect(entry.success).toBe(true);
    expect(entry.aiStatus).toEqual({ state: 'skipped', reason: 'disabled' });
    expect(entry.classification).toBe(CLEAN_CLASSIFICATION);
  });

  it('keeps a critical deterministic signal when the AI proposes a safe verdict', async () => {
    await base.storage.local.set({
      sender_profiles: {
        'example.com': {
          domain: 'example.com',
          displayNames: [],
          firstSeenAt: '2026-01-01T00:00:00.000Z',
          lastSeenAt: '2026-01-01T00:00:00.000Z',
          messageCount: 1,
          usualLinkDomains: [],
          usualAttachmentTypes: [],
          averageRiskScore: 0,
          userMarkedTrusted: false,
          userMarkedBlocked: true,
          messageIds: [],
        },
      },
    });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'probably_safe', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    const entry = await latestSecurityEntry();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(entry.deterministicClassification).toBe('possible_phishing');
    expect(entry.classification).toBe('possible_phishing');
    expect(entry.aiStatus).toEqual({ state: 'applied' });
  });

  it('keeps the deterministic verdict and records the reason when the AI returns a non-JSON body', async () => {
    const fetchMock = scriptedOllama([() => chatEnvelope('Sure! Here is my answer.'), () => chatEnvelope('still text')]);
    const { messages } = installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect(messages.update).toHaveBeenCalledTimes(1);
    const entry = await latestSecurityEntry();
    expect(entry.success).toBe(true);
    expect(entry.aiStatus).toEqual({ state: 'unavailable', reason: 'ai_contract_error' });
  });

  it('stores no prompt, body or raw AI text in the verdict history', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError(`synthetic failure with ${SUMMARY_CANARY}`);
    });
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    const serialized = JSON.stringify(await securityHistory());
    expect(serialized).not.toContain(SUMMARY_CANARY);
    expect(serialized).not.toContain(BODY_MARKER);
  });
});

async function seedOrganizationalEntry(
  overrides: Partial<Record<string, unknown>> & { messageId: number; suggestedAction: string }
): Promise<void> {
  await base.storage.local.set({
    [ORGANIZATIONAL_HISTORY_KEY]: [
      {
        id: 'org-entry-synthetic-1',
        timestamp: new Date('2026-01-01T00:00:00Z').toISOString(),
        model: 'synthetic-model',
        emailSubject: SYNTHETIC_HEADER.subject,
        emailFrom: SYNTHETIC_HEADER.author,
        success: true,
        categories: ['AI/Work'],
        priority: 'low',
        summary: 'Resumo organizacional sintético.',
        risk: 'low',
        ...overrides,
      },
    ],
  });
}

async function organizationalHistory(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(ORGANIZATIONAL_HISTORY_KEY);
  const entries = stored[ORGANIZATIONAL_HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

describe('organizational suggested action reconciliation (MS-16 C)', () => {
  it.each(['possible_phishing', 'suspicious'] as const)(
    'turns ignore into review when the verdict is %s and is recorded',
    async (classification) => {
      await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore' });
      const fetchMock = scriptedOllama([
        () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification, confidence: 'high' })),
      ]);
      installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

      await runSecurityAnalysis();

      const security = await securityHistory();
      expect(security[0].classification).toBe(classification);
      const organizational = await organizationalHistory();
      expect(organizational).toHaveLength(1);
      expect(organizational[0].suggestedAction).toBe('review');
      expect(organizational[0].categories).toEqual(['AI/Work']);
      expect(organizational[0].priority).toBe('low');
    }
  );

  it('keeps ignore when the verdict does not escalate', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore' });
    const fetchMock = scriptedOllama([() => chatEnvelope(JSON.stringify(VALID_VERDICT))]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('keeps ignore when the model escalates but the score is below the floor and the verdict is downgraded', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore' });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock);

    await runSecurityAnalysis();

    expect((await securityHistory())[0].classification).toBe('needs_manual_review');
    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('keeps a non-ignore action unchanged for a phishing verdict', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'archive' });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('archive');
  });

  it('does not change an entry of another message', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID + 1, suggestedAction: 'ignore' });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('ignores a failed organizational entry even when the message matches', async () => {
    await seedOrganizationalEntry({ messageId: MESSAGE_ID, suggestedAction: 'ignore', success: false });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect((await organizationalHistory())[0].suggestedAction).toBe('ignore');
  });

  it('leaves an entry without suggestedAction untouched', async () => {
    await base.storage.local.set({
      [ORGANIZATIONAL_HISTORY_KEY]: [
        {
          id: 'org-entry-synthetic-no-action',
          timestamp: new Date('2026-01-01T00:00:00Z').toISOString(),
          messageId: MESSAGE_ID,
          model: 'synthetic-model',
          emailSubject: SYNTHETIC_HEADER.subject,
          emailFrom: SYNTHETIC_HEADER.author,
          success: true,
          categories: ['AI/Work'],
        },
      ],
    });
    const fetchMock = scriptedOllama([
      () => chatEnvelope(JSON.stringify({ ...VALID_VERDICT, classification: 'possible_phishing', confidence: 'high' })),
    ]);
    installSimulatedThunderbird(fetchMock, PHISHING_LIKE_MESSAGE);

    await runSecurityAnalysis();

    expect(Object.hasOwn((await organizationalHistory())[0], 'suggestedAction')).toBe(false);
  });
});
