/**
 * Domain model for the optional external threat-intelligence lookup
 * (VirusTotal / urlscan.io) — pure, no I/O. Only report-existing-scan
 * queries are modeled here; there is no submission/new-scan concept
 * anywhere in this sub-project.
 */

export type ThreatIntelProvider = 'virustotal' | 'urlscan';

/** Result of checking one domain or URL against one provider. */
export interface ThreatIntelFinding {
  provider: ThreatIntelProvider;
  target: string;
  targetType: 'domain' | 'url';
  /** Whether the provider had an existing report for this target. */
  found: boolean;
  maliciousCount?: number;
  suspiciousCount?: number;
  /** Link to the full report on the provider's own site, if found. */
  reportUrl?: string;
  /** One-line human-readable summary, e.g. "2/94 engines flagged malicious". */
  summary: string;
}

/** All findings from a single "Verificar domínios externamente" run. */
export interface ThreatIntelResult {
  checkedAt: string;
  findings: readonly ThreatIntelFinding[];
}

/** Maximum number of unique domains/URLs checked per run. */
export const MAX_THREAT_INTEL_TARGETS = 10;

/**
 * Builds a single aggregated summary line for the confirmation
 * notification shown after a run completes.
 */
export function summarizeFindings(findings: readonly ThreatIntelFinding[]): string {
  if (findings.length === 0) {
    return 'Nenhum domínio ou URL encontrado para verificar neste e-mail.';
  }

  const flagged = findings.filter(
    (f) => f.found && ((f.maliciousCount ?? 0) > 0 || (f.suspiciousCount ?? 0) > 0)
  );

  if (flagged.length === 0) {
    return `${findings.length} alvo(s) verificado(s) — nenhum sinal malicioso encontrado.`;
  }

  const details = flagged.map((f) => `${f.target} (${f.summary})`).join('; ');
  return `${flagged.length}/${findings.length} alvo(s) com sinais de risco: ${details}`;
}
