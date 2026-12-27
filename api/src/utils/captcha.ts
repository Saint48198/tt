import { RequestHandler } from 'express';

// Cloudflare Turnstile. https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5000;
const MAX_TOKEN_LENGTH = 2048;

/** Must match CAPTCHA_HEADER in shared/components. A header works for JSON and file uploads. */
const CAPTCHA_HEADER = 'x-captcha-token';

const FAILED = 'Captcha check failed. Please try again.';
const UNAVAILABLE = 'The captcha check is unavailable. Please try again later.';

interface VerifyResult {
  success?: boolean;
  action?: string;
  'error-codes'?: string[];
  metadata?: { result_with_testing_key?: boolean };
}

type CaptchaSettings =
  | { status: 'on'; siteKey: string; secret: string }
  | { status: 'off' }
  | { status: 'incomplete' };

/** Both keys set: on. Neither set: off. Only one set: a mistake, so checks fail. */
export function captchaSettings(): CaptchaSettings {
  const siteKey = process.env.TURNSTILE_SITE_KEY?.trim();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (siteKey && secret) return { status: 'on', siteKey, secret };
  return { status: siteKey || secret ? 'incomplete' : 'off' };
}

async function verify(secret: string, token: string): Promise<VerifyResult> {
  const response = await fetch(VERIFY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret, response: token }),
    signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
  });
  return (await response.json()) as VerifyResult;
}

const warned = new Set<string>();
function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(`[captcha] ${message}`);
}

/**
 * Rejects a request that has no valid captcha token. Put it before the route's own handler:
 *
 *   router.post('/api/contact', requireCaptcha('contact'), handler)
 *
 * `action` must match the `action` of the form's <lib-captcha>, so that a token from one form
 * cannot be used on another. Tokens work once, so the form needs a new one after every request.
 */
export function requireCaptcha(action: string): RequestHandler {
  // Cloudflare rejects other characters in the browser, which would leave the form unusable.
  if (!/^[\w-]{1,32}$/.test(action)) throw new Error(`Invalid captcha action: ${action}`);

  return async (req, res, next) => {
    const settings = captchaSettings();
    if (settings.status === 'off') {
      warnOnce('TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are not set. Captcha checks are off.');
      next();
      return;
    }
    if (settings.status === 'incomplete') {
      console.error('[captcha] Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither.');
      res.status(503).json({ error: UNAVAILABLE });
      return;
    }

    const token = req.get(CAPTCHA_HEADER);
    if (!token || token.length > MAX_TOKEN_LENGTH) {
      res.status(400).json({ error: FAILED });
      return;
    }

    let result: VerifyResult;
    try {
      result = await verify(settings.secret, token);
    } catch (error) {
      console.error('[captcha] Could not reach Cloudflare:', error);
      res.status(503).json({ error: UNAVAILABLE });
      return;
    }

    if (result.success !== true) {
      const codes = result['error-codes'] ?? [];
      const visitorError = codes.some((code) =>
        ['missing-input-response', 'invalid-input-response', 'timeout-or-duplicate'].includes(code)
      );
      if (!visitorError) console.error('[captcha] Cloudflare could not check a token:', codes);
      res.status(visitorError ? 400 : 503).json({ error: visitorError ? FAILED : UNAVAILABLE });
      return;
    }

    if (result.metadata?.result_with_testing_key) {
      // Test keys accept any token and never report the action.
      warnOnce('Cloudflare test keys are in use. They do not block anyone.');
    } else if (result.action !== action) {
      res.status(400).json({ error: FAILED });
      return;
    }
    next();
  };
}
