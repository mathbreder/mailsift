import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { senderProfileRepo } from '../../../src/infrastructure/memory/sender-profile-repository';
import { resolveTrustScope } from '../../../src/domain/sender-profile';
import { createBrowserStub, type BrowserStub } from '../../support/browser-stub';

const globalScope = globalThis as unknown as { browser?: BrowserStub };

const OBSERVATION = {
  domain: 'bank.example.com',
  riskScore: 3,
  linkDomains: ['bank.example.com'],
  attachmentTypes: ['.pdf'],
};

describe('senderProfileRepo', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = createBrowserStub();
    globalScope.browser = stub;
  });

  afterEach(() => {
    delete globalScope.browser;
  });

  it('records the same message id twice without changing the stored counters', async () => {
    const observation = { ...OBSERVATION, messageId: '<dup@bank.example.com>' };
    await senderProfileRepo.upsert(observation);
    const second = await senderProfileRepo.upsert(observation);

    expect(second?.messageCount).toBe(1);
    expect((await senderProfileRepo.get(OBSERVATION.domain))?.messageCount).toBe(1);
  });

  it('does not create or update a stored baseline from a suspicious message', async () => {
    const result = await senderProfileRepo.upsert({
      ...OBSERVATION,
      riskScore: 55,
      messageId: '<phish@bank.example.com>',
    });

    expect(result).toBeUndefined();
    expect(await senderProfileRepo.get(OBSERVATION.domain)).toBeUndefined();
  });

  it('keeps address trust marks separate from the domain profile', async () => {
    await senderProfileRepo.upsert({ ...OBSERVATION, messageId: '<m1@bank.example.com>' });
    await senderProfileRepo.markAddressTrusted('Ana <Ana@Bank.example.com>');

    const { byAddress, byDomain } = await senderProfileRepo.getTrustIndexes();
    expect(resolveTrustScope('ana@bank.example.com', byAddress, byDomain)).toMatchObject({
      scope: 'address',
      trusted: true,
    });
    expect(resolveTrustScope('other@bank.example.com', byAddress, byDomain).trusted).toBe(false);
    expect((await senderProfileRepo.get(OBSERVATION.domain))?.userMarkedTrusted).toBe(false);
  });

  it('domain trust marks do not leak into address trust', async () => {
    await senderProfileRepo.upsert({ ...OBSERVATION, messageId: '<m2@bank.example.com>' });
    await senderProfileRepo.markTrusted(OBSERVATION.domain);

    const { byAddress, byDomain } = await senderProfileRepo.getTrustIndexes();
    expect(resolveTrustScope('stranger@bank.example.com', byAddress, byDomain)).toMatchObject({
      scope: 'none',
      trusted: false,
      domainTrusted: true,
    });
  });

  it('ignores a malformed address without throwing', async () => {
    await expect(senderProfileRepo.markAddressTrusted('')).resolves.toBeUndefined();
    await expect(senderProfileRepo.markAddressBlocked('not-an-address')).resolves.toBeUndefined();
    const { byAddress } = await senderProfileRepo.getTrustIndexes();
    expect(byAddress).toEqual({});
  });
});
