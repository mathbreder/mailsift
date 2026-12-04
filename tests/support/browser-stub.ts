/**
 * Minimal in-memory stand-in for the Thunderbird WebExtension `browser`
 * global. Only the surface used by code under test is implemented; extend it
 * when a test needs more.
 */

type StorageKey = string | string[] | null | undefined;

export interface BrowserStub {
  runtime: {
    id: string;
    getURL(path: string): string;
  };
  storage: {
    local: {
      get(keys?: StorageKey): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
  };
}

export function createBrowserStub(): BrowserStub {
  const store = new Map<string, unknown>();

  return {
    runtime: {
      id: 'mailsift-test@example.com',
      getURL: (path) => `moz-extension://mailsift-test/${path}`,
    },
    storage: {
      local: {
        async get(keys) {
          const wanted =
            keys === undefined || keys === null
              ? [...store.keys()]
              : Array.isArray(keys)
                ? keys
                : [keys];
          const result: Record<string, unknown> = {};
          for (const key of wanted) {
            if (store.has(key)) {
              result[key] = store.get(key);
            }
          }
          return result;
        },
        async set(items) {
          for (const [key, value] of Object.entries(items)) {
            store.set(key, value);
          }
        },
        async remove(keys) {
          for (const key of Array.isArray(keys) ? keys : [keys]) {
            store.delete(key);
          }
        },
      },
    },
  };
}

export function installBrowserStub(): BrowserStub {
  const stub = createBrowserStub();
  Object.defineProperty(globalThis, 'browser', {
    value: stub,
    configurable: true,
    writable: true,
  });
  return stub;
}

export function removeBrowserStub(): void {
  Reflect.deleteProperty(globalThis, 'browser');
}
