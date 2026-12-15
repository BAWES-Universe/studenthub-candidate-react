import { act, render } from '@testing-library/react';
import { AxiosError } from 'axios';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { internetOffline$, userLogout$ } from '../src/providers/event.service';
import { profile } from '../src/providers/logged-in/account.service';
import {
  completeEmailCaptcha,
  completeEmailVerification,
  completeResendVerification,
} from '../src/providers/logged-in/email-submission';
import {
  beginEditorAction,
  beginEditorVisit,
  commitEditorSave,
  editorVisitIsCurrent,
  endEditorVisit,
  studentSession,
} from '../src/providers/logged-in/profile-step';
import { useEditorVisit } from '../src/providers/logged-in/use-editor-visit';
import { candidateUploadError } from '../src/providers/logged-in/temp-upload';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import {
  beginAttachmentAttempt,
  commitHeldPortfolio,
  commitHeldResume,
  commitHeldVideo,
  settleResumeRemoval,
  settleVideoRemoval,
} from '../src/pages/(auth)/video/video-attachment';

const originalAdapter = axios.defaults.adapter;

function httpOk(config: any, data: any) {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
}

function authorization(config: any) {
  const headers = config?.headers;
  if (!headers) return '';
  if (typeof headers.get === 'function') {
    return String(headers.get('Authorization') || '');
  }
  return String(headers.Authorization || headers.authorization || '');
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function signIn(token: string, candidateId: number, name: string) {
  store.dispatch(setCredentials({ token }));
  store.dispatch(setUser({
    user: {
      candidate_id: candidateId,
      candidate_name: name,
      candidate_resume: 'cached.pdf',
      candidate_video: 'cached.mp4',
    },
  }));
}

async function until(ready: () => boolean) {
  for (let i = 0; i < 20 && !ready(); i += 1) {
    await Promise.resolve();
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

function syntheticPdf() {
  return new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])], 'synthetic.pdf', {
    type: 'application/pdf',
  });
}

function syntheticVideo() {
  return new File([new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70])], 'synthetic.mp4', {
    type: 'video/mp4',
  });
}

beforeEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
});

describe('CV and video uploads', () => {
  it('accepts the synthetic documents the page would upload', () => {
    expect(candidateUploadError(syntheticPdf(), 'resume')).toBeNull();
    expect(candidateUploadError(syntheticVideo(), 'video')).toBeNull();
  });

  async function heldWrite(
    commit: typeof commitHeldResume,
    urlPart: string,
  ) {
    signIn('token-a', 72, 'Student A');
    const attempt = beginAttachmentAttempt();
    let release: (value: { Key: string }) => void = () => undefined;
    const writes: string[] = [];
    axios.defaults.adapter = async (config) => {
      writes.push(config.url + ' ' + authorization(config));
      return httpOk(config, {
        operation: 'success',
        candidate_resume: 'synthetic.pdf',
        candidate_video: 'synthetic.mp4',
      });
    };
    const pending = commit(attempt, {
      done: () => new Promise((resolve) => {
        release = resolve;
      }),
    });
    signIn('token-b', 71, 'Student B');
    release({ Key: 'temp/synthetic' });
    const result = await pending;
    expect(result.status).toBe('blocked');
    expect(writes.filter((line) => line.includes(urlPart))).toEqual([]);
    expect(store.getState().user.user?.candidate_id).toBe(71);
    expect(store.getState().user.user?.candidate_name).toBe('Student B');
  }

  it('does not commit student A’s CV with student B’s authentication', async () => {
    await heldWrite(commitHeldResume, 'update-resume');
  });

  it('does not commit student A’s portfolio with student B’s authentication', async () => {
    await heldWrite(commitHeldPortfolio, 'update-resume');
  });

  it('does not commit student A’s video with student B’s authentication', async () => {
    await heldWrite(commitHeldVideo, '/video');
  });

  it('still commits a CV for the student who started the upload', async () => {
    signIn('token-a', 72, 'Student A');
    const attempt = beginAttachmentAttempt();
    const writes: string[] = [];
    axios.defaults.adapter = async (config) => {
      writes.push(authorization(config));
      return httpOk(config, { operation: 'success', candidate_resume: 'synthetic.pdf' });
    };
    const result = await commitHeldResume(attempt, { done: async () => ({ Key: 'temp/synthetic.pdf' }) });
    expect(result.status).toBe('completed');
    expect(writes[0]).toContain('token-a');
    if (result.status === 'completed') {
      const current = store.getState().user.user;
      store.dispatch(setUser({
        user: { ...current, candidate_resume: result.response.candidate_resume },
      }));
    }
    expect(store.getState().user.user?.candidate_resume).toBe('synthetic.pdf');
    expect(store.getState().user.user?.candidate_id).toBe(72);
  });

  it('does not restore student A’s cached profile when a CV removal finishes after student B signs in', async () => {
    signIn('token-a', 72, 'Student A');
    const attempt = beginAttachmentAttempt();
    const cached = store.getState().user.user;
    let release: () => void = () => undefined;
    const writes: string[] = [];
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      writes.push(authorization(config));
      release = () => resolve(httpOk(config, { operation: 'success' }));
    });
    const pending = settleResumeRemoval(attempt, cached);
    await until(() => writes.length > 0);
    signIn('token-b', 71, 'Student B');
    release();
    await pending;
    expect(writes.join(' ')).toContain('token-a');
    expect(writes.join(' ')).not.toContain('token-b');
    expect(store.getState().auth.token).toBe('token-b');
    expect(store.getState().user.user?.candidate_id).toBe(71);
    expect(store.getState().user.user?.candidate_name).toBe('Student B');
  });

  it('does not apply a delayed video removal onto the next student', async () => {
    signIn('token-a', 72, 'Student A');
    const attempt = beginAttachmentAttempt();
    const cached = store.getState().user.user;
    let release: () => void = () => undefined;
    let armed = false;
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      armed = true;
      release = () => resolve(httpOk(config, { operation: 'success' }));
    });
    const pending = settleVideoRemoval(attempt, () => {
      store.dispatch(setUser({ user: { ...cached, candidate_video: null } }));
    });
    await until(() => armed);
    signIn('token-b', 71, 'Student B');
    release();
    await pending;
    expect(store.getState().user.user?.candidate_id).toBe(71);
    expect(store.getState().user.user?.candidate_video).toBe('cached.mp4');
  });
});

describe('abandoned registration and verification', () => {
  function emailInput(action: ReturnType<typeof beginEditorAction>, pushes: string[], alerts: unknown[]) {
    return {
      editorAction: action,
      values: {
        email: 'new.student@example.test',
        password: 'synthetic-password',
        token: 'captcha-token',
        name: 'New Student',
        name_ar: 'طالب جديد',
      },
      mode: 'registration' as const,
      pathname: '/email',
      editorActive: () => true,
      push: (url: string) => pushes.push(url),
      alert: (message: unknown) => alerts.push(message),
    };
  }

  it('still registers and stores the pending token for the open email visit', async () => {
    const visit = beginEditorVisit('/email');
    const action = beginEditorAction(store.getState(), '/email', visit);
    const pushes: string[] = [];
    axios.defaults.adapter = async (config) => httpOk(config, {
      operation: 'success',
      unVerifiedToken: 'pending-current',
    });
    await completeEmailCaptcha(emailInput(action, pushes, []));
    expect(store.getState().auth.unVerifiedToken).toBe('pending-current');
    expect(store.getState().auth.isAuthenticated).toBe(false);
    expect(pushes).toEqual(['/verify-email/new.student@example.test']);
  });

  it('does not send an abandoned registration after the email editor is reopened', async () => {
    const visit = beginEditorVisit('/email');
    const action = beginEditorAction(store.getState(), '/email', visit);
    endEditorVisit(visit);
    beginEditorVisit('/email');
    const writes: string[] = [];
    axios.defaults.adapter = async (config) => {
      writes.push(String(config.url));
      return httpOk(config, { operation: 'success', unVerifiedToken: 'revived' });
    };
    await completeEmailCaptcha(emailInput(action, [], []));
    expect(writes).toEqual([]);
    expect(store.getState().auth.unVerifiedToken).toBeNull();
  });

  it('does not let an older registration replace a newer pending verification token', async () => {
    const visit = beginEditorVisit('/email');
    const first = beginEditorAction(store.getState(), '/email', visit);
    const releases: Array<(data: any) => void> = [];
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      releases.push((data) => resolve(httpOk(config, data)));
    });
    const pushes: string[] = [];
    const firstDone = completeEmailCaptcha(emailInput(first, pushes, []));
    await until(() => releases.length >= 1);
    const second = beginEditorAction(store.getState(), '/email', visit);
    const secondDone = completeEmailCaptcha(emailInput(second, pushes, []));
    await until(() => releases.length >= 2);
    expect(releases).toHaveLength(2);
    releases[1]({ operation: 'success', unVerifiedToken: 'token-newer' });
    await secondDone;
    releases[0]({ operation: 'success', unVerifiedToken: 'token-older' });
    await firstDone;
    expect(store.getState().auth.unVerifiedToken).toBe('token-newer');
  });

  it('does not sign someone in from an abandoned verification', async () => {
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/a@example.test', visit);
    endEditorVisit(visit);
    beginEditorVisit('/verify-email/b@example.test');
    axios.defaults.adapter = async (config) => httpOk(config, {
      operation: 'success',
      token: 'token-abandoned',
      email: 'a@example.test',
      isProfileCompleted: false,
      user: { candidate_id: 80, candidate_name: 'Abandoned' },
    });
    const pushes: string[] = [];
    await completeEmailVerification({
      editorAction: action,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      code: '1234',
      fromHome: false,
      fromProfile: false,
      push: (url) => pushes.push(url),
      alert: () => undefined,
    });
    expect(store.getState().auth.token).toBeNull();
    expect(store.getState().auth.isAuthenticated).toBe(false);
    expect(store.getState().user.user).toBeNull();
    expect(pushes).toEqual([]);
  });

  it('does not let an older verification replace a newer one', async () => {
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const first = beginEditorAction(store.getState(), '/verify-email/a@example.test', visit);
    const releases: Array<(data: any) => void> = [];
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      releases.push((data) => resolve(httpOk(config, data)));
    });
    const pushes: string[] = [];
    const firstDone = completeEmailVerification({
      editorAction: first,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      code: '1111',
      fromHome: false,
      fromProfile: false,
      push: (url) => pushes.push(url),
      alert: () => undefined,
    });
    await until(() => releases.length >= 1);
    const second = beginEditorAction(store.getState(), '/verify-email/a@example.test', visit);
    const secondDone = completeEmailVerification({
      editorAction: second,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      code: '2222',
      fromHome: false,
      fromProfile: false,
      push: (url) => pushes.push(url),
      alert: () => undefined,
    });
    await until(() => releases.length >= 2);
    expect(releases).toHaveLength(2);
    releases[0]({
      operation: 'success',
      token: 'token-older',
      email: 'a@example.test',
      isProfileCompleted: false,
      user: { candidate_id: 80, candidate_name: 'Older' },
    });
    await firstDone;
    releases[1]({
      operation: 'success',
      token: 'token-newer',
      email: 'a@example.test',
      isProfileCompleted: false,
      user: { candidate_id: 81, candidate_name: 'Newer' },
    });
    await secondDone;
    expect(store.getState().auth.token).toBe('token-newer');
    expect(store.getState().user.user?.candidate_id).toBe(81);
    expect(pushes).toEqual(['/phone-number']);
  });

  it('still verifies the open attempt and continues to the phone step', async () => {
    const visit = beginEditorVisit('/verify-email/new.student@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/new.student@example.test', visit);
    axios.defaults.adapter = async (config) => httpOk(config, {
      operation: 'success',
      token: 'token-current',
      email: 'new.student@example.test',
      isProfileCompleted: false,
      user: { candidate_id: 82, candidate_name: 'Current' },
    });
    const pushes: string[] = [];
    await completeEmailVerification({
      editorAction: action,
      pathname: '/verify-email/new.student@example.test',
      email: 'new.student@example.test',
      code: '1234',
      fromHome: false,
      fromProfile: false,
      push: (url) => pushes.push(url),
      alert: () => undefined,
    });
    expect(store.getState().auth.token).toBe('token-current');
    expect(store.getState().auth.isAuthenticated).toBe(true);
    expect(pushes).toEqual(['/phone-number']);
  });

  it('does not resend or navigate after the verification editor is reopened', async () => {
    const visit = beginEditorVisit('/verify-email/a@example.test');
    const session = studentSession(store.getState());
    endEditorVisit(visit);
    beginEditorVisit('/verify-email/a@example.test');
    const writes: string[] = [];
    const pushes: string[] = [];
    axios.defaults.adapter = async (config) => {
      writes.push(String(config.url));
      return httpOk(config, { operation: 'error', errorCode: 1 });
    };
    await completeResendVerification({
      visitId: visit,
      session,
      pathname: '/verify-email/a@example.test',
      email: 'a@example.test',
      captchaToken: 'captcha-token',
      push: (url) => pushes.push(url),
    });
    expect(writes).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('keeps a saved field for the same student but does not navigate when that editor is reopened', () => {
    signIn('token-a', 72, 'Student A');
    const visit = beginEditorVisit('/objective');
    const action = beginEditorAction(store.getState(), '/objective', visit);
    endEditorVisit(visit);
    beginEditorVisit('/objective');
    let applied = 0;
    let navigated = 0;
    const result = commitEditorSave(
      action,
      store.getState(),
      '/objective',
      () => { applied += 1; },
      () => { navigated += 1; },
    );
    expect(result).toBe('kept');
    expect(applied).toBe(1);
    expect(navigated).toBe(0);
  });

  it('still navigates when the same visit is open', () => {
    signIn('token-a', 72, 'Student A');
    const visit = beginEditorVisit('/objective');
    const action = beginEditorAction(store.getState(), '/objective', visit);
    let navigated = 0;
    expect(commitEditorSave(
      action,
      store.getState(),
      '/objective',
      () => undefined,
      () => { navigated += 1; },
    )).toBe('applied');
    expect(navigated).toBe(1);
  });

  it('ends the visit when the editor leaves and starts another when it returns, while the page stays mounted', () => {
    window.history.pushState({}, '', '/email');
    const life = new DefaultIonLifeCycleContext();
    let editorVisit: React.MutableRefObject<number> | null = null;
    function Probe() {
      editorVisit = useEditorVisit('email-visit');
      return React.createElement('div');
    }
    render(React.createElement(
      IonLifeCycleContext.Provider,
      { value: life },
      React.createElement(Probe),
    ));
    const first = editorVisit!.current;
    expect(editorVisitIsCurrent('/email', first)).toBe(true);
    act(() => {
      life.ionViewWillLeave();
    });
    expect(editorVisitIsCurrent('/email', first)).toBe(false);
    act(() => {
      life.ionViewWillEnter();
    });
    expect(editorVisit!.current).not.toBe(first);
    expect(editorVisitIsCurrent('/email', editorVisit!.current)).toBe(true);
  });
});

describe('stale HTTP errors', () => {
  it('does not log out the current student for an earlier student’s 401', async () => {
    signIn('token-a', 72, 'Student A');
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
    const pending = axios.get('/account/profile');
    await until(() => armed);
    signIn('token-b', 71, 'Student B');
    rejectRequest();
    await pending.catch(() => undefined);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-b');
    expect(store.getState().auth.isAuthenticated).toBe(true);
    logouts.stop();
  });

  it('still logs out when the current student’s own request is unauthorized', async () => {
    signIn('token-a', 72, 'Student A');
    axios.defaults.adapter = (config) => Promise.reject(new AxiosError(
      'unauthorized',
      AxiosError.ERR_BAD_REQUEST,
      config,
      {},
      { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config },
    ));
    const logouts = capture(userLogout$);
    await axios.get('/account/profile').catch(() => undefined);
    expect(logouts.count()).toBeGreaterThan(0);
    logouts.stop();
  });

  it('does not send the student offline when a superseded profile read fails', async () => {
    signIn('token-a', 72, 'Student A');
    let started = 0;
    let releaseFirst: () => void = () => undefined;
    axios.defaults.adapter = (config) => {
      started += 1;
      if (started === 1) {
        return new Promise((_resolve, reject) => {
          releaseFirst = () => reject(new AxiosError('Network Error', AxiosError.ERR_NETWORK, config));
        });
      }
      return Promise.resolve(httpOk(config, {
        candidate_id: 72,
        candidate_objective: 'newer objective',
      }));
    };
    const offline = capture(internetOffline$);
    const first = profile();
    const second = await profile();
    const beforeFailure = offline.count();
    releaseFirst();
    await first.catch(() => undefined);
    expect(offline.count() - beforeFailure).toBe(0);
    expect(second.candidate_objective).toBe('newer objective');
    offline.stop();
  });

  it('still reports a network failure for the current profile read', async () => {
    signIn('token-a', 72, 'Student A');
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
});
