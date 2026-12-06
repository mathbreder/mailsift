export {
  assessBrandImpersonation,
  type BrandImpersonationAssessment,
  type BrandImpersonationStatus,
  type BrandNotEvaluatedReason,
  type BrandSignal,
  type BrandSignalCode,
  type BrandSignalConfidence,
  type BrandSignalPosition,
} from './assess-brand-impersonation.js';
export {
  BRAND_REFERENCE_LIMITS,
  compileBrandReference,
  type BrandReference,
  type CompileBrandReferenceOptions,
  type CompileBrandReferenceResult,
  type CompiledBrand,
  type ProtectedBrandInput,
  type RegistrableRule,
} from './brand-reference.js';
export { boundedEditDistance } from './edit-distance.js';
export {
  foldAccents,
  foldConfusables,
  foldDigitLookalikes,
  foldRnToM,
  hasConfusableCharacter,
  isMixedLatinAndCyrillicOrGreek,
} from './skeleton.js';
