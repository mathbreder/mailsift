import { fail, ok, type Result } from '../shared/result.js';

/**
 * Channels that leave the passive, offline analysis path:
 * - `ai`: an LLM call (local Ollama or a configured OpenAI-compatible provider)
 * - `threat_intel`: a manual lookup against VirusTotal or urlscan.io
 *
 * Both are opt-in and must be initiated by an explicit user action. Passive
 * analysis never reaches either channel.
 */
export const EXTERNAL_CHANNELS = ['ai', 'threat_intel'] as const;

export type ExternalChannel = (typeof EXTERNAL_CHANNELS)[number];

export interface ExternalChannelDescriptor {
  readonly channel: ExternalChannel;
  readonly description: string;
  readonly userInitiationRequired: true;
}

export interface ExternalChannelRequest {
  readonly userInitiated: boolean;
}

/**
 * Returned when a channel is requested without `userInitiated === true`, or
 * when the channel name is not a known external channel.
 */
export class ExternalChannelNotAuthorizedError extends Error {
  readonly channel: string;

  constructor(channel: string) {
    super(
      `External channel "${channel}" can only be used after an explicit user action.`
    );
    this.name = 'ExternalChannelNotAuthorizedError';
    this.channel = channel;
  }
}

const DESCRIPTORS: readonly ExternalChannelDescriptor[] = [
  {
    channel: 'ai',
    description:
      'Sends email content to the configured AI provider for a classification or verdict summary.',
    userInitiationRequired: true,
  },
  {
    channel: 'threat_intel',
    description:
      'Sends the sender-linked domains and URLs to VirusTotal and/or urlscan.io for a manual lookup.',
    userInitiationRequired: true,
  },
];

/**
 * Lists the external channels and states that each one requires explicit
 * user initiation. Returns a fresh array so callers cannot mutate the policy.
 */
export function describeExternalChannels(): ExternalChannelDescriptor[] {
  return DESCRIPTORS.map((descriptor) => ({ ...descriptor }));
}

/**
 * Authorizes use of an external channel for one invocation.
 *
 * The request must carry `userInitiated: true` exactly; any other value,
 * a missing request, or an unknown channel name yields a failed Result.
 */
export function authorizeExternalChannel(
  channel: string,
  request: ExternalChannelRequest
): Result<ExternalChannel, ExternalChannelNotAuthorizedError> {
  const known = (EXTERNAL_CHANNELS as readonly string[]).includes(channel);
  if (!known || request?.userInitiated !== true) {
    return fail(new ExternalChannelNotAuthorizedError(channel));
  }
  return ok(channel as ExternalChannel);
}
