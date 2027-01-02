import express from 'express';
import { once } from 'events';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { db } from '../db';
import { generateToken } from '../utils/jwt';
import attractions from './attractions';
import cities from './cities';
import countries from './countries';
import states from './states';
import stats from './stats';
import trips from './trips';
import visits from './visits';

jest.mock('../db', () => ({
  db: { get: jest.fn(), all: jest.fn(), run: jest.fn(), pool: { connect: jest.fn() } },
}));

const member = { id: 7, username: 'member', email: 'member@example.test', roles: [] };
const admin = { ...member, id: 9, username: 'admin', roles: ['admin'] };
const host = { id: 3, username: 'host' };
const originalSecret = process.env.JWT_SECRET;
let server: Server;
let token: string;
let adminToken: string;

beforeAll(async () => {
  process.env.JWT_SECRET = 'local-traveler-test';
  token = generateToken(member);
  adminToken = generateToken(admin);
  const app = express();
  app.use(express.json(), attractions, cities, countries, states, stats, trips, visits);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterAll(() => {
  server.close();
  if (originalSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
});
beforeEach(() => {
  jest.clearAllMocks();
  (db.get as jest.Mock).mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes('JOIN user_tokens'))
      return { [token]: member, [adminToken]: admin }[String(params[1])];
    if (sql.includes('LOWER(username)')) return params[0] === host.username ? host : undefined;
    return undefined;
  });
  (db.all as jest.Mock).mockResolvedValue([]);
  (db.run as jest.Mock).mockResolvedValue({ rowCount: 1, rows: [{ id: 5 }] });
});

function request(method: string, path: string, auth?: string, body?: object) {
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth && { Authorization: `Bearer ${auth}` }),
    },
    body: body && JSON.stringify(body),
  });
}
const calls = (mock: unknown, text: string) =>
  (mock as jest.Mock).mock.calls.filter(([sql]) => sql.includes(text));

describe.each(['countries', 'states', 'cities', 'attractions', 'trips'])('reading %s', (path) => {
  it.each([
    ['the named user', '?username=host', true, host.id],
    ['the signed-in user', '', true, member.id],
    ['nobody when signed out', '', false, null],
    ['nobody for an unknown name', '?username=nobody', true, null],
  ])('uses the data of %s', async (_who, query, signedIn, userId) => {
    const response = await request('GET', path + query, signedIn ? token : undefined);
    expect(response.status).toBe(200);
    const [, params] = calls(db.all, path === 'trips' ? 'FROM trips' : 'user_visits')[0];
    expect(params).toContain(userId);
  });
});

describe.each([
  ['cities', 'city'],
  ['attractions', 'attraction'],
])('saving the visited date of %s', (path, type) => {
  const place = { name: 'Rome', country_id: 1, lat: 41.9, lng: 12.5 };

  it('stores the date for the signed-in user and not on the shared entry', async () => {
    const body = { ...place, last_visited: '2024-05-01' };
    expect((await request('POST', path, adminToken, body)).status).toBe(201);
    expect((await request('PUT', `${path}/5`, adminToken, body)).status).toBe(200);
    const saved = calls(db.run, 'INSERT INTO user_visits').filter(([, p]) => p.length === 4);
    expect(saved.map(([, params]) => params)).toEqual(
      Array(2).fill([admin.id, type, 5, '2024-05-01'])
    );
    for (const [sql] of (db.run as jest.Mock).mock.calls) {
      if (!sql.includes('user_visits')) expect(sql).not.toContain('last_visited');
    }
  });

  it('removes only the own date, and leaves it alone when it is not sent', async () => {
    await request('PUT', `${path}/5`, adminToken, place);
    expect(calls(db.run, 'user_visits')).toHaveLength(0);
    await request('PUT', `${path}/5`, adminToken, { ...place, last_visited: null });
    expect(calls(db.run, 'user_visits')).toEqual([
      [expect.stringContaining('DELETE FROM user_visits'), [admin.id, type, 5]],
    ]);
  });
});

describe.each(['country', 'state', 'city', 'attraction'])(
  'the own visited date of a %s',
  (type) => {
    const url = `visits/${type}/5`;
    beforeEach(() => {
      const signIn = (db.get as jest.Mock).getMockImplementation();
      (db.get as jest.Mock).mockImplementation((sql: string, params: unknown[]) =>
        sql.startsWith('SELECT id FROM') && params[0] === 5 ? { id: 5 } : signIn?.(sql, params)
      );
    });

    it('can be set and removed by any signed-in user, and changes nothing else', async () => {
      expect((await request('PUT', url, token, { last_visited: '2024-05-01' })).status).toBe(200);
      expect((await request('PUT', url, token, { last_visited: null })).status).toBe(200);
      const statements = (db.run as jest.Mock).mock.calls;
      expect(statements[0][1]).toEqual([member.id, type, 5, '2024-05-01']);
      expect(statements.at(-1)[1]).toEqual([member.id, type, 5]);
      for (const [sql] of statements) expect(sql).toMatch(/^(INSERT INTO|DELETE FROM) user_visits/);
    });

    it('needs a sign-in, a known place and a real date', async () => {
      const date = { last_visited: '2024-05-01' };
      expect((await request('PUT', url, undefined, date)).status).toBe(401);
      expect((await request('PUT', `visits/${type}/6`, token, date)).status).toBe(404);
      expect((await request('PUT', `visits/${type}/x`, token, date)).status).toBe(400);
      for (const last_visited of ['2024-02-31', '2024', 5, undefined]) {
        expect((await request('PUT', url, token, { last_visited })).status).toBe(400);
      }
      expect((await request('PUT', 'visits/user/5', token, date)).status).toBe(400);
      expect(db.run).not.toHaveBeenCalled();
    });
  }
);

describe('dashboard stats', () => {
  it('count the visits of the signed-in admin next to the shared totals', async () => {
    const signIn = (db.get as jest.Mock).getMockImplementation();
    (db.get as jest.Mock).mockImplementation((sql: string, params: unknown[]) =>
      sql.includes('user_visits') ? { total: '1197', visited: '74' } : signIn?.(sql, params)
    );
    const response = await request('GET', 'stats', adminToken);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ visitedAttractions: 74, totalAttractions: 1197 });
    const counts = calls(db.get, 'user_visits');
    expect(counts).toHaveLength(4);
    for (const [, params] of counts) expect(params).toEqual([admin.id]);
  });
});

describe('metrics page', () => {
  it('counts only the countries the signed-in admin visited in each region', async () => {
    const response = await request('GET', 'stats/analytics', adminToken);
    expect(response.status).toBe(200);
    const [[sql, params]] = calls(db.all, 'world_regions');
    expect(sql).toContain('user_visits');
    expect(sql).toContain('v.last_visited IS NOT NULL');
    expect(params).toEqual([admin.id]);
  });
});

describe('trips', () => {
  it('need a signed-in user to change', async () => {
    for (const [method, path] of [
      ['POST', 'trips'],
      ['PUT', 'trips/5'],
      ['DELETE', 'trips/5'],
    ]) {
      expect((await request(method, path, undefined, { name: 'Italy' })).status).toBe(401);
    }
    expect(db.run).not.toHaveBeenCalled();
  });

  it('are created, changed and deleted for the signed-in user only', async () => {
    const body = { name: 'Italy', user_id: host.id };
    expect((await request('POST', 'trips', token, body)).status).toBe(201);
    expect((await request('PUT', 'trips/5', token, body)).status).toBe(200);
    expect((await request('DELETE', 'trips/5', token)).status).toBe(200);
    for (const [, params] of (db.run as jest.Mock).mock.calls) {
      expect(params.at(-1)).toBe(member.id);
    }
    (db.run as jest.Mock).mockResolvedValue({ rowCount: 0, rows: [] });
    expect((await request('PUT', 'trips/6', token, body)).status).toBe(404);
    expect((await request('DELETE', 'trips/6', token)).status).toBe(404);
  });
});
