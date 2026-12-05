import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ClassifySelectedEmailUseCase,
  type ExecuteOutcome,
} from '../../src/application/classify-selected-email.use-case.js';
import {
  AI_TAG_DEFINITIONS,
  CATEGORY_TO_TAG_KEY,
  PRIORITY_TO_TAG_KEY,
  RISK_TO_TAG_KEY,
} from '../../src/infrastructure/thunderbird/thunderbird-tag-service.js';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub.js';

/**
 * End-to-end simulation of the classification flow for JSON-mode responses
 * (#38). No real Thunderbird, no real Ollama: `fetch` is replaced by a fake
 * Ollama that honors `format: 'json'`, and the `browser` global is replaced by
 * an in-memory Thunderbird. Every address and URL is synthetic (RFC 2606).
 */

const OLLAMA_CHAT_URL = 'http://127.0.0.1:11434/api/chat';
const MESSAGE_ID = 4242;
const BODY_MARKER = 'SYNTHETIC-BODY-MARKER-7F3A9C';
const SYNTHETIC_BODY = `Olá Bob, este é um relatório sintético para testes. ${BODY_MARKER}.`;
const PROSE_REPLY = 'Claro! Aqui está a análise: o e-mail parece ser um relatório de trabalho.';
const HISTORY_KEY = 'ollama_classification_history';
const HISTORY_FIELDS = [
  'id',
  'timestamp',
  'messageId',
  'model',
  'emailSubject',
  'emailFrom',
  'success',
  'error',
  'categories',
  'priority',
  'summary',
  'suggestedAction',
  'risk',
];

const VALID_CLASSIFICATION = {
  categories: ['work', 'schedule'],
  priority: 'medium',
  summary: 'Resumo sintético de um relatório de teste.',
  suggested_action: 'review',
  risk: 'normal',
};

const ALLOWED_TAG_KEYS = new Set<string>([
  ...Object.values(CATEGORY_TO_TAG_KEY),
  ...Object.values(PRIORITY_TO_TAG_KEY),
  ...Object.values(RISK_TO_TAG_KEY),
]);

const SYNTHETIC_HEADER: BrowserNS.MessageHeader = {
  id: MESSAGE_ID,
  subject: 'Relatório sintético trimestral',
  author: 'Alice Example <alice@example.com>',
  recipients: ['bob@example.net'],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [],
  read: false,
  headerMessageId: '<synthetic-0001@example.com>',
  folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
};

const SYNTHETIC_FULL_MESSAGE: BrowserNS.MessagePart = {
  contentType: 'text/plain',
  body: SYNTHETIC_BODY,
};

const SYNTHETIC_SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'synthetic-model',
  timeout: 30,
  transportMode: 'standard',
  myEmails: ['owner@example.net'],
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

/**
 * Fake Ollama behind `fetch`. When `honorFormat` is true it answers with
 * `jsonContent` only if the request carries `format: 'json'`, and with prose
 * otherwise. When false it always answers with prose.
 */
function installFakeOllama(options: { honorFormat: boolean; jsonContent: string }) {
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url !== OLLAMA_CHAT_URL) {
      throw new Error(`Unexpected network request in test: ${url}`);
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; format?: unknown };
    const jsonMode = options.honorFormat && body.format === 'json';
    const content = jsonMode ? options.jsonContent : PROSE_REPLY;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        model: body.model,
        message: { role: 'assistant', content },
        done: true,
      }),
    };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/**
 * In-memory Thunderbird: the message lookup, full-body read, tag CRUD on the
 * message and the tag list, and notifications. `update` is kept as a spy so
 * tests can assert exactly what (if anything) was applied.
 */
function installSimulatedThunderbird() {
  const mailbox = {
    messageTags: [] as string[],
    tagList: [] as BrowserNS.MailTag[],
    notifications: [] as BrowserNS.NotificationOptions[],
  };
  const currentHeader = (): BrowserNS.MessageHeader => ({
    ...SYNTHETIC_HEADER,
    tags: [...mailbox.messageTags],
  });

  const messages = {
    get: vi.fn(async (id: number) => {
      if (id !== MESSAGE_ID) {
        throw new Error(`Unknown synthetic message ${id}.`);
      }
      return currentHeader();
    }),
    getFull: vi.fn(async (_id: number) => SYNTHETIC_FULL_MESSAGE),
    update: vi.fn(async (_id: number, properties: { tags?: string[] }) => {
      mailbox.messageTags = [...(properties.tags ?? [])];
      return currentHeader();
    }),
    tags: {
      list: vi.fn(async () => [...mailbox.tagList]),
      create: vi.fn(async (key: string, title: string, color: string) => {
        const tag: BrowserNS.MailTag = { key, tag: title, color, ordinal: '' };
        mailbox.tagList.push(tag);
        return tag;
      }),
      delete: vi.fn(async (key: string) => {
        mailbox.tagList = mailbox.tagList.filter((tag) => tag.key !== key);
      }),
    },
  };

  const notifications = {
    create: vi.fn(async (_id: string | undefined, options: BrowserNS.NotificationOptions) => {
      mailbox.notifications.push(options);
      return 'synthetic-notification';
    }),
  };

  vi.stubGlobal('browser', { ...base, messages, notifications });
  return { messages, notifications, mailbox };
}

/** Lets the logger's fire-and-forget storage writes settle. */
function flushAsyncWork(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function runClassification(): Promise<ExecuteOutcome> {
  const outcome = await new ClassifySelectedEmailUseCase().execute(MESSAGE_ID, 'manual');
  await flushAsyncWork();
  return outcome;
}

async function persistedHistory(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

/**
 * Everything the flow exposes outside the Thunderbird tags: console output,
 * the whole `storage.local` (settings, history, analysis state and the
 * logger's `debug_log_buffer`) and the notifications shown to the user.
 */
async function observableOutput(mailbox: { notifications: BrowserNS.NotificationOptions[] }) {
  const storageDump = JSON.stringify(await base.storage.local.get(null));
  return {
    storageDump,
    logs: consoleLines.join('\n'),
    notifications: JSON.stringify(mailbox.notifications),
  };
}

describe('classification flow with a simulated Ollama and Thunderbird', () => {
  it('applies only allowed tags and stores only metadata when Ollama honors format=json', async () => {
    const fetchMock = installFakeOllama({
      honorFormat: true,
      jsonContent: JSON.stringify(VALID_CLASSIFICATION),
    });
    const { messages, notifications, mailbox } = installSimulatedThunderbird();

    const outcome = await runClassification();

    expect(outcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(messages.update).toHaveBeenCalledTimes(1);
    const appliedTags = messages.update.mock.calls[0][1].tags ?? [];
    expect([...appliedTags].sort()).toEqual(
      ['ai_priority_medium', 'ai_schedule', 'ai_work'].sort()
    );
    for (const key of appliedTags) {
      expect(ALLOWED_TAG_KEYS.has(key)).toBe(true);
      expect(AI_TAG_DEFINITIONS[key]).toBeDefined();
    }

    const history = await persistedHistory();
    expect(history).toHaveLength(1);
    const entry = history[0];
    expect(entry.success).toBe(true);
    expect(entry.categories).toEqual(['work', 'schedule']);
    expect(entry.priority).toBe('medium');
    expect(entry.risk).toBe('normal');
    for (const field of Object.keys(entry)) {
      expect(HISTORY_FIELDS).toContain(field);
    }

    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(mailbox.notifications[0].title).toBe('✅ Email classified with AI');

    const output = await observableOutput(mailbox);
    expect(output.logs).toContain('Classification completed successfully.');
    expect(output.storageDump).toContain('debug_log_buffer');
    expect(output.storageDump).not.toContain(BODY_MARKER);
    expect(output.logs).not.toContain(BODY_MARKER);
    expect(output.notifications).not.toContain(BODY_MARKER);
  });

  it('rejects a prose reply, applies no tags and persists no classification', async () => {
    installFakeOllama({
      honorFormat: false,
      jsonContent: JSON.stringify(VALID_CLASSIFICATION),
    });
    const { messages, notifications, mailbox } = installSimulatedThunderbird();

    const outcome = await runClassification();

    expect(outcome.outcome).toBe('error');
    expect(messages.update).not.toHaveBeenCalled();
    expect(messages.tags.create).not.toHaveBeenCalled();
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(mailbox.notifications[0].title).toBe('❌ Classification error');

    const history = await persistedHistory();
    expect(history.some((entry) => entry.success === true)).toBe(false);
    for (const entry of history) {
      expect(entry.categories).toBeUndefined();
      expect(entry.summary).toBeUndefined();
      expect(entry.risk).toBeUndefined();
    }
    expect(history).toHaveLength(1);
    expect(String(history[0].error)).toContain('not valid JSON');

    const output = await observableOutput(mailbox);
    expect(output.storageDump).not.toContain(PROSE_REPLY);
    expect(output.storageDump).not.toContain(BODY_MARKER);
    expect(output.logs).not.toContain(BODY_MARKER);
    expect(output.notifications).not.toContain(BODY_MARKER);
  });

  it('applies no partial tags when the JSON contains a category outside the allowed list', async () => {
    installFakeOllama({
      honorFormat: true,
      jsonContent: JSON.stringify({
        ...VALID_CLASSIFICATION,
        categories: ['work', 'marketing_blast'],
      }),
    });
    const { messages, notifications, mailbox } = installSimulatedThunderbird();

    const outcome = await runClassification();

    expect(outcome.outcome).toBe('error');
    expect(messages.update).not.toHaveBeenCalled();
    expect(messages.tags.create).not.toHaveBeenCalled();
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(mailbox.notifications[0].message).toContain('invalid categories');

    const history = await persistedHistory();
    expect(history.some((entry) => entry.success === true)).toBe(false);
    expect(history.every((entry) => entry.categories === undefined)).toBe(true);

    const output = await observableOutput(mailbox);
    expect(output.storageDump).not.toContain(BODY_MARKER);
    expect(output.logs).not.toContain(BODY_MARKER);
  });

  it('applies no partial tags when only a non-category field is invalid', async () => {
    installFakeOllama({
      honorFormat: true,
      jsonContent: JSON.stringify({ ...VALID_CLASSIFICATION, risk: 'definitely_safe' }),
    });
    const { messages, mailbox } = installSimulatedThunderbird();

    const outcome = await runClassification();

    expect(outcome.outcome).toBe('error');
    expect(messages.update).not.toHaveBeenCalled();
    expect(messages.tags.create).not.toHaveBeenCalled();

    const history = await persistedHistory();
    expect(history.some((entry) => entry.success === true)).toBe(false);

    const output = await observableOutput(mailbox);
    expect(output.storageDump).not.toContain(BODY_MARKER);
    expect(output.logs).not.toContain(BODY_MARKER);
  });
});
