import { act, fireEvent, render } from '@testing-library/react';
import { AxiosError } from 'axios';
import { readFileSync } from 'node:fs';
import React, { useEffect, useRef } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { useAlertDialog } from '../src/hooks/use-alert-dialog';
import { useToast } from '../src/hooks/use-toast';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import { dateForStoredCivilExpiry } from '../src/providers/logged-in/civil-id-display';
import { beginProfileRead } from '../src/providers/logged-in/profile-step';
import CivilIdPage from '../src/pages/(auth)/civil-id/page';
import i18n from '../src/18n';

const uploadControl = vi.hoisted(() => ({
  started: [] as string[],
}));

vi.mock('../src/providers/logged-in/aws.service', () => ({
  uploadFileToTempS3: (file: File) => ({
    on() {
      return this;
    },
    done: () => {
      uploadControl.started.push(file.name);
      return Promise.resolve({
        Key: file.name,
        Location: 'http://127.0.0.1:22180/' + file.name,
        Bucket: 'local',
      });
    },
  }),
}));

const originalAdapter = axios.defaults.adapter;
const savedTitles: string[] = [];
const seenToastIds = new Set<string>();

type HeldCall = {
  body: string;
  config: unknown;
  resolve: (data: unknown) => void;
  reject: (error: unknown) => void;
};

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

function bareStudent() {
  return {
    candidate_id: 78,
    candidate_name: 'Student A',
    candidate_email: 'qa.review.a@example.test',
    candidate_civil_id: '',
    candidate_civil_expiry_date: null,
    candidate_civil_photo_front: '',
    candidate_civil_photo_back: '',
  };
}

function storedCard() {
  return {
    candidate_id: 78,
    candidate_name: 'Student A',
    candidate_email: 'qa.review.a@example.test',
    candidate_civil_id: '290010112345',
    candidate_civil_expiry_date: '2028-10-14',
    candidate_civil_photo_front: 'old-front.png',
    candidate_civil_photo_back: 'old-back.png',
  };
}

function studentB() {
  return {
    candidate_id: 79,
    candidate_name: 'Student B',
    candidate_email: 'qa.review.b@example.test',
    candidate_civil_id: '290010112399',
    candidate_civil_expiry_date: '2034-01-01',
    candidate_civil_photo_front: 'front-b.png',
    candidate_civil_photo_back: 'back-b.png',
  };
}

function photo(name: string) {
  return new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1])], name, { type: 'image/png' });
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
  for (let i = 0; i < 30; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function ToastProbe() {
  const { toasts } = useToast();
  const baseline = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!baseline.current) {
      baseline.current = new Set(toasts.map((item) => item.id));
    }
    toasts.forEach((item) => {
      if (baseline.current?.has(item.id) || seenToastIds.has(item.id)) {
        return;
      }
      seenToastIds.add(item.id);
      savedTitles.push(String(item.title ?? ''));
    });
  }, [toasts]);
  return null;
}

function AlertProbe() {
  useAlertDialog();
  return null;
}

function renderEditor(search: string) {
  const pushes: string[] = [];
  const life = new DefaultIonLifeCycleContext();
  window.history.pushState({}, '', search);
  const view = render(React.createElement(Provider, { store },
    React.createElement(ToastProbe),
    React.createElement(AlertProbe),
    React.createElement(MemoryRouter, { initialEntries: ['/civil-id'] },
      React.createElement(Switch, null,
        React.createElement(Route, {
          path: '/civil-id',
          render: () => React.createElement(IonLifeCycleContext.Provider, { value: life },
            React.createElement(IonRouterContext.Provider, {
              value: {
                push: (url: string) => { pushes.push(url); },
                goBack: () => undefined,
                canGoBack: () => false,
                back: () => undefined,
                nativeBack: () => undefined,
                routeInfo: undefined,
              },
            }, React.createElement(CivilIdPage))),
        }),
      ),
    ),
  ));
  return { ...view, pushes, life };
}

function holdAccount() {
  const held = {
    rejectSaves: false,
    profiles: [] as Array<{ resolve: (data: unknown) => void; reject: (error: unknown) => void; config: unknown }>,
    updates: [] as Array<{ body: string }>,
    photos: [] as HeldCall[],
  };
  const { profiles, updates, photos } = held;
  axios.defaults.adapter = (config) => {
    const url = String(config.url);
    const body = typeof config.data === 'string' ? config.data : JSON.stringify(config.data ?? '');
    if (url.includes('update-civil-id-expiry-date')) {
      updates.push({ body });
      if (held.rejectSaves) {
        return Promise.resolve(httpOk(config, {
          operation: 'error',
          message: 'The Civil ID could not be saved.',
        }));
      }
      return Promise.resolve(httpOk(config, {
        operation: 'success',
        message: 'Candidate Civil ID Info Updated Successfully',
      }));
    }
    if (url.includes('update-civil-photo-')) {
      return new Promise((resolve, reject) => {
        photos.push({
          body,
          config,
          resolve: (data) => resolve(httpOk(config, data)),
          reject,
        });
      });
    }
    if (url.includes('remove-civil-photo-')) {
      return Promise.resolve(httpOk(config, { operation: 'success' }));
    }
    if (url.includes('/account/profile')) {
      return new Promise((resolve, reject) => {
        profiles.push({
          config,
          resolve: (data) => resolve(httpOk(config, data)),
          reject,
        });
      });
    }
    return Promise.resolve(httpOk(config, {}));
  };
  return held;
}

function profileOf() {
  return store.getState().user.user as Record<string, unknown> | null;
}

function civilIdValue(container: HTMLElement) {
  return (container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement | null)?.value ?? '';
}

function expiryText(container: HTMLElement) {
  const dated = Array.from(container.querySelectorAll('input')).find((input) => /\d{2}\/\d{2}\/\d{4}/.test(input.value));
  return dated?.value ?? '';
}

function formApi(container: HTMLElement) {
  const form = container.querySelector('form') as HTMLFormElement & Record<string, unknown>;
  const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
  let fiber = form[key || ''] as { memoizedProps?: { setValue?: unknown; trigger?: unknown }; return?: unknown };
  while (fiber) {
    if (typeof fiber.memoizedProps?.setValue === 'function') {
      return fiber.memoizedProps as {
        setValue: (name: string, value: unknown, options?: unknown) => void;
        trigger: () => Promise<boolean>;
      };
    }
    fiber = fiber.return as typeof fiber;
  }
  throw new Error('form api missing');
}

function submitForm(container: HTMLElement) {
  const form = container.querySelector('form') as HTMLFormElement & Record<string, unknown>;
  const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
  const fiber = form[key || ''] as { memoizedProps?: { onSubmit?: (event: unknown) => void }; pendingProps?: { onSubmit?: (event: unknown) => void } };
  const onSubmit = fiber?.memoizedProps?.onSubmit || fiber?.pendingProps?.onSubmit;
  return onSubmit?.({ preventDefault() { return undefined; }, target: form });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T09:00:00.000Z'));
  savedTitles.length = 0;
  seenToastIds.clear();
  uploadControl.started.splice(0);
  signOut();
  axios.defaults.adapter = originalAdapter;
  window.history.pushState({}, '', '/');
  if (typeof URL.createObjectURL !== 'function') {
    URL.createObjectURL = () => 'blob:civil-preview';
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    URL.revokeObjectURL = () => undefined;
  }
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

describe('signup Civil ID photos survive the opening profile', () => {
  async function openHeld() {
    signIn('token-a', bareStudent());
    const held = holdAccount();
    const view = renderEditor('/civil-id');
    await until(() => held.profiles.length === 1);
    return { held, view };
  }

  async function choose(view: ReturnType<typeof renderEditor>, selector: string, fileName: string) {
    const input = view.container.querySelector(selector) as HTMLInputElement;
    expect(input).toBeTruthy();
    await act(async () => {
      fireEvent.change(input, { target: { files: [photo(fileName)] } });
    });
  }

  it.each(['front', 'back'] as const)('keeps an acknowledged %s photo when the older profile arrives', async (side) => {
    const { held, view } = await openHeld();
    const selector = side === 'front' ? '#frontIdUpload' : '#backIdUpload';
    const label = side === 'front' ? 'Upload ID Front' : 'Upload ID Back';
    const input = view.container.querySelector(selector) as HTMLInputElement;
    expect(input.disabled).toBe(true);
    const link = Array.from(view.container.querySelectorAll('a')).find((item) => (item.textContent || '').includes(label));
    await act(async () => {
      link?.click();
    });
    expect(uploadControl.started).toEqual([]);
    await choose(view, selector, `saved-${side}.png`);
    await until(() => held.photos.length === 1);
    held.photos[0].resolve({
      operation: 'success',
      candidate_id: 78,
      candidate_civil_id: '290010112345',
      candidate_civil_expiry_date: '2030-01-01',
      candidate_civil_photo_front: side === 'front' ? 'saved-front.png' : '',
      candidate_civil_photo_back: side === 'back' ? 'saved-back.png' : '',
    });
    await flush();
    expect(savedTitles).toContain('Photo saved');
    expect(profileOf()?.candidate_civil_photo_front).toBe(side === 'front' ? 'saved-front.png' : '');
    expect(profileOf()?.candidate_civil_photo_back).toBe(side === 'back' ? 'saved-back.png' : '');
    held.profiles[0].resolve(bareStudent());
    await flush();
    expect(profileOf()?.candidate_civil_id).toBe('290010112345');
    expect(profileOf()?.candidate_civil_photo_front).toBe(side === 'front' ? 'saved-front.png' : '');
    expect(profileOf()?.candidate_civil_photo_back).toBe(side === 'back' ? 'saved-back.png' : '');
    expect(Array.from(view.container.querySelectorAll('img')).some((img) => (img.getAttribute('src') || '').includes(`saved-${side}.png`))).toBe(true);
    expect(held.photos).toHaveLength(1);
    view.unmount();
  });

  it('accepts a photo after the opening profile is retried', async () => {
    const { held, view } = await openHeld();
    held.profiles[0].reject(unavailable(held.profiles[0].config));
    await flush();
    const input = view.container.querySelector('#frontIdUpload') as HTMLInputElement;
    expect(input.disabled).toBe(true);
    await choose(view, '#frontIdUpload', 'too-soon.png');
    await flush();
    expect(uploadControl.started).toEqual([]);
    const retry = Array.from(view.container.querySelectorAll('button')).find((button) => /Try again/.test(button.textContent || ''));
    await act(async () => {
      retry?.click();
    });
    await until(() => held.profiles.length === 2);
    held.profiles[1].resolve(bareStudent());
    await flush();
    expect((view.container.querySelector('#frontIdUpload') as HTMLInputElement).disabled).toBe(false);
    await choose(view, '#frontIdUpload', 'after-retry.png');
    await until(() => held.photos.length === 1);
    held.photos[0].resolve({
      operation: 'success',
      candidate_id: 78,
      candidate_civil_id: '290010112345',
      candidate_civil_expiry_date: '2030-01-01',
      candidate_civil_photo_front: 'after-retry.png',
      candidate_civil_photo_back: '',
    });
    await flush();
    expect(savedTitles).toContain('Photo saved');
    expect(profileOf()?.candidate_civil_photo_front).toBe('after-retry.png');
    view.unmount();
  });

  it('does not apply the opening profile after the student signs in as someone else', async () => {
    const { held, view } = await openHeld();
    await choose(view, '#frontIdUpload', 'student-a.png');
    await until(() => held.photos.length === 1);
    signOut();
    signIn('token-b', studentB());
    act(() => {
      view.life.ionViewWillEnter();
    });
    await until(() => held.profiles.length >= 2);
    held.photos[0].resolve({
      operation: 'success',
      candidate_id: 78,
      candidate_civil_photo_front: 'student-a.png',
      candidate_civil_photo_back: '',
    });
    held.profiles[0].resolve({
      ...bareStudent(),
      candidate_civil_photo_front: 'student-a.png',
    });
    await flush();
    expect(profileOf()?.candidate_id).toBe(79);
    expect(profileOf()?.candidate_civil_photo_front).toBe('front-b.png');
    expect(savedTitles).not.toContain('Photo saved');
    view.unmount();
  });
});

describe('a saved renewal keeps the submitted card until a fresh profile arrives', () => {
  async function saveRenewal(view: ReturnType<typeof renderEditor>) {
    await act(async () => {
      fireEvent.change(view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('new-front.png')] },
      });
    });
    const api = formApi(view.container);
    await act(async () => {
      api.setValue('candidate_civil_id', '290010113031', { shouldValidate: true });
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2031-01-01'), { shouldValidate: true });
      await api.trigger();
    });
    await act(async () => {
      submitForm(view.container);
    });
  }

  async function openStored() {
    signIn('token-a', storedCard());
    const held = holdAccount();
    const view = renderEditor('/civil-id?from=profile');
    await until(() => held.profiles.length === 1);
    held.profiles[0].resolve(storedCard());
    await flush();
    return { held, view };
  }

  async function supersedeRefresh(held: ReturnType<typeof holdAccount>) {
    const refresh = held.profiles.length - 1;
    beginProfileRead();
    await act(async () => {
      held.profiles[refresh].resolve(storedCard());
    });
    await until(() => held.profiles.length > refresh + 1);
    return refresh + 1;
  }

  it('keeps January 2031 when the refresh is overtaken and the retry fails', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length >= 2);
    const retry = await supersedeRefresh(held);
    held.profiles[retry].reject(unavailable(held.profiles[retry].config));
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113031');
    expect(expiryText(view.container)).toBe('01/01/2031');
    expect(profileOf()?.candidate_civil_id).toBe('290010113031');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    expect(profileOf()?.candidate_civil_photo_front).toBe('new-front.png');
    expect(profileOf()?.candidate_civil_photo_back).toBe('old-back.png');
    expect(Array.from(view.container.querySelectorAll('img')).some((img) => (img.getAttribute('src') || '').includes('new-front.png'))).toBe(true);
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    const beforeProfiles = held.profiles.length;
    const check = Array.from(view.container.querySelectorAll('button')).find((button) => /Check again/.test(button.textContent || ''));
    expect(check?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      check?.click();
    });
    await until(() => held.profiles.length > beforeProfiles);
    expect(held.updates).toHaveLength(1);
    held.profiles[beforeProfiles].resolve({
      ...storedCard(),
      candidate_civil_id: '290010113031',
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'new-front.png',
    });
    await flush();
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    view.unmount();
  });

  it('does not leave the editor when the retry profile is also overtaken', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length >= 2);
    const retry = await supersedeRefresh(held);
    beginProfileRead();
    await act(async () => {
      held.profiles[retry].resolve(storedCard());
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113031');
    expect(expiryText(view.container)).toBe('01/01/2031');
    expect(profileOf()?.candidate_civil_photo_front).toBe('new-front.png');
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('finishes normally when the first profile read returns the saved card', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.profiles.length >= 2);
    const refresh = held.profiles.length - 1;
    held.profiles[refresh].resolve({
      ...storedCard(),
      candidate_civil_id: '290010113031',
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'new-front.png',
    });
    await flush();
    expect(profileOf()?.candidate_civil_id).toBe('290010113031');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    expect(profileOf()?.candidate_civil_photo_front).toBe('new-front.png');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('keeps a newer confirmed card when that profile arrives first', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.profiles.length >= 2);
    held.profiles[held.profiles.length - 1].resolve({
      ...storedCard(),
      candidate_civil_id: '290010119999',
      candidate_civil_expiry_date: '2032-06-01',
      candidate_civil_photo_front: 'staff-front.png',
      candidate_civil_photo_back: 'staff-back.png',
    });
    await flush();
    expect(profileOf()?.candidate_civil_id).toBe('290010119999');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2032-06-01');
    expect(profileOf()?.candidate_civil_photo_front).toBe('staff-front.png');
    expect(profileOf()?.candidate_civil_photo_back).toBe('staff-back.png');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('keeps an unrelated draft when the profile refresh fails', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length >= 2);
    const retry = await supersedeRefresh(held);
    const replacement = view.container.querySelector('#backIdReplace, #backIdReplaceFailed') as HTMLInputElement | null;
    expect(replacement).toBeTruthy();
    await act(async () => {
      fireEvent.change(replacement as HTMLInputElement, {
        target: { files: [photo('draft-later.png')] },
      });
    });
    held.profiles[retry].reject(unavailable(held.profiles[retry].config));
    await flush();
    expect(view.container.querySelector('img[src^="blob:"]')).toBeTruthy();
    expect(view.pushes).toEqual([]);
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(held.updates).toHaveLength(1);
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    view.unmount();
  });

  it('does not copy the saved card onto the next student', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length >= 2);
    const retry = await supersedeRefresh(held);
    signOut();
    signIn('token-b', studentB());
    held.profiles[retry].reject(unavailable(held.profiles[retry].config));
    await flush();
    expect(profileOf()?.candidate_id).toBe(79);
    expect(profileOf()?.candidate_civil_id).toBe('290010112399');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2034-01-01');
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('keeps the editor when the first profile read fails', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    const startedUploads = uploadControl.started.length;
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113031');
    expect(expiryText(view.container)).toBe('01/01/2031');
    expect(profileOf()?.candidate_civil_id).toBe('290010113031');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    expect(profileOf()?.candidate_civil_photo_front).toBe('new-front.png');
    expect(profileOf()?.candidate_civil_photo_back).toBe('old-back.png');
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    expect(view.container.textContent || '').toContain('Check again');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    expect(uploadControl.started).toHaveLength(startedUploads);
    view.unmount();
  });

  it('finishes after a stale check and one later confirmed read', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    const check = () => Array.from(view.container.querySelectorAll('button')).find((button) => /Check again/.test(button.textContent || ''));
    const beforeStale = held.profiles.length;
    await act(async () => {
      check()?.click();
    });
    await until(() => held.profiles.length > beforeStale);
    beginProfileRead();
    await act(async () => {
      held.profiles[beforeStale].resolve(storedCard());
    });
    await flush();
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    const beforeConfirmed = held.profiles.length;
    await act(async () => {
      check()?.click();
    });
    await until(() => held.profiles.length > beforeConfirmed);
    held.profiles[beforeConfirmed].resolve({
      ...storedCard(),
      candidate_civil_id: '290010113031',
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'new-front.png',
    });
    await flush();
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    expect(uploadControl.started).toHaveLength(1);
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    view.unmount();
  });

  it('does not replace a newer card when the first read fails', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    signIn('token-a', {
      ...storedCard(),
      candidate_civil_id: '290010119999',
      candidate_civil_expiry_date: '2032-06-01',
      candidate_civil_photo_front: 'staff-front.png',
      candidate_civil_photo_back: 'staff-back.png',
    });
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    expect(profileOf()?.candidate_civil_id).toBe('290010119999');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2032-06-01');
    expect(profileOf()?.candidate_civil_photo_front).toBe('staff-front.png');
    expect(profileOf()?.candidate_civil_photo_back).toBe('staff-back.png');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  function saveButton(view: ReturnType<typeof renderEditor>) {
    return Array.from(view.container.querySelectorAll('button')).find((button) => /Save changes/.test(button.textContent || ''));
  }

  it('keeps a number typed during the held read', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    const input = view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value: '290010113055' } });
    });
    expect(input.value).toBe('290010113055');
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(profileOf()?.candidate_civil_id).toBe('290010113031');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('stays in the editor when Check again returns the saved card after a newer draft', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    const input = view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value: '290010113055' } });
    });
    const beforeProfiles = held.profiles.length;
    const check = Array.from(view.container.querySelectorAll('button')).find((button) => /Check again/.test(button.textContent || ''));
    await act(async () => {
      check?.click();
    });
    await flush();
    expect(held.profiles).toHaveLength(beforeProfiles);
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    view.unmount();
  });

  it('explains a failed refresh when Save is used without edits', async () => {
    const { held, view } = await openStored();
    const button = saveButton(view);
    expect(button).toBeTruthy();
    expect(button?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      button?.click();
    });
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    expect(view.container.textContent || '').toContain('Civil ID was saved, but the profile could not be refreshed.');
    expect(view.container.textContent || '').toContain('Check again');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(profileOf()?.candidate_civil_id).toBe('290010112345');
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('shows the Arabic recovery controls', async () => {
    const copy = JSON.parse(readFileSync('public/locales/ar/translation.json', 'utf8')) as Record<string, string>;
    const saved = 'تم حفظ بيانات بطاقتك المدنية، لكن تعذّر تحديث الملف الشخصي. لا تزال البيانات التي أدخلتها ظاهرة هنا.';
    const again = 'تحقّق مرة أخرى';
    const checking = 'جارٍ التحقّق من البطاقة المحفوظة…';
    expect(copy['Civil ID was saved, but the profile could not be refreshed. The details you entered are still here.']).toBe(saved);
    expect(copy['Check again']).toBe(again);
    expect(copy['Checking the saved card...']).toBe(checking);
    const { held, view } = await openStored();
    const button = saveButton(view);
    await act(async () => {
      button?.click();
    });
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    i18n.addResourceBundle('ar', 'translation', copy, true, true);
    await act(async () => {
      await i18n.changeLanguage('en');
      await i18n.changeLanguage('ar');
    });
    expect(view.container.textContent || '').toContain(saved);
    const check = Array.from(view.container.querySelectorAll('button')).find((item) => (item.textContent || '').includes(again));
    expect(check?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      check?.click();
    });
    await until(() => (view.container.textContent || '').includes(checking));
    expect(held.profiles).toHaveLength(3);
    expect(held.updates).toHaveLength(1);
    await act(async () => {
      held.profiles[2].reject(unavailable(held.profiles[2].config));
    });
    await flush();
    expect(view.pushes).toEqual([]);
    view.unmount();
    await i18n.changeLanguage('en');
    i18n.removeResourceBundle('ar', 'translation');
  });

  function acknowledgedCard() {
    return {
      ...storedCard(),
      candidate_civil_id: '290010113031',
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'new-front.png',
    };
  }

  async function saveAcknowledged(view: ReturnType<typeof renderEditor>) {
    await act(async () => {
      fireEvent.change(view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('new-front.png')] },
      });
    });
    const api = formApi(view.container);
    await act(async () => {
      api.setValue('candidate_civil_id', '290010113031', { shouldValidate: true });
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2031-01-01'), { shouldValidate: true });
      await api.trigger();
    });
    const button = saveButton(view);
    expect(button?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      button?.click();
    });
  }

  function typeWhileHeld(view: ReturnType<typeof renderEditor>) {
    const input = view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement;
    expect(input.disabled).toBe(false);
    fireEvent.change(input, { target: { value: '290010113055' } });
    expect(input.value).toBe('290010113055');
  }

  function stayedWithDraft(view: ReturnType<typeof renderEditor>, held: ReturnType<typeof holdAccount>, writes: number) {
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(profileOf()?.candidate_civil_id).toBe('290010113031');
    expect(profileOf()?.candidate_civil_expiry_date).toBe('2031-01-01');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toEqual([]);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(writes);
    expect(held.updates[0].body).toContain('290010113031');
    expect(held.updates[0].body).not.toContain('290010113055');
  }

  it('keeps a number typed while the first successful read is in flight', async () => {
    const { held, view } = await openStored();
    await saveAcknowledged(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      typeWhileHeld(view);
    });
    await act(async () => {
      held.profiles[1].resolve(acknowledgedCard());
    });
    await flush();
    stayedWithDraft(view, held, 1);
    const again = saveButton(view);
    expect(again?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      again?.click();
    });
    await until(() => held.updates.length === 2);
    expect(held.updates[1].body).toContain('290010113055');
    expect(view.pushes).toEqual([]);
    view.unmount();
  });

  it('keeps a number typed while Check again is in flight', async () => {
    const { held, view } = await openStored();
    await saveAcknowledged(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    const before = held.profiles.length;
    const check = Array.from(view.container.querySelectorAll('button')).find((button) => /Check again/.test(button.textContent || ''));
    expect(check?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      check?.click();
    });
    await until(() => held.profiles.length > before);
    await act(async () => {
      typeWhileHeld(view);
    });
    await act(async () => {
      held.profiles[before].resolve(acknowledgedCard());
    });
    await flush();
    stayedWithDraft(view, held, 1);
    view.unmount();
  });

  it('keeps a number typed while the overtaken read retries', async () => {
    const { held, view } = await openStored();
    await saveAcknowledged(view);
    await until(() => held.updates.length === 1 && held.profiles.length >= 2);
    const retry = await supersedeRefresh(held);
    await act(async () => {
      typeWhileHeld(view);
    });
    await act(async () => {
      held.profiles[retry].resolve(acknowledgedCard());
    });
    await flush();
    stayedWithDraft(view, held, 1);
    view.unmount();
  });

  it('offers Check again after a save that overlaps an older check', async () => {
    const { held, view } = await openStored();
    await saveAcknowledged(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    const check = () => Array.from(view.container.querySelectorAll('button')).find((button) => /Check again|Checking the saved card/.test(button.textContent || ''));
    expect(check()?.hasAttribute('disabled')).toBe(false);
    const before = held.profiles.length;
    await act(async () => {
      check()?.click();
    });
    await until(() => held.profiles.length > before);
    await act(async () => {
      typeWhileHeld(view);
    });
    const cancel = Array.from(view.container.querySelectorAll('button')).find((button) => button.textContent === 'Cancel');
    expect(cancel?.hasAttribute('disabled')).toBe(false);
    const again = saveButton(view);
    expect(again?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      again?.click();
    });
    await until(() => held.updates.length === 2 && held.profiles.length > before + 1);
    await act(async () => {
      held.profiles[held.profiles.length - 1].reject(unavailable(held.profiles[held.profiles.length - 1].config));
    });
    await act(async () => {
      held.profiles[before].resolve(acknowledgedCard());
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(profileOf()?.candidate_civil_id).toBe('290010113055');
    expect(held.updates).toHaveLength(2);
    expect(held.updates[1].body).toContain('290010113055');
    expect(view.pushes).toEqual([]);
    const retry = check();
    expect(retry?.textContent || '').toContain('Check again');
    expect(retry?.hasAttribute('disabled')).toBe(false);
    const reads = held.profiles.length;
    await act(async () => {
      retry?.click();
    });
    await until(() => held.profiles.length > reads);
    expect(held.updates).toHaveLength(2);
    view.unmount();
  });

  it('shows Arabic recovery from the opening of the editor', async () => {
    const copy = JSON.parse(readFileSync('public/locales/ar/translation.json', 'utf8')) as Record<string, string>;
    const saved = 'تم حفظ بيانات بطاقتك المدنية، لكن تعذّر تحديث الملف الشخصي. لا تزال البيانات التي أدخلتها ظاهرة هنا.';
    const again = 'تحقّق مرة أخرى';
    i18n.addResourceBundle('ar', 'translation', copy, true, true);
    await act(async () => {
      await i18n.changeLanguage('ar');
    });
    const { held, view } = await openStored();
    const button = Array.from(view.container.querySelectorAll('button')).find((item) => (item.textContent || '').includes('حفظ التغييرات'));
    expect(button?.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      button?.click();
    });
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    expect(view.container.textContent || '').toContain(saved);
    const check = Array.from(view.container.querySelectorAll('button')).find((item) => (item.textContent || '').includes(again));
    expect(check?.hasAttribute('disabled')).toBe(false);
    const reads = held.profiles.length;
    await act(async () => {
      check?.click();
    });
    await until(() => held.profiles.length > reads);
    await act(async () => {
      held.profiles[reads].resolve(storedCard());
    });
    await flush();
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    expect(savedTitles).toContain('تم حفظ البطاقة المدنية');
    view.unmount();
    await i18n.changeLanguage('en');
    i18n.removeResourceBundle('ar', 'translation');
  });

  it.each(['front', 'back', 'both', 'staff', '503', 'other-side'] as const)(
    'independent second save omits acknowledged files (%s)', async (kind) => {
      const { held, view } = await openStored();
      const pick = async (side: 'front' | 'back', name: string) => {
        const input = view.container.querySelector('#' + side + 'IdReplace, #' + side + 'IdReplaceFailed') as HTMLInputElement;
        await act(async () => { fireEvent.change(input, { target: { files: [photo(name)] } }); });
      };
      const setExpiry = async (value: string) => {
        const api = formApi(view.container);
        await act(async () => {
          api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry(value), { shouldValidate: true });
          await api.trigger();
        });
      };
      if (kind !== 'back') await pick('front', 'a.png');
      if (kind === 'back' || kind === 'both') await pick('back', 'b.png');
      const number = view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement;
      await act(async () => { fireEvent.change(number, { target: { value: '290010113031' } }); });
      await setExpiry('2031-01-01');
      await act(async () => { saveButton(view)!.click(); });
      await until(() => held.updates.length === 1 && held.profiles.length === 2);
      const first = new URLSearchParams(held.updates[0].body);
      const sent = uploadControl.started.slice();
      const ack = {
        ...storedCard(), candidate_civil_id: '290010113031', candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: kind === 'staff' ? 'staff-later.png' : first.get('civil_photo_front') || 'old-front.png',
        candidate_civil_photo_back: first.get('civil_photo_back') || 'old-back.png',
      };
      await act(async () => { fireEvent.change(number, { target: { value: '290010113055' } }); });
      if (kind === 'other-side') {
        await pick('back', 'later.png');
        await setExpiry('2034-01-01');
      }
      await act(async () => {
        if (kind === '503') held.profiles[1].reject(unavailable(held.profiles[1].config));
        else held.profiles[1].resolve(ack);
      });
      await flush();
      expect(view.pushes).toEqual([]);
      expect(number.value).toBe('290010113055');
      expect(profileOf()?.candidate_civil_photo_front).toBe(ack.candidate_civil_photo_front);
      expect(saveButton(view)?.disabled).toBe(false);
      await act(async () => { saveButton(view)!.click(); });
      await until(() => held.updates.length === 2);
      const second = new URLSearchParams(held.updates[1].body);
      view.unmount();
      expect(second.get('civil_id')).toBe('290010113055');
      expect(second.get('civil_expiry_date')).toBe(kind === 'other-side' ? '2034-01-01' : '2031-01-01');
      expect(second.has('civil_photo_front')).toBe(false);
      expect(second.has('civil_photo_back')).toBe(kind === 'other-side');
      expect(uploadControl.started).toEqual(kind === 'other-side' ? [...sent, 'later.png'] : sent);
    },
  );

  function checkAgain(view: ReturnType<typeof renderEditor>) {
    return Array.from(view.container.querySelectorAll('button')).find((button) => /Check again/.test(button.textContent || ''));
  }

  function removeControl(view: ReturnType<typeof renderEditor>, side: 'front' | 'back') {
    const buttons = Array.from(view.container.querySelectorAll('button')).filter((button) => /^Remove$|Remove$/.test((button.textContent || '').trim()) || (button.textContent || '').includes('Remove'));
    const photoButtons = buttons.filter((button) => /Remove/.test(button.textContent || '') && !/Keep original/.test(button.textContent || ''));
    return side === 'front' ? photoButtons[0] : photoButtons[1];
  }

  function imageSources(view: ReturnType<typeof renderEditor>) {
    return Array.from(view.container.querySelectorAll('img')).map((img) => img.getAttribute('src') || '');
  }

  async function failRefresh(held: ReturnType<typeof holdAccount>) {
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
  }

  function savedRenewalCard() {
    return {
      ...storedCard(),
      candidate_civil_id: '290010113031',
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'new-front.png',
    };
  }

  it.each(['front', 'back'] as const)('keeps a removed %s empty when an older card check returns', async (side) => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await failRefresh(held);
    const before = held.profiles.length;
    await act(async () => {
      checkAgain(view)?.click();
    });
    await until(() => held.profiles.length > before);
    await act(async () => {
      removeControl(view, side)?.click();
    });
    await flush();
    const kept = side === 'front' ? 'candidate_civil_photo_back' : 'candidate_civil_photo_front';
    const cleared = side === 'front' ? 'candidate_civil_photo_front' : 'candidate_civil_photo_back';
    expect(profileOf()?.[cleared] ?? '').toBe('');
    expect(profileOf()?.[kept]).toBe(side === 'front' ? 'old-back.png' : 'new-front.png');
    const savedBefore = savedTitles.filter((title) => title === 'Civil ID saved').length;
    await act(async () => {
      held.profiles[before].resolve(savedRenewalCard());
    });
    await flush();
    expect(profileOf()?.[cleared] ?? '').toBe('');
    expect(profileOf()?.[kept]).toBe(side === 'front' ? 'old-back.png' : 'new-front.png');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(savedBefore);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('completes a card check started after a photo removal', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await failRefresh(held);
    const stale = held.profiles.length;
    await act(async () => {
      checkAgain(view)?.click();
    });
    await until(() => held.profiles.length > stale);
    await act(async () => {
      removeControl(view, 'front')?.click();
    });
    await flush();
    await act(async () => {
      held.profiles[stale].resolve(savedRenewalCard());
    });
    await flush();
    expect(view.pushes).toEqual([]);
    expect(profileOf()?.candidate_civil_photo_front ?? '').toBe('');
    const next = held.profiles.length;
    await act(async () => {
      checkAgain(view)?.click();
    });
    await until(() => held.profiles.length > next);
    await act(async () => {
      held.profiles[next].resolve({
        ...savedRenewalCard(),
        candidate_civil_photo_front: '',
      });
    });
    await flush();
    expect(profileOf()?.candidate_civil_photo_front ?? '').toBe('');
    expect(profileOf()?.candidate_civil_photo_back).toBe('old-back.png');
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  async function typeId(view: ReturnType<typeof renderEditor>, value: string) {
    const input = view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value } });
    });
  }

  it('shows a newer saved back while a typed number stays', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await typeId(view, '290010113055');
    await act(async () => {
      held.profiles[1].resolve({
        ...storedCard(),
        candidate_civil_id: '290010113031',
        candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: 'new-front.png',
        candidate_civil_photo_back: 'staff-back.png',
      });
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(imageSources(view).some((src) => src.includes('new-front.png'))).toBe(true);
    expect(imageSources(view).some((src) => src.includes('staff-back.png'))).toBe(true);
    expect(imageSources(view).some((src) => src.includes('old-back.png'))).toBe(false);
    expect(profileOf()?.candidate_civil_photo_back).toBe('staff-back.png');
    expect(view.pushes).toEqual([]);
    view.unmount();
  });

  it('shows a newer saved front while a typed number stays', async () => {
    const { held, view } = await openStored();
    await act(async () => {
      fireEvent.change(view.container.querySelector('#backIdReplace, #backIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('new-back.png')] },
      });
    });
    const api = formApi(view.container);
    await act(async () => {
      api.setValue('candidate_civil_id', '290010113031', { shouldValidate: true });
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2031-01-01'), { shouldValidate: true });
      await api.trigger();
    });
    await act(async () => {
      saveButton(view)?.click();
    });
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await typeId(view, '290010113055');
    await act(async () => {
      held.profiles[1].resolve({
        ...storedCard(),
        candidate_civil_id: '290010113031',
        candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: 'staff-front.png',
        candidate_civil_photo_back: 'new-back.png',
      });
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(imageSources(view).some((src) => src.includes('staff-front.png'))).toBe(true);
    expect(imageSources(view).some((src) => src.includes('new-back.png'))).toBe(true);
    expect(imageSources(view).some((src) => src.includes('old-front.png'))).toBe(false);
    expect(view.pushes).toEqual([]);
    view.unmount();
  });

  it('keeps a later local photo when the other side refreshes', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    await act(async () => {
      fireEvent.change(view.container.querySelector('#backIdReplace, #backIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('later-back.png')] },
      });
    });
    await typeId(view, '290010113055');
    await act(async () => {
      held.profiles[1].resolve({
        ...storedCard(),
        candidate_civil_id: '290010113031',
        candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: 'new-front.png',
        candidate_civil_photo_back: 'staff-back.png',
      });
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113055');
    expect(view.container.querySelector('img[src^="blob:"]')).toBeTruthy();
    expect(imageSources(view).some((src) => src.includes('staff-back.png'))).toBe(false);
    expect(imageSources(view).some((src) => src.includes('new-front.png'))).toBe(true);
    expect(view.pushes).toEqual([]);
    view.unmount();
  });

  it('restores Check again when a rejected save returns to the last acknowledged number', async () => {
    const { held, view } = await openStored();
    await saveRenewal(view);
    await failRefresh(held);
    expect(checkAgain(view)?.hasAttribute('disabled')).toBe(false);
    await typeId(view, '290010113099');
    held.rejectSaves = true;
    const writes = held.updates.length;
    await act(async () => {
      saveButton(view)?.click();
    });
    await until(() => held.updates.length > writes);
    await flush();
    await typeId(view, '290010113031');
    const restored = checkAgain(view);
    expect(restored).toBeTruthy();
    expect(restored?.hasAttribute('disabled')).toBe(false);
    const reads = held.profiles.length;
    await act(async () => {
      restored?.click();
    });
    await until(() => held.profiles.length > reads);
    expect(held.updates).toHaveLength(writes + 1);
    await act(async () => {
      held.profiles[reads].resolve({
        ...storedCard(),
        candidate_civil_id: '290010113031',
        candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: 'new-front.png',
      });
    });
    await flush();
    expect(savedTitles.filter((title) => title === 'Civil ID saved')).toHaveLength(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(writes + 1);
    view.unmount();
  });

  it('enables Check again after a replacement is discarded', async () => {
    const { held, view } = await openStored();
    await act(async () => {
      fireEvent.change(view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('front-a.png')] },
      });
    });
    const api = formApi(view.container);
    await act(async () => {
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2031-01-01'), { shouldValidate: true });
      await api.trigger();
    });
    await act(async () => {
      saveButton(view)?.click();
    });
    await until(() => held.updates.length === 1 && held.profiles.length === 2);
    const keep = () => Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    await act(async () => {
      keep()?.click();
    });
    await act(async () => {
      fireEvent.change(view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('front-b.png')] },
      });
    });
    await act(async () => {
      held.profiles[1].reject(unavailable(held.profiles[1].config));
    });
    await flush();
    await act(async () => {
      keep()?.click();
    });
    await flush();
    expect(checkAgain(view)?.hasAttribute('disabled')).toBe(false);
    const sent = uploadControl.started.slice();
    await typeId(view, '290010113055');
    await act(async () => {
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2031-01-01'), { shouldValidate: true });
      await api.trigger();
    });
    await act(async () => {
      saveButton(view)?.click();
    });
    await until(() => held.updates.length === 2);
    const second = new URLSearchParams(held.updates[1].body);
    expect(second.has('civil_photo_front')).toBe(false);
    expect(second.has('civil_photo_back')).toBe(false);
    expect(uploadControl.started).toEqual(sent);
    view.unmount();
  });

  it('keeps an edited number when the original photo is kept', async () => {
    const { held, view } = await openStored();
    await typeId(view, '290010113077');
    await act(async () => {
      fireEvent.change(view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('replacement.png')] },
      });
    });
    const keep = Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    await act(async () => {
      keep?.click();
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113077');
    expect(expiryText(view.container)).toBe('14/10/2028');
    expect(held.updates).toHaveLength(0);
    expect(view.container.querySelector('img[src^="blob:"]')).toBeNull();
    expect(imageSources(view).some((src) => src.includes('old-front.png'))).toBe(true);
    view.unmount();
  });

  it('disables Save once the stored card has expired in Kuwait', async () => {
    vi.setSystemTime(new Date('2028-10-13T21:00:01.000Z'));
    const { held, view } = await openStored();
    expect(saveButton(view)?.hasAttribute('disabled')).toBe(true);
    expect(view.container.textContent || '').toContain('This Civil ID is expired');
    expect(held.updates).toHaveLength(0);
    view.unmount();
  });

  it('keeps an edited number when the saved expiry is empty', async () => {
    signIn('token-a', {
      ...storedCard(),
      candidate_civil_expiry_date: null,
    });
    const held = holdAccount();
    const view = renderEditor('/civil-id?from=profile');
    await until(() => held.profiles.length === 1);
    held.profiles[0].resolve({
      ...storedCard(),
      candidate_civil_expiry_date: null,
    });
    await flush();
    await typeId(view, '290010113077');
    await act(async () => {
      fireEvent.change(view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement, {
        target: { files: [photo('replacement.png')] },
      });
    });
    const keep = Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    await act(async () => {
      keep?.click();
    });
    await flush();
    expect(civilIdValue(view.container)).toBe('290010113077');
    expect(expiryText(view.container)).toBe('');
    expect(held.updates).toHaveLength(0);
    view.unmount();
  });
});
