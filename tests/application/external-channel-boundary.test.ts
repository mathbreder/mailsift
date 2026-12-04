import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../support/deny-network';
import {
  authorizeExternalChannel,
  describeExternalChannels,
  EXTERNAL_CHANNELS,
  ExternalChannelNotAuthorizedError,
} from '../../src/application/external-channel-boundary';

denyNetwork();

describe('describeExternalChannels', () => {
  it('describes ai and threat_intel as user-initiated channels', () => {
    const descriptors = describeExternalChannels();

    expect(descriptors.map((d) => d.channel)).toEqual(['ai', 'threat_intel']);
    for (const descriptor of descriptors) {
      expect(descriptor.userInitiationRequired).toBe(true);
      expect(descriptor.description.length).toBeGreaterThan(0);
    }
  });

  it('returns copies so callers cannot mutate the policy', () => {
    const first = describeExternalChannels();
    (first[0] as { userInitiationRequired: boolean }).userInitiationRequired = false;

    expect(describeExternalChannels()[0]?.userInitiationRequired).toBe(true);
  });
});

describe('authorizeExternalChannel', () => {
  it.each([...EXTERNAL_CHANNELS])('authorizes %s when the user initiated it', (channel) => {
    const result = authorizeExternalChannel(channel, { userInitiated: true });

    expect(result).toEqual({ success: true, value: channel });
  });

  it.each([...EXTERNAL_CHANNELS])('denies %s without an explicit user-initiated flag', (channel) => {
    for (const request of [{ userInitiated: false }, { userInitiated: 'true' }, {}, undefined]) {
      const result = authorizeExternalChannel(channel, request as unknown as { userInitiated: boolean });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(ExternalChannelNotAuthorizedError);
      }
    }
  });

  it.each([['unknown channel', 'passive'], ['empty name', ''], ['inherited key', 'constructor']])(
    'denies a %s even when user-initiated',
    (_label, channel) => {
      const result = authorizeExternalChannel(channel, { userInitiated: true });

      expect(result.success).toBe(false);
    }
  );
});
