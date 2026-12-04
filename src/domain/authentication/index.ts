export {
  MAX_TRUSTED_AUTHSERV_IDS,
  assessAuthentication,
  type AuthenticationAssessment,
  type AuthenticationAssessmentInput,
  type AuthenticationUnknownReason,
  type MechanismAssessment,
  type TrustAssessment,
} from './authentication-assessment.js';
export {
  checkAlignment,
  domainOfMailbox,
  resolveAlignmentDomain,
  type AlignmentDomain,
  type AlignmentResult,
} from './alignment.js';
export {
  normalizeAuthOutcome,
  type AuthMechanism,
  type AuthOutcome,
} from './authentication-outcome.js';
