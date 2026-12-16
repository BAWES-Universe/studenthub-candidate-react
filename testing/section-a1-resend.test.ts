import { act, fireEvent, render } from '@testing-library/react';
import { AxiosError } from 'axios';
import React from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { internetOffline$, userLogout$ } from '../src/providers/event.service';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import VerifyEmailPage from '../src/pages/(auth)/verify-email/[email]/page';

const originalAdapter = axios.defaults.adapter;

function httpOk(config: any, data: any) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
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
      candidate_email: 'a@example.test',
    },
  }));
}

async function until(ready: () => boolean) {
  for (let i = 0; i < 40 && !ready(); i += 1) {
    await Promise.resolve();
  }
}

async function flush() {
  for (let i = 0; i < 20; i += 1) {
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

function unauthorized(config: any) {
  return new AxiosError(
    'unauthorized',
    AxiosError.ERR_BAD_REQUEST,
    config,
    {},
    { status: 401, statusText: 'Unauthorized', data: {}, headers: {}, config },
  );
}

beforeEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
  window.history.pushState({}, '', '/verify-email/a@example.test');
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
});

describe('Resend Code on the verification screen', () => {
  function renderScreen() {
    const pushes: string[] = [];
    const life = new DefaultIonLifeCycleContext();
    const view = render(React.createElement(Provider, { store },
      React.createElement(MemoryRouter, { initialEntries: ['/verify-email/a%40example.test'] },
        React.createElement(Switch, null,
          React.createElement(Route, {
            path: '/verify-email/:email',
            render: () => React.createElement(IonLifeCycleContext.Provider, { value: life },
              React.createElement(IonRouterContext.Provider, {
                value: {
                  push: (url: string) => { pushes.push(url); },
                  back: () => undefined,
                  canGoBack: () => false,
                  nativeBack: () => undefined,
                  routeInfo: undefined,
                },
              }, React.createElement(VerifyEmailPage))),
          }),
        ),
      ),
    ));
    return { ...view, pushes, life };
  }

  function resendAnchor(container: HTMLElement) {
    return Array.from(container.querySelectorAll('a')).find((link) => {
      const text = link.textContent || '';
      return text.includes('Resend Code') || text.includes('Loading');
    }) as HTMLAnchorElement;
  }

  function clickResend(container: HTMLElement) {
    const link = resendAnchor(container);
    const key = Object.keys(link).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
    const onClick = (link as unknown as Record<string, { memoizedProps?: { onClick?: () => void } }>)[key || ''].memoizedProps?.onClick;
    onClick?.();
    return link;
  }

  function holdCaptcha() {
    let release: (token: string) => void = () => undefined;
    let reject: (error: Error) => void = () => undefined;
    let calls = 0;
    (globalThis as { grecaptcha?: unknown }).grecaptcha = {
      ready(callback: () => void) { callback(); },
      execute() {
        calls += 1;
        return new Promise((resolve, rejectCaptcha) => {
          release = resolve;
          reject = rejectCaptcha;
        });
      },
    };
    return {
      calls: () => calls,
      release: (token = 'captcha-token') => release(token),
      reject: (error = new Error('captcha rejected')) => reject(error),
    };
  }

  function holdResend(captchaMode: 'immediate' | 'held' = 'immediate') {
    const releases: Array<(result: 'success' | 'network' | 'unauthorized' | 'code1' | 'code3') => void> = [];
    let resendPosts = 0;
    const verifyPosts: string[] = [];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('resend-verification')) {
        resendPosts += 1;
        return new Promise((resolve, reject) => {
          releases.push((result) => {
            if (result === 'network') {
              reject(networkError(config));
              return;
            }
            if (result === 'unauthorized') {
              reject(unauthorized(config));
              return;
            }
            if (result === 'code1' || result === 'code3') {
              resolve(httpOk(config, { operation: 'error', errorCode: result === 'code1' ? 1 : 3 }));
              return;
            }
            resolve(httpOk(config, { operation: 'success' }));
          });
        });
      }
      if (url.includes('verify-email')) {
        verifyPosts.push(url);
        return Promise.resolve(httpOk(config, {
          operation: 'success',
          token: 'token-verified',
          email: 'a@example.test',
          isProfileCompleted: false,
          user: { candidate_id: 80, candidate_name: 'New Student' },
        }));
      }
      return Promise.resolve(httpOk(config, {}));
    };
    const captcha = captchaMode === 'held' ? holdCaptcha() : undefined;
    if (!captcha) {
      (globalThis as { grecaptcha?: unknown }).grecaptcha = {
        ready(callback: () => void) { callback(); },
        execute() { return Promise.resolve('captcha-token'); },
      };
    }
    return {
      posts: () => resendPosts,
      releases,
      verifyPosts,
      captcha,
    };
  }

  async function settleNewestSuccessThenOlderFailure(
    releases: Array<(result: 'success' | 'network' | 'unauthorized' | 'code1' | 'code3') => void>,
    failure: 'network' | 'unauthorized' | 'code1' | 'code3',
  ) {
    await until(() => releases.length >= 1);
    if (releases.length > 1) {
      releases[releases.length - 1]('success');
      await flush();
      releases[0](failure);
      await flush();
      return;
    }
    releases[0]('success');
    await flush();
  }

  it('does not start a second CAPTCHA when Resend Code is tapped twice', async () => {
    const pending = holdResend('held');
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => {
      clickResend(container);
      clickResend(container);
    });
    expect(pending.captcha?.calls()).toBe(1);
    expect(container.textContent).toContain('Loading...');
    pending.captcha?.release();
    await until(() => pending.posts() >= 1);
    expect(pending.posts()).toBe(1);
    unmount();
  });

  it('does not send a second resend while the first request is still pending', async () => {
    const pending = holdResend();
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => {
      clickResend(container);
      clickResend(container);
    });
    await until(() => pending.posts() >= 1);
    await flush();
    expect(pending.posts()).toBe(1);
    expect(container.textContent).toContain('Loading...');
    unmount();
  });

  it('does not go offline when an older resend fails after a newer one succeeds', async () => {
    const pending = holdResend();
    const offline = capture(internetOffline$);
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => {
      clickResend(container);
      clickResend(container);
    });
    await settleNewestSuccessThenOlderFailure(pending.releases, 'network');
    expect(offline.count()).toBe(0);
    expect(pending.posts()).toBe(1);
    offline.stop();
    unmount();
  });

  it('does not log out when an older resend is unauthorized after a newer one succeeds', async () => {
    signIn('token-a', 72, 'Student A');
    const pending = holdResend();
    const logouts = capture(userLogout$);
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => {
      clickResend(container);
      clickResend(container);
    });
    await settleNewestSuccessThenOlderFailure(pending.releases, 'unauthorized');
    expect(logouts.count()).toBe(0);
    expect(pending.posts()).toBe(1);
    expect(store.getState().auth.token).toBe('token-a');
    logouts.stop();
    unmount();
  });

  it('does not navigate when an older resend returns errorCode 1 after a newer one succeeds', async () => {
    const pending = holdResend();
    const { container, pushes, unmount } = renderScreen();
    await flush();
    await act(async () => {
      clickResend(container);
      clickResend(container);
    });
    await settleNewestSuccessThenOlderFailure(pending.releases, 'code1');
    expect(pushes).toEqual([]);
    expect(pending.posts()).toBe(1);
    unmount();
  });

  it('does not navigate when an older resend returns errorCode 3 after a newer one succeeds', async () => {
    const pending = holdResend();
    const { container, pushes, unmount } = renderScreen();
    await flush();
    await act(async () => {
      clickResend(container);
      clickResend(container);
    });
    await settleNewestSuccessThenOlderFailure(pending.releases, 'code3');
    expect(pushes).toEqual([]);
    expect(pending.posts()).toBe(1);
    unmount();
  });

  it('still reports a network failure for the resend that is in progress', async () => {
    const pending = holdResend();
    const offline = capture(internetOffline$);
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 1);
    pending.releases[0]('network');
    await flush();
    expect(offline.count()).toBeGreaterThan(0);
    expect(container.textContent).toContain('Resend Code');
    offline.stop();
    unmount();
  });

  it('still logs out when the current resend is unauthorized', async () => {
    signIn('token-a', 72, 'Student A');
    const pending = holdResend();
    const logouts = capture(userLogout$);
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 1);
    pending.releases[0]('unauthorized');
    await flush();
    expect(logouts.count()).toBeGreaterThan(0);
    logouts.stop();
    unmount();
  });

  it('still leaves the verification screen when the current resend returns errorCode 1 or 3', async () => {
    const first = holdResend();
    const { container, pushes, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => first.releases.length >= 1);
    first.releases[0]('code1');
    await flush();
    expect(pushes).toEqual(['/']);
    pushes.splice(0, pushes.length);
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => first.releases.length >= 2);
    first.releases[1]('code3');
    await flush();
    expect(pushes).toEqual(['/']);
    unmount();
  });

  it('allows another resend after the first one succeeds', async () => {
    const pending = holdResend();
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 1);
    pending.releases[0]('success');
    await flush();
    expect(container.textContent).toContain('Resend Code');
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.posts() >= 2);
    expect(pending.posts()).toBe(2);
    unmount();
  });

  it('allows another resend after a rejected CAPTCHA', async () => {
    const captcha = holdCaptcha();
    let resendPosts = 0;
    axios.defaults.adapter = (config) => {
      if (String(config.url).includes('resend-verification')) resendPosts += 1;
      return Promise.resolve(httpOk(config, { operation: 'success' }));
    };
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await act(async () => { captcha.reject(); });
    await flush();
    expect(container.textContent).toContain('Resend Code');
    (globalThis as { grecaptcha?: unknown }).grecaptcha = {
      ready(callback: () => void) { callback(); },
      execute() { return Promise.resolve('captcha-token'); },
    };
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => resendPosts >= 1);
    expect(resendPosts).toBe(1);
    unmount();
  });

  it('does not let a resend abandoned by reopening affect the next one', async () => {
    const pending = holdResend();
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const { container, pushes, life, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 1);
    await act(async () => {
      life.ionViewWillLeave();
      life.ionViewWillEnter();
    });
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 2);
    pending.releases[1]('success');
    await flush();
    pending.releases[0]('network');
    await flush();
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(pushes).toEqual([]);
    expect(container.textContent).toContain('Resend Code');
    offline.stop();
    logouts.stop();
    unmount();
  });

  it('does not let a resend from the previous student log out the next one', async () => {
    signIn('token-a', 72, 'Student A');
    const pending = holdResend();
    const logouts = capture(userLogout$);
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 1);
    signIn('token-b', 71, 'Student B');
    await flush();
    pending.releases[0]('unauthorized');
    await flush();
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-b');
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.posts() >= 2);
    expect(pending.posts()).toBe(2);
    logouts.stop();
    unmount();
  });

  it('still verifies the code while a resend is pending', async () => {
    const pending = holdResend();
    const offline = capture(internetOffline$);
    const logouts = capture(userLogout$);
    const { container, unmount } = renderScreen();
    await flush();
    await act(async () => { fireEvent.click(resendAnchor(container)); });
    await until(() => pending.releases.length >= 1);
    const inputs = Array.from(container.querySelectorAll('input'));
    await act(async () => {
      inputs.slice(0, 4).forEach((input, index) => {
        fireEvent.change(input, { target: { value: String(index + 1) } });
      });
    });
    const form = container.querySelector('form') as HTMLFormElement & Record<string, any>;
    const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
    const onSubmit = form[key || ''].memoizedProps.onSubmit;
    await act(async () => {
      onSubmit({ preventDefault() { return undefined; }, target: form });
    });
    await flush();
    expect(pending.verifyPosts.length).toBeGreaterThan(0);
    expect(store.getState().auth.token).toBe('token-verified');
    pending.releases[0]('network');
    await flush();
    expect(offline.count()).toBe(0);
    expect(logouts.count()).toBe(0);
    expect(store.getState().auth.token).toBe('token-verified');
    offline.stop();
    logouts.stop();
    unmount();
  });
});
