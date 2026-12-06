import { detectPromptInjection, type InjectionSuspicion } from '../domain/prompt-injection-detector.js';
import { injectionGate } from '../domain/injection-gate.js';
import { detectSecuritySignals, type SecuritySignalInput } from '../domain/security-signal-detector.js';
import type { AnalysisCoverage } from '../domain/analysis-coverage.js';
import type { DetectedSignal } from '../domain/security-verdict.js';
import type { SenderProfile } from '../domain/sender-profile.js';
import { lookupPublicSuffix } from '../infrastructure/domain/psl-source.js';
import { runPassiveStep } from './passive-analysis-gate.js';

/**
 * Detector signature, injectable so the gate can be exercised at exact scores.
 */
export type InjectionDetector = (
  subject: string,
  body: string,
  attachmentNames: readonly string[]
) => InjectionSuspicion;

/**
 * Local data needed for passive analysis. Everything here must already be
 * read from the message; the pipeline performs no I/O of its own.
 */
export interface PassiveAnalysisInput {
  signalInput: SecuritySignalInput;
  senderProfile?: SenderProfile;
  detectInjection?: InjectionDetector;
}

/**
 * `injection-detected` is the gate's `block` decision (score of 30 or more,
 * or a malformed score): no signals were collected. `analyzed` may carry
 * `injectionWarning` when the score was in the low band (1 to 29).
 */
export type PassiveAnalysisResult =
  | { status: 'injection-detected'; injection: InjectionSuspicion }
  | {
      status: 'analyzed';
      signals: DetectedSignal[];
      riskScore: number;
      coverage: AnalysisCoverage;
      injectionWarning?: InjectionSuspicion;
    };

/**
 * Deterministic security analysis: prompt-injection screening followed by
 * signal detection. Each step runs through `runPassiveStep`, so the policy
 * gate is checked before any extraction. The injection gate runs before any
 * signal collection and blocks as in `CLAUDE.md`. Does not call the AI
 * client, threat-intel clients, or the network.
 */
export function runPassiveAnalysis(input: PassiveAnalysisInput): PassiveAnalysisResult {
  const { subject, body, attachmentNames } = input.signalInput;
  const detect = input.detectInjection ?? detectPromptInjection;

  const injection = runPassiveStep('detect-prompt-injection', () =>
    detect(subject, body, attachmentNames)
  );
  const decision = injectionGate(injection?.confidence);
  if (decision === 'block') {
    return { status: 'injection-detected', injection };
  }

  const { signals, riskScore, coverage } = runPassiveStep('detect-security-signals', () =>
    detectSecuritySignals(input.signalInput, input.senderProfile, lookupPublicSuffix)
  );
  return decision === 'warn'
    ? { status: 'analyzed', signals, riskScore, coverage, injectionWarning: injection }
    : { status: 'analyzed', signals, riskScore, coverage };
}
