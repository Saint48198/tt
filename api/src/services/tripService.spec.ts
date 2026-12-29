import type { PlanCity } from '@shared/types';
import { db } from '../db';
import { geocodeService } from './geocodeService';
import { infoService } from './infoService';
import { tripService } from './tripService';

jest.mock('../db', () => ({ db: { run: jest.fn(), pool: { connect: jest.fn() } } }));

const lisbon = {
  id: 77,
  name: 'Lisbon',
  country: 'Portugal',
  country_code: 'PT',
  country_id: 2,
  state_id: null,
  lat: 38.72,
  lng: -9.13,
};
const item = (cities?: Record<string, object>) => ({
  id: 1,
  order: 1,
  type: 'flight',
  startDate: '2027-05-01',
  endDate: '2027-05-01',
  from: 'Lisbon',
  ...(cities && { cities: cities as Record<string, PlanCity> }),
});

let lookup: jest.SpyInstance;
let known: { id: number }[];
let tripRows: { id: number }[];
let statements: [string, unknown[]][];
const release = jest.fn();
const run = (text: string) => statements.filter(([sql]) => sql.trim().startsWith(text));
const last = () => statements.at(-1)?.[0];

beforeEach(() => {
  jest.clearAllMocks();
  known = [];
  tripRows = [{ id: 5 }];
  statements = [];
  (db.run as jest.Mock).mockResolvedValue({ rowCount: 1, rows: [{ id: 5 }] });
  const query = jest.fn(async (sql: string, params: unknown[]) => {
    statements.push([sql, params]);
    if (sql.startsWith('SELECT ci.id')) return { rows: known };
    if (sql.includes('INSERT INTO cities')) return { rows: [{ id: 300 }] };
    return { rowCount: tripRows.length, rows: tripRows };
  });
  (db.pool.connect as jest.Mock).mockResolvedValue({ query, release });
  lookup = jest.spyOn(geocodeService, 'getSuggestedCity').mockResolvedValue(lisbon);
  jest.spyOn(infoService, 'findCityArticle').mockResolvedValue('Lisbon');
  jest.spyOn(console, 'error').mockImplementation();
});
afterEach(() => jest.restoreAllMocks());

const update = (...plan: ReturnType<typeof item>[]) =>
  tripService.updateTrip(5, { name: 'Trip', plan }, 7);
const picked = { from: { place_id: 77, country: 'Portugal' } };

it('adds a new city once, with the details of the lookup, together with the trip', async () => {
  await update(item(picked), item(picked));
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(run('INSERT INTO cities').map(([, params]) => params)).toEqual([
    ['Lisbon', 38.72, -9.13, null, 2, 'Lisbon'],
  ]);
  const plan = JSON.parse(String(run('UPDATE trips')[0][1][2]));
  expect(plan.map((p: { cities: object }) => p.cities)).toEqual(
    Array(2).fill({ from: { country: 'Portugal', city_id: 300 } })
  );
  expect(last()).toBe('COMMIT');
  expect(release).toHaveBeenCalled();
});

it('also does so for a new trip', async () => {
  const plan = [item(picked)];
  expect(await tripService.createTrip({ name: 'Trip', plan }, 7)).toEqual({ id: 5 });
  expect(run('INSERT INTO cities')).toHaveLength(1);
  expect(last()).toBe('COMMIT');
});

it('uses a city that is already in the list', async () => {
  known = [{ id: 40 }];
  await update(item(picked));
  expect(run('INSERT INTO cities')).toHaveLength(0);
  expect(JSON.parse(String(run('UPDATE trips')[0][1][2]))[0].cities.from.city_id).toBe(40);
});

it('adds no city when the trip is not found', async () => {
  tripRows = [];
  expect((await update(item(picked))).success).toBe(false);
  expect(last()).toBe('ROLLBACK');
});

it('adds no city when saving the trip fails', async () => {
  const client = await db.pool.connect();
  const query = client.query as unknown as jest.Mock;
  const answer = query.getMockImplementation();
  query.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.startsWith('UPDATE trips')) throw new Error('disk full');
    return answer?.(sql, params);
  });
  await expect(update(item(picked))).rejects.toThrow('disk full');
  expect(last()).toBe('ROLLBACK');
  expect(release).toHaveBeenCalled();
});

it('saves nothing when a city cannot be looked up or added', async () => {
  lookup.mockRejectedValueOnce(new Error('timeout'));
  await expect(update(item(picked))).rejects.toMatchObject({ status: 502 });
  lookup.mockResolvedValueOnce(undefined);
  await expect(update(item(picked))).rejects.toMatchObject({ status: 400 });
  lookup.mockResolvedValueOnce({ ...lisbon, country_id: null });
  await expect(update(item(picked))).rejects.toMatchObject({ status: 400 });
  for (const place_id of ['77', null, -1]) {
    await expect(update(item({ from: { place_id } }))).rejects.toMatchObject({ status: 400 });
  }
  const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [i, { place_id: i + 1 }]));
  await expect(update(item(many))).rejects.toMatchObject({ status: 400 });
  expect(db.pool.connect).not.toHaveBeenCalled();
  expect(db.run).not.toHaveBeenCalled();
});

it('needs no lookup for a plan without new cities', async () => {
  await update(item(), item({ from: { city_id: 40 } }));
  expect(lookup).not.toHaveBeenCalled();
  expect(db.run).toHaveBeenCalledTimes(1);
});
