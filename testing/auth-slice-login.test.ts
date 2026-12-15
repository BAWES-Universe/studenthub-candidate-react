import { describe, it, expect } from 'vitest';
import { configureStore } from '@reduxjs/toolkit';
import authReducer, { setCredentials } from '@/store/slices/authSlice';
import { userLogin$ } from '@/providers/event.service';

describe('authSlice setCredentials', () => {
  it('is pure: does not emit userLogin$ (subscribers dispatch, causing Redux error #9)', () => {
    const store = configureStore({ reducer: { auth: authReducer } });
    let emitted = 0;
    const sub = userLogin$.subscribe(() => {
      emitted++;
      // mirrors init.ts subscriber which dispatches (OneSignal prompt, etc.)
      store.dispatch({ type: 'test/fromLoginSubscriber' });
    });

    expect(() => store.dispatch(setCredentials({ token: 'abc' }))).not.toThrow();
    expect(emitted).toBe(0);
    expect(store.getState().auth).toMatchObject({ token: 'abc', isAuthenticated: true });

    // call sites emit after dispatch; subscribers can safely dispatch then
    expect(() => userLogin$.next({})).not.toThrow();
    expect(emitted).toBe(1);
    sub.unsubscribe();
  });
});
