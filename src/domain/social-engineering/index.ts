export {
  MAX_SOCIAL_ENGINEERING_TEXT_CHARS,
  SOCIAL_ENGINEERING_HIGH_SCORE,
  SOCIAL_ENGINEERING_MEDIUM_SCORE,
  detectSocialEngineering,
  type SocialEngineeringCorrelation,
  type SocialEngineeringInput,
  type SocialEngineeringLevel,
  type SocialEngineeringResult,
  type SocialEngineeringSignal,
  type SocialEngineeringStatus,
  type SocialEngineeringSuppressedMatch,
  type SocialEngineeringSuppressionReason,
} from './detector.js';
export { normalizeForMatching } from './normalize.js';
export {
  SOCIAL_ENGINEERING_GROUPS,
  SOCIAL_ENGINEERING_PATTERNS,
  type SocialEngineeringGroup,
  type SocialEngineeringLanguage,
  type SocialEngineeringPattern,
} from './patterns.js';
