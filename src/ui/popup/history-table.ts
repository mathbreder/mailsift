/**
 * Pure model for the compact history table in the popup.
 *
 * Maps one email's grouped history (organizational + security entries) to a
 * single table row and filters rows by a free-text query. No DOM access and
 * no Thunderbird API, so the logic runs under Node in the test suite.
 *
 * Record fields are plain data: callers render them with textContent only.
 */

import type { HistoryEntry } from '../../infrastructure/ollama/ollama-history.js';
import type { SecurityHistoryEntry } from '../../infrastructure/ollama/security-verdict-history.js';
import { INJECTION_WARNING_NOTE } from '../../domain/deterministic-verdict.js';
import { resolveTrustScope, type TrustFlagIndex } from '../../domain/sender-profile.js';

/** Longest reason kept in a table row. The details pane shows the full text. */
export const MAX_REASON_LENGTH = 120;

/** Labels for an address-level trust mark shown in a table row. */
export const ADDRESS_TRUST_LABELS = {
  trusted: 'Endereço: confiável',
  blocked: 'Endereço: bloqueado',
} as const;

/** One email's history as the popup groups it. */
export interface HistoryTableGroup {
  key: string;
  messageId?: number;
  orgEntries: readonly HistoryEntry[];
  securityEntries: readonly SecurityHistoryEntry[];
  latestTimestamp?: string;
}

export function hasVerifiedStableIdentity(
  entry: Pick<SecurityHistoryEntry, 'headerMessageId' | 'accountId'>
): boolean {
  return (
    typeof entry.headerMessageId === 'string' &&
    entry.headerMessageId.trim().length > 0 &&
    typeof entry.accountId === 'string' &&
    entry.accountId.trim().length > 0
  );
}

/**
 * Groups organizational and security history entries for the popup table.
 * Security entries with a verified `(accountId, headerMessageId)` identity are
 * grouped by that cross-session key (so reindexed/restarted entries stay
 * linked); legacy security entries lacking verified identity are kept separate
 * without speculative organizational or numeric-ID merging.
 */
export function groupHistoryEntries(
  orgEntries: readonly HistoryEntry[],
  securityEntries: readonly SecurityHistoryEntry[]
): Array<HistoryTableGroup & { latestTimestamp: string }> {
  const groups = new Map<
    string,
    {
      key: string;
      messageId?: number;
      orgEntries: HistoryEntry[];
      securityEntries: SecurityHistoryEntry[];
      latestTimestamp: string;
    }
  >();

  function getOrCreate(
    key: string,
    messageId: number | undefined
  ): {
    key: string;
    messageId?: number;
    orgEntries: HistoryEntry[];
    securityEntries: SecurityHistoryEntry[];
    latestTimestamp: string;
  } {
    let group = groups.get(key);
    if (!group) {
      group = { key, messageId, orgEntries: [], securityEntries: [], latestTimestamp: '' };
      groups.set(key, group);
    }
    return group;
  }

  for (const entry of orgEntries) {
    const key = entry.messageId !== undefined ? `m:${entry.messageId}` : `e:${entry.id}`;
    getOrCreate(key, entry.messageId).orgEntries.push(entry);
  }
  for (const entry of securityEntries) {
    const key = hasVerifiedStableIdentity(entry)
      ? `s:${JSON.stringify([entry.accountId!.trim(), entry.headerMessageId!.trim()])}`
      : `legacy-sec:${entry.id}`;
    getOrCreate(key, entry.messageId).securityEntries.push(entry);
  }

  for (const group of groups.values()) {
    group.orgEntries.sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    group.securityEntries.sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const timestamps = [...group.orgEntries, ...group.securityEntries].map((e) => e.timestamp);
    group.latestTimestamp = timestamps.reduce((max, t) => (t > max ? t : max), '');
  }

  return Array.from(groups.values()).sort((a, b) =>
    b.latestTimestamp.localeCompare(a.latestTimestamp)
  );
}

/** One line of the history table. */
export interface HistoryTableRow {
  key: string;
  timestamp: string;
  subject: string;
  sender: string;
  classification: string;
  reason: string;
  /** Present only when the sender's address currently carries a trust or block mark. */
  addressTrustLabel?: string;
}

/** The most recent entry's header fields, across both history types. */
export interface HistoryHeader {
  timestamp: string;
  emailSubject: string;
  emailFrom: string;
}

interface Timestamped {
  timestamp?: unknown;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function listOf<T>(value: readonly T[] | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function truncateText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…';
}

/**
 * Returns the entry with the greatest ISO timestamp, or undefined when the
 * list is empty. Entries without a usable timestamp compare as empty strings.
 */
export function latestEntry<T extends Timestamped>(entries: readonly T[]): T | undefined {
  let latest: T | undefined;
  for (const entry of entries) {
    if (!entry) continue;
    if (latest === undefined || asText(entry.timestamp) > asText(latest.timestamp)) {
      latest = entry;
    }
  }
  return latest;
}

/**
 * Picks the most recent entry across both history types for header display
 * (time, subject, sender), since either type may have run more recently.
 */
export function pickHeadEntry(group: HistoryTableGroup): HistoryHeader {
  const head = latestEntry<HistoryEntry | SecurityHistoryEntry>([
    ...listOf(group.orgEntries),
    ...listOf(group.securityEntries),
  ]);
  return {
    timestamp: asText(head?.timestamp),
    emailSubject: asText(head?.emailSubject),
    emailFrom: asText(head?.emailFrom),
  };
}

function classificationOf(
  latestOrg: HistoryEntry | undefined,
  latestSecurity: SecurityHistoryEntry | undefined
): string {
  if (latestSecurity?.success && latestSecurity.classification) {
    return singleLine(asText(latestSecurity.classification));
  }
  if (latestOrg?.success) {
    const categories = listOf(latestOrg.categories)
      .map(asText)
      .filter((category) => category !== '');
    if (categories.length > 0) return categories.join(', ');
  }
  return '';
}

function reasonOf(
  latestOrg: HistoryEntry | undefined,
  latestSecurity: SecurityHistoryEntry | undefined
): string {
  if (latestSecurity) {
    if (!latestSecurity.success) return asText(latestSecurity.error);
    const reasons = listOf(latestSecurity.reasons)
      .map(asText)
      .filter((reason) => reason !== '');
    if (reasons.includes(INJECTION_WARNING_NOTE)) return INJECTION_WARNING_NOTE;
    return reasons.length > 0 ? reasons[0] : asText(latestSecurity.summary);
  }
  if (latestOrg) {
    if (!latestOrg.success) return asText(latestOrg.error);
    return asText(latestOrg.summary);
  }
  return '';
}

/**
 * Address-level label for the head entry's sender, or undefined when that
 * address has no mark of its own. Uses `resolveTrustScope` with no domain
 * marks, so a domain mark never produces an address label.
 */
function addressTrustLabelOf(sender: string, byAddress: TrustFlagIndex | undefined): string | undefined {
  if (!byAddress) return undefined;
  const resolution = resolveTrustScope(sender, byAddress, {});
  if (resolution.scope !== 'address') return undefined;
  return resolution.blocked ? ADDRESS_TRUST_LABELS.blocked : ADDRESS_TRUST_LABELS.trusted;
}

/**
 * Maps one email's grouped history to a table row. Missing or non-string
 * fields become empty strings; the row never throws on a malformed group.
 * `addressTrust` is the address-level trust index from
 * `senderProfileRepo.getTrustIndexes()`; when the sender's address has a mark,
 * the row carries `addressTrustLabel`. Stored history records are not changed.
 */
export function toHistoryTableRow(group: HistoryTableGroup, addressTrust?: TrustFlagIndex): HistoryTableRow {
  const latestOrg = latestEntry(listOf(group.orgEntries));
  const latestSecurity = latestEntry(listOf(group.securityEntries));
  const head = pickHeadEntry(group);

  const row: HistoryTableRow = {
    key: asText(group.key),
    timestamp: head.timestamp,
    subject: singleLine(head.emailSubject),
    sender: singleLine(head.emailFrom),
    classification: classificationOf(latestOrg, latestSecurity),
    reason: truncateText(singleLine(reasonOf(latestOrg, latestSecurity)), MAX_REASON_LENGTH),
  };

  const addressTrustLabel = addressTrustLabelOf(head.emailFrom, addressTrust);
  if (addressTrustLabel !== undefined) {
    row.addressTrustLabel = addressTrustLabel;
  }
  return row;
}

/**
 * Keeps the rows whose subject, sender or classification contains the query
 * as a case-insensitive substring. The query is literal text (no regex). An
 * empty or whitespace-only query returns every row. Rows that are missing
 * fields are compared as empty strings and never throw.
 */
export function filterHistoryRows<T extends Partial<HistoryTableRow>>(
  rows: readonly T[],
  query: string
): T[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...rows];
  return rows.filter((row) => rowMatches(row, needle));
}

function rowMatches(row: Partial<HistoryTableRow> | null | undefined, needle: string): boolean {
  if (!row) return false;
  return [row.subject, row.sender, row.classification].some((field) =>
    asText(field).toLowerCase().includes(needle)
  );
}
