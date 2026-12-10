import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../../support/deny-network';
import { extractImageReferences } from '../../../src/infrastructure/html/inert-html';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';
import {
  MANY_REMOTE_IMAGES_THRESHOLD,
  REMOTE_IMAGE_SIGNAL_MAX_SCORE,
  TRACKING_ONLY_MAX_SCORE,
  detectRemoteImageSignals,
  type RemoteImageAssessment,
  type StaticImageReference,
} from '../../../src/domain/images/remote-image-signals';
import {
  ESCALATION_SCORE_FLOOR,
  constrainClassification,
  type DetectedSignal,
} from '../../../src/domain/security-signal-detector';
import type { AnalysisCoverage } from '../../../src/domain/analysis-coverage';

denyNetwork();

const SENDER = 'example.com';

const COMPLETE_COVERAGE: AnalysisCoverage = {
  level: 'complete',
  authentication: 'verified',
  links: { total: 0, analyzed: 0 },
  attachments: { total: 0, inspected: 0 },
  content: { text: 'analyzed', html: 'analyzed', mime: 'analyzed' },
};

function assess(html: string, senderDomain = SENDER): RemoteImageAssessment {
  const { references } = extractImageReferences(html);
  return detectRemoteImageSignals(references, senderDomain, lookupPublicSuffix);
}

function idsOf(assessment: RemoteImageAssessment): string[] {
  return assessment.signals.map((signal) => signal.id);
}

function staticRefs(urls: readonly string[]): StaticImageReference[] {
  return urls.map((url) => ({ kind: 'img', scheme: 'http', url }));
}

function asDetected(assessment: RemoteImageAssessment): DetectedSignal[] {
  return assessment.signals.map((signal) => ({
    code: signal.id,
    label: signal.id,
    severity: signal.severity,
    scoreImpact: signal.scoreImpact,
    explanation: '',
  }));
}

describe('detectRemoteImageSignals: positive cases', () => {
  it('flags a remote image whose domain differs from the sender domain', () => {
    const result = assess('<img src="https://example.net/logo.png">');

    expect(result.signals).toEqual([
      { id: 'remote_image.third_party_domain', severity: 'low', scoreImpact: 3, count: 1 },
    ]);
    expect(result.remoteCount).toBe(1);
    expect(result.scoreImpact).toBe(3);
  });

  it('flags a declared 1x1 pixel with tracking name and third-party host', () => {
    const result = assess(
      '<img src="https://example.net/pixel.gif" width="1" height="1">'
    );

    expect(idsOf(result)).toEqual([
      'remote_image.third_party_domain',
      'remote_image.tracking_indicator',
      'remote_image.declared_1x1',
    ]);
    expect(result.signals.find((s) => s.id === 'remote_image.declared_1x1')).toEqual({
      id: 'remote_image.declared_1x1',
      severity: 'medium',
      scoreImpact: 6,
      count: 1,
    });
  });

  it('flags a tracking file name on the sender domain', () => {
    expect(idsOf(assess('<img src="https://example.com/open.gif">'))).toEqual([
      'remote_image.tracking_indicator',
    ]);
    expect(idsOf(assess('<img src="https://example.com/assets/email-beacon.png">'))).toEqual([
      'remote_image.tracking_indicator',
    ]);
    expect(idsOf(assess('<img src="https://example.com/1x1.gif">'))).toEqual([
      'remote_image.tracking_indicator',
    ]);
  });

  it('flags a tracking query parameter name', () => {
    expect(idsOf(assess('<img src="https://example.com/img.png?track=abc">'))).toEqual([
      'remote_image.tracking_indicator',
    ]);
  });

  it('flags a single declared dimension equal to 1 as a tracking indicator only', () => {
    const result = assess('<img src="https://example.com/rule.png" width="1" height="300">');

    expect(idsOf(result)).toEqual(['remote_image.tracking_indicator']);
  });

  it('flags many distinct remote images above the threshold', () => {
    const urls = Array.from(
      { length: MANY_REMOTE_IMAGES_THRESHOLD + 1 },
      (_, i) => `https://example.com/photo-${i}.jpg`
    );
    const html = urls.map((url) => `<img src="${url}">`).join('');
    const result = assess(html);

    expect(result.signals).toEqual([
      {
        id: 'remote_image.many_remote_images',
        severity: 'low',
        scoreImpact: 4,
        count: MANY_REMOTE_IMAGES_THRESHOLD + 1,
      },
    ]);
  });
});

describe('detectRemoteImageSignals: negative cases', () => {
  it('does not flag a logo hosted on the sender registrable domain', () => {
    expect(assess('<img src="https://mail.example.com/logo.png">').signals).toEqual([]);
  });

  it('does not flag a common image on the sender domain', () => {
    expect(
      assess('<img src="https://example.com/banner-1200x300.jpg" width="600" height="150">').signals
    ).toEqual([]);
  });

  it('keeps a legitimate newsletter with one third-party banner to the low signal only', () => {
    const html = [
      ...Array.from({ length: 12 }, (_, i) =>
        `<img src="https://example.com/news/section-${i}.png" width="600" height="80">`
      ),
      '<img src="https://example.net/hero-banner.jpg" width="1200" height="300">',
    ].join('');
    const result = assess(html);

    expect(idsOf(result)).toEqual(['remote_image.third_party_domain']);
    expect(result.signals[0].count).toBe(1);
  });

  it('ignores cid and data references, even with tracking-like attributes', () => {
    const html = [
      '<img src="cid:pixel@example.net" width="1" height="1">',
      '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=" width="1" height="1">',
    ].join('');

    expect(assess(html).signals).toEqual([]);
    expect(assess(html).remoteCount).toBe(0);
  });

  it('counts a repeated remote URL once', () => {
    const html = '<img src="https://example.net/a.png">'.repeat(5);
    const result = assess(html);

    expect(result.signals).toEqual([
      { id: 'remote_image.third_party_domain', severity: 'low', scoreImpact: 3, count: 1 },
    ]);
    expect(result.remoteCount).toBe(1);
  });

  it('does not flag the threshold itself (exactly MANY_REMOTE_IMAGES_THRESHOLD images)', () => {
    const urls = Array.from(
      { length: MANY_REMOTE_IMAGES_THRESHOLD },
      (_, i) => `https://example.com/photo-${i}.jpg`
    );
    const result = detectRemoteImageSignals(staticRefs(urls), SENDER, lookupPublicSuffix);

    expect(result.signals).toEqual([]);
  });
});

describe('detectRemoteImageSignals: malformed input', () => {
  it('treats empty and non-numeric dimensions as undeclared', () => {
    const result = assess(
      '<img src="https://example.com/x.png" width="" height="">' +
        '<img src="https://example.com/y.png" width="50%" height="1">'
    );

    expect(idsOf(result)).not.toContain('remote_image.declared_1x1');
    expect(result.signals).toEqual([
      { id: 'remote_image.tracking_indicator', severity: 'medium', scoreImpact: 6, count: 1 },
    ]);
  });

  it('accepts a px suffix and a decimal fraction on a declared 1x1', () => {
    expect(
      idsOf(assess('<img src="https://example.com/x.png" width="1px" height="1.0">'))
    ).toContain('remote_image.declared_1x1');
  });

  it('does not throw and does not flag an unparseable http URL', () => {
    const result = assess('<img src="http://[bad">');

    expect(result.signals).toEqual([]);
  });

  it('skips the third-party check when the sender domain is malformed', () => {
    const result = assess('<img src="https://example.net/logo.png">', '');

    expect(result.signals).toEqual([]);
  });
});

describe('tracking characteristics never escalate on their own', () => {
  it('keeps the tracking-only maximum below the escalation floor', () => {
    expect(TRACKING_ONLY_MAX_SCORE).toBeLessThan(ESCALATION_SCORE_FLOOR);
    expect(REMOTE_IMAGE_SIGNAL_MAX_SCORE).toBeLessThan(ESCALATION_SCORE_FLOOR);
  });

  it('does not let tracking-only signals produce suspicious', () => {
    const tracking = assess(
      '<img src="https://example.com/pixel.gif" width="1" height="1">' +
        '<img src="https://example.com/open.gif">'
    );
    const trackingOnly = tracking.signals.filter((s) => s.id !== 'remote_image.third_party_domain');

    expect(trackingOnly.length).toBeGreaterThan(0);
    const verdict = constrainClassification(
      'suspicious',
      tracking.scoreImpact,
      trackingOnly.map((signal) => ({
        code: signal.id,
        label: signal.id,
        severity: signal.severity,
        scoreImpact: signal.scoreImpact,
        explanation: '',
      }))
    );
    expect(verdict.classification).not.toBe('suspicious');
    expect(verdict.classification).not.toBe('possible_phishing');
  });

  it('does not let all four characteristics together produce suspicious', () => {
    const urls = Array.from(
      { length: MANY_REMOTE_IMAGES_THRESHOLD + 1 },
      (_, i) => `https://example.net/pixel-${i}.gif`
    );
    const html = urls.map((url) => `<img src="${url}" width="1" height="1">`).join('');
    const result = assess(html);

    expect(idsOf(result)).toEqual([
      'remote_image.third_party_domain',
      'remote_image.tracking_indicator',
      'remote_image.declared_1x1',
      'remote_image.many_remote_images',
    ]);
    expect(result.scoreImpact).toBe(REMOTE_IMAGE_SIGNAL_MAX_SCORE);
    const verdict = constrainClassification('suspicious', result.scoreImpact, asDetected(result), COMPLETE_COVERAGE);
    expect(verdict.classification).toBe('probably_safe');
  });
});

describe('detectRemoteImageSignals: privacy', () => {
  it('returns only ids, severities, scores and counts', () => {
    const result = assess(
      '<img src="https://tracker.example.net/pixel.gif?uid=secret-token" width="1" height="1">'
    );
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain('tracker.example.net');
    expect(serialized).not.toContain('secret-token');
    expect(serialized).not.toContain('pixel.gif');
    for (const signal of result.signals) {
      expect(Object.keys(signal).sort()).toEqual(['count', 'id', 'scoreImpact', 'severity']);
    }
  });
});
