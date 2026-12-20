import * as Sentry from "@sentry/react";

export const RECAPTCHA_SITE_KEY = '6Lei9R4pAAAAAEJYoXxoIvP2Uu0oq8iXkCVfmy6V';

const RECAPTCHA_SRC = `https://www.google.com/recaptcha/api.js?render=${RECAPTCHA_SITE_KEY}`;
const DEFAULT_TIMEOUT_MS = 10000;
const POLL_INTERVAL_MS = 100;

export interface Grecaptcha {
  ready: (callback: () => void) => void;
  execute: (siteKey: string, options: { action: string }) => Promise<string>;
}

declare global {
  interface Window {
    grecaptcha?: Grecaptcha;
  }
}

let loader: Promise<Grecaptcha> | null = null;

function isReady(): boolean {
  return typeof window.grecaptcha?.ready === 'function';
}

function loadRecaptcha(): Promise<Grecaptcha> {
  if (isReady()) {
    return Promise.resolve(window.grecaptcha as Grecaptcha);
  }

  if (!loader) {
    loader = new Promise<Grecaptcha>((resolve, reject) => {
      // The index.html script may still be loading or may have been blocked; inject our own as a fallback.
      const script = document.createElement('script');
      script.src = RECAPTCHA_SRC;
      script.async = true;
      script.onerror = () => {
        clearInterval(poll);
        script.remove();
        reject(new Error('reCAPTCHA script failed to load'));
      };

      const poll = setInterval(() => {
        if (isReady()) {
          clearInterval(poll);
          resolve(window.grecaptcha as Grecaptcha);
        }
      }, POLL_INTERVAL_MS);

      document.body.appendChild(script);
    }).catch((error) => {
      loader = null;
      throw error;
    });
  }

  return loader;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`reCAPTCHA did not respond within ${timeoutMs}ms`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function getRecaptchaToken(action = 'submit', timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  try {
    return await withTimeout(
      loadRecaptcha().then(
        (grecaptcha) =>
          new Promise<string>((resolve, reject) => {
            grecaptcha.ready(() => {
              grecaptcha.execute(RECAPTCHA_SITE_KEY, { action }).then(resolve, reject);
            });
          })
      ),
      timeoutMs
    );
  } catch (error) {
    Sentry.captureException(error, {
      tags: { recaptcha_action: action },
      extra: {
        grecaptchaDefined: typeof window.grecaptcha !== 'undefined',
        path: window.location.pathname,
      },
    });
    throw error;
  }
}

export function resetRecaptchaLoaderForTests(): void {
  loader = null;
}
