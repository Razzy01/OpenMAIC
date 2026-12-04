import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND } from '@/lib/brand/brand-config';

describe('DEFAULT_BRAND (single-brand build)', () => {
  it('uses the Studyzi identity for full chrome', () => {
    expect(DEFAULT_BRAND.productName).toBe('Studyzi');
    expect(DEFAULT_BRAND.shortName).toBe('Studyzi');
    expect(DEFAULT_BRAND.markSrc).toBe('/studyzi-mark.svg');
    expect(DEFAULT_BRAND.themeColor).toBe('#022b42');
  });

  it('marks its horizontal logo as already containing the wordmark', () => {
    expect(DEFAULT_BRAND.logoHasWordmark).toBe(true);
    expect(DEFAULT_BRAND.logoSrc).toBe('/studyzi-logo.svg');
  });
});
