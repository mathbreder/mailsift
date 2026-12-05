/**
 * VirusTotal API v3 client — read-only, report-existing-scan lookups.
 *
 * SECURITY: Never calls `POST /api/v3/urls` (the submission/new-scan
 * endpoint) — simply not implemented here. A 404 means "no existing
 * report" and is treated as a normal (non-error) result, not a failure.
 */

import { Result, ok, fail } from '../../shared/result.js';
import { logger } from '../../shared/logger.js';
import type { ThreatIntelFinding } from '../../domain/threat-intel.js';

const log = logger.scoped('threat-intel');

const VT_BASE_URL = 'https://www.virustotal.com/api/v3';
const TIMEOUT_MS = 10_000;

interface VirusTotalReportResponse {
  data?: {
    attributes?: {
      last_analysis_stats?: Record<string, number>;
    };
  };
}

export class VirusTotalClient {
  constructor(private readonly apiKey: string) {}

  async lookupDomain(domain: string): Promise<Result<ThreatIntelFinding>> {
    return this.lookup(
      `/domains/${encodeURIComponent(domain)}`,
      domain,
      'domain',
      `https://www.virustotal.com/gui/domain/${encodeURIComponent(domain)}`
    );
  }

  async lookupUrl(url: string): Promise<Result<ThreatIntelFinding>> {
    const urlId = this.toUrlId(url);
    return this.lookup(`/urls/${urlId}`, url, 'url', `https://www.virustotal.com/gui/url/${urlId}`);
  }

  /** VirusTotal's URL identifier: base64url of the URL string, no padding. */
  private toUrlId(url: string): string {
    const bytes = new TextEncoder().encode(url);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  private async lookup(
    path: string,
    target: string,
    targetType: 'domain' | 'url',
    reportUrl: string
  ): Promise<Result<ThreatIntelFinding>> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const response = await fetch(`${VT_BASE_URL}${path}`, {
        headers: { 'x-apikey': this.apiKey },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (response.status === 404) {
        return ok({
          provider: 'virustotal',
          target,
          targetType,
          found: false,
          summary: 'Sem relatório prévio no VirusTotal.',
        });
      }

      if (!response.ok) {
        return fail(new Error(`VirusTotal respondeu HTTP ${response.status} para "${target}".`));
      }

      const data = (await response.json()) as VirusTotalReportResponse;
      const stats = data.data?.attributes?.last_analysis_stats ?? {};
      const malicious = stats.malicious ?? 0;
      const suspicious = stats.suspicious ?? 0;
      const total = Object.values(stats).reduce((sum, n) => sum + (n ?? 0), 0);

      return ok({
        provider: 'virustotal',
        target,
        targetType,
        found: true,
        maliciousCount: malicious,
        suspiciousCount: suspicious,
        reportUrl,
        summary: `${malicious}/${total} engines flagged malicious`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      log.error(`VirusTotal lookup failed for "${target}":`, error);
      return fail(new Error(`Falha ao consultar VirusTotal para "${target}": ${message}`));
    }
  }
}
