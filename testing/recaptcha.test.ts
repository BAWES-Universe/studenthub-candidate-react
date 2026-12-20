import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Sentry from '@sentry/react';
import { getRecaptchaToken, RECAPTCHA_SITE_KEY, resetRecaptchaLoaderForTests } from '@/utils/recaptcha';

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

describe('getRecaptchaToken', () => {
  beforeEach(() => {
    resetRecaptchaLoaderForTests();
    delete window.grecaptcha;
    document.body.querySelectorAll('script').forEach((s) => s.remove());
    vi.mocked(Sentry.captureException).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves a token when grecaptcha is available', async () => {
    const execute = vi.fn().mockResolvedValue('token-123');
    window.grecaptcha = { ready: (cb: () => void) => cb(), execute };

    await expect(getRecaptchaToken('submit')).resolves.toBe('token-123');
    expect(execute).toHaveBeenCalledWith(RECAPTCHA_SITE_KEY, { action: 'submit' });
  });

  it('resolves once an injected script defines grecaptcha', async () => {
    const promise = getRecaptchaToken('submit', 2000);
    expect(document.querySelector('script[src*="recaptcha/api.js"]')).not.toBeNull();

    window.grecaptcha = { ready: (cb: () => void) => cb(), execute: vi.fn().mockResolvedValue('late-token') };

    await expect(promise).resolves.toBe('late-token');
  });

  it('rejects and reports to Sentry when the script fails to load', async () => {
    const promise = getRecaptchaToken('submit', 2000);
    const script = document.querySelector('script[src*="recaptcha/api.js"]') as HTMLScriptElement;
    script.dispatchEvent(new Event('error'));

    await expect(promise).rejects.toThrow('reCAPTCHA script failed to load');
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('rejects after the timeout when grecaptcha never appears', async () => {
    vi.useFakeTimers();
    const promise = getRecaptchaToken('submit', 1000);
    const assertion = expect(promise).rejects.toThrow('did not respond within 1000ms');
    await vi.advanceTimersByTimeAsync(1100);
    await assertion;
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});
