import { act, fireEvent, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Switch } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DefaultIonLifeCycleContext, IonLifeCycleContext, IonRouterContext } from '@ionic/react';
import axios from '../src/providers/AxiosService';
import { logout, setCredentials, setUnVerifiedToken } from '../src/store/slices/authSlice';
import { setUser } from '../src/store/slices/userSlice';
import { store } from '../src/store/store';
import EducationsPage from '../src/pages/(auth)/educations/page';

const originalAdapter = axios.defaults.adapter;
const saved: Array<Array<Record<string, unknown>>> = [];

function sentEducations(data: unknown) {
  const text = typeof data === 'string' ? data : String(data ?? '');
  const params = new URLSearchParams(text);
  const rows: Array<Record<string, string>> = [];
  params.forEach((value, key) => {
    const match = key.match(/^candidateEducations\[(\d+)\]\[([^\]]+)\]$/);
    if (!match) {
      return;
    }
    const index = Number(match[1]);
    rows[index] = rows[index] ?? {};
    rows[index][match[2]] = value;
  });
  return rows.map((row) => ({
    ...row,
    graduation_year: row.graduation_year === undefined || row.graduation_year === '' ? null : Number(row.graduation_year),
    major_uuid: row.major_uuid ?? '',
  }));
}

function httpOk(config: unknown, data: unknown) {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: { get: () => '1' },
    config,
  };
}

function signOut() {
  store.dispatch(logout());
  store.dispatch(setUnVerifiedToken({ token: null }));
  store.dispatch(setUser({ user: null }));
}

function education(year: number | string | null, uuid: string, majorUuid: string, type = 'standard') {
  return {
    education_uuid: uuid,
    graduation_year: year,
    is_currently_studying: 0,
    education_type: type,
    university: { university_id: 1, university_name_en: 'Local Test University', university_name_ar: 'جامعة الاختبار' },
    degree: { degree_uuid: 'degree-1', degree_name_en: 'Bachelor of Arts', degree_name_ar: 'ليسانس الآداب' },
    major: { major_uuid: majorUuid, major_name_en: 'Accounting', major_name_ar: 'المحاسبة' },
    custom_institution_name: '',
    custom_major: '',
  };
}

function renderEducation() {
  window.history.pushState({}, '', '/educations?fromProfile=1');
  const life = new DefaultIonLifeCycleContext();
  return render(React.createElement(Provider, { store },
    React.createElement(MemoryRouter, { initialEntries: ['/educations?fromProfile=1'] },
      React.createElement(Switch, null,
        React.createElement(Route, {
          path: '/educations',
          render: () => React.createElement(IonLifeCycleContext.Provider, { value: life },
            React.createElement(IonRouterContext.Provider, {
              value: {
                push: () => undefined,
                goBack: () => undefined,
                canGoBack: () => true,
                back: () => undefined,
                nativeBack: () => undefined,
                routeInfo: { lastPathname: '/profile' },
              },
            }, React.createElement(EducationsPage))),
        }),
      ),
    ),
  ));
}

async function flush() {
  for (let i = 0; i < 30; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function changeFirstMajor(view: ReturnType<typeof renderEducation>) {
  const majors = view.getAllByLabelText(/Field of Study/i);
  await act(async () => {
    fireEvent.focus(majors[0]);
  });
  await flush();
  const choice = view.queryAllByText('Finance')[0] ?? view.queryAllByText('المالية')[0];
  if (!choice) {
    throw new Error(`major list did not show Finance: ${view.container.textContent?.slice(0, 500)}`);
  }
  await act(async () => {
    fireEvent.click(choice);
  });
  await flush();
}

async function save(view: ReturnType<typeof renderEducation>) {
  const form = view.container.querySelector('form');
  if (!form) {
    throw new Error('education form was not rendered');
  }
  await act(async () => {
    fireEvent.submit(form);
  });
  await flush();
}

function signInWith(records: ReturnType<typeof education>[]) {
  store.dispatch(setCredentials({ token: 'education-year-token' }));
  store.dispatch(setUser({
    user: {
      candidate_id: 78,
      candidate_name: 'Student A',
      candidateEducations: records,
    },
  }));
}

beforeEach(() => {
  saved.length = 0;
  signOut();
  axios.defaults.adapter = (config) => {
    const url = String(config.url);
    if (url.includes('/candidate-educations/save')) {
      const records = sentEducations(config.data);
      saved.push(records);
      return Promise.resolve(httpOk(config, { operation: 'success', candidateEducations: records }));
    }
    if (url.includes('/majors')) {
      return Promise.resolve(httpOk(config, [
        { major_uuid: 'major-finance', major_name_en: 'Finance', major_name_ar: 'المالية' },
      ]));
    }
    return Promise.resolve(httpOk(config, []));
  };
});

afterEach(() => {
  signOut();
  axios.defaults.adapter = originalAdapter;
});

describe('education graduation year', () => {
  it('keeps both years when only the first major changes and the years were numbers', async () => {
    signInWith([
      education(2024, 'education-1', 'major-accounting'),
      education(2022, 'education-2', 'major-accounting'),
    ]);
    const view = renderEducation();
    await flush();
    await changeFirstMajor(view);
    await save(view);
    expect(saved).toHaveLength(1);
    expect(saved[0][0].graduation_year).toBe(2024);
    expect(saved[0][1].graduation_year).toBe(2022);
    expect(saved[0][0].major_uuid).toBe('major-finance');
    expect(saved[0][1].major_uuid).toBe('major-accounting');
    view.unmount();
  });

  it('keeps both years when the stored years arrived as text', async () => {
    signInWith([
      education('2024', 'education-1', 'major-accounting'),
      education('2022', 'education-2', 'major-accounting'),
    ]);
    const view = renderEducation();
    await flush();
    await changeFirstMajor(view);
    await save(view);
    expect(saved[0][0].graduation_year).toBe(2024);
    expect(saved[0][1].graduation_year).toBe(2022);
    view.unmount();
  });

  it('sends an intentional year change and leaves the other year in place', async () => {
    signInWith([
      education(2024, 'education-1', 'major-accounting'),
      education(2022, 'education-2', 'major-accounting'),
    ]);
    const view = renderEducation();
    await flush();
    const years = view.container.querySelectorAll('input[name$="graduation_year"]');
    await act(async () => {
      fireEvent.change(years[0], { target: { value: '2025' } });
    });
    await save(view);
    expect(saved[0][0].graduation_year).toBe(2025);
    expect(saved[0][1].graduation_year).toBe(2022);
    view.unmount();
  });

  it('does not require a year for not studying and keeps a year that is already present', async () => {
    signInWith([
      education(null, 'education-1', '', 'not_studying'),
      education(2020, 'education-2', '', 'not_studying'),
    ]);
    const view = renderEducation();
    await flush();
    await save(view);
    expect(saved).toHaveLength(1);
    expect(saved[0][0].graduation_year).toBeNull();
    expect(saved[0][1].graduation_year).toBe(2020);
    view.unmount();
  });

  it('does not save a studying record when the year that would be sent is missing', async () => {
    signInWith([
      education(null, 'education-1', 'major-accounting'),
    ]);
    const view = renderEducation();
    await flush();
    await save(view);
    expect(saved).toHaveLength(0);
    view.unmount();
  });
});
