/**
 * Address-level trust actions for the message context menu (MS-14b, issue #36):
 * mark one sender address as trusted or blocked, clear its mark, and undo the
 * last such action.
 *
 * Only the address and its mark are touched. Domain marks are never changed.
 * Every fallible step returns a Result and never throws. Addresses are
 * normalized with `normalizeTrustAddress`, and they are never logged.
 *
 * Undo keeps one level: it restores the mark state the last action replaced,
 * and only while that action is at most `ADDRESS_TRUST_UNDO_WINDOW_MS` old.
 */

import { fail, ok, type Result } from '../shared/result.js';
import { logger } from '../shared/logger.js';
import {
  normalizeTrustAddress,
  type TrustFlagIndex,
} from '../domain/sender-profile.js';
import { senderProfileRepo } from '../infrastructure/memory/sender-profile-repository.js';
import {
  addressTrustUndoStore,
  type AddressTrustMarkState,
  type LastAddressTrustAction,
} from '../infrastructure/memory/address-trust-undo-store.js';

const log = logger.scoped('trust');

/** Actions that change the mark on one address. */
export type AddressTrustAction = 'trust' | 'block' | 'clear';

/** How long after an action the undo stays available. */
export const ADDRESS_TRUST_UNDO_WINDOW_MS = 5 * 60 * 1000;

export type AddressTrustErrorCode = 'invalid_address' | 'unknown_action' | 'undo_none' | 'undo_expired';

/** A failure with a stable `code` for callers and a user-facing message. */
export class AddressTrustActionError extends Error {
  readonly code: AddressTrustErrorCode;

  constructor(code: AddressTrustErrorCode, message: string) {
    super(message);
    this.name = 'AddressTrustActionError';
    this.code = code;
  }
}

/** Successful outcome of an address-trust action or undo. */
export type AddressTrustOutcome =
  | { kind: 'applied'; action: AddressTrustAction; address: string }
  | { kind: 'undone'; address: string; restored: AddressTrustMarkState | null };

/** The normalized address and the mark state it should hold (null means no mark). */
export interface AddressTrustTarget {
  address: string;
  target: AddressTrustMarkState | null;
}

const TRUSTED_STATE: AddressTrustMarkState = { userMarkedTrusted: true, userMarkedBlocked: false };
const BLOCKED_STATE: AddressTrustMarkState = { userMarkedTrusted: false, userMarkedBlocked: true };

/**
 * Pure: maps an action and a raw sender value (for example "Name <a@b.c>")
 * to the normalized address and its target mark state. Malformed or missing
 * addresses and unknown actions return a failure and never throw.
 */
export function applyAddressTrustAction(
  action: AddressTrustAction,
  rawAddress: unknown
): Result<AddressTrustTarget, AddressTrustActionError> {
  if (action !== 'trust' && action !== 'block' && action !== 'clear') {
    return fail(new AddressTrustActionError('unknown_action', 'Ação de marca de endereço desconhecida.'));
  }

  const address = normalizeTrustAddress(rawAddress);
  if (!address) {
    return fail(
      new AddressTrustActionError(
        'invalid_address',
        'Não foi possível identificar um endereço de e-mail válido no remetente.'
      )
    );
  }

  const target = action === 'trust' ? TRUSTED_STATE : action === 'block' ? BLOCKED_STATE : null;
  return ok({ address, target });
}

/**
 * Pure: whether an undo record is still inside the undo window at `now`.
 * An unparseable timestamp or a timestamp in the future counts as expired.
 */
export function isWithinUndoWindow(timestamp: string, now: Date): boolean {
  const at = Date.parse(timestamp);
  if (Number.isNaN(at)) return false;
  const elapsed = now.getTime() - at;
  return elapsed >= 0 && elapsed <= ADDRESS_TRUST_UNDO_WINDOW_MS;
}

/**
 * Pure: a stored mark state with no marks set is the same as no mark, so it
 * maps to null. This keeps undo from writing an empty entry.
 */
export function normalizeMarkTarget(state: AddressTrustMarkState | null): AddressTrustMarkState | null {
  if (!state) return null;
  return state.userMarkedTrusted || state.userMarkedBlocked ? state : null;
}

/**
 * Pure: decides what undo should restore. Fails with `undo_none` when there
 * is no record, and with `undo_expired` when the record is outside the window.
 */
export function planAddressTrustUndo(
  last: LastAddressTrustAction | undefined,
  now: Date
): Result<AddressTrustTarget, AddressTrustActionError> {
  if (!last) {
    return fail(new AddressTrustActionError('undo_none', 'Não há marca de endereço para desfazer.'));
  }
  if (!isWithinUndoWindow(last.timestamp, now)) {
    return fail(
      new AddressTrustActionError(
        'undo_expired',
        'Não é possível desfazer: a última marca de endereço tem mais de 5 minutos.'
      )
    );
  }
  const address = normalizeTrustAddress(last.address);
  if (!address) {
    return fail(new AddressTrustActionError('undo_none', 'Não há marca de endereço para desfazer.'));
  }
  return ok({ address, target: normalizeMarkTarget(last.previous) });
}

/** Reads the mark currently stored for a normalized address, or null when it has none. */
function currentMarkOf(byAddress: TrustFlagIndex, address: string): AddressTrustMarkState | null {
  if (!Object.hasOwn(byAddress, address)) return null;
  const entry = byAddress[address];
  if (!entry || typeof entry !== 'object') return null;
  return {
    userMarkedTrusted: entry.userMarkedTrusted === true,
    userMarkedBlocked: entry.userMarkedBlocked === true,
  };
}

/** Writes a target state to the repository. A null target removes the address's marks. */
async function writeMark(address: string, target: AddressTrustMarkState | null): Promise<void> {
  if (target === null) {
    await senderProfileRepo.clearAddressTrust(address);
  } else if (target.userMarkedBlocked) {
    await senderProfileRepo.markAddressBlocked(address);
  } else {
    await senderProfileRepo.markAddressTrusted(address);
  }
}

/**
 * Applies a trust, block, or clear action to one sender address. Records the
 * mark state it replaces before writing, so the next undo can restore it.
 * Malformed input fails without changing storage or the undo record.
 */
export async function runAddressTrustAction(
  action: AddressTrustAction,
  rawAddress: unknown,
  now: Date = new Date()
): Promise<Result<AddressTrustOutcome, AddressTrustActionError>> {
  const planned = applyAddressTrustAction(action, rawAddress);
  if (!planned.success) {
    log.warn(`Address trust action "${action}" rejected: invalid input.`);
    return planned;
  }

  const { address, target } = planned.value;
  const { byAddress } = await senderProfileRepo.getTrustIndexes();
  await addressTrustUndoStore.write({
    address,
    previous: currentMarkOf(byAddress, address),
    timestamp: now.toISOString(),
  });
  await writeMark(address, target);

  log.info(`Address trust action "${action}" applied.`);
  return ok({ kind: 'applied', action, address });
}

/**
 * Undoes the last address-trust action by restoring the mark state it
 * replaced, then clears the undo record, so only one level is available.
 * An expired record is cleared and reported as `undo_expired`, and the
 * current mark is left unchanged.
 */
export async function runAddressTrustUndo(
  now: Date = new Date()
): Promise<Result<AddressTrustOutcome, AddressTrustActionError>> {
  const last = await addressTrustUndoStore.read();
  const planned = planAddressTrustUndo(last, now);

  if (!planned.success) {
    if (planned.error.code === 'undo_expired') {
      await addressTrustUndoStore.clear();
    }
    log.info(`Address trust undo not applied: ${planned.error.code}.`);
    return planned;
  }

  const { address, target } = planned.value;
  await writeMark(address, target);
  await addressTrustUndoStore.clear();

  log.info('Address trust undo applied.');
  return ok({ kind: 'undone', address, restored: target });
}
