import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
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
 * (#38). No real Thunderbird and no real Ollama. The real
 * `experiment/implementation.js` bridge is loaded with `runInNewContext`, its
 * `fetch` is a fake Ollama that honors `format: 'json'`, and it is exposed as
 * `browser.ollamaBridge` of an in-memory Thunderbird, so
 * `createOllamaClient` selects `ExperimentOllamaClient`. Every address and URL
 * is synthetic (RFC 2606).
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

/**
 * Mirrors the private `ClassifySelectedEmailUseCase.MAX_CLASSIFY_ATTEMPTS`:
 * one initial call plus one retry when the AI response fails validation.
 */
const CALLS_WHEN_RESPONSE_IS_INVALID = 2;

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
  myEmails: ['owner@example.net'],
};

type FakeOllamaFetch = (input: string | URL | Request, init?: RequestInit) => Promise<unknown>;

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
 * Fake Ollama behind the bridge's `fetch`. When `honorFormat` is true it
 * answers with `jsonContent` only if the request carries `format: 'json'`, and
 * with prose otherwise. When false it always answers with prose.
 */
function createFakeOllama(options: { honorFormat: boolean; jsonContent: string }) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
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
}

/**
 * Loads the real Experiment API implementation in a fresh VM context with
 * privileged globals stubbed and `fetch` replaced by `fakeFetch`, then returns
 * the `ollamaBridge` object that Thunderbird would expose as `browser.ollamaBridge`.
 */
function loadOllamaBridge(fakeFetch: FakeOllamaFetch) {
  const context: Record<string, any> = {
    Components: { utils: { importGlobalProperties: () => undefined } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    AbortController,
    fetch: fakeFetch,
  };
  const implementation = readFileSync(
    new URL('../../experiment/implementation.js', import.meta.url),
    'utf8'
  );
  runInNewContext(implementation, context);

  const api = new context.ollamaBridge().getAPI({ callOnClose: () => undefined });
  return api.ollamaBridge as {
    chat(request: { model: string; prompt: string }): Promise<unknown>;
  };
}

/**
 * In-memory Thunderbird: the message lookup, full-body read, tag CRUD on the
 * message and the tag list, notifications, and the Experiment API bridge
 * backed by `fakeFetch`. `update` is kept as a spy so tests can assert exactly
 * what (if anything) was applied.
 */
function installSimulatedThunderbird(fakeFetch: FakeOllamaFetch) {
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

  const ollamaBridge = loadOllamaBridge(fakeFetch);
  vi.stubGlobal('browser', { ...base, messages, notifications, ollamaBridge });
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
    const fetchMock = createFakeOllama({
      honorFormat: true,
      jsonContent: JSON.stringify(VALID_CLASSIFICATION),
    });
    const { messages, notifications, mailbox } = installSimulatedThunderbird(fetchMock);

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
    const fetchMock = createFakeOllama({
      honorFormat: false,
      jsonContent: JSON.stringify(VALID_CLASSIFICATION),
    });
    const { messages, notifications, mailbox } = installSimulatedThunderbird(fetchMock);

    const outcome = await runClassification();

    expect(fetchMock).toHaveBeenCalledTimes(CALLS_WHEN_RESPONSE_IS_INVALID);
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
    const fetchMock = createFakeOllama({
      honorFormat: true,
      jsonContent: JSON.stringify({
        ...VALID_CLASSIFICATION,
        categories: ['work', 'marketing_blast'],
      }),
    });
    const { messages, notifications, mailbox } = installSimulatedThunderbird(fetchMock);

    const outcome = await runClassification();

    expect(fetchMock).toHaveBeenCalledTimes(CALLS_WHEN_RESPONSE_IS_INVALID);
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
    const fetchMock = createFakeOllama({
      honorFormat: true,
      jsonContent: JSON.stringify({ ...VALID_CLASSIFICATION, risk: 'definitely_safe' }),
    });
    const { messages, mailbox } = installSimulatedThunderbird(fetchMock);

    const outcome = await runClassification();

    expect(fetchMock).toHaveBeenCalledTimes(CALLS_WHEN_RESPONSE_IS_INVALID);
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
