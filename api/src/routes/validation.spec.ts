import express, { RequestHandler } from 'express';
import { once } from 'events';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { db } from '../db';
import { attractionService } from '../services/attractionService';
import { cityService } from '../services/cityService';
import attractions from './attractions';
import cities from './cities';
import tags from './tags';

jest.mock('../db', () => ({
  db: { get: jest.fn(), all: jest.fn(), run: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock('../utils/authUtil', () => ({
  isAdmin: () => true,
  requireAdmin: ((_req, res, next) => {
    res.locals.actor = { id: 1 };
    next();
  }) as RequestHandler,
  requireUser: ((_req, res, next) => {
    res.locals.actor = { id: 1 };
    next();
  }) as RequestHandler,
}));

let server: Server;
beforeAll(async () => {
  const app = express();
  app.use(express.json(), cities, attractions, tags);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterAll(() => server.close());

function post(path: string, body: object) {
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

it.each(['cities', 'attractions'])(
  'accepts 0 as a coordinate for %s but not a blank',
  async (path) => {
    jest.spyOn(cityService, 'createCity').mockResolvedValue({ id: 1 });
    jest.spyOn(attractionService, 'createAttraction').mockResolvedValue({ id: 1 });
    const place = { name: 'Equator', country_id: 1, lng: 32 };
    expect((await post(path, { ...place, lat: 0 })).status).toBe(201);
    for (const lat of ['', null, 'north']) {
      expect((await post(path, { ...place, lat })).status).toBe(400);
    }
  }
);

describe('merging tags into a new tag', () => {
  const query = jest.fn();
  const statements = () => query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0]);
  beforeEach(() => {
    query.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('SELECT id, name')) {
        return { rows: params[0] === 'old' ? [{ id: 1, name: 'old' }] : [] };
      }
      if (sql.includes('COUNT(*)')) return { rows: [{ cnt: 3 }] };
      return { rows: [{ id: 2 }], rowCount: 1 };
    });
    (db.pool.connect as jest.Mock).mockResolvedValue({ query, release: jest.fn() });
  });
  const body = { fromName: 'old', toName: 'new', createTarget: true };

  it('writes nothing on a dry run', async () => {
    const response = await post('tags/merge', { ...body, dryRun: true });
    expect((await response.json()).to).toEqual({ id: null, name: 'new' });
    expect(new Set(statements())).toEqual(new Set(['SELECT']));
  });

  it('creates the target inside the transaction', async () => {
    expect((await post('tags/merge', body)).status).toBe(200);
    expect(statements().indexOf('INSERT')).toBeGreaterThan(statements().indexOf('BEGIN'));
    expect(statements().at(-1)).toBe('COMMIT');
  });
});
