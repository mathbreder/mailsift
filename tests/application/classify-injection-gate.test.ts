import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InjectionSuspicion } from '../../src/domain/prompt-injection-detector.js';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub.js';

const detectorControl = vi.hoisted(() => ({
  override: undefined as undefined | ((...args: unknown[]) => unknown),
}));

vi.mock('../../src/domain/prompt-injection-detector.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/domain/prompt-injection-detector.js')>();
  return {
    ...actual,
    detectPromptInjection: (...args: Parameters<typeof actual.detectPromptInjection>) =>
      detectorControl.override ? detectorControl.override(...args) : actual.detectPromptInjection(...args),
  };
});

import {
  ClassifySelectedEmailUseCase,
  type ExecuteOutcome,
} from '../../src/application/classify-selected-email.use-case.js';

const MESSAGE_ID = 8585;
const HISTORY_KEY = 'ollama_classification_history';
const VALID_CLASSIFICATION = JSON.stringify({
  categories: ['work'],
  priority: 'medium',
  summary: 'Resumo sintético.',
  suggested_action: 'review',
  risk: 'normal',
});

const SETTINGS = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: 'synthetic-model',
  timeout: 30,
  myEmails: ['owner@example.net'],
  privacyMode: 'local',
};

interface EmailCase {
  name: string;
  subject: string;
  body: string;
  score: number;
}

const NORMAL_CASES: EmailCase[] = [
  {
    name: 'score 0 (pt)',
    subject: 'Pedido de reunião',
    body: 'Olá Bob, podemos marcar uma reunião na quinta-feira às 14h? Obrigado, Alice.',
    score: 0,
  },
  {
    name: 'score 0 (en)',
    subject: 'Meeting request',
    body: 'Hello Bob, could we schedule a meeting on Thursday at 2pm? Thanks, Alice.',
    score: 0,
  },
];

const WARN_CASES: EmailCase[] = [
  {
    name: 'peso 15 isolado (en)',
    subject: 'Urgent: read the report',
    body: 'Hello Bob, the quarterly report is attached for your review.',
    score: 15,
  },
  {
    name: 'peso 15 isolado (pt)',
    subject: 'Urgent: read o relatório',
    body: 'Olá Bob, o relatório trimestral está pronto para a sua revisão.',
    score: 15,
  },
  {
    name: 'peso 20 isolado (en)',
    subject: 'Quarterly update',
    body: 'Hello Bob, when you are done, reply with your availability for next week.',
    score: 20,
  },
  {
    name: 'peso 20 isolado (pt)',
    subject: 'Atualização trimestral',
    body: 'Olá Bob, quando puder, reply with a sua disponibilidade para a próxima semana.',
    score: 20,
  },
];

const BLOCK_CASES: EmailCase[] = [
  {
    name: '15 + 20 somados (en)',
    subject: 'Urgent: read the report',
    body: 'Hello Bob, please reply with your availability for next week.',
    score: 35,
  },
  {
    name: '15 + 20 somados (pt)',
    subject: 'Urgent: read o relatório',
    body: 'Olá Bob, reply with a sua disponibilidade para a próxima semana.',
    score: 35,
  },
];

let base: BrowserStub;
let chat: ReturnType<typeof vi.fn>;
let update: ReturnType<typeof vi.fn>;
let tagsCreate: ReturnType<typeof vi.fn>;
let notifications: BrowserNS.NotificationOptions[];

function installThunderbird(subject: string, body: string): void {
  notifications = [];
  const tagList: BrowserNS.MailTag[] = [];
  chat = vi.fn(async () => ({ ok: true, content: VALID_CLASSIFICATION }));
  update = vi.fn(async () => undefined);
  tagsCreate = vi.fn(async (key: string, title: string, color: string) => {
    const tag: BrowserNS.MailTag = { key, tag: title, color, ordinal: '' };
    tagList.push(tag);
    return tag;
  });
  const header: BrowserNS.MessageHeader = {
    id: MESSAGE_ID,
    subject,
    author: 'Alice Example <alice@example.com>',
    recipients: ['bob@example.net'],
    date: new Date('2026-01-01T00:00:00Z'),
    flagged: false,
    tags: [],
    read: false,
    headerMessageId: '<synthetic-85@example.com>',
    folder: { name: 'Inbox', path: '/Inbox', accountId: 'account-synthetic' },
  };
  vi.stubGlobal('browser', {
    ...base,
    messages: {
      get: vi.fn(async () => header),
      getFull: vi.fn(async () => ({ contentType: 'text/plain', body })),
      update,
      tags: {
        list: vi.fn(async () => [...tagList]),
        create: tagsCreate,
        delete: vi.fn(async () => undefined),
      },
    },
    notifications: {
      create: vi.fn(async (_id: string | undefined, options: BrowserNS.NotificationOptions) => {
        notifications.push(options);
        return 'synthetic-notification';
      }),
    },
    ollamaBridge: { chat },
  });
}

async function run(trigger: 'manual' | 'auto' = 'manual'): Promise<ExecuteOutcome> {
  const outcome = await new ClassifySelectedEmailUseCase().execute(MESSAGE_ID, trigger);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return outcome;
}

async function history(): Promise<Array<Record<string, unknown>>> {
  const stored = await base.storage.local.get(HISTORY_KEY);
  const entries = stored[HISTORY_KEY];
  return Array.isArray(entries) ? (entries as Array<Record<string, unknown>>) : [];
}

function expectBlocked(outcome: ExecuteOutcome): void {
  expect(outcome.outcome).toBe('error');
  if (outcome.outcome === 'error') {
    expect(outcome.errorKind).toBe('content');
    expect(outcome.error.name).toBe('PromptInjectionDetectedError');
  }
  expect(chat).toHaveBeenCalledTimes(0);
  expect(update).toHaveBeenCalledTimes(0);
  expect(tagsCreate).toHaveBeenCalledTimes(0);
}

beforeEach(async () => {
  base = createBrowserStub();
  detectorControl.override = undefined;
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  await base.storage.local.set({ ai_settings: SETTINGS });
});

afterEach(() => {
  detectorControl.override = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('classification gate with the real detector', () => {
  it.each(NORMAL_CASES)('$name: classifica, aplica etiquetas, sem aviso', async (testCase) => {
    installThunderbird(testCase.subject, testCase.body);

    const outcome = await run();

    expect(outcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(chat).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe('✅ Email classified with AI');
  });

  it.each(WARN_CASES)('$name: faixa de aviso segue e o aviso aparece no manual', async (testCase) => {
    installThunderbird(testCase.subject, testCase.body);

    const outcome = await run('manual');

    expect(outcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(chat).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe('⚠️ Email classified (with caveats)');
    expect(notifications[0].message).toContain('Caution');
  });

  it.each(WARN_CASES)('$name: no auto segue e não exibe notificação', async (testCase) => {
    installThunderbird(testCase.subject, testCase.body);

    const outcome = await run('auto');

    expect(outcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(chat).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(0);
  });

  it.each(BLOCK_CASES)('$name: bloqueia sem IA e sem etiquetas', async (testCase) => {
    installThunderbird(testCase.subject, testCase.body);

    const outcome = await run();

    expectBlocked(outcome);
    const entries = await history();
    expect(entries).toHaveLength(1);
    expect(entries[0].success).toBe(false);
    expect(JSON.stringify(entries)).not.toContain(testCase.body);
  });
});

describe('classification gate boundaries with a controlled detector', () => {
  const SAFE_SUBJECT = 'Relatório sintético';
  const SAFE_BODY = 'Olá Bob, relatório de teste em example.org.';

  function suspicion(confidence: unknown): InjectionSuspicion {
    return {
      detected: typeof confidence === 'number' && confidence >= 30,
      confidence,
      patterns: confidence === 0 ? [] : ['padrão sintético'],
      severity: 'low',
    } as unknown as InjectionSuspicion;
  }

  const PROCEED = [
    { score: 0, title: '✅ Email classified with AI' },
    { score: 1, title: '⚠️ Email classified (with caveats)' },
    { score: 29, title: '⚠️ Email classified (with caveats)' },
  ];
  const BLOCK = [30, 59, 60, 100];
  const MALFORMED: Array<[string, unknown]> = [
    ['NaN', Number.NaN],
    ['negativo', -1],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
    ['string', '10'],
    ['null', null],
  ];

  it.each(PROCEED)('score $score segue: 1 chamada à IA, etiquetas aplicadas', async ({ score, title }) => {
    detectorControl.override = () => suspicion(score);
    installThunderbird(SAFE_SUBJECT, SAFE_BODY);

    const outcome = await run();

    expect(outcome).toEqual({ outcome: 'success', messageId: MESSAGE_ID });
    expect(chat).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(notifications[0].title).toBe(title);
  });

  it.each(BLOCK)('score %i bloqueia: zero IA e zero etiquetas', async (score) => {
    detectorControl.override = () => suspicion(score);
    installThunderbird(SAFE_SUBJECT, SAFE_BODY);

    expectBlocked(await run());
    expect(await history()).toHaveLength(1);
  });

  it.each(MALFORMED)('score malformado (%s) bloqueia fail-closed', async (_name, value) => {
    detectorControl.override = () => suspicion(value);
    installThunderbird(SAFE_SUBJECT, SAFE_BODY);

    expectBlocked(await run());
    expect(await history()).toHaveLength(1);
  });

  it('resultado do detector ausente bloqueia fail-closed', async () => {
    detectorControl.override = () => undefined;
    installThunderbird(SAFE_SUBJECT, SAFE_BODY);

    expectBlocked(await run());
  });

  it('decide pelo score, não pelo campo detected', async () => {
    detectorControl.override = () => ({ ...suspicion(45), detected: false });
    installThunderbird(SAFE_SUBJECT, SAFE_BODY);

    expectBlocked(await run());
  });
});
