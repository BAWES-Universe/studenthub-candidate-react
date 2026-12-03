import { describe, expect, it } from 'vitest';
import { resumesGuidedRegistration } from '../src/providers/logged-in/account.service';

describe('resumesGuidedRegistration', () => {
  it('keeps a new student on the phone step', () => {
    expect(resumesGuidedRegistration('phone-number')).toBe(true);
    expect(resumesGuidedRegistration('name')).toBe(true);
  });

  it('lets a returning student stay on Home when the next step is the objective', () => {
    expect(resumesGuidedRegistration('objective')).toBe(false);
    expect(resumesGuidedRegistration(undefined)).toBe(false);
  });
});
