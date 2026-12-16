import { act, fireEvent, render } from '@testing-library/react';
import { AxiosError } from 'axios';
import React, { useEffect, useRef } from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { internetOffline$, userLogout$ } from '../src/providers/event.service';
import { profile } from '../src/providers/logged-in/account.service';
import { dateForStoredCivilExpiry } from '../src/providers/logged-in/civil-id-display';
import { useAlertDialog } from '../src/hooks/use-alert-dialog';
import { useToast } from '../src/hooks/use-toast';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import CivilIdPage from '../src/pages/(auth)/civil-id/page';
import ObjectivePage from '../src/pages/(auth)/objective/page';

const uploadControl = vi.hoisted(() => ({
  holdNames: new Set<string>(),
  pending: [] as Array<{ name: string; release: () => void; reject: (error: unknown) => void }>,
  started: [] as string[],
}));

vi.mock('../src/providers/logged-in/aws.service', () => ({
  uploadFileToTempS3: (file: File) => ({
    on() {
      return this;
    },
    done: () => {
      uploadControl.started.push(file.name);
      const payload = {
        Key: file.name,
        Location: 'http://127.0.0.1:22180/' + file.name,
        Bucket: 'local',
      };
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
const savedTitles: string[] = [];
const savedAlerts: string[] = [];
const seenToastIds = new Set<string>();
const seenAlertIds = new Set<string>();

type HeldCall = {
  body: string;
  authorization: string;
  config: unknown;
  resolve: (data: unknown) => void;
  reject: (error: unknown) => void;
};

const pendingObjectives: HeldCall[] = [];
const pendingPhotoCalls: HeldCall[] = [];

function authorizationOf(config: { headers?: { get?: (name: string) => unknown; Authorization?: unknown; authorization?: unknown } }) {
  const headers = config.headers;
  if (headers && typeof headers.get === 'function') {
    return String(headers.get('Authorization') || headers.get('authorization') || '');
  }
  return String(headers?.Authorization || headers?.authorization || '');
}

function bodyOf(config: { data?: unknown }) {
  return typeof config.data === 'string' ? config.data : JSON.stringify(config.data ?? '');
}

function httpOk(config: unknown, data: unknown) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
}

function networkError(config: unknown) {
  return new AxiosError('Network Error', AxiosError.ERR_NETWORK, config as never);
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

function unauthorized(config: unknown) {
  return new AxiosError(
    'unauthorized',
    AxiosError.ERR_BAD_REQUEST,
    config as never,
    {},
    { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config } as never,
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
    candidate_email: 'qa.a2.owner.a@example.test',
    candidate_objective: 'A original',
    candidate_civil_id: '290010112345',
    candidate_civil_expiry_date: '2030-01-01',
    candidate_civil_photo_front: 'front-original.png',
    candidate_civil_photo_back: 'back-original.png',
  };
}

function studentB() {
  return {
    candidate_id: 79,
    candidate_name: 'Student B',
    candidate_email: 'qa.a2.owner.b@example.test',
    candidate_objective: 'B original',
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

function capture(subject: { subscribe: (fn: () => void) => { unsubscribe: () => void } }) {
  let count = 0;
  const subscription = subject.subscribe(() => {
    count += 1;
  });
  return {
    count: () => count,
    stop: () => subscription.unsubscribe(),
  };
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

function renderEditor(path: string, page: React.ComponentType, search: string) {
  const pushes: string[] = [];
  const life = new DefaultIonLifeCycleContext();
  window.history.pushState({}, '', search);
  const view = render(React.createElement(Provider, { store },
    React.createElement(ToastProbe),
    React.createElement(AlertProbe),
    React.createElement(MemoryRouter, { initialEntries: [path] },
      React.createElement(Switch, null,
        React.createElement(Route, {
          path,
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
            }, React.createElement(page))),
        }),
      ),
    ),
  ));
  return { ...view, pushes, life };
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

function saveIsBusy(container: HTMLElement) {
  return !!container.querySelector('button [role="status"]');
}

function expiryText(container: HTMLElement) {
  const dated = Array.from(container.querySelectorAll('input')).find((input) => /\d{2}\/\d{2}\/\d{4}/.test(input.value));
  return dated?.value ?? '';
}

function imageSources(container: HTMLElement) {
  return Array.from(container.querySelectorAll('img')).map((image) => image.getAttribute('src') || '');
}

function successCount() {
  return savedTitles.filter((title) => title === 'Civil ID saved').length;
}

function profileOf() {
  return store.getState().user.user as Record<string, unknown>;
}

function holdAccount() {
  const profiles: Array<{ resolve: (data: unknown) => void; reject: (error: unknown) => void; config: unknown }> = [];
  const updates: HeldCall[] = [];
  const objectives: HeldCall[] = [];
  const photos: HeldCall[] = [];
  axios.defaults.adapter = (config) => {
    const url = String(config.url);
    const call: HeldCall = {
      body: bodyOf(config),
      authorization: authorizationOf(config),
      config,
      resolve: (_data: unknown) => undefined,
      reject: (_error: unknown) => undefined,
    };
    if (url.includes('update-civil-id-expiry-date')) {
      return new Promise((resolve, reject) => {
        call.resolve = (data) => resolve(httpOk(config, data));
        call.reject = reject;
        updates.push(call);
        resolve(httpOk(config, {
          operation: 'success',
          message: 'Candidate Civil ID Info Updated Successfully',
        }));
      });
    }
    if (url.includes('update-objective')) {
      return new Promise((resolve, reject) => {
        call.resolve = (data) => resolve(httpOk(config, data));
        call.reject = reject;
        objectives.push(call);
        pendingObjectives.push(call);
      });
    }
    if (url.includes('update-civil-photo-') || url.includes('remove-civil-photo-')) {
      return new Promise((resolve, reject) => {
        call.resolve = (data) => resolve(httpOk(config, data));
        call.reject = reject;
        photos.push(call);
        pendingPhotoCalls.push(call);
      });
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
    if (url.includes('work-history')) {
      return Promise.resolve(httpOk(config, []));
    }
    return Promise.resolve(httpOk(config, {}));
  };
  return { profiles, updates, objectives, photos };
}

async function openCivil(held: ReturnType<typeof holdAccount>, record: Record<string, unknown>) {
  const index = held.profiles.length;
  const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=profile');
  await until(() => held.profiles.length > index);
  held.profiles[index].resolve(record);
  await flush();
  return view;
}

async function choosePhoto(view: ReturnType<typeof renderEditor>, selector: string, fileName: string) {
  const input = view.container.querySelector(selector) as HTMLInputElement;
  expect(input).toBeTruthy();
  await act(async () => {
    fireEvent.change(input, { target: { files: [photo(fileName)] } });
  });
}

async function saveRenewal(
  view: ReturnType<typeof renderEditor>,
  expiry: string,
  files: { front?: string; back?: string },
) {
  if (files.front) {
    await choosePhoto(view, '#frontIdReplace, #frontIdReplaceFailed', files.front);
  }
  if (files.back) {
    await choosePhoto(view, '#backIdReplace, #backIdReplaceFailed', files.back);
  }
  const api = formApi(view.container);
  await act(async () => {
    api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry(expiry), { shouldValidate: true });
    await api.trigger();
  });
  await act(async () => {
    submitForm(view.container);
  });
  await flush();
}

async function submitObjective(view: ReturnType<typeof renderEditor>, text: string) {
  const api = formApi(view.container);
  await act(async () => {
    api.setValue('objective', text, { shouldValidate: true });
    await api.trigger();
  });
  await act(async () => {
    submitForm(view.container);
  });
  await flush();
}

beforeEach(() => {
  savedTitles.length = 0;
  savedAlerts.length = 0;
  seenToastIds.clear();
  seenAlertIds.clear();
  uploadControl.holdNames.clear();
  uploadControl.pending.splice(0);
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
  pendingObjectives.splice(0).forEach((call) => call.resolve({ operation: 'success', message: 'drained' }));
  pendingPhotoCalls.splice(0).forEach((call) => call.resolve({ operation: 'success', message: 'drained' }));
  signOut();
  axios.defaults.adapter = originalAdapter;
  uploadControl.holdNames.clear();
  uploadControl.pending.splice(0).forEach((item) => item.reject(new Error('cancelled')));
});

describe('queued objective writes stay with the student who started them', () => {
  async function queueSecondObjective(held: ReturnType<typeof holdAccount>, second: string) {
    signIn('token-a', studentA());
    const first = renderEditor('/objective', ObjectivePage, '/objective?from=profile');
    await submitObjective(first, 'A-first');
    await until(() => held.objectives.length === 1);
    first.unmount();
    const reopened = renderEditor('/objective', ObjectivePage, '/objective?from=profile');
    await submitObjective(reopened, second);
    expect(held.objectives).toHaveLength(1);
    expect(held.objectives[0].body).toContain('A-first');
    expect(held.objectives[0].authorization).toContain('token-a');
    return reopened;
  }

  it('sends the later objective under student A only after the first response', async () => {
    const held = holdAccount();
    const reopened = await queueSecondObjective(held, 'A-later');
    held.objectives[0].resolve({ operation: 'success', message: 'ok' });
    await until(() => held.objectives.length === 2);
    expect(held.objectives[1].body).toContain('A-later');
    expect(held.objectives[1].authorization).toContain('token-a');
    expect(held.objectives[1].authorization).not.toContain('token-b');
    held.objectives[1].resolve({ operation: 'success', message: 'ok' });
    await flush();
    expect(profileOf().candidate_objective).toBe('A-later');
    reopened.unmount();
  });

  async function studentBFinishesWhileAIsHeld(held: ReturnType<typeof holdAccount>) {
    const reopened = await queueSecondObjective(held, 'A-later');
    reopened.unmount();
    signOut();
    signIn('token-b', studentB());
    const studentBPage = renderEditor('/objective', ObjectivePage, '/objective?from=profile');
    await submitObjective(studentBPage, 'B-own');
    await until(() => held.objectives.some((call) => call.body.includes('B-own')));
    const own = held.objectives.filter((call) => call.body.includes('B-own'));
    expect(held.objectives.filter((call) => call.body.includes('A-later'))).toEqual([]);
    expect(own).toHaveLength(1);
    expect(own[0].authorization).toContain('token-b');
    expect(held.objectives[0].body).toContain('A-first');
    expect(held.objectives[0].authorization).toContain('token-a');
    own[0].resolve({ operation: 'success', message: 'ok' });
    await flush();
    expect(profileOf().candidate_objective).toBe('B-own');
    expect(studentBPage.pushes).toEqual(['/profile']);
    return studentBPage;
  }

  it('lets student B finish an objective save before student A response is released', async () => {
    const held = holdAccount();
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const studentBPage = await studentBFinishesWhileAIsHeld(held);
    const pushes = studentBPage.pushes.length;
    held.objectives[0].resolve({ operation: 'success', message: 'ok' });
    await flush();
    expect(held.objectives.filter((call) => call.body.includes('A-later'))).toEqual([]);
    expect(held.objectives.filter((call) => call.body.includes('B-own'))).toHaveLength(1);
    expect(profileOf().candidate_objective).toBe('B-own');
    expect(profileOf().candidate_id).toBe(79);
    expect(savedAlerts).toEqual([]);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(studentBPage.pushes).toHaveLength(pushes);
    expect(store.getState().auth.token).toBe('token-b');
    offline.stop();
    logouts.stop();
    studentBPage.unmount();
  });

  it('keeps student B objective when student A held response fails after B has saved', async () => {
    const held = holdAccount();
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const studentBPage = await studentBFinishesWhileAIsHeld(held);
    held.objectives[0].resolve({ operation: 'error', message: 'Could not save' });
    await flush();
    expect(held.objectives.filter((call) => call.body.includes('A-later'))).toEqual([]);
    expect(profileOf().candidate_objective).toBe('B-own');
    expect(savedAlerts).toEqual([]);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-b');
    offline.stop();
    logouts.stop();
    studentBPage.unmount();
  });

  it('keeps student B signed in when student A held response returns 401', async () => {
    const held = holdAccount();
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const studentBPage = await studentBFinishesWhileAIsHeld(held);
    held.objectives[0].reject(unauthorized(held.objectives[0].config));
    await flush();
    expect(held.objectives.filter((call) => call.body.includes('A-later'))).toEqual([]);
    expect(profileOf().candidate_objective).toBe('B-own');
    expect(savedAlerts).toEqual([]);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-b');
    expect(store.getState().auth.isAuthenticated).toBe(true);
    offline.stop();
    logouts.stop();
    studentBPage.unmount();
  });

  it('does not send student A text when student B is signed in and the first response fails', async () => {
    const held = holdAccount();
    const reopened = await queueSecondObjective(held, 'A-later');
    reopened.unmount();
    signOut();
    signIn('token-b', studentB());
    held.objectives[0].resolve({ operation: 'error', message: 'Could not save' });
    await flush();
    expect(held.objectives.filter((call) => call.body.includes('A-later'))).toEqual([]);
    expect(held.objectives.every((call) => call.authorization.includes('token-a'))).toBe(true);
    expect(savedAlerts).toEqual([]);
    expect(profileOf().candidate_objective).toBe('B original');
  });

  it('does not send the queued objective after logout', async () => {
    const held = holdAccount();
    const reopened = await queueSecondObjective(held, 'A-later');
    reopened.unmount();
    signOut();
    held.objectives[0].resolve({ operation: 'success', message: 'ok' });
    await flush();
    expect(held.objectives).toHaveLength(1);
    expect(held.objectives[0].authorization).toContain('token-a');
    expect(store.getState().auth.token).toBeNull();
  });

  it('still retries the same student after the first objective is rejected', async () => {
    const held = holdAccount();
    const reopened = await queueSecondObjective(held, 'A-later');
    held.objectives[0].resolve({ operation: 'error', message: 'Try again' });
    await until(() => held.objectives.length === 2);
    expect(savedAlerts).toEqual([]);
    expect(held.objectives[1].body).toContain('A-later');
    expect(held.objectives[1].authorization).toContain('token-a');
    held.objectives[1].resolve({ operation: 'success', message: 'ok' });
    await flush();
    expect(profileOf().candidate_objective).toBe('A-later');
    reopened.unmount();
  });

  it('does not emit a network or session event for an older objective once a newer edit is pending', async () => {
    const held = holdAccount();
    const reopened = await queueSecondObjective(held, 'A-later');
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    held.objectives[0].reject(networkError(held.objectives[0].config));
    await until(() => held.objectives.length === 2);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(savedAlerts).toEqual([]);
    expect(held.objectives[1].authorization).toContain('token-a');
    held.objectives[1].resolve({ operation: 'success', message: 'ok' });
    await flush();
    offline.stop();
    logouts.stop();
    reopened.unmount();
  });

  it('does not log out for an older objective 401 once a newer edit is pending', async () => {
    const held = holdAccount();
    const reopened = await queueSecondObjective(held, 'A-later');
    const logouts = capture(userLogout$);
    held.objectives[0].reject(unauthorized(held.objectives[0].config));
    await until(() => held.objectives.length === 2);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-a');
    expect(savedAlerts).toEqual([]);
    held.objectives[1].resolve({ operation: 'success', message: 'ok' });
    await flush();
    logouts.stop();
    reopened.unmount();
  });

  it('still reports a network error for the objective edit the student is waiting on', async () => {
    signIn('token-a', studentA());
    const held = holdAccount();
    const view = renderEditor('/objective', ObjectivePage, '/objective?from=profile');
    const offline = capture(internetOffline$);
    await submitObjective(view, 'A-only');
    await until(() => held.objectives.length === 1);
    held.objectives[0].reject(networkError(held.objectives[0].config));
    await flush();
    expect(offline.count()).toBeGreaterThan(0);
    expect(savedAlerts.length).toBeGreaterThan(0);
    offline.stop();
    view.unmount();
  });

  it('refuses to attach another student authorization to a write owned by the previous sign-in', async () => {
    signIn('token-a', studentA());
    let sent = 0;
    let attached = '';
    axios.defaults.adapter = (config) => {
      sent += 1;
      attached = authorizationOf(config);
      return Promise.resolve(httpOk(config, { operation: 'success' }));
    };
    signOut();
    signIn('token-b', studentB());
    const logouts = capture(userLogout$);
    const offline = capture(internetOffline$);
    await expect(axios.post('/account/update-objective', { objective: 'A-later' }, {
      ownedSessionToken: 'token-a',
    } as never)).rejects.toBeTruthy();
    expect(sent).toBe(0);
    expect(attached).not.toContain('token-b');
    expect(logouts.count()).toBe(0);
    expect(offline.count()).toBe(0);
    logouts.stop();
    offline.stop();
  });
});

describe('a superseded Civil ID renewal starts no further upload or update', () => {
  it('does not submit the older renewal after its first photo upload is released', async () => {
    signIn('token-a', studentA());
    uploadControl.holdNames.add('one.png');
    const held = holdAccount();
    const first = await openCivil(held, studentA());
    await saveRenewal(first, '2031-01-01', { front: 'one.png' });
    await until(() => uploadControl.started.includes('one.png') && held.updates.length === 0);
    first.unmount();
    const second = await openCivil(held, studentA());
    await saveRenewal(second, '2032-01-01', { front: 'two.png' });
    const followUp = held.profiles.length - 1;
    await until(() => held.updates.some((call) => call.body.includes('2032-01-01')) && held.profiles.length > followUp);
    held.profiles[followUp].resolve({
      ...studentA(),
      candidate_civil_expiry_date: '2032-01-01',
      candidate_civil_photo_front: 'two.png',
    });
    await flush();
    const older = uploadControl.pending.find((item) => item.name === 'one.png');
    expect(older).toBeTruthy();
    await act(async () => {
      older?.release();
    });
    await flush();
    expect(held.updates.map((call) => call.body).join('\n')).not.toContain('2031-01-01');
    expect(held.updates.filter((call) => call.body.includes('2032-01-01'))).toHaveLength(1);
    expect(held.updates.every((call) => call.authorization.includes('token-a'))).toBe(true);
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    second.unmount();
  });

  it('does not start the older renewal remaining side after a newer card is saved', async () => {
    signIn('token-a', studentA());
    uploadControl.holdNames.add('one-front.png');
    const held = holdAccount();
    const first = await openCivil(held, studentA());
    await saveRenewal(first, '2031-01-01', { front: 'one-front.png', back: 'one-back.png' });
    await until(() => uploadControl.started.includes('one-front.png'));
    expect(uploadControl.started).not.toContain('one-back.png');
    first.unmount();
    const second = await openCivil(held, studentA());
    await saveRenewal(second, '2032-01-01', { front: 'two-front.png', back: 'two-back.png' });
    const followUp = held.profiles.length - 1;
    await until(() => held.updates.some((call) => call.body.includes('2032-01-01')));
    held.profiles[followUp].resolve({
      ...studentA(),
      candidate_civil_expiry_date: '2032-01-01',
      candidate_civil_photo_front: 'two-front.png',
      candidate_civil_photo_back: 'two-back.png',
    });
    await flush();
    await act(async () => {
      uploadControl.pending.find((item) => item.name === 'one-front.png')?.release();
    });
    await flush();
    expect(uploadControl.started.filter((name) => name === 'one-back.png')).toEqual([]);
    expect(held.updates.map((call) => call.body).join('\n')).not.toContain('2031-01-01');
    expect(profileOf().candidate_civil_photo_back).toBe('two-back.png');
    second.unmount();
  });

  it('does not submit the held renewal after a different student signs in', async () => {
    signIn('token-a', studentA());
    uploadControl.holdNames.add('one.png');
    const held = holdAccount();
    const first = await openCivil(held, studentA());
    await saveRenewal(first, '2031-01-01', { front: 'one.png' });
    await until(() => uploadControl.pending.some((item) => item.name === 'one.png'));
    first.unmount();
    signOut();
    signIn('token-b', studentB());
    await act(async () => {
      uploadControl.pending.find((item) => item.name === 'one.png')?.release();
    });
    await flush();
    expect(held.updates).toEqual([]);
    expect(profileOf().candidate_id).toBe(79);
    expect(profileOf().candidate_civil_expiry_date).toBe('2034-01-01');
  });

  it('does not submit the older renewal when the newer attempt fails', async () => {
    signIn('token-a', studentA());
    uploadControl.holdNames.add('one.png');
    const held = holdAccount();
    const original = axios.defaults.adapter;
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('update-civil-id-expiry-date') && bodyOf(config).includes('2032-01-01')) {
        held.updates.push({
          body: bodyOf(config),
          authorization: authorizationOf(config),
          config,
          resolve: () => undefined,
          reject: () => undefined,
        });
        return Promise.resolve(httpOk(config, { operation: 'error', message: 'rejected' }));
      }
      return original?.call(axios, config) as Promise<unknown>;
    };
    const first = await openCivil(held, studentA());
    await saveRenewal(first, '2031-01-01', { front: 'one.png' });
    await until(() => uploadControl.pending.some((item) => item.name === 'one.png'));
    first.unmount();
    const second = await openCivil(held, studentA());
    await saveRenewal(second, '2032-01-01', { front: 'two.png' });
    await until(() => held.updates.some((call) => call.body.includes('2032-01-01')));
    await act(async () => {
      uploadControl.pending.find((item) => item.name === 'one.png')?.release();
    });
    await flush();
    expect(held.updates.map((call) => call.body).filter((body) => body.includes('2031-01-01'))).toEqual([]);
    second.unmount();
  });
});

describe('Civil ID refresh recovery keeps the newer card', () => {
  async function saveThenSupersede(
    held: ReturnType<typeof holdAccount>,
    options: { stored?: Record<string, unknown>; newer?: Record<string, unknown> } = {},
  ) {
    const stored = options.stored ?? studentA();
    signIn('token-a', stored);
    const view = await openCivil(held, stored);
    const saveProfile = held.profiles.length;
    await saveRenewal(view, '2031-01-01', { front: 'one.png' });
    await until(() => held.updates.length === 1 && held.profiles.length > saveProfile);
    const homeIndex = held.profiles.length;
    const home = profile();
    await until(() => held.profiles.length > homeIndex);
    const newer = options.newer ?? {
      ...studentA(),
      candidate_civil_expiry_date: '2032-01-01',
      candidate_civil_photo_front: 'front-new.png',
      candidate_civil_photo_back: 'back-new.png',
    };
    held.profiles[homeIndex].resolve(newer);
    const loaded = await home;
    store.dispatch(setUser({ user: loaded }));
    held.profiles[saveProfile].resolve({
      ...stored,
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'one.png',
      candidate_civil_photo_back: 'back-original.png',
    });
    await until(() => held.profiles.length > homeIndex + 1);
    return { view, extra: homeIndex + 1, newer };
  }

  async function recoverNewerCard(held: ReturnType<typeof holdAccount>, newerExpiry: string | null) {
    const stored = {
      ...studentA(),
      candidate_civil_expiry_date: '2028-10-14',
    };
    const newer = {
      ...studentA(),
      candidate_civil_expiry_date: newerExpiry,
      candidate_civil_photo_front: 'front-new.png',
      candidate_civil_photo_back: 'back-new.png',
    };
    const opened = await saveThenSupersede(held, { stored, newer });
    held.profiles[opened.extra].reject(unavailable(held.profiles[opened.extra].config));
    await flush();
    return opened.view;
  }

  async function openReopenedDraft(held: ReturnType<typeof holdAccount>) {
    const stored = { ...studentA(), candidate_civil_expiry_date: '2028-10-14' };
    const newer = {
      ...studentA(),
      candidate_civil_expiry_date: '2032-01-01',
      candidate_civil_photo_front: 'front-new.png',
      candidate_civil_photo_back: 'back-new.png',
    };
    const opened = await saveThenSupersede(held, { stored, newer });
    act(() => {
      opened.view.life.ionViewWillLeave();
      opened.view.life.ionViewWillEnter();
    });
    await flush();
    const dismiss = Array.from(opened.view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    if (dismiss) {
      await act(async () => {
        dismiss.click();
      });
      await flush();
    }
    await choosePhoto(opened.view, '#frontIdReplace, #frontIdReplaceFailed', 'draft-2034.png');
    const api = formApi(opened.view.container);
    await act(async () => {
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2034-12-01'), { shouldValidate: true });
      await api.trigger();
    });
    await flush();
    return opened;
  }

  async function expectKeptRecoveredCard(view: ReturnType<typeof renderEditor>, held: ReturnType<typeof holdAccount>) {
    const undo = Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    expect(undo).toBeTruthy();
    await act(async () => {
      undo?.click();
    });
    await flush();
    expect(expiryText(view.container)).toBe('01/01/2032');
    const restored = imageSources(view.container);
    expect(restored.some((src) => src.includes('front-new.png'))).toBe(true);
    expect(restored.some((src) => src.includes('back-new.png'))).toBe(true);
    expect(restored.some((src) => src.startsWith('blob:'))).toBe(false);
    expect(Array.from(view.container.querySelectorAll('input')).map((input) => input.value).join(' ')).toContain('290010112345');
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    const before = held.updates.length;
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.updates.length > before);
    const body = held.updates[before].body;
    expect(body).toContain('2032-01-01');
    expect(body).not.toContain('2028-10-14');
    expect(body).not.toContain('civil_photo_front');
    expect(body).not.toContain('civil_photo_back');
  }

  async function keepOriginalAfterReplace(view: ReturnType<typeof renderEditor>, side: 'front' | 'back', fileName: string) {
    const selector = side === 'front' ? '#frontIdReplace, #frontIdReplaceFailed' : '#backIdReplace, #backIdReplaceFailed';
    await choosePhoto(view, selector, fileName);
    const keep = Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    expect(keep).toBeTruthy();
    await act(async () => {
      keep?.click();
    });
    await flush();
  }

  it('does not restore the older card when the extra profile refresh fails', async () => {
    const held = holdAccount();
    const { view, extra } = await saveThenSupersede(held);
    expect(saveIsBusy(view.container)).toBe(true);
    held.profiles[extra].reject(networkError(held.profiles[extra].config));
    await flush();
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-new.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-new.png');
    expect(successCount()).toBe(0);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('confirms the open editor when a newer profile read overtakes the extra refresh', async () => {
    const held = holdAccount();
    const { view, extra, newer } = await saveThenSupersede(held);
    expect(saveIsBusy(view.container)).toBe(true);
    const overtake = held.profiles.length;
    const latest = profile();
    await until(() => held.profiles.length > overtake);
    held.profiles[overtake].resolve(newer);
    const loaded = await latest;
    store.dispatch(setUser({ user: loaded }));
    held.profiles[extra].resolve({
      ...studentA(),
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'one.png',
    });
    await flush();
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-new.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-new.png');
    expect(successCount()).toBe(1);
    expect(view.pushes).toEqual(['/profile']);
    expect(saveIsBusy(view.container)).toBe(false);
    const settled = held.profiles.length;
    await flush();
    expect(held.profiles.length).toBe(settled);
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('keeps the recovered expiry when Replace is followed by Keep original', async () => {
    const held = holdAccount();
    const view = await recoverNewerCard(held, '2032-01-01');
    expect(expiryText(view.container)).toBe('01/01/2032');
    expect(imageSources(view.container).some((src) => src.includes('front-new.png'))).toBe(true);
    expect(imageSources(view.container).some((src) => src.includes('back-new.png'))).toBe(true);
    expect((view.container.querySelector('input[name="candidate_civil_id"]') as HTMLInputElement | null)?.value
      || Array.from(view.container.querySelectorAll('input')).map((input) => input.value).join(' ')).toContain('290010112345');
    await keepOriginalAfterReplace(view, 'front', 'front-draft.png');
    expect(expiryText(view.container)).toBe('01/01/2032');
    expect(imageSources(view.container).some((src) => src.startsWith('blob:'))).toBe(false);
    expect(imageSources(view.container).some((src) => src.includes('front-new.png'))).toBe(true);
    const before = held.updates.length;
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.updates.length > before);
    const nextSave = held.updates[held.updates.length - 1].body;
    expect(nextSave).toContain('2032-01-01');
    expect(nextSave).not.toContain('2028-10-14');
    expect(nextSave).not.toContain('front-draft.png');
    view.unmount();
  });

  it('keeps the recovered expiry when the back photo is replaced and then kept', async () => {
    const held = holdAccount();
    const view = await recoverNewerCard(held, '2032-01-01');
    await keepOriginalAfterReplace(view, 'back', 'back-draft.png');
    expect(expiryText(view.container)).toBe('01/01/2032');
    expect(imageSources(view.container).some((src) => src.includes('back-new.png'))).toBe(true);
    const before = held.updates.length;
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.updates.length > before);
    const nextSave = held.updates[held.updates.length - 1].body;
    expect(nextSave).toContain('2032-01-01');
    expect(nextSave).not.toContain('2028-10-14');
    expect(nextSave).not.toContain('back-draft.png');
    view.unmount();
  });

  it('clears a missing recovered expiry instead of keeping the typed date', async () => {
    const held = holdAccount();
    const view = await recoverNewerCard(held, null);
    expect(expiryText(view.container)).toBe('');
    expect(view.container.textContent || '').toContain('Please add the expiry date.');
    await choosePhoto(view, '#frontIdReplace, #frontIdReplaceFailed', 'front-draft.png');
    const keep = Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    await act(async () => {
      keep?.click();
    });
    await flush();
    expect(expiryText(view.container)).toBe('');
    expect(view.container.textContent || '').toContain('Please add the expiry date.');
    expect(held.updates).toHaveLength(1);
    view.unmount();
  });

  it('does not replace a reopened draft when the earlier refresh fails', async () => {
    const held = holdAccount();
    const opened = await openReopenedDraft(held);
    held.profiles[opened.extra].reject(unavailable(held.profiles[opened.extra].config));
    await flush();
    expect(expiryText(opened.view.container)).toBe('01/12/2034');
    expect(imageSources(opened.view.container).some((src) => src.startsWith('blob:'))).toBe(true);
    expect(opened.view.pushes).toEqual([]);
    expect(successCount()).toBe(0);
    expect(held.updates).toHaveLength(1);
    await expectKeptRecoveredCard(opened.view, held);
    opened.view.unmount();
  });

  it('restores the newer card when Keep original follows a successful earlier refresh', async () => {
    const held = holdAccount();
    const opened = await openReopenedDraft(held);
    held.profiles[opened.extra].resolve(opened.newer);
    await flush();
    expect(expiryText(opened.view.container)).toBe('01/12/2034');
    expect(imageSources(opened.view.container).some((src) => src.startsWith('blob:'))).toBe(true);
    expect(opened.view.pushes).toEqual([]);
    expect(successCount()).toBe(0);
    await expectKeptRecoveredCard(opened.view, held);
    opened.view.unmount();
  });

  it('clears the cached expiry when the opening read has none', async () => {
    const held = holdAccount();
    const cached = { ...studentA(), candidate_civil_expiry_date: '2028-10-14' };
    signIn('token-a', cached);
    const view = await openCivil(held, {
      ...cached,
      candidate_civil_expiry_date: null,
      candidate_civil_photo_front: 'front-new.png',
      candidate_civil_photo_back: 'back-new.png',
    });
    expect(expiryText(view.container)).toBe('');
    expect(view.container.textContent || '').toContain('Please add the expiry date.');
    expect(imageSources(view.container).some((src) => src.includes('front-new.png'))).toBe(true);
    expect(imageSources(view.container).some((src) => src.includes('back-new.png'))).toBe(true);
    const blocked = Array.from(view.container.querySelectorAll('button')).find((button) => /Save changes/.test(button.textContent || ''));
    expect(blocked?.disabled).toBe(true);
    await act(async () => {
      submitForm(view.container);
    });
    await flush();
    expect(held.updates).toHaveLength(0);
    const api = formApi(view.container);
    await act(async () => {
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2033-06-01'), { shouldValidate: true });
      await api.trigger();
    });
    await flush();
    const retry = Array.from(view.container.querySelectorAll('button')).find((button) => /Save changes/.test(button.textContent || ''));
    expect(retry?.disabled).toBe(false);
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.updates.length === 1);
    expect(held.updates[0].body).toContain('2033-06-01');
    expect(held.updates[0].body).not.toContain('2028-10-14');
    expect(held.updates[0].body).not.toContain('civil_photo_front');
    expect(held.updates[0].body).not.toContain('civil_photo_back');
    view.unmount();
  });

  it('does not alert when a photo upload fails after the editor was left', async () => {
    signIn('token-a', studentA());
    uploadControl.holdNames.add('one.png');
    const held = holdAccount();
    const view = await openCivil(held, studentA());
    await saveRenewal(view, '2031-01-01', { front: 'one.png' });
    await until(() => uploadControl.pending.some((item) => item.name === 'one.png'));
    act(() => {
      view.life.ionViewWillLeave();
    });
    await act(async () => {
      uploadControl.pending.find((item) => item.name === 'one.png')?.reject(new Error('upload failed'));
    });
    await flush();
    expect(savedAlerts).toEqual([]);
    expect(successCount()).toBe(0);
    expect(view.pushes).toEqual([]);
    expect(held.updates).toEqual([]);
    view.unmount();
  });
});

describe('guided Civil ID uploads stay with the student who started them', () => {
  function bare(student: ReturnType<typeof studentA>) {
    return {
      ...student,
      candidate_civil_photo_front: '',
      candidate_civil_photo_back: '',
      candidate_civil_expiry_date: null,
    };
  }

  async function openGuided(held: ReturnType<typeof holdAccount>, record: Record<string, unknown>) {
    const index = held.profiles.length;
    const view = renderEditor('/civil-id', CivilIdPage, '/civil-id');
    await until(() => held.profiles.length > index);
    held.profiles[index].resolve(record);
    await flush();
    return view;
  }

  async function startGuidedUpload(side: 'front' | 'back', fileName: string) {
    const held = holdAccount();
    uploadControl.holdNames.add(fileName);
    signIn('token-a', bare(studentA()));
    const view = await openGuided(held, bare(studentA()));
    const selector = side === 'front' ? '#frontIdUpload' : '#backIdUpload';
    await choosePhoto(view, selector, fileName);
    await until(() => uploadControl.pending.some((item) => item.name === fileName));
    return { held, view };
  }

  function releaseUpload(fileName: string) {
    const item = uploadControl.pending.find((entry) => entry.name === fileName);
    item?.release();
  }

  it.each(['front', 'back'] as const)('does not attach student A %s photo after student B signs in', async (side) => {
    const fileName = side === 'front' ? 'a-guided-front.png' : 'a-guided-back.png';
    const { held, view } = await startGuidedUpload(side, fileName);
    view.unmount();
    signOut();
    signIn('token-b', studentB());
    const titles = savedTitles.length;
    releaseUpload(fileName);
    await flush();
    expect(held.photos).toHaveLength(0);
    expect(profileOf().candidate_id).toBe(79);
    expect(profileOf().candidate_civil_photo_front).toBe('front-b.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-b.png');
    expect(savedTitles.slice(titles)).not.toContain('Photo saved');
    expect(savedAlerts).toEqual([]);
  });

  it('does not attach a guided photo after logout when nobody is signed in', async () => {
    const { held, view } = await startGuidedUpload('front', 'a-guided-logout.png');
    view.unmount();
    signOut();
    releaseUpload('a-guided-logout.png');
    await flush();
    expect(held.photos).toHaveLength(0);
    expect(store.getState().auth.token).toBeNull();
    expect(profileOf()).toBeNull();
    expect(savedAlerts).toEqual([]);
  });

  async function holdGuidedAccountWrite(side: 'front' | 'back', fileName: string) {
    const held = holdAccount();
    signIn('token-a', bare(studentA()));
    const view = await openGuided(held, bare(studentA()));
    const selector = side === 'front' ? '#frontIdUpload' : '#backIdUpload';
    await choosePhoto(view, selector, fileName);
    await until(() => held.photos.length === 1);
    expect(held.photos[0].authorization).toContain('token-a');
    expect(held.photos[0].body).toContain(fileName);
    signOut();
    signIn('token-b', studentB());
    return { held, view };
  }

  it.each(['front', 'back'] as const)('does not apply a guided %s response after student B signs in', async (side) => {
    const fileName = side === 'front' ? 'a-sent-front.png' : 'a-sent-back.png';
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const { held, view } = await holdGuidedAccountWrite(side, fileName);
    const field = side === 'front' ? 'candidate_civil_photo_front' : 'candidate_civil_photo_back';
    held.photos[0].resolve({
      operation: 'success',
      candidate_id: 78,
      candidate_civil_id: '290010112345',
      candidate_civil_expiry_date: '2030-01-01',
      candidate_civil_photo_front: side === 'front' ? fileName : '',
      candidate_civil_photo_back: side === 'back' ? fileName : '',
    });
    await flush();
    expect(profileOf().candidate_id).toBe(79);
    expect(profileOf().candidate_civil_id).toBe('290010112399');
    expect(profileOf()[field]).not.toBe(fileName);
    expect(savedTitles).not.toContain('Photo saved');
    expect(savedAlerts).toEqual([]);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-b');
    offline.stop();
    logouts.stop();
    view.unmount();
  });

  it('does not show student A guided upload error after student B signs in', async () => {
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const { held, view } = await holdGuidedAccountWrite('front', 'a-sent-error.png');
    held.photos[0].resolve({ operation: 'error', message: 'Could not save the photo' });
    await flush();
    expect(savedAlerts).toEqual([]);
    expect(profileOf().candidate_id).toBe(79);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    offline.stop();
    logouts.stop();
    view.unmount();
  });

  it('does not sign student B out when student A guided upload is rejected', async () => {
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const { held, view } = await holdGuidedAccountWrite('back', 'a-sent-reject.png');
    held.photos[0].reject(networkError(held.photos[0].config));
    await flush();
    expect(savedAlerts).toEqual([]);
    expect(profileOf().candidate_id).toBe(79);
    expect(store.getState().auth.isAuthenticated).toBe(true);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    offline.stop();
    logouts.stop();
    view.unmount();
  });

  it.each(['front', 'back'] as const)('attaches a guided %s photo for the same student', async (side) => {
    const fileName = side === 'front' ? 'a-own-front.png' : 'a-own-back.png';
    const held = holdAccount();
    signIn('token-a', bare(studentA()));
    const view = await openGuided(held, bare(studentA()));
    const selector = side === 'front' ? '#frontIdUpload' : '#backIdUpload';
    await choosePhoto(view, selector, fileName);
    await until(() => held.photos.length === 1);
    expect(held.photos[0].authorization).toContain('token-a');
    expect(held.photos[0].body).toContain(fileName);
    const field = side === 'front' ? 'candidate_civil_photo_front' : 'candidate_civil_photo_back';
    held.photos[0].resolve({
      operation: 'success',
      candidate_civil_id: '290010112345',
      candidate_civil_expiry_date: null,
      candidate_civil_photo_front: side === 'front' ? fileName : '',
      candidate_civil_photo_back: side === 'back' ? fileName : '',
    });
    await flush();
    expect(profileOf().candidate_id).toBe(78);
    expect(profileOf()[field]).toBe(fileName);
    expect(savedTitles).toContain('Photo saved');
    expect(view.pushes).toEqual([]);
    view.unmount();
  });
});

describe('a retained Civil ID editor does not act for the next student', () => {
  async function draftThenSwitch() {
    const held = holdAccount();
    signIn('token-a', studentA());
    const view = await openCivil(held, studentA());
    await choosePhoto(view, '#frontIdReplace, #frontIdReplaceFailed', 'a-retained.png');
    const api = formApi(view.container);
    await act(async () => {
      api.setValue('candidate_civil_expiry_date', dateForStoredCivilExpiry('2031-06-01'), { shouldValidate: true });
      await api.trigger();
    });
    await flush();
    act(() => {
      view.life.ionViewWillLeave();
    });
    signOut();
    signIn('token-b', studentB());
    const updates = held.updates.length;
    const photos = held.photos.length;
    const started = uploadControl.started.length;
    act(() => {
      view.life.ionViewWillEnter();
    });
    await flush();
    return { held, view, updates, photos, started };
  }

  function expectStudentBUntouched(held: ReturnType<typeof holdAccount>, updates: number, photos: number) {
    expect(held.updates.slice(updates).some((call) => call.body.includes('290010112345') || call.body.includes('2031-06-01') || call.body.includes('a-retained'))).toBe(false);
    expect(held.photos.slice(photos).some((call) => call.authorization.includes('token-b'))).toBe(false);
    expect(profileOf().candidate_id).toBe(79);
    expect(profileOf().candidate_civil_id).toBe('290010112399');
    expect(profileOf().candidate_civil_expiry_date).toBe('2034-01-01');
    expect(savedTitles.filter((title) => title === 'Photo saved' || title === 'Civil ID saved' || title === 'Civil ID photo removed.')).toEqual([]);
    expect(savedAlerts).toEqual([]);
  }

  it('does not restore student A card when student B reopens the editor', async () => {
    const { held, view, updates, photos } = await draftThenSwitch();
    const keep = Array.from(view.container.querySelectorAll('button')).find((button) => /Keep original/.test(button.textContent || ''));
    if (keep) {
      await act(async () => {
        keep.click();
      });
      await flush();
    }
    await act(async () => {
      submitForm(view.container);
    });
    await flush();
    expectStudentBUntouched(held, updates, photos);
    expect(imageSources(view.container).some((src) => src.startsWith('blob:'))).toBe(false);
    const reload = held.profiles[held.profiles.length - 1];
    reload.resolve(studentB());
    await flush();
    expect(Array.from(view.container.querySelectorAll('input')).map((input) => input.value).join(' ')).toContain('290010112399');
    expect(expiryText(view.container)).toBe('01/01/2034');
    view.unmount();
  });

  it('does not save student A draft from the editor student B reopened', async () => {
    const { held, view, updates, photos, started } = await draftThenSwitch();
    await act(async () => {
      submitForm(view.container);
    });
    await flush();
    expect(uploadControl.started.length).toBe(started);
    expectStudentBUntouched(held, updates, photos);
    view.unmount();
  });

  it('does not remove a photo for student B from student A editor', async () => {
    const { held, view, updates, photos } = await draftThenSwitch();
    const removes = Array.from(view.container.querySelectorAll('button')).filter((button) => /Remove/.test(button.textContent || ''));
    await act(async () => {
      removes.forEach((button) => button.click());
    });
    await flush();
    expectStudentBUntouched(held, updates, photos);
    view.unmount();
  });

  it('keeps a same-student draft when the editor is reopened', async () => {
    const held = holdAccount();
    signIn('token-a', studentA());
    const view = await openCivil(held, studentA());
    await choosePhoto(view, '#frontIdReplace, #frontIdReplaceFailed', 'a-same.png');
    act(() => {
      view.life.ionViewWillLeave();
      view.life.ionViewWillEnter();
    });
    await flush();
    expect(imageSources(view.container).some((src) => src.startsWith('blob:'))).toBe(true);
    expect(profileOf().candidate_id).toBe(78);
    view.unmount();
  });
});
