import express from 'express';
import { once } from 'events';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { requireCaptcha } from '../utils/captcha';
import captcha from './captcha';

const realFetch = global.fetch;
const cloudflare = jest.fn();
const handler = jest.fn((_req: express.Request, res: express.Response) => {
  res.json({ ok: true });
});
const saved = {
  site: process.env.TURNSTILE_SITE_KEY,
  secret: process.env.TURNSTILE_SECRET_KEY,
};
let server: Server;
let origin: string;

function setKeys(site?: string, secret?: string) {
  for (const [name, value] of [
    ['TURNSTILE_SITE_KEY', site],
    ['TURNSTILE_SECRET_KEY', secret],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

function answer(body: object) {
  cloudflare.mockResolvedValue({ json: async () => body });
}

function submit(token?: string) {
  return realFetch(origin + '/form', {
    method: 'POST',
    headers: token ? { 'X-Captcha-Token': token } : {},
  });
}

beforeAll(async () => {
  global.fetch = cloudflare as unknown as typeof fetch;
  const app = express();
  app.use(captcha);
  app.post('/form', requireCaptcha('contact'), handler);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
  global.fetch = realFetch;
  setKeys(saved.site, saved.secret);
});

beforeEach(() => {
  jest.clearAllMocks();
  cloudflare.mockReset();
  jest.spyOn(console, 'error').mockImplementation();
  jest.spyOn(console, 'warn').mockImplementation();
  setKeys('site', 'secret');
});

afterEach(() => jest.restoreAllMocks());

it('accepts a token that Cloudflare confirms for this form', async () => {
  answer({ success: true, action: 'contact' });
  expect((await submit('token')).status).toBe(200);
  expect(handler).toHaveBeenCalledTimes(1);
  expect(JSON.parse(cloudflare.mock.calls[0][1].body)).toEqual({
    secret: 'secret',
    response: 'token',
  });
});

it.each([undefined, 'x'.repeat(2049)])(
  'rejects a missing or oversized token without asking Cloudflare',
  async (token) => {
    expect((await submit(token)).status).toBe(400);
    expect(cloudflare).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  }
);

it.each([
  ['a used token', { success: false, 'error-codes': ['timeout-or-duplicate'] }, 400],
  ['an invalid token', { success: false, 'error-codes': ['invalid-input-response'] }, 400],
  ['a token from another form', { success: true, action: 'login' }, 400],
  ['a token with no action', { success: true }, 400],
  ['a wrong secret key', { success: false, 'error-codes': ['invalid-input-secret'] }, 503],
  ['a Cloudflare error', { success: false, 'error-codes': ['internal-error'] }, 503],
])('refuses %s', async (_name, body, status) => {
  answer(body);
  expect((await submit('token')).status).toBe(status);
  expect(handler).not.toHaveBeenCalled();
});

it('refuses the request when Cloudflare cannot be reached', async () => {
  cloudflare.mockRejectedValue(new Error('timeout'));
  expect((await submit('token')).status).toBe(503);
  expect(handler).not.toHaveBeenCalled();
});

it('accepts Cloudflare test keys, which report no action', async () => {
  answer({ success: true, metadata: { result_with_testing_key: true } });
  expect((await submit('token')).status).toBe(200);
});

it('is off when neither key is set', async () => {
  setKeys();
  expect((await submit()).status).toBe(200);
  expect(await (await realFetch(origin + '/api/captcha')).json()).toEqual({ siteKey: null });
});

it.each([
  ['site', ''],
  ['', 'secret'],
])('refuses requests when only one key is set', async (site, secret) => {
  setKeys(site, secret);
  expect((await submit('token')).status).toBe(503);
  expect((await realFetch(origin + '/api/captcha')).status).toBe(503);
  expect(handler).not.toHaveBeenCalled();
});

it('publishes the site key but never the secret', async () => {
  setKeys('public-site-key', 'private-value');
  const text = await (await realFetch(origin + '/api/captcha')).text();
  expect(JSON.parse(text)).toEqual({ siteKey: 'public-site-key' });
});

it('rejects an action name that Cloudflare would not accept', () => {
  expect(() => requireCaptcha('contact form')).toThrow('Invalid captcha action');
});
