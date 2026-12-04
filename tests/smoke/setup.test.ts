import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installBrowserStub, removeBrowserStub } from '../support/browser-stub';
import { syntheticEmail, syntheticSenderAddresses } from '../fixtures/synthetic-email';

describe('test harness', () => {
  beforeEach(() => {
    installBrowserStub();
  });

  afterEach(() => {
    removeBrowserStub();
  });

  it('exposes the browser global stub', () => {
    expect(browser.runtime.id).toBe('mailsift-test@example.com');
    expect(browser.runtime.getURL('popup.html')).toBe('moz-extension://mailsift-test/popup.html');
  });

  it('round-trips values through storage.local', async () => {
    await browser.storage.local.set({ history: [syntheticEmail.id] });

    await expect(browser.storage.local.get('history')).resolves.toEqual({
      history: [syntheticEmail.id],
    });

    await browser.storage.local.remove('history');
    await expect(browser.storage.local.get('history')).resolves.toEqual({});
  });

  it('keeps synthetic fixtures on reserved example domains only', () => {
    for (const address of syntheticSenderAddresses) {
      expect(address).toMatch(/@example\.(com|net)$/);
    }
    expect(syntheticEmail.from).toContain('@example.com>');
  });
});
