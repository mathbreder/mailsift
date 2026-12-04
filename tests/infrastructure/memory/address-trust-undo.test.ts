import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { senderProfileRepo } from '../../../src/infrastructure/memory/sender-profile-repository';
import { addressTrustUndoStore } from '../../../src/infrastructure/memory/address-trust-undo-store';
import { createBrowserStub, type BrowserStub } from '../../support/browser-stub';

const globalScope = globalThis as unknown as { browser?: BrowserStub };

describe('senderProfileRepo.clearAddressTrust', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = createBrowserStub();
    globalScope.browser = stub;
  });

  afterEach(() => {
    delete globalScope.browser;
  });

  it('removes a trusted mark and leaves other addresses alone', async () => {
    await senderProfileRepo.markAddressTrusted('a@x.test');
    await senderProfileRepo.markAddressBlocked('b@x.test');

    await senderProfileRepo.clearAddressTrust('a@x.test');

    const { byAddress } = await senderProfileRepo.getTrustIndexes();
    expect(Object.keys(byAddress)).toEqual(['b@x.test']);
  });

  it('removes a blocked mark and deletes the entry from storage', async () => {
    await senderProfileRepo.markAddressBlocked('Ana <ANA@x.test>');

    await senderProfileRepo.clearAddressTrust('ana@x.test');

    const stored = await stub.storage.local.get('sender_address_trust');
    expect(stored['sender_address_trust']).toEqual({});
  });

  it('does not touch the domain profile or domain marks', async () => {
    await senderProfileRepo.markTrusted('x.test');
    await senderProfileRepo.markAddressTrusted('a@x.test');

    await senderProfileRepo.clearAddressTrust('a@x.test');

    const { byDomain } = await senderProfileRepo.getTrustIndexes();
    expect(byDomain['x.test']).toMatchObject({ userMarkedTrusted: true });
  });

  it('is a no-op for an address with no mark, and never throws for malformed input', async () => {
    await expect(senderProfileRepo.clearAddressTrust('nobody@x.test')).resolves.toBeUndefined();
    await expect(senderProfileRepo.clearAddressTrust('')).resolves.toBeUndefined();
    await expect(senderProfileRepo.clearAddressTrust('not-an-address')).resolves.toBeUndefined();
    expect(await stub.storage.local.get('sender_address_trust')).toEqual({});
  });

  it('keeps the 500-entry address eviction in place', async () => {
    for (let i = 0; i < 501; i += 1) {
      await senderProfileRepo.markAddressTrusted(`user${i}@x.test`);
    }

    const { byAddress } = await senderProfileRepo.getTrustIndexes();
    expect(Object.keys(byAddress)).toHaveLength(500);
  });
});

describe('addressTrustUndoStore', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = createBrowserStub();
    globalScope.browser = stub;
  });

  afterEach(() => {
    delete globalScope.browser;
  });

  it('reads nothing when no action is stored', async () => {
    expect(await addressTrustUndoStore.read()).toBeUndefined();
  });

  it('round-trips a record and clears it', async () => {
    const record = {
      address: 'ana@x.test',
      previous: { userMarkedTrusted: true, userMarkedBlocked: false },
      timestamp: '2026-03-01T10:00:00.000Z',
    };

    await addressTrustUndoStore.write(record);
    expect(await addressTrustUndoStore.read()).toEqual(record);
    expect(await stub.storage.local.get('sender_address_trust_last')).toEqual({ sender_address_trust_last: record });

    await addressTrustUndoStore.clear();
    expect(await addressTrustUndoStore.read()).toBeUndefined();
  });

  it('ignores a malformed stored value instead of returning it', async () => {
    await stub.storage.local.set({ sender_address_trust_last: { address: 42, timestamp: 'x' } });

    expect(await addressTrustUndoStore.read()).toBeUndefined();
  });
});
