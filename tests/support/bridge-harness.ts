import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';

export type FetchCall = { url: string; init: Record<string, any> };
export type FetchImpl = (url: string, init: Record<string, any>) => Promise<unknown>;

export interface BridgeHarness {
  sandbox: Record<string, any>;
  calls: FetchCall[];
  api: Record<string, (...args: any[]) => Promise<any>>;
  closeContext(): void;
}

const SOURCE = readFileSync(resolve(__dirname, '../../experiment/implementation.js'), 'utf-8');

export function textResponse(body: string, init: { status?: number; contentLength?: string } = {}) {
  const status = init.status ?? 200;
  const bytes = new TextEncoder().encode(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-length' ? init.contentLength ?? null : null) },
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) {
              return { done: true, value: undefined };
            }
            sent = true;
            return { done: false, value: bytes };
          },
          async cancel() {},
        };
      },
    },
  };
}

export function loadBridge(fetchImpl: FetchImpl): BridgeHarness {
  const calls: FetchCall[] = [];
  const closers: Array<{ close(): void }> = [];
  const sandbox: Record<string, any> = {
    Components: { utils: { importGlobalProperties() {} } },
    ChromeUtils: { importESModule: () => ({ setTimeout, clearTimeout }) },
    ExtensionCommon: { ExtensionAPI: class {} },
    fetch: (url: string, init: Record<string, any>) => {
      calls.push({ url, init });
      return fetchImpl(url, init);
    },
    AbortController,
    TextDecoder,
    JSON,
    Object,
    Number,
    Error,
    Set,
    Map,
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  const instance = new sandbox.ollamaBridge();
  const api = instance.getAPI({ callOnClose: (closer: { close(): void }) => closers.push(closer) }).ollamaBridge;
  return { sandbox, calls, api, closeContext: () => closers.forEach((c) => c.close()) };
}
