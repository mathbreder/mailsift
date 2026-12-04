import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ADDRESS_TRUST_UNDO_WINDOW_MS,
  applyAddressTrustAction,
  isWithinUndoWindow,
  normalizeMarkTarget,
  runAddressTrustAction,
  runAddressTrustUndo,
} from '../../src/application/address-trust-actions';
import { senderProfileRepo } from '../../src/infrastructure/memory/sender-profile-repository';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub';

const globalScope = globalThis as unknown as { browser?: BrowserStub };

const ADDRESS = 'ana@bank.example.com';
const T0 = new Date('2026-03-01T10:00:00.000Z');

function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

async function markOf(address: string) {
  const { byAddress } = await senderProfileRepo.getTrustIndexes();
  return byAddress[address];
}

describe('applyAddressTrustAction (pure)', () => {
  it('maps trust to a trusted mark on the normalized address', () => {
    const result = applyAddressTrustAction('trust', 'Ana <Ana@Bank.example.com>');

    expect(result).toEqual({
      success: true,
      value: {
        address: ADDRESS,
        target: { userMarkedTrusted: true, userMarkedBlocked: false },
      },
    });
  });

  it('maps block to a blocked mark on the normalized address', () => {
    const result = applyAddressTrustAction('block', ADDRESS);

    expect(result).toEqual({
      success: true,
      value: {
        address: ADDRESS,
        target: { userMarkedTrusted: false, userMarkedBlocked: true },
      },
    });
  });

  it('maps clear to a null target', () => {
    const result = applyAddressTrustAction('clear', ADDRESS);

    expect(result).toEqual({ success: true, value: { address: ADDRESS, target: null } });
  });

  it.each(['', '   ', 'not-an-address', '@bank.example.com', 'ana@', undefined, null, 42, '(unknown sender)'])(
    'rejects malformed address %j without throwing',
    (raw) => {
      let result: ReturnType<typeof applyAddressTrustAction> | undefined;
      expect(() => {
        result = applyAddressTrustAction('trust', raw);
      }).not.toThrow();

      expect(result?.success).toBe(false);
      if (result && !result.success) {
        expect(result.error.code).toBe('invalid_address');
      }
    }
  );

  it('rejects an unknown action without throwing', () => {
    const result = applyAddressTrustAction('delete' as never, ADDRESS);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('unknown_action');
    }
  });

  it('treats a stored state with no marks as no mark', () => {
    expect(normalizeMarkTarget({ userMarkedTrusted: false, userMarkedBlocked: false })).toBeNull();
    expect(normalizeMarkTarget(null)).toBeNull();
  });

  it('accepts an undo timestamp exactly at the window edge and rejects anything beyond it', () => {
    const now = at(0);
    const edge = new Date(now.getTime() - ADDRESS_TRUST_UNDO_WINDOW_MS).toISOString();
    const beyond = new Date(now.getTime() - ADDRESS_TRUST_UNDO_WINDOW_MS - 1).toISOString();

    expect(isWithinUndoWindow(edge, now)).toBe(true);
    expect(isWithinUndoWindow(beyond, now)).toBe(false);
    expect(isWithinUndoWindow('not-a-date', now)).toBe(false);
    expect(isWithinUndoWindow(new Date(now.getTime() + 1000).toISOString(), now)).toBe(false);
  });
});

describe('runAddressTrustAction and runAddressTrustUndo', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = createBrowserStub();
    globalScope.browser = stub;
  });

  afterEach(() => {
    delete globalScope.browser;
  });

  it('marks one address as trusted without touching domain marks', async () => {
    const result = await runAddressTrustAction('trust', ADDRESS, T0);

    expect(result).toEqual({ success: true, value: { kind: 'applied', action: 'trust', address: ADDRESS } });
    expect(await markOf(ADDRESS)).toMatchObject({ userMarkedTrusted: true, userMarkedBlocked: false });
    const { byDomain } = await senderProfileRepo.getTrustIndexes();
    expect(byDomain).toEqual({});
  });

  it('blocking an address replaces its trusted mark', async () => {
    await runAddressTrustAction('trust', ADDRESS, T0);
    await runAddressTrustAction('block', ADDRESS, at(1));

    expect(await markOf(ADDRESS)).toMatchObject({ userMarkedTrusted: false, userMarkedBlocked: true });
  });

  it('clear removes both marks and the entry', async () => {
    await runAddressTrustAction('block', ADDRESS, T0);
    const result = await runAddressTrustAction('clear', ADDRESS, at(1));

    expect(result.success).toBe(true);
    expect(await markOf(ADDRESS)).toBeUndefined();
  });

  it('rejects a malformed sender without changing marks or the undo record', async () => {
    await runAddressTrustAction('trust', ADDRESS, T0);
    const before = await stub.storage.local.get(['sender_address_trust', 'sender_address_trust_last']);

    const result = await runAddressTrustAction('block', '(unknown sender)', at(1));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('invalid_address');
    }
    expect(await stub.storage.local.get(['sender_address_trust', 'sender_address_trust_last'])).toEqual(before);
  });

  it('undo within the window restores the state the last action replaced', async () => {
    await runAddressTrustAction('trust', ADDRESS, T0);
    await runAddressTrustAction('block', ADDRESS, at(1));

    const result = await runAddressTrustUndo(at(4));

    expect(result).toEqual({
      success: true,
      value: {
        kind: 'undone',
        address: ADDRESS,
        restored: { userMarkedTrusted: true, userMarkedBlocked: false },
      },
    });
    expect(await markOf(ADDRESS)).toMatchObject({ userMarkedTrusted: true, userMarkedBlocked: false });
  });

  it('undo restores "no mark" when the address had no mark before the action', async () => {
    await runAddressTrustAction('block', ADDRESS, T0);

    const result = await runAddressTrustUndo(at(1));

    expect(result.success).toBe(true);
    if (result.success && result.value.kind === 'undone') {
      expect(result.value.restored).toBeNull();
    }
    expect(await markOf(ADDRESS)).toBeUndefined();
  });

  it('undo after clear brings back the mark that clear removed', async () => {
    await runAddressTrustAction('trust', ADDRESS, T0);
    await runAddressTrustAction('clear', ADDRESS, at(1));

    await runAddressTrustUndo(at(2));

    expect(await markOf(ADDRESS)).toMatchObject({ userMarkedTrusted: true });
  });

  it('undo after the window reports expired, leaves the current mark, and clears the record', async () => {
    await runAddressTrustAction('trust', ADDRESS, T0);
    await runAddressTrustAction('block', ADDRESS, at(1));

    const result = await runAddressTrustUndo(at(1 + 6));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('undo_expired');
    }
    expect(await markOf(ADDRESS)).toMatchObject({ userMarkedBlocked: true });
    expect(await stub.storage.local.get('sender_address_trust_last')).toEqual({});
  });

  it('undo with no recorded action reports none', async () => {
    const result = await runAddressTrustUndo(at(0));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('undo_none');
    }
  });

  it('keeps undo to one level: a second undo reports none', async () => {
    await runAddressTrustAction('trust', ADDRESS, T0);
    await runAddressTrustAction('block', ADDRESS, at(1));
    await runAddressTrustUndo(at(2));

    const second = await runAddressTrustUndo(at(3));

    expect(second.success).toBe(false);
    if (!second.success) {
      expect(second.error.code).toBe('undo_none');
    }
  });
});
