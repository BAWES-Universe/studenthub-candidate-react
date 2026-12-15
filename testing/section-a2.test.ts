import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { profile } from '../src/providers/logged-in/account.service';
import { runExistingCivilSave } from '../src/providers/logged-in/civil-id-save';
import { completeEmailVerification } from '../src/providers/logged-in/email-submission';
import { beginEditorVisit, beginEditorAction } from '../src/providers/logged-in/profile-step';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import HomePage from '../src/pages/(dash)/home/page';
import ObjectivePage from '../src/pages/(auth)/objective/page';
import PhoneNumberPage from '../src/pages/(auth)/phone-number/page';

const originalAdapter = axios.defaults.adapter;

/**
 * Candidate::actionVerifyEmail returns _loginResponse. The id, name and email
 * are top-level. There is no user object.
 */
function loginResponse(overrides: Record<string, unknown> = {}) {
  return {
    operation: 'success',
    token: 'token-new',
    total_attempt: 0,
    token_status: 1,
    id: 90,
    name: 'New Student',
    email: 'new.student@example.test',
    language_pref: 'en',
    approved: 0,
    isProfileCompleted: false,
    pending: ['phone'],
    ...overrides,
  };
}

function candidateRecord(overrides: Record<string, unknown> = {}) {
  return {
    candidate_id: 72,
    candidate_name: 'Student A',
    candidate_email: 'a@example.test',
    candidate_objective: 'Weekend work',
    candidate_phone: '',
    candidate_civil_id: '290010112345',
    ...overrides,
  };
}

function httpOk(config: any, data: any) {
  return { data, status: 200, statusText: 'OK', headers: {}, config };
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function signIn(token: string, user: Record<string, unknown> | null) {
  store.dispatch(setCredentials({ token }));
  store.dispatch(setUser({ user }));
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

function submitForm(container: HTMLElement) {
  const form = container.querySelector('form') as HTMLFormElement & Record<string, any>;
  const key = Object.keys(form).find((name) => name.startsWith('__reactFiber') || name.startsWith('__reactInternalInstance'));
  const fiber = form[key || ''];
  const onSubmit = fiber?.memoizedProps?.onSubmit || fiber?.pendingProps?.onSubmit;
  onSubmit({ preventDefault() { return undefined; }, target: form });
}

function renderEditor(path: string, page: React.ComponentType) {
  const pushes: string[] = [];
  const life = new DefaultIonLifeCycleContext();
  const view = render(React.createElement(Provider, { store },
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

beforeEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
  window.history.pushState({}, '', '/');
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
});

describe('a Civil ID save and another profile read', () => {
  it('finishes the save when another profile read starts for the same student', async () => {
    signIn('token-a', candidateRecord());
    const releases: Array<(data: any) => void> = [];
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      releases.push((data) => resolve(httpOk(config, data)));
    });
    let saved = false;
    const pending = runExistingCivilSave({
      startedToken: 'token-a',
      currentToken: () => store.getState().auth.token,
      uploads: [],
      submit: async () => ({
        operation: 'success',
        message: 'Candidate Civil ID Info Updated Successfully',
      }),
      readProfile: () => profile(),
      onSaved: () => {
        saved = true;
      },
    });
    await until(() => releases.length >= 1);
    const other = profile();
    await until(() => releases.length >= 2);
    releases[1](candidateRecord({ candidate_civil_id: '299010112345' }));
    await other;
    releases[0](candidateRecord({ candidate_civil_id: '299010112345' }));
    const outcome = await pending;
    expect(outcome.status).toBe('saved');
    expect(saved).toBe(true);
  });

  it('still stops the save when the sign-in changes during the follow-up read', async () => {
    signIn('token-a', candidateRecord());
    let armed = false;
    let release: (data: any) => void = () => undefined;
    axios.defaults.adapter = (config) => new Promise((resolve) => {
      armed = true;
      release = (data) => resolve(httpOk(config, data));
    });
    let saved = false;
    const pending = runExistingCivilSave({
      startedToken: 'token-a',
      currentToken: () => store.getState().auth.token,
      uploads: [],
      submit: async () => ({ operation: 'success', message: 'Candidate Civil ID Info Updated Successfully' }),
      readProfile: () => profile(),
      onSaved: () => {
        saved = true;
      },
    });
    await until(() => armed);
    signIn('token-b', candidateRecord({ candidate_id: 71, candidate_name: 'Student B' }));
    release(candidateRecord());
    const outcome = await pending;
    expect(outcome.status).toBe('stopped');
    expect(saved).toBe(false);
    expect(store.getState().auth.token).toBe('token-b');
  });
});

describe('objective saves and a late Home profile', () => {
  function holdResponses() {
    const profiles: Array<(data: any) => void> = [];
    const objectives: Array<(data: any) => void> = [];
    let profileGets = 0;
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('/account/profile')) {
        profileGets += 1;
        return new Promise((resolve) => {
          profiles.push((data) => resolve(httpOk(config, data)));
        });
      }
      if (url.includes('update-objective')) {
        return new Promise((resolve) => {
          objectives.push((data) => resolve(httpOk(config, data)));
        });
      }
      if (url.includes('work-history')) {
        return Promise.resolve(httpOk(config, []));
      }
      if (url.includes('invitations')) {
        return Promise.resolve(httpOk(config, 0));
      }
      return Promise.resolve(httpOk(config, {}));
    };
    return {
      profiles,
      objectives,
      profileGets: () => profileGets,
    };
  }

  it('counts a profile request from mount and another from entering Home', async () => {
    signIn('token-a', candidateRecord());
    const held = holdResponses();
    window.history.pushState({}, '', '/home');
    const view = renderEditor('/home', HomePage);
    await flush();
    const afterMount = held.profileGets();
    await act(async () => {
      view.life.ionViewWillEnter();
    });
    await flush();
    expect(afterMount).toBeGreaterThanOrEqual(1);
    expect(held.profileGets()).toBeGreaterThan(afterMount);
    view.unmount();
  });

  it('does not let an older Home profile replace a newer objective', async () => {
    signIn('token-a', candidateRecord({ candidate_objective: 'Weekend work' }));
    const held = holdResponses();
    window.history.pushState({}, '', '/home');
    const home = renderEditor('/home', HomePage);
    await flush();
    expect(held.profiles.length).toBeGreaterThanOrEqual(1);
    home.unmount();

    window.history.pushState({}, '', '/objective');
    const objective = renderEditor('/objective', ObjectivePage);
    await flush();
    const textarea = objective.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Graduate role' } });
    });
    await act(async () => {
      submitForm(objective.container);
    });
    await until(() => held.objectives.length >= 1);
    held.objectives[0]({
      operation: 'success',
      message: 'Candidate Objective Info Updated Successfully',
    });
    await flush();
    expect(store.getState().user.user?.candidate_objective).toBe('Graduate role');

    held.profiles.forEach((release) => release(candidateRecord({ candidate_objective: 'Weekend work' })));
    await flush();
    expect(store.getState().user.user?.candidate_objective).toBe('Graduate role');
    objective.unmount();

    held.profiles.length = 0;
    window.history.pushState({}, '', '/home');
    const refresh = renderEditor('/home', HomePage);
    await flush();
    held.profiles.forEach((release) => release(candidateRecord({ candidate_objective: 'Graduate role' })));
    await flush();
    expect(store.getState().user.user?.candidate_objective).toBe('Graduate role');
    refresh.unmount();
  });

  it('keeps the newer objective when a second save starts before the first response', async () => {
    signIn('token-a', candidateRecord({ candidate_objective: 'Weekend work' }));
    const held = holdResponses();
    window.history.pushState({}, '', '/objective');
    const objective = renderEditor('/objective', ObjectivePage);
    await flush();
    const textarea = objective.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'First role' } });
    });
    await act(async () => {
      submitForm(objective.container);
    });
    await until(() => held.objectives.length >= 1);
    objective.unmount();
    window.history.pushState({}, '', '/objective');
    const reopened = renderEditor('/objective', ObjectivePage);
    await flush();
    const reopenedField = reopened.container.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(reopenedField, { target: { value: 'Graduate role' } });
    });
    await act(async () => {
      submitForm(reopened.container);
    });
    await flush();
    expect(held.objectives).toHaveLength(1);
    held.objectives[0]({
      operation: 'success',
      message: 'Candidate Objective Info Updated Successfully',
    });
    await flush();
    await until(() => held.objectives.length >= 2);
    held.objectives[1]({
      operation: 'success',
      message: 'Candidate Objective Info Updated Successfully',
    });
    await flush();
    expect(store.getState().user.user?.candidate_objective).toBe('Graduate role');
    reopened.unmount();

    window.history.pushState({}, '', '/objective');
    const again = renderEditor('/objective', ObjectivePage);
    await flush();
    const shown = again.container.querySelector('textarea') as HTMLTextAreaElement;
    expect(shown.value).toBe('Graduate role');
    again.unmount();

    window.history.pushState({}, '', '/home');
    const refresh = renderEditor('/home', HomePage);
    await flush();
    // This body only checks the client refresh. The database is read separately.
    held.profiles.forEach((release) => release(candidateRecord({ candidate_objective: 'Graduate role' })));
    await flush();
    expect(store.getState().user.user?.candidate_objective).toBe('Graduate role');
    refresh.unmount();
  });
});

describe('phone signup when the profile id arrives late', () => {
  function holdPhone() {
    const phones: Array<(data: any) => void> = [];
    const profiles: Array<(data: any) => void> = [];
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('update-phone')) {
        return new Promise((resolve) => {
          phones.push((data) => resolve(httpOk(config, data)));
        });
      }
      if (url.includes('/account/profile')) {
        return new Promise((resolve) => {
          profiles.push((data) => resolve(httpOk(config, data)));
        });
      }
      return Promise.resolve(httpOk(config, {}));
    };
    return { phones, profiles };
  }

  async function enterPhone(value: string) {
    window.history.pushState({}, '', '/phone-number');
    const view = renderEditor('/phone-number', PhoneNumberPage);
    await flush();
    const input = view.container.querySelector('input') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value } });
    });
    return view;
  }

  it('stores the candidate id from the verification response', async () => {
    const visit = beginEditorVisit('/verify-email/new.student@example.test');
    const action = beginEditorAction(store.getState(), '/verify-email/new.student@example.test', visit);
    axios.defaults.adapter = async (config) => httpOk(config, loginResponse());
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
    expect(store.getState().auth.token).toBe('token-new');
    expect(store.getState().user.user?.candidate_id).toBe(90);
    expect(store.getState().user.user?.candidate_name).toBe('New Student');
    expect(store.getState().user.user?.candidate_email).toBe('new.student@example.test');
    expect(pushes).toEqual(['/phone-number']);
  });

  it('advances to date of birth when the profile id arrives during the phone save', async () => {
    signIn('token-new', {
      candidate_email: 'new.student@example.test',
      candidate_name: 'New Student',
    });
    const held = holdPhone();
    const view = await enterPhone('+96560001122');
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.phones.length >= 1);
    const loaded = profile();
    await until(() => held.profiles.length >= 1);
    held.profiles[0](candidateRecord({
      candidate_id: 90,
      candidate_email: 'new.student@example.test',
      candidate_name: 'New Student',
      candidate_phone: '',
    }));
    const record = await loaded;
    store.dispatch(setUser({ user: record }));
    await flush();
    held.phones[0]({
      operation: 'success',
      message: 'Candidate phone number Updated Successfully',
    });
    await flush();
    expect(view.pushes).toEqual(['/dob']);
    expect(store.getState().user.user?.candidate_id).toBe(90);
    expect(store.getState().user.user?.candidate_phone).toBe('+96560001122');
    view.unmount();
  });

  it('still advances when the profile id is already known', async () => {
    signIn('token-new', candidateRecord({
      candidate_id: 90,
      candidate_phone: '',
    }));
    const held = holdPhone();
    const view = await enterPhone('+96560001122');
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.phones.length >= 1);
    held.phones[0]({
      operation: 'success',
      message: 'Candidate phone number Updated Successfully',
    });
    await flush();
    expect(view.pushes).toEqual(['/dob']);
    expect(store.getState().auth.token).toBe('token-new');
    view.unmount();
  });

  it('does not advance after the student changes', async () => {
    signIn('token-new', candidateRecord({ candidate_id: 90, candidate_phone: '' }));
    const held = holdPhone();
    const view = await enterPhone('+96560001122');
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.phones.length >= 1);
    signIn('token-b', candidateRecord({ candidate_id: 71, candidate_name: 'Student B' }));
    held.phones[0]({
      operation: 'success',
      message: 'Candidate phone number Updated Successfully',
    });
    await flush();
    expect(view.pushes).toEqual([]);
    expect(store.getState().auth.token).toBe('token-b');
    expect(store.getState().user.user?.candidate_id).toBe(71);
    view.unmount();
  });

  it('does not apply a phone save for a different candidate id', async () => {
    signIn('token-new', candidateRecord({ candidate_id: 90, candidate_phone: '' }));
    const held = holdPhone();
    const view = await enterPhone('+96560001122');
    await act(async () => {
      submitForm(view.container);
    });
    await until(() => held.phones.length >= 1);
    store.dispatch(setUser({
      user: candidateRecord({ candidate_id: 91, candidate_phone: '' }),
    }));
    held.phones[0]({
      operation: 'success',
      message: 'Candidate phone number Updated Successfully',
    });
    await flush();
    expect(view.pushes).toEqual([]);
    expect(store.getState().user.user?.candidate_id).toBe(91);
    expect(store.getState().user.user?.candidate_phone).toBe('');
    view.unmount();
  });
});
