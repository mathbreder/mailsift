import { Result } from '../shared/result.js';
import { logger } from '../shared/logger.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import { threatIntelSettingsRepo } from '../infrastructure/settings/threat-intel-settings.js';
import { securityVerdictHistoryRepo } from '../infrastructure/ollama/security-verdict-history.js';
import { extractLinkDomains } from '../domain/security-signal-detector.js';
import { VirusTotalClient } from '../infrastructure/threat-intel/virustotal-client.js';
import { UrlscanClient } from '../infrastructure/threat-intel/urlscan-client.js';
import {
  MAX_THREAT_INTEL_TARGETS,
  summarizeFindings,
  ThreatIntelFinding,
} from '../domain/threat-intel.js';
import {
  authorizeExternalChannel,
  type ExternalChannelRequest,
} from './external-channel-boundary.js';

const log = logger.scoped('threat-intel');

/** A deduplicated domain or URL queued for lookup. */
interface ThreatIntelTarget {
  value: string;
  type: 'domain' | 'url';
}

/** Optional host permissions this feature needs — must match the manifest. */
const THREAT_INTEL_ORIGINS = ['https://www.virustotal.com/*', 'https://urlscan.io/*'];

/**
 * Use case: on-demand external threat-intel lookup for one email's
 * domains/URLs (VirusTotal and/or urlscan.io), attached to that email's
 * existing security verdict history entry.
 *
 * Never triggered automatically — only by the "Verificar domínios
 * externamente" context menu item, once per invocation. Never throws;
 * every failure path logs and shows a friendly error notification,
 * matching `AnalyzeEmailSecurityUseCase`'s conventions.
 */
export class CheckThreatIntelUseCase {
  private readonly emailReader: ThunderbirdEmailReader;
  private readonly notificationService: ThunderbirdNotificationService;
  private readonly urlscanClient: UrlscanClient;

  constructor() {
    this.emailReader = new ThunderbirdEmailReader();
    this.notificationService = new ThunderbirdNotificationService();
    this.urlscanClient = new UrlscanClient();
  }

  async execute(messageId: number | undefined, request: ExternalChannelRequest): Promise<void> {
    try {
      const authorization = authorizeExternalChannel('threat_intel', request);
      if (!authorization.success) {
        await this.notificationService.showError(authorization.error);
        return;
      }

      const settings = await threatIntelSettingsRepo.get();
      if (!settings.enabled) {
        await this.notificationService.showError(
          new Error(
            'Inteligência externa está desabilitada. Habilite-a na aba Configurações da extensão.'
          )
        );
        return;
      }

      const hasPermission = await browser.permissions.contains({ origins: THREAT_INTEL_ORIGINS });
      if (!hasPermission) {
        await this.notificationService.showError(
          new Error(
            'Permissão de host para VirusTotal/urlscan.io não está concedida. Desligue e ligue novamente o toggle nas Configurações.'
          )
        );
        return;
      }

      const emailResult = await this.emailReader.getSelectedEmail(messageId);
      if (!emailResult.success) {
        await this.notificationService.showError(emailResult.error);
        return;
      }
      const email = emailResult.value;

      const historyEntries = await securityVerdictHistoryRepo.getAll();
      const entry = historyEntries.find((e) => e.messageId === email.id);
      if (!entry) {
        await this.notificationService.showError(
          new Error(
            'Nenhuma análise de segurança encontrada para este e-mail. Rode "Analisar segurança" primeiro.'
          )
        );
        return;
      }

      const targets = this.collectTargets(email.links);

      const findings: ThreatIntelFinding[] = [];
      for (const target of targets) {
        const urlscanResult =
          target.type === 'domain'
            ? await this.urlscanClient.lookupDomain(target.value)
            : await this.urlscanClient.lookupUrl(target.value);
        findings.push(this.toFinding(urlscanResult, 'urlscan', target));

        if (settings.virusTotalApiKey) {
          const vtClient = new VirusTotalClient(settings.virusTotalApiKey);
          const vtResult =
            target.type === 'domain'
              ? await vtClient.lookupDomain(target.value)
              : await vtClient.lookupUrl(target.value);
          findings.push(this.toFinding(vtResult, 'virustotal', target));
        }
      }

      await securityVerdictHistoryRepo.update(entry.id, {
        threatIntel: {
          checkedAt: new Date().toISOString(),
          findings,
        },
      });

      const summary = summarizeFindings(findings);
      await this.notificationService.showThreatIntelResult(summary);

      log.info(`Threat intel check completed for email #${email.id}: ${summary}`);
    } catch (error) {
      const err =
        error instanceof Error ? error : new Error('Unexpected error during threat intel check.');
      log.error('Unexpected error in threat intel use case:', error);
      await this.notificationService.showError(err);
    }
  }

  /**
   * Deduplicates domains (via the same extractor the security detector
   * uses) and full URLs from an email's links, capped at
   * `MAX_THREAT_INTEL_TARGETS` combined entries so a single run never
   * exceeds the providers' rate limits or bloats the final notification.
   */
  private collectTargets(links: readonly { text: string; href: string }[]): ThreatIntelTarget[] {
    const targets: ThreatIntelTarget[] = [];
    const seen = new Set<string>();

    for (const domain of extractLinkDomains(links)) {
      if (!seen.has(domain)) {
        seen.add(domain);
        targets.push({ value: domain, type: 'domain' });
      }
    }

    for (const link of links) {
      try {
        new URL(link.href);
      } catch {
        continue; // not a parseable absolute URL — skip, same tolerance as extractLinkDomains
      }
      if (!seen.has(link.href)) {
        seen.add(link.href);
        targets.push({ value: link.href, type: 'url' });
      }
    }

    return targets.slice(0, MAX_THREAT_INTEL_TARGETS);
  }

  /** Converts a failed lookup into a `found: false` finding instead of aborting the run. */
  private toFinding(
    result: Result<ThreatIntelFinding>,
    provider: 'virustotal' | 'urlscan',
    target: ThreatIntelTarget
  ): ThreatIntelFinding {
    if (result.success) return result.value;
    return {
      provider,
      target: target.value,
      targetType: target.type,
      found: false,
      summary: `Erro: ${result.error.message}`,
    };
  }
}
