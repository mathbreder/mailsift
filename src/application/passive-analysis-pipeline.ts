import { detectPromptInjection, type InjectionSuspicion } from '../domain/prompt-injection-detector.js';
import { detectSecuritySignals, type SecuritySignalInput } from '../domain/security-signal-detector.js';
import type { AnalysisCoverage } from '../domain/analysis-coverage.js';
import type { DetectedSignal } from '../domain/security-verdict.js';
import type { SenderProfile } from '../domain/sender-profile.js';
import { lookupPublicSuffix } from '../infrastructure/domain/psl-source.js';
import { runPassiveStep } from './passive-analysis-gate.js';

/**
 * Local data needed for passive analysis. Everything here must already be
 * read from the message; the pipeline performs no I/O of its own.
 */
export interface PassiveAnalysisInput {
  signalInput: SecuritySignalInput;
  senderProfile?: SenderProfile;
}

/**
 * Deterministic readings for one message. `injection.detected` does not stop
 * the analysis (MS-17): the signals are still produced, and the caller skips
 * the AI complement instead.
 */
export interface PassiveAnalysisResult {
  signals: DetectedSignal[];
  riskScore: number;
  coverage: AnalysisCoverage;
  injection: InjectionSuspicion;
}

/**
 * Deterministic security analysis: prompt-injection screening followed by
 * signal detection. Each step runs through `runPassiveStep`, so the policy
 * gate is checked before any extraction. Does not call the AI client,
 * threat-intel clients, or the network.
 */
export function runPassiveAnalysis(input: PassiveAnalysisInput): PassiveAnalysisResult {
  const { subject, body, attachmentNames } = input.signalInput;

  const injection = runPassiveStep('detect-prompt-injection', () =>
    detectPromptInjection(subject, body, attachmentNames)
  );

  const { signals, riskScore, coverage } = runPassiveStep('detect-security-signals', () =>
    detectSecuritySignals(input.signalInput, input.senderProfile, lookupPublicSuffix)
  );
  return { signals, riskScore, coverage, injection };
}
