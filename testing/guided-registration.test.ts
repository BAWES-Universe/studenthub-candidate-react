import { describe, expect, it } from 'vitest';
import { completionRoute, getNextRouteToCompleteProfile, resumesGuidedRegistration } from '../src/providers/logged-in/account.service';
import { afterSavedProfileStep, mayCreateAccount, profileStepMode, type ProfileStepRouter } from '../src/providers/logged-in/profile-step';
import { Candidate } from '../src/models/candidate';

describe('resumesGuidedRegistration', () => {
  it('does not pull a verified student back into a registration step', () => {
    expect(resumesGuidedRegistration('phone-number')).toBe(false);
    expect(resumesGuidedRegistration('name')).toBe(false);
    expect(resumesGuidedRegistration('educations')).toBe(false);
    expect(resumesGuidedRegistration('objective')).toBe(false);
    expect(resumesGuidedRegistration(undefined)).toBe(false);
  });
});

describe('completionRoute', () => {
  it('opens one missing step from Home and keeps Civil ID on its editor', () => {
    expect(completionRoute('educations')).toBe('/educations?from=home');
    expect(completionRoute('objective')).toBe('/objective?from=home');
    expect(completionRoute('name')).toBe('/name?from=home');
    expect(completionRoute('civil-id')).toBe('/civil-id?from=home');
  });

  it('opens Profile when no matching step is known', () => {
    expect(completionRoute(undefined)).toBe('/profile');
    expect(completionRoute('profile')).toBe('/profile');
  });
});

describe('getNextRouteToCompleteProfile', () => {
  const ready = {
    candidate_email: 'student@example.test',
    candidate_name: 'Ada Lovelace',
    candidate_name_ar: 'آدا لوفليس',
    candidate_phone: '+96560000000',
    candidate_birth_date: '2004-04-14',
    candidate_gender: 2,
    nationality: { country_id: 1 },
    area: { area_uuid: 'area-1' },
    candidateEducations: [{ education_uuid: 'edu' }],
    candidateSkills: [{ skill: 'Communication' }],
    candidate_driving_license: 2,
    candidate_personal_photo: 'photo.png',
    candidate_intro: 'A short bio',
    candidate_objective: 'Weekend work',
    candidate_civil_id: '304121400000',
    candidate_civil_expiry_date: '2031-06-30',
    candidate_civil_photo_front: 'front.png',
    candidate_civil_photo_back: 'back.png',
    candidate_preferred_time: null,
  } as unknown as Candidate;

  it('treats preferred contact time as optional', () => {
    expect(getNextRouteToCompleteProfile(ready)).toBeUndefined();
  });

  it('still requires education, skills and objective', () => {
    expect(getNextRouteToCompleteProfile({ ...ready, candidateEducations: [] })).toBe('educations');
    expect(getNextRouteToCompleteProfile({ ...ready, candidateSkills: [] })).toBe('skills');
    expect(getNextRouteToCompleteProfile({ ...ready, candidate_objective: '' })).toBe('objective');
  });

  it('does not require experience or a video', () => {
    expect(getNextRouteToCompleteProfile({
      ...ready,
      candidateExperiences: [],
      candidate_video: null,
    })).toBeUndefined();
  });
});

describe('profile step mode', () => {
  const query = (search: string) => new URLSearchParams(search);

  it('keeps registration, resume and edit apart', () => {
    expect(profileStepMode(query(''))).toBe('registration');
    expect(profileStepMode(query('from=home'))).toBe('resume');
    expect(profileStepMode(query('fromProfile=1'))).toBe('edit');
    expect(profileStepMode(query('from=profile'))).toBe('edit');
  });

  it('blocks createAccount for an authenticated student', () => {
    expect(mayCreateAccount(false, 'registration')).toBe(true);
    expect(mayCreateAccount(true, 'registration')).toBe(false);
    expect(mayCreateAccount(true, 'resume')).toBe(false);
    expect(mayCreateAccount(true, 'edit')).toBe(false);
    expect(mayCreateAccount(false, 'edit')).toBe(false);
  });

  it('returns to the page that opened the step', () => {
    const registration = fakeRouter(false);
    afterSavedProfileStep(registration.router, query(''), '/skills');
    expect(registration.calls).toEqual(['push /skills']);

    const resume = fakeRouter(true, '/home');
    afterSavedProfileStep(resume.router, query('from=home'), '/skills');
    expect(resume.calls).toEqual(['back']);

    const edit = fakeRouter(false);
    afterSavedProfileStep(edit.router, query('fromProfile=1'), '/skills');
    expect(edit.calls).toEqual(['replace /profile']);
  });
});

function fakeRouter(canBack: boolean, previous: string | null = null) {
  const calls: string[] = [];
  const router: ProfileStepRouter = {
    canGoBack: () => canBack,
    previousPath: () => previous,
    goBack: () => calls.push('back'),
    push: (pathname, _direction, action) => {
      calls.push(action === 'replace' ? `replace ${pathname}` : `push ${pathname}`);
    },
  };
  return { router, calls };
}
