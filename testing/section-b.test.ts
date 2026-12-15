import { act, fireEvent, render } from '@testing-library/react';
import { AxiosError } from 'axios';
import React, { useEffect, useRef } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { completionRoute, describeNextProfileStep, getNextRouteToCompleteProfile } from '../src/providers/logged-in/account.service';
import { completeEmailVerification } from '../src/providers/logged-in/email-submission';
import { motherKuwaitiAnswer, motherKuwaitiQuestionApplies } from '../src/providers/logged-in/nationality-question';
import { afterSavedProfileStep, beginEditorAction, beginEditorVisit, emailVerificationDestination, leaveProfileStep, type ProfileStepRouter } from '../src/providers/logged-in/profile-step';
import { useAlertDialog } from '../src/hooks/use-alert-dialog';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import CivilIdPage from '../src/pages/(auth)/civil-id/page';
import NationalityPage from '../src/pages/(auth)/nationality/page';
import { Candidate } from '../src/models/candidate';

const uploadControl = vi.hoisted(() => ({
  holdNames: new Set<string>(),
  pending: [] as Array<{ name: string; release: () => void; reject: (error: unknown) => void }>,
}));

vi.mock('../src/providers/logged-in/aws.service', () => ({
  uploadFileToTempS3: (file: File) => ({
    on() {
      return this;
    },
    done: () => {
      const payload = { Key: file.name };
      if (!uploadControl.holdNames.has(file.name)) {
        return Promise.resolve(payload);
      }
      return new Promise((resolve, reject) => {
        uploadControl.pending.push({
          name: file.name,
          release: () => resolve(payload),
          reject,
        });
      });
    },
  }),
}));

const originalAdapter = axios.defaults.adapter;
const savedAlerts: string[] = [];
const seenAlertIds = new Set<string>();

function httpOk(config: unknown, data: unknown) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
}

function unavailable(config: unknown) {
  return new AxiosError(
    'unavailable',
    AxiosError.ERR_BAD_RESPONSE,
    config as never,
    {},
    { status: 503, statusText: 'Service Unavailable', data: {}, headers: {}, config } as never,
  );
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function signIn(token: string, user: Record<string, unknown>) {
  store.dispatch(setCredentials({ token }));
  store.dispatch(setUser({ user }));
}

function studentA() {
  return {
    candidate_id: 78,
    candidate_name: 'Student A',
    candidate_name_ar: 'الطالب أ',
    candidate_email: 'qa.sectionb.a@example.test',
    candidate_phone: '+96550000078',
    candidate_birth_date: '2004-01-01',
    candidate_gender: 2,
    country_id: 10,
    nationality: { country_id: 10, country_nationality_name_en: 'Egyptian' },
    country: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
    area: { area_uuid: 'area-1' },
    candidateEducations: [{ education_uuid: 'edu' }],
    candidateSkills: [{ skill: 'Communication' }],
    candidate_driving_license: 2,
    candidate_personal_photo: 'photo.png',
    candidate_intro: '',
    candidate_objective: 'Weekend work',
    candidate_civil_id: '290010112345',
    candidate_civil_expiry_date: '2030-01-01',
    candidate_civil_photo_front: 'front-original.png',
    candidate_civil_photo_back: 'back-original.png',
    isProfileCompleted: 0,
  };
}

async function until(ready: () => boolean) {
  for (let i = 0; i < 40 && !ready(); i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  if (!ready()) {
    throw new Error('timed out waiting for the editor request');
  }
}

async function flush() {
  for (let i = 0; i < 20; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function AlertProbe() {
  const { alertDialogs } = useAlertDialog();
  const baseline = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!baseline.current) {
      baseline.current = new Set(alertDialogs.map((item) => item.id));
    }
    alertDialogs.forEach((item) => {
      if (baseline.current?.has(item.id) || seenAlertIds.has(item.id)) {
        return;
      }
      seenAlertIds.add(item.id);
      savedAlerts.push(String(item.description ?? item.title ?? ''));
    });
  }, [alertDialogs]);
  return null;
}

function renderEditor(path: string, page: React.ComponentType, search: string, previous = '') {
  const pushes: string[] = [];
  const life = new DefaultIonLifeCycleContext();
  window.history.pushState({}, '', search);
  const view = render(React.createElement(Provider, { store },
    React.createElement(AlertProbe),
    React.createElement(MemoryRouter, { initialEntries: [path] },
      React.createElement(Switch, null,
        React.createElement(Route, {
          path,
          render: () => React.createElement(IonLifeCycleContext.Provider, { value: life },
            React.createElement(IonRouterContext.Provider, {
              value: {
                push: (url: string, _direction?: string, action?: string) => {
                  pushes.push(action === 'replace' ? `replace ${url}` : url);
                },
                goBack: () => pushes.push('back'),
                canGoBack: () => Boolean(previous),
                back: () => undefined,
                nativeBack: () => undefined,
                routeInfo: { lastPathname: previous },
              },
            }, React.createElement(page))),
        }),
      ),
    ),
  ));
  return { ...view, pushes, life };
}

function holdProfiles() {
  const profiles: Array<{ resolve: (data: unknown) => void; reject: (error: unknown) => void }> = [];
  const updates: string[] = [];
  const photos: string[] = [];
  axios.defaults.adapter = (config) => {
    const url = String(config.url);
    if (url.includes('/account/profile')) {
      return new Promise((resolve, reject) => {
        profiles.push({
          resolve: (data) => resolve(httpOk(config, data)),
          reject,
        });
      });
    }
    if (url.includes('update-civil-id-expiry-date')) {
      updates.push(typeof config.data === 'string' ? config.data : JSON.stringify(config.data ?? ''));
      return Promise.resolve(httpOk(config, { operation: 'success', message: 'saved' }));
    }
    if (url.includes('update-civil-photo-')) {
      photos.push(typeof config.data === 'string' ? config.data : JSON.stringify(config.data ?? ''));
      return Promise.resolve(httpOk(config, { operation: 'success' }));
    }
    return Promise.resolve(httpOk(config, {}));
  };
  return { profiles, updates, photos };
}

function saveButton(container: HTMLElement) {
  return Array.from(container.querySelectorAll('button')).find((button) => /Save changes/.test(button.textContent || ''));
}

const ready = {
  candidate_email: 'student@example.test',
  candidate_name: 'Ada Lovelace',
  candidate_name_ar: 'آدا لوفليس',
  candidate_phone: '+96560000000',
  candidate_birth_date: '2004-04-14',
  candidate_gender: 2,
  country_id: 1,
  nationality: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
  country: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
  area: { area_uuid: 'area-1' },
  candidateEducations: [{ education_uuid: 'edu' }],
  candidateSkills: [{ skill: 'Communication' }],
  candidate_driving_license: 2,
  candidate_personal_photo: 'photo.png',
  candidate_intro: '',
  candidate_objective: 'Weekend work',
  candidate_civil_id: '304121400000',
  candidate_civil_expiry_date: '2031-06-30',
  candidate_civil_photo_front: 'front.png',
  candidate_civil_photo_back: 'back.png',
} as unknown as Candidate;

beforeEach(() => {
  savedAlerts.length = 0;
  seenAlertIds.clear();
  uploadControl.holdNames.clear();
  uploadControl.pending.splice(0);
  signOut();
  axios.defaults.adapter = originalAdapter;
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
});

describe('B0 Civil ID save recovery', () => {
  it('explains a failed opening read and does not save until retry succeeds', async () => {
    signIn('token-a', studentA());
    const held = holdProfiles();
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=profile', '/profile');
    await until(() => held.profiles.length === 1);
    held.profiles[0].reject(unavailable({}));
    await flush();
    expect(view.container.textContent).toContain("We couldn't confirm your Civil ID");
    expect(saveButton(view.container)).toBeDisabled();
    const retry = Array.from(view.container.querySelectorAll('button')).find((button) => /Try again/.test(button.textContent || ''));
    expect(retry).toBeTruthy();
    await act(async () => {
      retry?.click();
    });
    await until(() => held.profiles.length === 2);
    held.profiles[1].resolve(studentA());
    await flush();
    expect(saveButton(view.container)).toBeEnabled();
    await act(async () => {
      saveButton(view.container)?.click();
    });
    await flush();
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('becomes usable when a newer same-student read wins, in either order', async () => {
    signIn('token-a', studentA());
    const held = holdProfiles();
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=home', '/home');
    await until(() => held.profiles.length === 1);
    const { profile } = await import('../src/providers/logged-in/account.service');
    const newer = profile();
    await until(() => held.profiles.length === 2);
    held.profiles[1].resolve(studentA());
    await newer;
    held.profiles[0].resolve({ ...studentA(), candidate_civil_id: '111111111111' });
    await until(() => held.profiles.length >= 3);
    held.profiles[held.profiles.length - 1].resolve(studentA());
    await flush();
    expect(saveButton(view.container)).toBeEnabled();
    expect(view.container.textContent).not.toContain('111111111111');
    view.unmount();
  });

  it.each(['front', 'back'] as const)('explains a guided %s photo failure without touching the other side', async (side) => {
    const bare = {
      ...studentA(),
      candidate_civil_id: '',
      candidate_civil_expiry_date: null,
      candidate_civil_photo_front: '',
      candidate_civil_photo_back: '',
    };
    signIn('token-a', bare);
    const profiles: Array<{ resolve: (data: unknown) => void }> = [];
    const photos: Array<{ reject: () => void }> = [];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('/account/profile')) {
        return new Promise((resolve) => {
          profiles.push({ resolve: (data) => resolve(httpOk(config, data)) });
        });
      }
      if (url.includes('update-civil-photo-')) {
        return new Promise((_resolve, reject) => {
          photos.push({ reject: () => reject(unavailable(config)) });
        });
      }
      return Promise.resolve(httpOk(config, {}));
    };
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id', '');
    await until(() => profiles.length === 1);
    profiles[0].resolve(bare);
    await flush();
    const input = view.container.querySelector(side === 'front' ? '#frontIdUpload' : '#backIdUpload') as HTMLInputElement;
    const file = new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1])], `${side}-new.png`, { type: 'image/png' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await until(() => photos.length === 1);
    photos[0].reject();
    await until(() => profiles.length === 2);
    profiles[1].resolve(bare);
    await flush();
    expect(savedAlerts.some((text) => text.includes("couldn't save this photo"))).toBe(true);
    expect(photos).toHaveLength(1);
    expect(input.value).toBe('');
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await until(() => photos.length === 2);
    view.unmount();
  });
});

describe('B1 profile completion', () => {
  it('does not send a student to Bio when only the objective or a Civil ID photo is missing', () => {
    expect(getNextRouteToCompleteProfile({ ...ready, candidate_intro: '' })).toBeUndefined();
    expect(getNextRouteToCompleteProfile({ ...ready, candidate_intro: '', candidate_objective: '' })).toBe('objective');
    expect(getNextRouteToCompleteProfile({
      ...ready,
      candidate_intro: '',
      candidate_civil_photo_front: '',
    })).toBe('civil-id');
    expect(completionRoute('civil-id')).toBe('/civil-id?from=home');
    expect(describeNextProfileStep({ ...ready, candidate_objective: '' } as Candidate)).toBe('your objective');
  });

  it('uses the backend pending field and hides the prompt when the profile is complete', () => {
    expect(getNextRouteToCompleteProfile({
      ...ready,
      candidate_intro: '',
      isProfileCompleted: 0,
      pendingField: ['civil photo back'],
    } as Candidate)).toBe('civil-id');
    expect(getNextRouteToCompleteProfile({
      ...ready,
      isProfileCompleted: 0,
      pendingField: ['candidate_mom_kuwaiti'],
    } as Candidate)).toBe('nationality');
    expect(getNextRouteToCompleteProfile({
      ...ready,
      isProfileCompleted: 1,
      pendingField: ['objective'],
      candidate_intro: '',
    } as Candidate)).toBeUndefined();
    expect(getNextRouteToCompleteProfile({
      ...ready,
      isProfileCompleted: 0,
      pendingField: ['not-a-student-field'],
    } as Candidate)).toBe('profile');
    expect(getNextRouteToCompleteProfile({
      ...ready,
      isProfileCompleted: 0,
      pendingField: [],
    } as Candidate)).toBe('profile');
  });

  it('uses the residence country returned beside area, not a country nested inside area', () => {
    const resident = {
      ...ready,
      isProfileCompleted: 0,
      pendingField: undefined,
      nationality: { country_id: 10, country_nationality_name_en: 'Egyptian' },
      country: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
      area: { area_uuid: 'area-1' },
      candidate_mom_kuwaiti: null,
    } as unknown as Candidate;
    expect(getNextRouteToCompleteProfile(resident)).toBe('nationality');
    expect(getNextRouteToCompleteProfile({
      ...resident,
      nationality: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
      country_id: 1,
    } as Candidate)).not.toBe('nationality');
    expect(getNextRouteToCompleteProfile({
      ...resident,
      country: { country_id: 20, country_nationality_name_en: 'Egyptian' },
    } as Candidate)).not.toBe('nationality');
  });
});

describe('B2 nationality question', () => {
  it('asks only when a non-Kuwaiti lives in Kuwait and does not invent Yes', () => {
    expect(motherKuwaitiQuestionApplies({
      areaNationality: 'Kuwaiti',
      nationality: 'Egyptian',
    })).toBe(true);
    expect(motherKuwaitiQuestionApplies({
      areaNationality: 'Kuwaiti',
      nationality: 'Kuwaiti',
    })).toBe(false);
    expect(motherKuwaitiAnswer(1)).toBe(1);
    expect(motherKuwaitiAnswer(2)).toBe(2);
    expect(motherKuwaitiAnswer(null)).toBeNull();
    expect(motherKuwaitiAnswer(0)).toBeNull();
  });

  it('does not select Yes when the question is unanswered', async () => {
    class ResizeObserverStub {
      observe() { return undefined; }
      unobserve() { return undefined; }
      disconnect() { return undefined; }
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    signIn('token-a', {
      ...studentA(),
      candidate_mom_kuwaiti: null,
    });
    axios.defaults.adapter = (config) => Promise.resolve(httpOk(config, []));
    const view = renderEditor('/nationality', NationalityPage, '/nationality?from=home', '/home');
    await flush();
    const yes = view.container.querySelector('#option-one') as HTMLButtonElement | null;
    const no = view.container.querySelector('#option-two') as HTMLButtonElement | null;
    expect(yes).toBeTruthy();
    expect(yes?.getAttribute('data-state')).not.toBe('checked');
    expect(no?.getAttribute('data-state')).not.toBe('checked');
    expect(saveButton(view.container)).toBeDisabled();
    view.unmount();
  });

  it('shows an unanswered mother question when the profile country is Kuwait and area has no nested country', async () => {
    class ResizeObserverStub {
      observe() { return undefined; }
      unobserve() { return undefined; }
      disconnect() { return undefined; }
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    signIn('token-a', {
      ...studentA(),
      candidate_mom_kuwaiti: null,
      country_id: 10,
      nationality: { country_id: 10, country_nationality_name_en: 'Egyptian' },
      country: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
      area: { area_uuid: 'area-kuwait' },
    });
    axios.defaults.adapter = (config) => Promise.resolve(httpOk(config, []));
    const view = renderEditor('/nationality', NationalityPage, '/nationality?from=home', '/home');
    await flush();
    const yes = view.container.querySelector('#option-one');
    const no = view.container.querySelector('#option-two');
    expect(yes).toBeTruthy();
    expect(yes?.getAttribute('data-state')).not.toBe('checked');
    expect(no?.getAttribute('data-state')).not.toBe('checked');
    expect(saveButton(view.container)).toBeDisabled();
    view.unmount();
  });

  it('saves No and Yes without changing the nationality, and a Kuwaiti or nonresident is not blocked', async () => {
    class ResizeObserverStub {
      observe() { return undefined; }
      unobserve() { return undefined; }
      disconnect() { return undefined; }
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    Element.prototype.scrollIntoView = () => undefined;
    const posts: Array<{ country_id: number; candidate_mom_kuwaiti: number }> = [];
    const countries = [
      { country_id: 1, country_nationality_name_en: 'Kuwaiti', country_nationality_name_ar: 'كويتي' },
      { country_id: 10, country_nationality_name_en: 'Egyptian', country_nationality_name_ar: 'مصري' },
    ];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('/countries')) {
        return Promise.resolve(httpOk(config, countries));
      }
      if (url.includes('update-nationality-with-kuwaiti-status')) {
        const raw = typeof config.data === 'string'
          ? Object.fromEntries(new URLSearchParams(config.data))
          : config.data;
        const body = {
          country_id: Number(raw.country_id),
          candidate_mom_kuwaiti: Number(raw.candidate_mom_kuwaiti),
        };
        posts.push(body);
        const selected = countries.find((country) => country.country_id === body.country_id) || countries[1];
        return Promise.resolve(httpOk(config, { operation: 'success', country: selected }));
      }
      return Promise.resolve(httpOk(config, []));
    };

    async function openAndAnswer(answer: '1' | '2') {
      signIn('token-a', {
        ...studentA(),
        candidate_mom_kuwaiti: null,
        country_id: 10,
      });
      const view = renderEditor('/nationality', NationalityPage, '/nationality?from=home', '/home');
      await flush();
      expect(view.container.querySelector('#option-one')).toBeTruthy();
      expect(saveButton(view.container)).toBeDisabled();
      const choice = view.container.querySelector(answer === '1' ? '#option-one' : '#option-two') as HTMLElement;
      await act(async () => {
        fireEvent.click(choice);
      });
      await flush();
      expect(saveButton(view.container)).toBeEnabled();
      await act(async () => {
        saveButton(view.container)?.click();
      });
      await flush();
      view.unmount();
    }

    await openAndAnswer('2');
    await openAndAnswer('1');
    expect(posts.map((body) => body.candidate_mom_kuwaiti)).toEqual([2, 1]);
    expect(posts.every((body) => body.country_id === 10)).toBe(true);
    expect(store.getState().user.user?.country_id).toBe(10);
    expect(store.getState().user.user?.nationality?.country_nationality_name_en).toBe('Egyptian');

    signIn('token-a', {
      ...studentA(),
      candidate_mom_kuwaiti: null,
      country_id: 1,
      nationality: { country_id: 1, country_nationality_name_en: 'Kuwaiti' },
    });
    const kuwaiti = renderEditor('/nationality', NationalityPage, '/nationality?from=home', '/home');
    await flush();
    expect(kuwaiti.container.querySelector('#option-one')).toBeNull();
    expect(saveButton(kuwaiti.container)).toBeEnabled();
    const trigger = kuwaiti.container.querySelector('[aria-haspopup="dialog"]') as HTMLElement;
    expect(trigger).toBeTruthy();
    await act(async () => {
      fireEvent.pointerDown(trigger, { pointerType: 'mouse', button: 0 });
      fireEvent.pointerUp(trigger, { pointerType: 'mouse', button: 0 });
      fireEvent.click(trigger);
    });
    await flush();
    const egyptianLabel = Array.from(document.body.querySelectorAll('span')).find((item) => item.textContent === 'Egyptian' || item.textContent === 'مصري');
    const egyptian = egyptianLabel?.parentElement as HTMLElement | undefined;
    expect(egyptian).toBeTruthy();
    await act(async () => {
      fireEvent.pointerDown(egyptian as HTMLElement, { pointerType: 'mouse', button: 0 });
      fireEvent.click(egyptian as HTMLElement);
    });
    await flush();
    expect(kuwaiti.container.querySelector('#option-one')?.getAttribute('data-state')).not.toBe('checked');
    expect(kuwaiti.container.querySelector('#option-two')?.getAttribute('data-state')).not.toBe('checked');
    expect(saveButton(kuwaiti.container)).toBeDisabled();
    kuwaiti.unmount();

    signIn('token-a', {
      ...studentA(),
      candidate_mom_kuwaiti: null,
      country: { country_id: 20, country_nationality_name_en: 'Egyptian' },
    });
    const away = renderEditor('/nationality', NationalityPage, '/nationality?from=home', '/home');
    await flush();
    expect(away.container.querySelector('#option-one')).toBeNull();
    expect(saveButton(away.container)).toBeEnabled();
    away.unmount();
  });
});

describe('B3 email verification destinations', () => {
  async function verify(flags: { fromHome?: boolean; fromProfile?: boolean; fromLogin?: boolean; completed?: boolean }) {
    const visit = beginEditorVisit('/verify-email/student@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/student@example.test', visit);
    axios.defaults.adapter = async (config) => httpOk(config, {
      operation: 'success',
      token: 'token-verified',
      email: 'student@example.test',
      isProfileCompleted: Boolean(flags.completed),
      id: 78,
      name: 'Student A',
    });
    const pushes: string[] = [];
    await completeEmailVerification({
      editorAction: action,
      pathname: '/verify-email/student@example.test',
      email: 'student@example.test',
      code: '1234',
      fromHome: Boolean(flags.fromHome),
      fromProfile: Boolean(flags.fromProfile),
      fromLogin: Boolean(flags.fromLogin),
      push: (url) => pushes.push(url),
      alert: () => undefined,
    });
    return pushes;
  }

  it('returns profile and home edits to the page that started them', async () => {
    expect(await verify({ fromProfile: true, completed: true })).toEqual(['/profile']);
    signOut();
    expect(await verify({ fromHome: true, completed: true })).toEqual(['/home']);
  });

  it('keeps fresh signup and unverified login on their own paths', async () => {
    expect(await verify({ completed: false })).toEqual(['/phone-number']);
    signOut();
    expect(await verify({ fromLogin: true, completed: false })).toEqual(['/profile']);
    signOut();
    expect(await verify({ fromLogin: true, completed: true })).toEqual(['/']);
    expect(emailVerificationDestination({
      fromHome: false,
      fromProfile: false,
      fromLogin: false,
      isProfileCompleted: true,
    }).url).toBe('/');
  });
});

describe('B4 save and back destinations', () => {
  function router(previous: string | null, canBack = true) {
    const calls: string[] = [];
    const stepRouter: ProfileStepRouter = {
      canGoBack: () => canBack && previous != null,
      previousPath: () => previous,
      goBack: () => calls.push('back'),
      push: (pathname, _direction, action) => {
        calls.push(action === 'replace' ? `replace ${pathname}` : `push ${pathname}`);
      },
    };
    return { stepRouter, calls };
  }

  it('pops only when the previous screen is the intended destination', () => {
    const home = router('/home');
    leaveProfileStep(home.stepRouter, '/home');
    expect(home.calls).toEqual(['back']);

    const contact = router('/contact');
    afterSavedProfileStep(contact.stepRouter, { get: () => 'home' }, '/skills');
    expect(contact.calls).toEqual(['replace /home']);

    const profile = router('/profile');
    afterSavedProfileStep(profile.stepRouter, { get: (name) => name === 'fromProfile' ? '1' : null }, '/skills');
    expect(profile.calls).toEqual(['back']);

    const direct = router(null, false);
    afterSavedProfileStep(direct.stepRouter, { get: (name) => name === 'from' ? 'profile' : null }, '/skills');
    expect(direct.calls).toEqual(['replace /profile']);
  });

  it('uses Cancel to leave a profile edit without stacking the editor', async () => {
    signIn('token-a', studentA());
    const held = holdProfiles();
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=profile', '/contact');
    await until(() => held.profiles.length === 1);
    held.profiles[0].resolve(studentA());
    await flush();
    const cancel = Array.from(view.container.querySelectorAll('button')).find((button) => /Cancel/.test(button.textContent || ''));
    await act(async () => {
      cancel?.click();
    });
    expect(view.pushes).toEqual(['replace /profile']);
    view.unmount();
  });

  it('lets the same mounted editor be used after an older save fails', async () => {
    signIn('token-a', studentA());
    const profiles: Array<{ resolve: (data: unknown) => void }> = [];
    const updates: Array<{ reject: (error: unknown) => void }> = [];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('/account/profile')) {
        return new Promise((resolve) => {
          profiles.push({ resolve: (data) => resolve(httpOk(config, data)) });
        });
      }
      if (url.includes('update-civil-id-expiry-date')) {
        return new Promise((_resolve, reject) => {
          updates.push({ reject });
        });
      }
      return Promise.resolve(httpOk(config, {}));
    };
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=profile', '/profile');
    await until(() => profiles.length === 1);
    profiles[0].resolve(studentA());
    await flush();
    expect(saveButton(view.container)).toBeEnabled();
    await act(async () => {
      saveButton(view.container)?.click();
    });
    await until(() => updates.length === 1);
    act(() => {
      view.life.ionViewWillLeave();
      view.life.ionViewWillEnter();
    });
    await flush();
    updates[0].reject(unavailable({}));
    await flush();
    const cancel = Array.from(view.container.querySelectorAll('button')).find((button) => /Cancel/.test(button.textContent || ''));
    expect(cancel).toBeEnabled();
    expect(saveButton(view.container)).toBeEnabled();
    expect(savedAlerts).toEqual([]);
    expect(view.pushes).toEqual([]);
    view.unmount();
  });

  it('does not let an older save unlock a newer save or another student', async () => {
    const studentB = {
      ...studentA(),
      candidate_id: 79,
      candidate_civil_id: '290010112399',
      candidate_civil_expiry_date: '2034-01-01',
      candidate_civil_photo_front: 'front-b.png',
      candidate_civil_photo_back: 'back-b.png',
    };
    signIn('token-a', studentA());
    const profiles: Array<{ resolve: (data: unknown) => void }> = [];
    const updates: Array<{ reject: (error: unknown) => void }> = [];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('/account/profile')) {
        return new Promise((resolve) => {
          profiles.push({ resolve: (data) => resolve(httpOk(config, data)) });
        });
      }
      if (url.includes('update-civil-id-expiry-date')) {
        return new Promise((_resolve, reject) => {
          updates.push({ reject });
        });
      }
      return Promise.resolve(httpOk(config, {}));
    };
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=profile', '/profile');
    await until(() => profiles.length === 1);
    profiles[0].resolve(studentA());
    await flush();
    await act(async () => {
      saveButton(view.container)?.click();
    });
    await until(() => updates.length === 1);
    act(() => {
      view.life.ionViewWillLeave();
      view.life.ionViewWillEnter();
    });
    await flush();
    expect(saveButton(view.container)).toBeEnabled();
    await act(async () => {
      saveButton(view.container)?.click();
    });
    await until(() => updates.length === 2);
    updates[0].reject(unavailable({}));
    await flush();
    const busySave = Array.from(view.container.querySelectorAll('button')).find((button) => /Loading/.test(button.textContent || ''));
    const busyCancel = Array.from(view.container.querySelectorAll('button')).find((button) => /Cancel/.test(button.textContent || ''));
    expect(busySave).toBeDisabled();
    expect(busyCancel).toBeDisabled();
    expect(savedAlerts).toEqual([]);
    updates[1].reject(unavailable({}));
    await flush();
    expect(saveButton(view.container)).toBeEnabled();
    const idField = () => view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement;
    expect(idField().value).toBe('290010112345');

    act(() => {
      view.life.ionViewWillLeave();
    });
    signIn('token-b', studentB);
    act(() => {
      view.life.ionViewWillEnter();
    });
    await until(() => profiles.length >= 2);
    profiles[profiles.length - 1].resolve(studentB);
    await flush();
    expect(idField().value).toBe('290010112399');
    expect(saveButton(view.container)).toBeEnabled();
    expect(view.pushes).toEqual([]);
    view.unmount();
  });
});
