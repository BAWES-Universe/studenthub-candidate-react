import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { setLanguage } from '../src/store/slices/appSlice';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import AreaPage from '../src/pages/(auth)/area/page';

const originalAdapter = axios.defaults.adapter;
const saved: Array<Record<string, string>> = [];
const held: Array<{ query: string; release: (payload?: unknown) => void }> = [];
const heldSaves: Array<{ release: () => void }> = [];
let holdSaves = false;

function httpOk(config: unknown, data: unknown) {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: { get: () => '1' },
    config,
  };
}

function prediction(name: string, id: string) {
  return {
    place_id: id,
    description: `${name}, Kuwait`,
    types: ['sublocality', 'political'],
    structured_formatting: { main_text: name, secondary_text: 'Kuwait' },
    terms: [{ value: name }, { value: 'Kuwait' }],
  };
}

function detail(name: string, id: string) {
  return {
    operation: 'success',
    area: {
      area_uuid: id,
      area_name_en: name,
      area_name_ar: name,
      area_latitude: name === 'Salmiya' ? '29.33' : '29.34',
      area_longitude: '48.07',
    },
    country: { country_id: 1, country_name_en: 'Kuwait', country_nationality_name_en: 'Kuwaiti' },
  };
}

function bodyOf(data: unknown) {
  const text = typeof data === 'string' ? data : String(data ?? '');
  return Object.fromEntries(new URLSearchParams(text).entries());
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function signIn(areaSaved: boolean) {
  store.dispatch(setLanguage({ language: 'en' }));
  store.dispatch(setCredentials({ token: 'area-token' }));
  store.dispatch(setUser({
    user: {
      candidate_id: 79,
      country_id: 49,
      nationality: { country_id: 49, country_nationality_name_en: 'Egyptian' },
      country: { country_id: 1, country_name_en: 'Kuwait', country_nationality_name_en: 'Kuwaiti' },
      candidate_area_uuid: areaSaved ? 'area-local-salmiya' : '',
      candidate_latitude: areaSaved ? '29.33' : '',
      candidate_longitude: areaSaved ? '48.07' : '',
      area: areaSaved ? { area_uuid: 'area-local-salmiya', area_name_en: 'Salmiya', area_name_ar: 'السالمية' } : null,
    },
  }));
}

function renderArea(search = '') {
  const visits: string[] = [];
  window.history.pushState({}, '', search ? `/area${search}` : '/area');
  const life = new DefaultIonLifeCycleContext();
  const view = render(React.createElement(Provider, { store },
    React.createElement(MemoryRouter, { initialEntries: [search ? `/area${search}` : '/area'] },
      React.createElement(Switch, null,
        React.createElement(Route, {
          path: '/area',
          render: () => React.createElement(IonLifeCycleContext.Provider, { value: life },
            React.createElement(IonRouterContext.Provider, {
              value: {
                push: (path: string) => { visits.push(path); },
                goBack: () => undefined,
                canGoBack: () => false,
                back: () => undefined,
                nativeBack: () => undefined,
                routeInfo: { lastPathname: '' },
              },
            }, React.createElement(AreaPage))),
        }),
      ),
    ),
  ));
  return Object.assign(view, { visits });
}

async function flush() {
  for (let i = 0; i < 20; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function settleSearch() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 650));
  });
  await flush();
}

async function setQuery(view: ReturnType<typeof renderArea>, value: string) {
  const input = view.getByRole('textbox');
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
}

async function editQuery(view: ReturnType<typeof renderArea>, value: string, keyUp = true) {
  const input = view.getByRole('textbox');
  await act(async () => {
    fireEvent.change(input, { target: { value } });
    if (keyUp) {
      fireEvent.keyUp(input);
    }
  });
  await settleSearch();
}

function suggestionText(view: ReturnType<typeof renderArea>) {
  return [...view.container.querySelectorAll('.border-b')].map((item) => item.textContent ?? '');
}

beforeEach(() => {
  saved.length = 0;
  held.length = 0;
  heldSaves.length = 0;
  holdSaves = false;
  signOut();
  axios.defaults.adapter = (config) => {
    const url = String(config.url);
    if (url.includes('place-predictions')) {
      const query = decodeURIComponent((url.split('query=')[1] || '').split('&')[0]);
      if (query === 'Salmiya-held') {
        return new Promise((resolve) => {
          held.push({
            query,
            release: (rows) => resolve(httpOk(config, rows)),
          });
        });
      }
      if (query === 'Hawally') {
        return Promise.resolve(httpOk(config, []));
      }
      if (query === 'Jabriya') {
        return Promise.resolve(httpOk(config, [prediction('Jabriya', 'area-jabriya')]));
      }
      if (query === 'Detail-held') {
        return Promise.resolve(httpOk(config, [prediction('Detail-held', 'detail-held')]));
      }
      return Promise.resolve(httpOk(config, [prediction('Salmiya', 'area-local-salmiya')]));
    }
    if (url.includes('place-detail')) {
      if (url.includes('detail-held')) {
        return new Promise((resolve) => {
          held.push({
            query: 'detail',
            release: (payload) => resolve(httpOk(config, payload ?? detail('Salmiya', 'area-local-salmiya'))),
          });
        });
      }
      const name = decodeURIComponent((url.split('name=')[1] || '').split('&')[0]);
      const id = name === 'Jabriya' ? 'area-jabriya' : 'area-local-salmiya';
      return Promise.resolve(httpOk(config, detail(name || 'Salmiya', id)));
    }
    if (url.includes('update-location')) {
      saved.push(bodyOf(config.data));
      const response = httpOk(config, {
        operation: 'success',
        area: { area_uuid: 'area-local-salmiya', area_name_en: 'Salmiya' },
        country: { country_id: 1, country_name_en: 'Kuwait' },
      });
      if (holdSaves) {
        return new Promise((resolve) => {
          heldSaves.push({ release: () => resolve(response) });
        });
      }
      return Promise.resolve(response);
    }
    return Promise.resolve(httpOk(config, {}));
  };
});

afterEach(() => {
  signOut();
  store.dispatch(setLanguage({ language: 'ar' }));
  axios.defaults.adapter = originalAdapter;
});

describe('area selection', () => {
  it('does not submit the previous area after the search text changes', async () => {
    signIn(true);
    const view = renderArea();
    await flush();
    await editQuery(view, 'Hawally');
    expect(suggestionText(view).join(' ')).not.toContain('Salmiya');
    expect(view.getByRole('button', { name: 'Next' })).toBeDisabled();
    await act(async () => {
      fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);
    });
    await flush();
    expect(saved).toHaveLength(0);
    expect(store.getState().user.user?.candidate_area_uuid).toBe('area-local-salmiya');
    expect(store.getState().user.user?.country_id).toBe(49);
    view.unmount();
  });

  it('clears the previous area when the new text is pasted', async () => {
    signIn(true);
    const view = renderArea();
    await flush();
    await editQuery(view, 'Hawally', false);
    expect(view.getByRole('button', { name: 'Next' })).toBeDisabled();
    await act(async () => {
      fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);
    });
    expect(saved).toHaveLength(0);
    view.unmount();
  });

  it('ignores an older search that finishes after a newer one', async () => {
    signIn(false);
    const view = renderArea();
    await flush();
    await editQuery(view, 'Salmiya-held');
    expect(held).toHaveLength(1);
    await editQuery(view, 'Hawally');
    held[0].release([prediction('Salmiya', 'area-local-salmiya')]);
    await flush();
    expect(suggestionText(view).join(' ')).not.toContain('Salmiya');
    expect(view.getByRole('button', { name: 'Next' })).toBeDisabled();
    view.unmount();
  });

  it('ignores a place detail that arrives after the text changes', async () => {
    signIn(false);
    axios.defaults.adapter = (config) => {
      const url = String(config.url);
      if (url.includes('place-predictions')) {
        return Promise.resolve(httpOk(config, [{
          ...prediction('Salmiya', 'detail-held'),
          place_id: 'detail-held',
        }]));
      }
      if (url.includes('place-detail')) {
        return new Promise((resolve) => {
          held.push({
            query: 'detail',
            release: () => resolve(httpOk(config, detail('Salmiya', 'area-local-salmiya'))),
          });
        });
      }
      return Promise.resolve(httpOk(config, {}));
    };
    const view = renderArea();
    await flush();
    await editQuery(view, 'Salmiya');
    const choice = view.container.querySelector('.border-b');
    expect(choice).toBeTruthy();
    await act(async () => {
      fireEvent.click(choice as Element);
    });
    expect(held).toHaveLength(1);
    await editQuery(view, 'Hawally');
    held[0].release([]);
    await flush();
    expect(view.getByRole('button', { name: 'Next' })).toBeDisabled();
    await act(async () => {
      fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);
    });
    expect(saved).toHaveLength(0);
    view.unmount();
  });

  it('saves a newly selected place and keeps an unchanged saved place', async () => {
    signIn(true);
    const view = renderArea();
    await flush();
    await act(async () => {
      fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);
    });
    await flush();
    expect(saved[0].area_uuid).toBe('area-local-salmiya');
    expect(saved[0].country_id).toBeUndefined();
    expect(store.getState().user.user?.country_id).toBe(49);
    saved.length = 0;
    await editQuery(view, 'Jabriya');
    const choice = view.container.querySelector('.border-b');
    await act(async () => {
      fireEvent.click(choice as Element);
    });
    await flush();
    expect(view.getByRole('button', { name: 'Next' })).toBeEnabled();
    await act(async () => {
      fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);
    });
    await flush();
    expect(saved[0].area_uuid).toBe('area-jabriya');
    expect(saved[0].query).toBe('Jabriya');
    expect(store.getState().user.user?.country_id).toBe(49);
    view.unmount();
  });

  it('enables Back when a search is cleared while its request is still running', async () => {
    signIn(true);
    const routes = [
      { search: '?from=home', back: 'Back to Home', destination: '/home' },
      { search: '?fromProfile=1', back: 'Back to Profile', destination: '/profile' },
    ];
    for (const route of routes) {
      held.length = 0;
      const view = renderArea(route.search);
      await flush();
      await editQuery(view, 'Salmiya-held');
      expect(held).toHaveLength(1);
      expect(view.getByRole('button', { name: route.back })).toBeDisabled();
      await setQuery(view, '');
      const back = view.getByRole('button', { name: route.back });
      expect(back).toBeEnabled();
      expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled();
      expect(suggestionText(view)).toEqual([]);
      await act(async () => {
        fireEvent.click(back);
      });
      expect(view.visits).toEqual([route.destination]);
      await settleSearch();
      held[0].release([prediction('Salmiya', 'area-local-salmiya')]);
      await flush();
      expect(view.getByRole('textbox')).toHaveValue('');
      expect(suggestionText(view)).toEqual([]);
      expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled();
      const backAfter = view.getByRole('button', { name: route.back });
      expect(backAfter).toBeEnabled();
      await act(async () => {
        fireEvent.click(backAfter);
      });
      expect(view.visits).toEqual([route.destination, route.destination]);
      expect(saved).toHaveLength(0);
      expect(store.getState().user.user?.candidate_area_uuid).toBe('area-local-salmiya');
      expect(store.getState().user.user?.country_id).toBe(49);
      view.unmount();
    }
  });

  it('enables Back when a place detail is cleared while its request is still running', async () => {
    signIn(true);
    const routes = [
      { search: '?from=home', back: 'Back to Home', destination: '/home' },
      { search: '?fromProfile=1', back: 'Back to Profile', destination: '/profile' },
    ];
    for (const route of routes) {
      held.length = 0;
      const view = renderArea(route.search);
      await flush();
      await editQuery(view, 'Detail-held');
      const choice = view.container.querySelector('.border-b');
      expect(choice).toBeTruthy();
      await act(async () => {
        fireEvent.click(choice as Element);
      });
      expect(held).toHaveLength(1);
      expect(view.getByRole('button', { name: route.back })).toBeDisabled();
      await setQuery(view, '');
      const back = view.getByRole('button', { name: route.back });
      expect(back).toBeEnabled();
      expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled();
      expect(suggestionText(view)).toEqual([]);
      await act(async () => {
        fireEvent.click(back);
      });
      expect(view.visits).toEqual([route.destination]);
      held[0].release(detail('Salmiya', 'area-local-salmiya'));
      await flush();
      expect(view.getByRole('textbox')).toHaveValue('');
      expect(suggestionText(view)).toEqual([]);
      expect(view.getByRole('button', { name: 'Save changes' })).toBeDisabled();
      const backAfter = view.getByRole('button', { name: route.back });
      expect(backAfter).toBeEnabled();
      await act(async () => {
        fireEvent.click(backAfter);
      });
      expect(view.visits).toEqual([route.destination, route.destination]);
      expect(saved).toHaveLength(0);
      expect(store.getState().user.user?.candidate_area_uuid).toBe('area-local-salmiya');
      view.unmount();
    }
  });

  it('does not let an older search enable save for a newer choice', async () => {
    signIn(true);
    const view = renderArea('?from=home');
    await flush();
    await editQuery(view, 'Salmiya-held');
    await setQuery(view, '');
    expect(view.getByRole('button', { name: 'Back to Home' })).toBeEnabled();
    await editQuery(view, 'Detail-held');
    const choice = view.container.querySelector('.border-b');
    await act(async () => {
      fireEvent.click(choice as Element);
    });
    expect(held).toHaveLength(2);
    expect(view.getByRole('button', { name: 'Back to Home' })).toBeDisabled();
    held[0].release([prediction('Salmiya', 'area-local-salmiya')]);
    await flush();
    expect(view.getByRole('textbox')).toHaveValue('Detail-held');
    expect(suggestionText(view)).toEqual([]);
    expect(view.getByRole('button', { name: 'Back to Home' })).toBeDisabled();
    expect(view.queryByRole('button', { name: 'Save changes' })).toBeNull();
    held[1].release(detail('Jabriya', 'area-jabriya'));
    await flush();
    expect(view.getByRole('textbox')).toHaveValue('Jabriya');
    expect(view.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    expect(view.getByRole('button', { name: 'Back to Home' })).toBeEnabled();
    await act(async () => {
      fireEvent.submit(view.container.querySelector('form') as HTMLFormElement);
    });
    await flush();
    expect(saved).toHaveLength(1);
    expect(saved[0].area_uuid).toBe('area-jabriya');
    expect(saved[0].query).toBe('Jabriya');
    expect(saved[0].country_id).toBeUndefined();
    expect(store.getState().user.user?.country_id).toBe(49);
    view.unmount();
  });

  it('keeps Back disabled until a save finishes even if a lookup is cleared', async () => {
    signIn(true);
    holdSaves = true;
    const view = renderArea('?fromProfile=1');
    await flush();
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Save changes' }));
    });
    expect(heldSaves).toHaveLength(1);
    expect(view.getByRole('button', { name: 'Back to Profile' })).toBeDisabled();
    await editQuery(view, 'Salmiya-held');
    await setQuery(view, '');
    held[0].release([prediction('Salmiya', 'area-local-salmiya')]);
    await flush();
    expect(view.getByRole('button', { name: 'Back to Profile' })).toBeDisabled();
    expect(saved).toHaveLength(1);
    expect(saved[0].area_uuid).toBe('area-local-salmiya');
    heldSaves[0].release();
    await flush();
    expect(view.getByRole('button', { name: 'Back to Profile' })).toBeEnabled();
    expect(store.getState().user.user?.candidate_area_uuid).toBe('area-local-salmiya');
    expect(store.getState().user.user?.country_id).toBe(49);
    view.unmount();
  });
});
