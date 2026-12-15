import { act, fireEvent, render } from '@testing-library/react';
import { AxiosError } from 'axios';
import React from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import axios from '../src/providers/AxiosService';
import { internetOffline$, userLogout$ } from '../src/providers/event.service';
import {
  completeEmailCaptcha,
  completeEmailVerification,
  completeResendVerification,
} from '../src/providers/logged-in/email-submission';
import { beginEditorAction, beginEditorVisit, endEditorVisit } from '../src/providers/logged-in/profile-step';
import { useAlertDialog } from '../src/hooks/use-alert-dialog';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import { settleResumeRemoval } from '../src/pages/(auth)/video/video-attachment';
import VideoPage from '../src/pages/(auth)/video/page';
import EmailPage from '../src/pages/(auth)/email/page';
import VerifyEmailPage from '../src/pages/(auth)/verify-email/[email]/page';

const originalAdapter = axios.defaults.adapter;
const originalCreateElement = document.createElement.bind(document);
const originalFetch = globalThis.fetch;
const OriginalXHR = globalThis.XMLHttpRequest;

function httpOk(config: any, data: any) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
}

function authorization(config: any) {
  const headers = config?.headers;
  if (!headers) return '';
  if (typeof headers.get === 'function') return String(headers.get('Authorization') || '');
  return String(headers.Authorization || headers.authorization || '');
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function signIn(token: string, candidateId: number, name: string, resume: string | null = 'cached.pdf') {
  store.dispatch(setCredentials({ token }));
  store.dispatch(setUser({
    user: {
      candidate_id: candidateId,
      candidate_name: name,
      candidate_resume: resume,
      candidate_video: null,
      candidate_video_processed: true,
    },
  }));
}

async function until(ready: () => boolean) {
  for (let i = 0; i < 40 && !ready(); i += 1) {
    await Promise.resolve();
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
  const subscription = subject.subscribe(() => { count += 1; });
  return { count: () => count, stop: () => subscription.unsubscribe() };
}

function networkError(config: any) {
  return new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
}

beforeEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
  (import.meta.env as { VITE_API_ENDPOINT?: string }).VITE_API_ENDPOINT = 'http://127.0.0.1:22081/v1';
  if (!URL.createObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:synthetic' });
  }
  if (!URL.revokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
  }
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
  document.createElement = originalCreateElement;
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = OriginalXHR;
});

describe('video file selection', () => {
  function webm() {
    return new File([new Uint8Array([1, 2, 3, 4])], 'clip.webm', { type: 'video/webm' });
  }

  function installUploadSpies() {
    const authorizationRequests: string[] = [];
    const transfers: string[] = [];
    const accountWrites: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/temp-upload/url')) {
        const headers = (init?.headers || {}) as Record<string, string>;
        authorizationRequests.push(String(headers.Authorization || ''));
        return new Response(JSON.stringify({
          method: 'PUT',
          upload_url: 'http://127.0.0.1:9/put',
          key: 'temp/clip.webm',
          bucket: 'local',
          public_url: 'http://127.0.0.1:9/clip.webm',
          headers: { 'Content-Type': 'video/webm', 'x-amz-acl': 'public-read' },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    class FakeXHR {
      upload = { onprogress: null as ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null };
      status = 200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      private url = '';
      open(_method: string, url: string) { this.url = url; }
      setRequestHeader() { return undefined; }
      send() {
        transfers.push(this.url);
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;

    axios.defaults.adapter = async (config) => {
      accountWrites.push(String(config.url) + ' ' + authorization(config));
      return httpOk(config, { operation: 'success', candidate_video: 'clip.webm', candidate_video_processed: false });
    };

    return { authorizationRequests, transfers, accountWrites };
  }

  function holdMetadata(duration: number) {
    const held: Array<{ onloadedmetadata: null | (() => void); onerror: null | (() => void); duration: number }> = [];
    let intercept = false;
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      if (intercept && String(tag).toLowerCase() === 'video') {
        const node = {
          preload: '',
          duration,
          onloadedmetadata: null as null | (() => void),
          onerror: null as null | (() => void),
          set src(_value: string) { held.push(node); },
        };
        return node as unknown as HTMLElement;
      }
      return originalCreateElement(tag, options);
    }) as typeof document.createElement;
    return {
      held,
      arm: () => { intercept = true; },
    };
  }

  function renderPicker() {
    const alerts: string[] = [];
    function AlertProbe() {
      const state = useAlertDialog();
      alerts.splice(0, alerts.length, ...state.alertDialogs.map((dialog) => String(dialog.description || '')));
      return null;
    }
    const view = render(React.createElement(Provider, { store },
      React.createElement(MemoryRouter, null,
        React.createElement(AlertProbe),
        React.createElement(VideoPage),
      ),
    ));
    return { ...view, alerts };
  }

  async function chooseFile(container: HTMLElement, metadata: ReturnType<typeof holdMetadata>) {
    const input = container.querySelector('#videoUpload') as HTMLInputElement;
    const file = webm();
    metadata.arm();
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await until(() => metadata.held.length > 0);
    return metadata.held[0];
  }

  it('does not upload a selected video after the account changes during the duration check', async () => {
    signIn('token-a', 72, 'Student A', null);
    const spies = installUploadSpies();
    const metadata = holdMetadata(0.52);
    const { container, alerts, unmount } = renderPicker();
    const video = await chooseFile(container, metadata);
    expect(video).toBeTruthy();
    signIn('token-b', 71, 'Student B', null);
    await act(async () => { video.onloadedmetadata?.(); });
    await flush();
    expect(spies.authorizationRequests).toEqual([]);
    expect(spies.transfers).toEqual([]);
    expect(spies.accountWrites).toEqual([]);
    expect(alerts).toEqual([]);
    expect(store.getState().user.user?.candidate_id).toBe(71);
    unmount();
  });

  it('does not upload a selected video when the student logs out during the duration check', async () => {
    signIn('token-a', 72, 'Student A', null);
    const spies = installUploadSpies();
    const metadata = holdMetadata(0.52);
    const { container, alerts, unmount } = renderPicker();
    let sawUploading = false;
    const observer = new MutationObserver(() => {
      if ((container.textContent || '').includes('Uploading...')) sawUploading = true;
    });
    observer.observe(container, { subtree: true, childList: true, characterData: true });
    const video = await chooseFile(container, metadata);
    signOut();
    await act(async () => { video.onloadedmetadata?.(); });
    await flush();
    observer.disconnect();
    expect(sawUploading).toBe(false);
    expect(spies.authorizationRequests).toEqual([]);
    expect(spies.transfers).toEqual([]);
    expect(spies.accountWrites.filter((line) => line.includes('/video'))).toEqual([]);
    expect(alerts).toEqual([]);
    unmount();
  });

  it('does not show a duration error after the account changes during the check', async () => {
    signIn('token-a', 72, 'Student A', null);
    const spies = installUploadSpies();
    const metadata = holdMetadata(90);
    const { container, alerts, unmount } = renderPicker();
    const video = await chooseFile(container, metadata);
    signIn('token-b', 71, 'Student B', null);
    await act(async () => { video.onloadedmetadata?.(); });
    await flush();
    expect(alerts).toEqual([]);
    expect(spies.authorizationRequests).toEqual([]);
    expect(spies.transfers).toEqual([]);
    expect(spies.accountWrites).toEqual([]);
    unmount();
  });

  it('still explains a video that is too long for the same student', async () => {
    signIn('token-a', 72, 'Student A', null);
    const spies = installUploadSpies();
    const metadata = holdMetadata(90);
    const { container, alerts, unmount } = renderPicker();
    const video = await chooseFile(container, metadata);
    await act(async () => { video.onloadedmetadata?.(); });
    await flush();
    expect(alerts.length).toBeGreaterThan(0);
    expect(spies.authorizationRequests).toEqual([]);
    expect(spies.transfers).toEqual([]);
    expect(spies.accountWrites).toEqual([]);
    unmount();
  });

  it('still uploads a selected video for the same student after the duration check', async () => {
    signIn('token-a', 72, 'Student A', null);
    const spies = installUploadSpies();
    const metadata = holdMetadata(0.52);
    const { container, unmount } = renderPicker();
    const video = await chooseFile(container, metadata);
    await act(async () => { video.onloadedmetadata?.(); });
    await flush();
    expect(spies.authorizationRequests).toEqual(['Bearer token-a']);
    expect(spies.transfers).toEqual(['http://127.0.0.1:9/put']);
    expect(spies.accountWrites.some((line) => line.includes('/video') && line.includes('token-a'))).toBe(true);
    expect(store.getState().user.user?.candidate_id).toBe(72);
    expect(store.getState().user.user?.candidate_video).toBe('clip.webm');
    unmount();
  });
});

describe('CV removal result', () => {
  async function remove(adapter: typeof axios.defaults.adapter) {
    signIn('token-a', 72, 'Student A', 'cached.pdf');
    const attempt = { token: 'token-a', candidateId: '72' };
    const notices: string[] = [];
    axios.defaults.adapter = adapter as typeof axios.defaults.adapter;
    const removeCv = settleResumeRemoval as (attempt: unknown, cached: unknown, notify?: (message: string) => void) => Promise<unknown>;
    const result = await removeCv(
      attempt,
      store.getState().user.user,
      (message) => notices.push(message),
    );
    return { result, notices };
  }

  it('clears the CV only after an explicit success', async () => {
    const { result, notices } = await remove(async (config) => httpOk(config, { operation: 'success' }));
    expect(result).toBeTruthy();
    expect(notices).toEqual([]);
    expect(store.getState().user.user?.candidate_resume).toBeNull();
    expect(store.getState().user.user?.candidate_id).toBe(72);
  });

  it('keeps the server CV when removal reports an error', async () => {
    const { result, notices } = await remove(async (config) => {
      const url = String(config.url);
      if (url.includes('profile')) {
        return httpOk(config, {
          candidate_id: 72,
          candidate_name: 'Student A',
          candidate_resume: 'still-there.pdf',
        });
      }
      return httpOk(config, { operation: 'error', message: 'database' });
    });
    expect(result).toBeNull();
    expect(notices.length).toBeGreaterThan(0);
    expect(store.getState().user.user?.candidate_resume).toBe('still-there.pdf');
    expect(store.getState().user.user?.candidate_id).toBe(72);
  });

  it('reports a rejected removal and reloads the current profile', async () => {
    const { result, notices } = await remove((config) => {
      const url = String(config.url);
      if (url.includes('profile')) {
        return Promise.resolve(httpOk(config, {
          candidate_id: 72,
          candidate_name: 'Student A',
          candidate_resume: 'cached.pdf',
        }));
      }
      return Promise.reject(networkError(config));
    });
    expect(result).toBeNull();
    expect(notices.length).toBeGreaterThan(0);
    expect(store.getState().user.user?.candidate_resume).toBe('cached.pdf');
    expect(store.getState().user.user?.candidate_id).toBe(72);
  });

  it('does not apply a failed removal after another student signs in', async () => {
    signIn('token-a', 72, 'Student A', 'cached.pdf');
    const attempt = { token: 'token-a', candidateId: '72' };
    const notices: string[] = [];
    let release: (value: unknown) => void = () => undefined;
    let armed = false;
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      armed = true;
      release = () => resolve(httpOk(config, { operation: 'error' }));
    });
    const removeCv = settleResumeRemoval as (attempt: unknown, cached: unknown, notify?: (message: string) => void) => Promise<unknown>;
    const pending = removeCv(attempt, store.getState().user.user, (message) => notices.push(message));
    await until(() => armed);
    signIn('token-b', 71, 'Student B', 'student-b.pdf');
    release(undefined);
    await pending;
    expect(notices).toEqual([]);
    expect(store.getState().user.user?.candidate_id).toBe(71);
    expect(store.getState().user.user?.candidate_resume).toBe('student-b.pdf');
  });
});

describe('registration failure handling', () => {
  function emailInput(action: ReturnType<typeof beginEditorAction>, alerts: unknown[], mode: 'registration' | 'edit' = 'registration') {
    return {
      editorAction: action,
      values: {
        email: 'new.student@example.test',
        password: 'synthetic-password',
        token: 'captcha-token',
        name: 'New Student',
        name_ar: 'طالب جديد',
      },
      mode,
      pathname: '/email',
      editorActive: () => true,
      push: () => undefined,
      alert: (message: unknown) => alerts.push(message),
    };
  }

  it('explains a rejected registration and stays retryable', async () => {
    const visit = beginEditorVisit('/email');
    const action = beginEditorAction(store.getState(), '/email', visit);
    const alerts: unknown[] = [];
    axios.defaults.adapter = (config) => Promise.reject(networkError(config));
    const offline = capture(internetOffline$);
    await expect(completeEmailCaptcha(emailInput(action, alerts))).resolves.toBeUndefined();
    expect(alerts.length).toBeGreaterThan(0);
    expect(offline.count()).toBeGreaterThan(0);
    expect(store.getState().auth.unVerifiedToken).toBeNull();
    offline.stop();
  });

  it('does not send an abandoned registration failure to the offline page', async () => {
    const visit = beginEditorVisit('/email');
    const action = beginEditorAction(store.getState(), '/email', visit);
    const alerts: unknown[] = [];
    let rejectRequest: () => void = () => undefined;
    let armed = false;
    axios.defaults.adapter = (config) => new Promise((_resolve, reject) => {
      armed = true;
      rejectRequest = () => reject(networkError(config));
    });
    const offline = capture(internetOffline$);
    const pending = completeEmailCaptcha(emailInput(action, alerts));
    await until(() => armed);
    endEditorVisit(visit);
    rejectRequest();
    await pending.catch(() => undefined);
    expect(offline.count()).toBe(0);
    expect(alerts).toEqual([]);
    expect(store.getState().auth.unVerifiedToken).toBeNull();
    offline.stop();
  });

  it('does not let an older email update clear a newer attempt or sign the student out', async () => {
    signIn('token-a', 72, 'Student A', null);
    const visit = beginEditorVisit('/email');
    const first = beginEditorAction(store.getState(), '/email', visit);
    const alerts: unknown[] = [];
    let rejectFirst: () => void = () => undefined;
    let releaseSecond: () => void = () => undefined;
    let started = 0;
    axios.defaults.adapter = (config) => {
      started += 1;
      if (started === 1) {
        return new Promise((_resolve, reject) => {
          rejectFirst = () => reject(networkError(config));
        });
      }
      return new Promise((resolve) => {
        releaseSecond = () => resolve(httpOk(config, { operation: 'success', unVerifiedToken: 'token-newer' }));
      });
    };
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const firstDone = completeEmailCaptcha(emailInput(first, alerts, 'edit'));
    await until(() => started >= 1);
    const second = beginEditorAction(store.getState(), '/email', visit);
    const secondDone = completeEmailCaptcha(emailInput(second, alerts, 'edit'));
    await until(() => started >= 2);
    rejectFirst();
    await firstDone.catch(() => undefined);
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(alerts).toEqual([]);
    expect(store.getState().auth.token).toBe('token-a');
    releaseSecond();
    await secondDone;
    expect(store.getState().auth.unVerifiedToken).toBe('token-newer');
    expect(store.getState().auth.token).toBe('token-a');
    offline.stop();
    logouts.stop();
  });

  it('explains a rejected verification and does not sign the student in', async () => {
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/a@example.test', visit);
    const alerts: unknown[] = [];
    axios.defaults.adapter = (config) => Promise.reject(networkError(config));
    await expect(completeEmailVerification({
      editorAction: action,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      code: '1234',
      fromHome: false,
      fromProfile: false,
      push: () => undefined,
      alert: (message) => alerts.push(message),
    })).resolves.toBeUndefined();
    expect(alerts.length).toBeGreaterThan(0);
    expect(store.getState().auth.token).toBeNull();
    expect(store.getState().auth.isAuthenticated).toBe(false);
  });

  it('does not let an abandoned verification failure replace the current session', async () => {
    signIn('token-b', 71, 'Student B', null);
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/a@example.test', visit);
    let rejectRequest: () => void = () => undefined;
    let armed = false;
    axios.defaults.adapter = (config) => new Promise((_resolve, reject) => {
      armed = true;
      rejectRequest = () => reject(new AxiosError(
        'unauthorized',
        AxiosError.ERR_BAD_REQUEST,
        config,
        {},
        { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config },
      ));
    });
    const logouts = capture(userLogout$);
    const offline = capture(internetOffline$);
    const pending = completeEmailVerification({
      editorAction: action,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      code: '1234',
      fromHome: false,
      fromProfile: false,
      push: () => undefined,
      alert: () => undefined,
    });
    await until(() => armed);
    endEditorVisit(visit);
    rejectRequest();
    await pending.catch(() => undefined);
    expect(logouts.count()).toBe(0);
    expect(offline.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-b');
    expect(store.getState().auth.isAuthenticated).toBe(true);
    logouts.stop();
    offline.stop();
  });

  it('still logs out when the open verification attempt is unauthorized', async () => {
    signIn('token-a', 72, 'Student A', null);
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/a@example.test', visit);
    axios.defaults.adapter = (config) => Promise.reject(new AxiosError(
      'unauthorized',
      AxiosError.ERR_BAD_REQUEST,
      config,
      {},
      { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config },
    ));
    const logouts = capture(userLogout$);
    await completeEmailVerification({
      editorAction: action,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      code: '1234',
      fromHome: false,
      fromProfile: false,
      push: () => undefined,
      alert: () => undefined,
    }).catch(() => undefined);
    expect(logouts.count()).toBeGreaterThan(0);
    logouts.stop();
  });

  it('explains a rejected resend without leaving the verification screen', async () => {
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const alerts: unknown[] = [];
    const pushes: string[] = [];
    axios.defaults.adapter = (config) => Promise.reject(networkError(config));
    const input = {
      visitId: visit,
      session: { token: null, candidateId: null },
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      captchaToken: 'captcha-token',
      push: (url: string) => pushes.push(url),
      alert: (message: unknown) => alerts.push(message),
    };
    await expect(completeResendVerification(input as Parameters<typeof completeResendVerification>[0])).resolves.toBeUndefined();
    expect(alerts.length).toBeGreaterThan(0);
    expect(pushes).toEqual([]);
  });

  function renderEmail() {
    window.history.pushState({}, '', '/email');
    return render(React.createElement(Provider, { store },
      React.createElement(MemoryRouter, { initialEntries: ['/email'] },
        React.createElement(EmailPage),
      ),
    ));
  }

  async function fillRegistration(container: HTMLElement) {
    await flush();
    const email = container.querySelector('input[type="email"]') as HTMLInputElement;
    const password = container.querySelector('input[type="password"]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(email, { target: { value: 'new.student@example.test' } });
      fireEvent.blur(email);
      fireEvent.change(password, { target: { value: 'synthetic-password' } });
      fireEvent.blur(password);
    });
    await flush();
  }

  function submitButton(container: HTMLElement) {
    return Array.from(container.querySelectorAll('button')).find((button) => {
      const text = button.textContent || '';
      return text.includes('Next') || text.includes('Loading');
    }) as HTMLButtonElement;
  }

  function submitForm(container: HTMLElement) {
    const form = container.querySelector('form') as HTMLFormElement & Record<string, any>;
    const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
    const fiber = form[key || ''];
    const onSubmit = fiber?.memoizedProps?.onSubmit || fiber?.pendingProps?.onSubmit;
    onSubmit({ preventDefault() { return undefined; }, target: form });
  }

  it('stops loading and explains a rejected CAPTCHA', async () => {
    const alerts: string[] = [];
    function AlertProbe() {
      const state = useAlertDialog();
      alerts.splice(0, alerts.length, ...state.alertDialogs.map((dialog) => String(dialog.description || '')));
      return null;
    }
    const rejections: unknown[] = [];
    const onRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      rejections.push(event.reason);
    };
    window.addEventListener('unhandledrejection', onRejection);
    axios.defaults.adapter = async (config) => httpOk(config, { candidate_email: '' });
    (globalThis as { grecaptcha?: unknown }).grecaptcha = {
      ready(callback: () => void) { callback(); },
      execute() { return Promise.reject(new Error('captcha rejected')); },
    };
    const { container, unmount } = render(React.createElement(Provider, { store },
      React.createElement(MemoryRouter, { initialEntries: ['/email'] },
        React.createElement(AlertProbe),
        React.createElement(EmailPage),
      ),
    ));
    await fillRegistration(container);
    const button = submitButton(container);
    expect(button.disabled).toBe(false);
    await act(async () => { fireEvent.click(button); });
    await flush();
    expect(rejections).toEqual([]);
    expect(button.disabled).toBe(false);
    expect(alerts.some((message) => message.length > 0)).toBe(true);
    window.removeEventListener('unhandledrejection', onRejection);
    unmount();
  });

  it('does not clear a newer registration attempt when an older one finishes', async () => {
    let started = 0;
    const releases: Array<() => void> = [];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('profile')) return Promise.resolve(httpOk(config, { candidate_email: '' }));
      started += 1;
      return new Promise((resolve) => {
        releases.push(() => resolve(httpOk(config, { operation: 'success', unVerifiedToken: 'pending-' + started })));
      });
    };
    (globalThis as { grecaptcha?: unknown }).grecaptcha = {
      ready(callback: () => void) { callback(); },
      execute() { return Promise.resolve('captcha-token'); },
    };
    const { container, unmount } = renderEmail();
    await fillRegistration(container);
    const button = submitButton(container);
    expect(button.disabled).toBe(false);
    await act(async () => { submitForm(container); });
    await until(() => started >= 1);
    await act(async () => { submitForm(container); });
    await until(() => started >= 2);
    expect(started).toBeGreaterThanOrEqual(2);
    releases[0]();
    await flush();
    expect(button.disabled).toBe(true);
    releases[1]();
    await flush();
    expect(button.disabled).toBe(false);
    unmount();
  });

  it('does not clear a newer verification attempt when an older one fails', async () => {
    window.history.pushState({}, '', '/verify-email/a@example.test');
    let started = 0;
    let rejectFirst: () => void = () => undefined;
    let releaseSecond: () => void = () => undefined;
    axios.defaults.adapter = (config) => {
      started += 1;
      if (started === 1) {
        return new Promise((_resolve, reject) => {
          rejectFirst = () => reject(networkError(config));
        });
      }
      return new Promise((resolve) => {
        releaseSecond = () => resolve(httpOk(config, {
          operation: 'success',
          token: 'token-current',
          email: 'a@example.test',
          isProfileCompleted: false,
          user: { candidate_id: 80, candidate_name: 'New Student' },
        }));
      });
    };
    const offline = capture(internetOffline$);
    const { container, unmount } = render(React.createElement(Provider, { store },
      React.createElement(MemoryRouter, { initialEntries: ['/verify-email/a%40example.test'] },
        React.createElement(Switch, null,
          React.createElement(Route, { path: '/verify-email/:email', component: VerifyEmailPage }),
        ),
      ),
    ));
    await flush();
    const inputs = Array.from(container.querySelectorAll('input'));
    await act(async () => {
      inputs.slice(0, 4).forEach((input, index) => {
        fireEvent.change(input, { target: { value: String(index + 1) } });
      });
    });
    const button = submitButton(container);
    await act(async () => {
      submitForm(container);
      submitForm(container);
    });
    await until(() => started >= 2);
    rejectFirst();
    await flush();
    expect(offline.count()).toBe(0);
    expect(button.disabled).toBe(true);
    expect(store.getState().auth.token).toBeNull();
    releaseSecond();
    await flush();
    expect(store.getState().auth.token).toBe('token-current');
    expect(button.disabled).toBe(false);
    offline.stop();
    unmount();
  });
});
