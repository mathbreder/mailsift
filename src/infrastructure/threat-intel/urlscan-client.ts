/**
 * urlscan.io API client — read-only, search-existing-scan lookups.
 *
 * SECURITY: Never calls `POST /api/v1/scan/` (the submission/new-scan
 * endpoint) — simply not implemented here. No authentication is used
 * (v1 public search, subject to urlscan's public rate limit).
 */

import { Result, ok, fail } from '../../shared/result.js';
import { logger } from '../../shared/logger.js';
import type { ThreatIntelFinding } from '../../domain/threat-intel.js';

const log = logger.scoped('threat-intel');

const URLSCAN_BASE_URL = 'https://urlscan.io/api/v1';
const TIMEOUT_MS = 10_000;

interface UrlscanSearchResult {
  results?: Array<{
    task?: { uuid?: string };
    verdicts?: { overall?: { malicious?: boolean } };
  }>;
}

export class UrlscanClient {
  async lookupDomain(domain: string): Promise<Result<ThreatIntelFinding>> {
    return this.search(`domain:"${domain}"`, domain, 'domain');
  }

  async lookupUrl(url: string): Promise<Result<ThreatIntelFinding>> {
    return this.search(`page.url:"${url}"`, url, 'url');
  }

  private async search(
    query: string,
    target: string,
    targetType: 'domain' | 'url'
  ): Promise<Result<ThreatIntelFinding>> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const response = await fetch(`${URLSCAN_BASE_URL}/search/?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        return fail(new Error(`urlscan.io respondeu HTTP ${response.status} para "${target}".`));
      }

      const data = (await response.json()) as UrlscanSearchResult;
      const results = data.results ?? [];

      if (results.length === 0) {
        return ok({
          provider: 'urlscan',
          target,
          targetType,
          found: false,
          summary: 'Sem varreduras prévias no urlscan.io.',
        });
      }

      const maliciousCount = results.filter((r) => r.verdicts?.overall?.malicious).length;
      const firstUuid = results[0]?.task?.uuid;

      return ok({
        provider: 'urlscan',
        target,
        targetType,
        found: true,
        maliciousCount,
        reportUrl: firstUuid ? `https://urlscan.io/result/${firstUuid}/` : undefined,
        summary: `${results.length} varredura(s) encontrada(s), ${maliciousCount} marcada(s) maliciosa(s)`,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      log.error(`urlscan.io lookup failed for "${target}":`, error);
      return fail(new Error(`Falha ao consultar urlscan.io para "${target}": ${message}`));
    }
  }
}
