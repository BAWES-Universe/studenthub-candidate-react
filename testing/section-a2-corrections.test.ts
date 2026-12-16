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
import { beginEditorAction, beginEditorVisit, commitEditorSave } from '../src/providers/logged-in/profile-step';
import { useAlertDialog } from '../src/hooks/use-alert-dialog';
import { useToast } from '../src/hooks/use-toast';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import CivilIdPage from '../src/pages/(auth)/civil-id/page';
import ObjectivePage from '../src/pages/(auth)/objective/page';
import HomePage from '../src/pages/(dash)/home/page';

vi.mock('../src/providers/logged-in/aws.service', () => ({
  uploadFileToTempS3: (file: File) => ({
    on() {
      return this;
    },
    done: () => Promise.resolve({
      Key: file.name,
      Location: 'http://127.0.0.1:22180/' + file.name,
      Bucket: 'local',
    }),
  }),
}));

const originalAdapter = axios.defaults.adapter;
const savedTitles: string[] = [];
const savedAlerts: string[] = [];
const seenToastIds = new Set<string>();
const seenAlertIds = new Set<string>();

function httpOk(config: any, data: any) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function signIn(user: Record<string, unknown> | null) {
  store.dispatch(setCredentials({ token: 'token-a' }));
  store.dispatch(setUser({ user }));
}

function civilRecord(overrides: Record<string, unknown> = {}) {
  return {
    candidate_id: 78,
    candidate_name: 'Disposable Student',
    candidate_email: 'qa.a2.civil@example.test',
    candidate_objective: 'Weekend work',
    candidate_civil_id: '290010112345',
    candidate_civil_expiry_date: '2030-01-01',
    candidate_civil_photo_front: 'front-original.png',
    candidate_civil_photo_back: 'back-original.png',
    ...overrides,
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

function objectiveSaveButton(container: HTMLElement) {
  const buttons = Array.from(container.querySelectorAll('button'));
  return buttons.find((button) => button.querySelector('[role="status"]'))
    || buttons.find((button) => /Save changes|Next/.test(button.textContent || ''));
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

function holdAccount() {
  const profiles: Array<(data: any) => void> = [];
  const updates: string[] = [];
  const objectives: Array<(data: any) => void> = [];
  axios.defaults.adapter = (config) => {
    const url = String(config.url);
    if (url.includes('update-civil-id-expiry-date')) {
      updates.push(typeof config.data === 'string' ? config.data : JSON.stringify(config.data ?? ''));
      return Promise.resolve(httpOk(config, {
        operation: 'success',
        message: 'Candidate Civil ID Info Updated Successfully',
      }));
    }
    if (url.includes('update-objective')) {
      return new Promise((resolve) => {
        objectives.push((data) => resolve(httpOk(config, data)));
      });
    }
    if (url.includes('/account/profile')) {
      return new Promise((resolve) => {
        profiles.push((data) => resolve(httpOk(config, data)));
      });
    }
    if (url.includes('work-history')) {
      return Promise.resolve(httpOk(config, []));
    }
    return Promise.resolve(httpOk(config, {}));
  };
  return { profiles, updates, objectives };
}

function formApi(container: HTMLElement) {
  const form = container.querySelector('form') as HTMLFormElement & Record<string, any>;
  const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
  let fiber = form[key || ''];
  while (fiber) {
    if (typeof fiber.memoizedProps?.setValue === 'function') {
      return fiber.memoizedProps as {
        setValue: (name: string, value: unknown, options?: unknown) => void;
        trigger: () => Promise<boolean>;
      };
    }
    fiber = fiber.return;
  }
  throw new Error('form api missing');
}

function submitForm(container: HTMLElement) {
  const form = container.querySelector('form') as HTMLFormElement & Record<string, any>;
  const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
  const fiber = form[key || ''];
  const onSubmit = fiber?.memoizedProps?.onSubmit || fiber?.pendingProps?.onSubmit;
  return onSubmit({ preventDefault() { return undefined; }, target: form });
}

function profileOf() {
  return store.getState().user.user as Record<string, unknown>;
}

function successCount() {
  return savedTitles.filter((title) => title === 'Civil ID saved').length;
}

async function openCivil(held: ReturnType<typeof holdAccount>, record: Record<string, unknown>) {
  const index = held.profiles.length;
  const view = renderEditor('/civil-id', CivilIdPage, '/civil-id?from=profile');
  await until(() => held.profiles.length > index);
  held.profiles[index](record);
  await flush();
  return view;
}

async function saveFront(view: ReturnType<typeof renderEditor>, fileName: string, expiry: string) {
  const input = view.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement;
  expect(input).toBeTruthy();
  await act(async () => {
    fireEvent.change(input, { target: { files: [photo(fileName)] } });
  });
  await flush();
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

beforeEach(() => {
  savedTitles.length = 0;
  savedAlerts.length = 0;
  seenToastIds.clear();
  seenAlertIds.clear();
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
});

describe('Civil ID saves keep the newer record', () => {
  it('keeps 2032 when the older refresh arrives last after leave and reopen', async () => {
    signIn(civilRecord());
    const held = holdAccount();
    const first = await openCivil(held, civilRecord());
    await saveFront(first, 'front-1.png', '2031-01-01');
    await until(() => held.updates.length >= 1 && held.profiles.length >= 2);
    first.unmount();

    const second = await openCivil(held, civilRecord({
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'front-1.png',
    }));
    await saveFront(second, 'front-2.png', '2032-01-01');
    await until(() => held.updates.length >= 2 && held.profiles.length >= 4);
    held.profiles[3](civilRecord({
      candidate_civil_expiry_date: '2032-01-01',
      candidate_civil_photo_front: 'front-2.png',
      candidate_civil_photo_back: 'back-original.png',
    }));
    await flush();
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-2.png');

    held.profiles[1](civilRecord({
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'front-1.png',
      candidate_civil_photo_back: 'back-original.png',
    }));
    await flush();

    expect(profileOf().candidate_civil_id).toBe('290010112345');
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-2.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-original.png');
    expect(successCount()).toBe(1);
    expect(second.pushes).toEqual(['/profile']);
    expect(first.pushes).toEqual([]);
    expect(held.updates).toHaveLength(2);
    expect(held.updates[0]).toContain('front-1.png');
    expect(held.updates[0]).toContain('2031-01-01');
    expect(held.updates[1]).toContain('front-2.png');
    expect(held.updates[1]).toContain('2032-01-01');
    second.unmount();
  });

  it('keeps 2032 when the older refresh arrives before the newer one', async () => {
    signIn(civilRecord());
    const held = holdAccount();
    const first = await openCivil(held, civilRecord());
    await saveFront(first, 'front-1.png', '2031-01-01');
    await until(() => held.profiles.length >= 2);
    first.unmount();

    const second = await openCivil(held, civilRecord());
    await saveFront(second, 'front-2.png', '2032-01-01');
    await until(() => held.profiles.length >= 4);
    held.profiles[1](civilRecord({
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'front-1.png',
    }));
    await flush();
    held.profiles[3](civilRecord({
      candidate_civil_expiry_date: '2032-01-01',
      candidate_civil_photo_front: 'front-2.png',
      candidate_civil_photo_back: 'back-original.png',
    }));
    await flush();

    expect(profileOf().candidate_civil_expiry_date).toBe('2032-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-2.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-original.png');
    expect(successCount()).toBe(1);
    expect(second.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(2);
    second.unmount();
  });

  it('keeps a newer Home Civil ID record when an older save callback finishes last', async () => {
    signIn(civilRecord());
    const held = holdAccount();
    const editor = await openCivil(held, civilRecord());
    await saveFront(editor, 'front-1.png', '2031-01-01');
    await until(() => held.profiles.length >= 2);
    window.history.pushState({}, '', '/home');
    const home = renderEditor('/home', HomePage, '/home');
    await until(() => held.profiles.length >= 3);
    const newer = civilRecord({
      candidate_objective: 'Graduate role',
      candidate_civil_expiry_date: '2032-06-01',
      candidate_civil_photo_front: 'front-home.png',
      candidate_civil_photo_back: 'back-home.png',
    });
    held.profiles[2](newer);
    await flush();
    expect(profileOf().candidate_civil_photo_front).toBe('front-home.png');

    held.profiles[1](civilRecord({
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'front-1.png',
      candidate_civil_photo_back: 'back-original.png',
    }));
    await flush();
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-06-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-home.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-home.png');
    expect(profileOf().candidate_objective).toBe('Graduate role');
    expect(held.updates).toHaveLength(1);

    if (held.profiles.length > 3) {
      held.profiles[3](newer);
      await flush();
    }
    expect(profileOf().candidate_civil_expiry_date).toBe('2032-06-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-home.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-home.png');
    expect(profileOf().candidate_objective).toBe('Graduate role');
    expect(held.updates).toHaveLength(1);
    home.unmount();
    editor.unmount();
  });

  it('still finishes the only Civil ID save when another profile read interrupts it', async () => {
    signIn(civilRecord());
    const held = holdAccount();
    const editor = await openCivil(held, civilRecord());
    await saveFront(editor, 'front-1.png', '2031-01-01');
    await until(() => held.profiles.length >= 2);
    const other = profile();
    await until(() => held.profiles.length >= 3);
    held.profiles[2](civilRecord({
      candidate_objective: 'Graduate role',
      candidate_civil_expiry_date: '2030-01-01',
      candidate_civil_photo_front: 'front-original.png',
    }));
    const read = await other;
    store.dispatch(setUser({ user: read }));
    await flush();
    held.profiles[1](civilRecord({
      candidate_civil_expiry_date: '2030-01-01',
      candidate_civil_photo_front: 'front-original.png',
    }));
    await flush();
    if (held.profiles.length > 3) {
      held.profiles[3](civilRecord({
        candidate_objective: 'Graduate role',
        candidate_civil_expiry_date: '2031-01-01',
        candidate_civil_photo_front: 'front-1.png',
        candidate_civil_photo_back: 'back-original.png',
      }));
      await flush();
    }
    expect(profileOf().candidate_civil_expiry_date).toBe('2031-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-1.png');
    expect(profileOf().candidate_civil_photo_back).toBe('back-original.png');
    expect(profileOf().candidate_objective).toBe('Graduate role');
    expect(successCount()).toBe(1);
    expect(editor.pushes).toEqual(['/profile']);
    expect(held.updates).toHaveLength(1);
    editor.unmount();
  });

  it('does not toast or navigate after the Civil ID editor has been left', async () => {
    signIn(civilRecord());
    const held = holdAccount();
    const editor = await openCivil(held, civilRecord());
    await flush();
    await saveFront(editor, 'front-1.png', '2031-01-01');
    await until(() => held.profiles.length >= 2);
    act(() => {
      editor.life.ionViewWillLeave();
    });
    held.profiles[1](civilRecord({
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'front-1.png',
    }));
    await flush();
    expect(successCount()).toBe(0);
    expect(editor.pushes).toEqual([]);
    expect(profileOf().candidate_civil_expiry_date).toBe('2031-01-01');
    expect(profileOf().candidate_civil_photo_front).toBe('front-1.png');
    editor.unmount();
  });

  it('does not clear a newer draft or navigate from a cached editor that was left', async () => {
    signIn(civilRecord());
    const held = holdAccount();
    const editor = await openCivil(held, civilRecord());
    await saveFront(editor, 'front-1.png', '2031-01-01');
    await until(() => held.profiles.length >= 2);
    await flush();
    act(() => {
      editor.life.ionViewWillLeave();
    });
    act(() => {
      editor.life.ionViewWillEnter();
    });
    await flush();
    const keep = Array.from(editor.container.querySelectorAll('button')).find((button) => (button.textContent || '').includes('Keep original'));
    if (keep) {
      await act(async () => {
        fireEvent.click(keep);
      });
      await flush();
    }
    const input = editor.container.querySelector('#frontIdReplace, #frontIdReplaceFailed') as HTMLInputElement;
    expect(input).toBeTruthy();
    await act(async () => {
      fireEvent.change(input, { target: { files: [photo('front-2.png')] } });
    });
    await flush();
    expect(editor.container.querySelector('img[src^="blob:"]')).toBeTruthy();
    held.profiles[1](civilRecord({
      candidate_civil_expiry_date: '2031-01-01',
      candidate_civil_photo_front: 'front-1.png',
    }));
    await flush();
    expect(editor.container.querySelector('img[src^="blob:"]')).toBeTruthy();
    expect(successCount()).toBe(0);
    expect(editor.pushes).toEqual([]);
    expect(held.updates).toHaveLength(1);
    editor.unmount();
  });
});

describe('obsolete profile failures', () => {
  async function holdOneProfile() {
    let heldConfig: any = null;
    let rejectRequest: (error: unknown) => void = () => undefined;
    let armed = false;
    axios.defaults.adapter = (config) => new Promise((_resolve, reject) => {
      heldConfig = config;
      armed = true;
      rejectRequest = reject;
    });
    const pending = profile();
    await until(() => armed);
    return { pending, heldConfig: () => heldConfig, rejectRequest };
  }

  function saveObjective() {
    const visit = beginEditorVisit('/objective');
    const action = beginEditorAction(store.getState(), '/objective', visit);
    commitEditorSave(action, store.getState(), '/objective', () => {
      const current = store.getState().user.user || {};
      store.dispatch(setUser({ user: { ...current, candidate_objective: 'Graduate role' } }));
    }, () => undefined);
  }

  it('does not go offline when a profile read started before an Objective save fails afterwards', async () => {
    signIn(civilRecord());
    const held = await holdOneProfile();
    const offline = capture(internetOffline$);
    saveObjective();
    held.rejectRequest(new AxiosError('Network Error', AxiosError.ERR_NETWORK, held.heldConfig()));
    await held.pending.catch(() => undefined);
    expect(offline.count()).toBe(0);
    expect(profileOf().candidate_objective).toBe('Graduate role');
    offline.stop();
  });

  it('does not log out when that older profile read later returns 401', async () => {
    signIn(civilRecord());
    const held = await holdOneProfile();
    const logouts = capture(userLogout$);
    saveObjective();
    const config = held.heldConfig();
    held.rejectRequest(new AxiosError(
      'unauthorized',
      AxiosError.ERR_BAD_REQUEST,
      config,
      {},
      { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config },
    ));
    await held.pending.catch(() => undefined);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-a');
    expect(store.getState().auth.isAuthenticated).toBe(true);
    logouts.stop();
  });

  it('still goes offline for the current profile read', async () => {
    signIn(civilRecord());
    axios.defaults.adapter = (config) => Promise.reject(new AxiosError(
      'Network Error',
      AxiosError.ERR_NETWORK,
      config,
    ));
    const offline = capture(internetOffline$);
    await profile().catch(() => undefined);
    expect(offline.count()).toBeGreaterThan(0);
    offline.stop();
  });

  it('still logs out for the current profile read when it returns 401', async () => {
    signIn(civilRecord());
    axios.defaults.adapter = (config) => Promise.reject(new AxiosError(
      'unauthorized',
      AxiosError.ERR_BAD_REQUEST,
      config,
      {},
      { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config },
    ));
    const logouts = capture(userLogout$);
    await profile().catch(() => undefined);
    expect(logouts.count()).toBeGreaterThan(0);
    logouts.stop();
  });
});

describe('objective save ordering', () => {
  it('does not send a second objective save until the first one finishes', async () => {
    signIn(civilRecord({ candidate_objective: 'Weekend work' }));
    const held = holdAccount();
    window.history.pushState({}, '', '/objective');
    const first = renderEditor('/objective', ObjectivePage, '/objective');
    await flush();
    const textarea = first.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'First role' } });
    });
    await act(async () => {
      await submitForm(first.container);
    });
    await until(() => held.objectives.length >= 1);
    const saveButton = objectiveSaveButton(first.container) as HTMLButtonElement;
    expect(saveButton).toBeTruthy();
    expect(saveButton.disabled).toBe(true);
    await act(async () => {
      fireEvent.click(saveButton);
    });
    expect(held.objectives).toHaveLength(1);
    first.unmount();

    const second = renderEditor('/objective', ObjectivePage, '/objective');
    await flush();
    const again = second.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(again, { target: { value: 'Graduate role' } });
    });
    await act(async () => {
      await submitForm(second.container);
    });
    await flush();
    expect(held.objectives).toHaveLength(1);

    const alertsBefore = savedAlerts.length;
    held.objectives[0]({ operation: 'error', message: 'Could not save' });
    await flush();
    expect(savedAlerts.length).toBe(alertsBefore);
    await until(() => held.objectives.length >= 2);
    held.objectives[1]({
      operation: 'success',
      message: 'Candidate Objective Info Updated Successfully',
    });
    await flush();
    expect(profileOf().candidate_objective).toBe('Graduate role');
    expect(savedAlerts.length).toBe(alertsBefore);
    second.unmount();
  });

  it('keeps an earlier objective when the newer save is rejected', async () => {
    signIn(civilRecord({ candidate_objective: 'Kept role' }));
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    axios.defaults.adapter = (config) => {
      if (String(config.url).includes('update-objective')) {
        return Promise.reject(new Error('objective failed'));
      }
      return Promise.resolve(httpOk(config, {}));
    };
    const view = renderEditor('/objective', ObjectivePage, '/objective');
    await flush();
    const textarea = view.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Replacement role' } });
    });
    await act(async () => {
      await submitForm(view.container);
    });
    await flush();
    expect(rejections).toEqual([]);
    expect(profileOf().candidate_objective).toBe('Kept role');
    expect(savedAlerts.length).toBeGreaterThan(0);
    const saveButton = objectiveSaveButton(view.container) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    process.off('unhandledRejection', onRejection);
    view.unmount();
  });
});
