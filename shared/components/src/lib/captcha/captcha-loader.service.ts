import { HttpClient } from '@angular/common/http';
import { DOCUMENT, Injectable, inject } from '@angular/core';
import { Observable, map, shareReplay, timeout } from 'rxjs';

/** The parts of Cloudflare's Turnstile script that the captcha uses. */
export interface Turnstile {
  render(container: HTMLElement, options: TurnstileOptions): string | undefined;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

export interface TurnstileOptions {
  sitekey: string;
  action: string;
  theme: 'light' | 'dark' | 'auto';
  size: 'normal' | 'flexible' | 'compact';
  'response-field': boolean;
  callback: (token: string) => void;
  'expired-callback': () => void;
  'timeout-callback': () => void;
  'error-callback': (code?: string) => boolean;
  'unsupported-callback': () => void;
}

// Cloudflare requires this exact address. The script must not be bundled or cached by the app.
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** A request that hangs counts as failed after this long, so that the visitor can try again. */
export const CAPTCHA_LOAD_TIMEOUT_MS = 10_000;

/** Gets the site key and Cloudflare's script for every form that uses the captcha. */
@Injectable({ providedIn: 'root' })
export class CaptchaLoaderService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  /** Cloudflare's script. It loads once for all forms, and again only after a failure. */
  readonly turnstile$ = this.loadScript().pipe(timeout(CAPTCHA_LOAD_TIMEOUT_MS), shareReplay(1));

  /** The site key, or null when the captcha is off. */
  siteKey(): Observable<string | null> {
    return this.http.get<{ siteKey: string | null }>('/api/captcha').pipe(
      timeout(CAPTCHA_LOAD_TIMEOUT_MS),
      map((config) => config.siteKey)
    );
  }

  private loadScript(): Observable<Turnstile> {
    return new Observable((subscriber) => {
      const script = this.document.createElement('script');
      let loaded = false;
      const fail = () => subscriber.error(new Error('The captcha script did not load'));
      script.src = SCRIPT_URL;
      script.async = true;
      script.onerror = fail;
      script.onload = () => {
        const api = (this.document.defaultView as { turnstile?: Turnstile } | null)?.turnstile;
        if (!api) {
          fail();
          return;
        }
        loaded = true;
        subscriber.next(api);
        subscriber.complete();
      };
      this.document.head.appendChild(script);
      return () => {
        if (!loaded) script.remove();
      };
    });
  }
}
