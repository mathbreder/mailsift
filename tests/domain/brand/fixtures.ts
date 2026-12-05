import { compileBrandReference, type BrandReference, type ProtectedBrandInput } from '../../../src/domain/brand/index';
import { lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

export const SYNTHETIC_BRANDS: readonly ProtectedBrandInput[] = [
  { id: 'brand', keyword: 'brand', realDomains: ['brand.example.test'] },
  { id: 'portal', keyword: 'portal', realDomains: ['portal.example.test'] },
];

export const MULTI_DOMAIN_BRANDS: readonly ProtectedBrandInput[] = [
  { id: 'brand', keyword: 'brand', realDomains: ['brand.example.test', 'brandx.example.test'] },
  { id: 'portal', keyword: 'portal', realDomains: ['portal.example.test', 'bücher.example.test'] },
];

export function buildReference(
  brands: readonly ProtectedBrandInput[] = SYNTHETIC_BRANDS,
  options?: { extraAuthorizedDomains?: readonly string[] }
): BrandReference {
  const result = compileBrandReference(brands, lookupPublicSuffix, options);
  if (!result.success) {
    throw new Error(`fixture reference failed to compile: ${result.errors.join('; ')}`);
  }
  return result.value;
}

export { lookupPublicSuffix };
