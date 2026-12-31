import axios from 'axios';
import express, { RequestHandler } from 'express';
import { once } from 'events';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { db } from '../db';
import geocode from './geocode';
import { geocodeService } from '../services/geocodeService';

jest.mock('axios');
jest.mock('../db', () => ({ db: { all: jest.fn() } }));
jest.mock('../utils/authUtil', () => {
  const allow: RequestHandler = (_req, _res, next) => next();
  return { requireAdmin: allow, requireUser: allow };
});

const lookup = axios.get as jest.Mock;
const place = (changes: object) => ({
  name: 'Springfield',
  latitude: 39.8,
  longitude: -89.64,
  feature_code: 'PPL',
  country_code: 'US',
  country: 'United States',
  ...changes,
});

let server: Server;
beforeAll(async () => {
  server = express().use(geocode).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterAll(() => server.close());
beforeEach(() => {
  lookup.mockReset();
  (db.all as jest.Mock).mockImplementation(async (sql: string) =>
    sql.includes('FROM countries')
      ? [
          { id: 1, abbreviation: 'US' },
          { id: 3, abbreviation: 'ID' },
        ]
      : [
          { id: 10, name: 'Virginia', country_id: 1 },
          { id: 11, name: 'West Virginia', country_id: 1 },
          { id: 12, name: 'Yogyakarta', country_id: 3 },
          { id: 13, name: 'Puerto Rico', country_id: 1 },
        ]
  );
});

const request = (path: string) =>
  fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/geocode/${path}`);
const suggest = (q: string) => request(`cities?q=${encodeURIComponent(q)}`);

const answer = (...results: object[]) => lookup.mockResolvedValue({ data: { results } });

it('returns each city once and leaves out places that are not cities', async () => {
  const illinois = place({ admin1: 'Illinois' });
  answer(
    illinois,
    illinois,
    place({ admin1: 'Ohio', feature_code: 'AIRP' }),
    place({ admin1: 'Maine' })
  );
  const { suggestions } = await (await suggest(' springf ')).json();
  expect(suggestions.map((s: { state: string }) => s.state)).toEqual(['Illinois', 'Maine']);
  expect(suggestions[0]).toMatchObject({ country_code: 'US', lat: 39.8, lng: -89.64 });
  expect(lookup.mock.calls[0][1].params.name).toBe('springf');
});

it('treats Puerto Rico as a state and names a territory without a country name', async () => {
  answer(
    place({ name: 'San Juan', country_code: 'PR', country: undefined, admin1: 'San Juan' }),
    place({ name: 'San Jose', country_code: 'MP', country: undefined, admin1: 'Tinian' })
  );
  const { suggestions } = await (await suggest('san')).json();
  expect(suggestions[0]).toMatchObject({
    state: 'Puerto Rico',
    country: 'United States',
    country_code: 'US',
  });
  expect(suggestions[1].country).toBe('Northern Mariana Islands');
});

it('matches the country and state to our lists', async () => {
  answer(
    place({ admin1: 'West Virginia' }),
    place({ admin1: 'Ohio' }),
    place({ admin1: 'Special Region of Yogyakarta', country_code: 'ID', country: 'Indonesia' }),
    place({ admin1: 'Virginia', country_code: 'XX', country: 'Atlantis' })
  );
  const { suggestions } = await (await suggest('spring')).json();
  const ids = suggestions.map((s: { country_id: number; state_id: number }) => [
    s.country_id,
    s.state_id,
  ]);
  expect(ids).toEqual([
    [1, 11],
    [1, null],
    [3, 12],
    [null, null],
  ]);
});

it('returns an empty list when nothing matches', async () => {
  lookup.mockResolvedValue({ data: {} });
  expect(await (await suggest('zzzzz')).json()).toEqual({ suggestions: [] });
});

it('does not look up text that is too short or too long', async () => {
  expect((await suggest(' ab ')).status).toBe(400);
  expect((await suggest('a'.repeat(101))).status).toBe(400);
  expect(lookup).not.toHaveBeenCalled();
});

it('answers 502 when the lookup service fails', async () => {
  jest.spyOn(console, 'error').mockImplementation();
  lookup.mockRejectedValue(new Error('timeout'));
  expect((await suggest('springfield')).status).toBe(502);
});

describe('attractions', () => {
  const attraction = (changes: object) => ({
    xid: 'W1',
    name: 'Eiffel Tower',
    kinds: 'interesting_places,architecture,towers',
    rate: 3,
    wikidata: 'Q243',
    point: { lat: 48.858000001, lon: 2.294 },
    ...changes,
  });
  beforeEach(() => {
    process.env.OPEN_TRIP_MAP_KEY = 'test-key';
  });
  afterEach(() => {
    delete process.env.OPEN_TRIP_MAP_KEY;
  });

  const names = async (q: string) =>
    (await (await request(`attractions?q=${encodeURIComponent(q)}`)).json()).suggestions.map(
      (s: { name: string }) => s.name
    );

  it('lists each attraction once, best match first', async () => {
    lookup.mockResolvedValue({
      data: [
        attraction({ xid: 'N1', name: 'Ponte Eiffel', rate: 7, wikidata: 'Q1' }),
        attraction({ xid: 'N2', name: 'Eiffel Bridge', rate: 1, wikidata: undefined }),
        attraction({ xid: 'N3', name: 'Eifelheim', wikidata: 'Q3' }),
        attraction({}),
        attraction({ xid: 'Q243', name: '58 tour Eiffel' }),
      ],
    });
    const { suggestions } = await (await request('attractions?q=eiffel')).json();
    expect(suggestions.map((s: { name: string }) => s.name)).toEqual([
      'Eiffel Tower',
      'Eiffel Bridge',
      'Ponte Eiffel',
    ]);
    expect(suggestions[0]).toEqual({
      id: 'W1',
      name: 'Eiffel Tower',
      kind: 'Architecture',
      wikidata: 'Q243',
      lat: 48.858,
      lng: 2.294,
    });
    expect(lookup.mock.calls[0][1].params.kinds).not.toContain('facilities');
  });

  it('puts an exact name above a better known one that only starts with it', async () => {
    lookup.mockResolvedValue({
      data: [
        attraction({ name: 'Big Bend National Park', rate: 7, wikidata: 'Q1' }),
        attraction({ name: 'Big Ben', wikidata: 'Q2' }),
      ],
    });
    expect(await names('big ben')).toEqual(['Big Ben', 'Big Bend National Park']);
  });

  it('puts a station below the attraction it is named after', async () => {
    lookup.mockResolvedValue({
      data: [
        attraction({
          name: 'Louvre',
          kinds: 'railway_stations,industrial_facilities',
          wikidata: 'Q1',
        }),
        attraction({ name: 'Louvre Museum', kinds: 'museums', wikidata: 'Q2' }),
      ],
    });
    expect(await names('louvre')).toEqual(['Louvre Museum', 'Louvre']);
  });

  it('adds lesser known attractions, but keeps the well-known ones if that fails', async () => {
    lookup.mockResolvedValueOnce({ data: [attraction({})] });
    lookup.mockResolvedValueOnce({
      data: [attraction({ name: 'Eiffel Peak', rate: 1, wikidata: undefined })],
    });
    expect(await names('eiffel')).toEqual(['Eiffel Tower', 'Eiffel Peak']);
    lookup.mockResolvedValueOnce({ data: [attraction({})] });
    lookup.mockRejectedValueOnce(new Error('timeout'));
    expect(await names('eiffel')).toEqual(['Eiffel Tower']);
  });

  it('answers 502 without a key and does not send a lookup', async () => {
    delete process.env.OPEN_TRIP_MAP_KEY;
    jest.spyOn(console, 'error').mockImplementation();
    expect((await request('attractions?q=eiff')).status).toBe(502);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('refuses short text', async () => {
    expect((await request('attractions?q=ab')).status).toBe(400);
  });

  it('finds the country and state of a point', async () => {
    lookup.mockResolvedValue({
      data: { address: { country_code: 'us', country: 'United States', state: 'Virginia' } },
    });
    expect(await (await request('place?lat=38&lng=-78')).json()).toEqual({
      country: 'United States',
      state: 'Virginia',
      country_id: 1,
      state_id: 10,
    });
    lookup.mockResolvedValue({ data: { error: 'Unable to geocode' } });
    expect((await request('place?lat=0&lng=0')).status).toBe(404);
    expect((await request('place?lat=x')).status).toBe(400);
  });

  it('looks an attraction up again by its id', async () => {
    lookup.mockResolvedValueOnce({
      status: 200,
      data: attraction({ xid: 'R1', kinds: 'towers,interesting_places' }),
    });
    expect(await geocodeService.getSuggestedAttraction('R1')).toMatchObject({
      id: 'R1',
      name: 'Eiffel Tower',
    });
    lookup.mockResolvedValueOnce({ status: 200, data: attraction({ kinds: 'shops,banks' }) });
    expect(await geocodeService.getSuggestedAttraction('N2')).toBeUndefined();
    lookup.mockResolvedValueOnce({ status: 404, data: {} });
    expect(await geocodeService.getSuggestedAttraction('N3')).toBeUndefined();
  });

  it('tries the country lookup twice before giving up', async () => {
    jest.spyOn(console, 'error').mockImplementation();
    lookup.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce({
      data: { address: { country_code: 'us', country: 'United States', state: 'Virginia' } },
    });
    expect((await (await request('place?lat=38&lng=-78')).json()).country_id).toBe(1);
    lookup.mockReset().mockRejectedValue(new Error('timeout'));
    expect((await request('place?lat=38&lng=-78')).status).toBe(502);
    expect(lookup).toHaveBeenCalledTimes(2);
  });
});

describe('limited to a country or state', () => {
  const us = { id: 1, name: 'United States', abbreviation: 'US' };
  const states = [
    { id: 10, name: 'Virginia', country_id: 1 },
    { id: 11, name: 'West Virginia', country_id: 1 },
    { id: 13, name: 'Puerto Rico', country_id: 1 },
  ];
  const names = async (path: string) =>
    (await (await request(path)).json()).suggestions.map((s: { name: string }) => s.name);
  const sent = (url: string) =>
    lookup.mock.calls.filter(([to]) => to.includes(url)).map(([, options]) => options.params);

  beforeEach(() => {
    process.env.OPEN_TRIP_MAP_KEY = 'test-key';
    (db.all as jest.Mock).mockImplementation(async (sql: string, [id]: [unknown]) => {
      if (sql.includes('FROM countries')) return id === 99 ? [] : [us];
      return Array.isArray(id) ? states : states.filter((state) => state.id === id);
    });
  });
  afterEach(() => {
    delete process.env.OPEN_TRIP_MAP_KEY;
  });

  it('asks for the cities of the country, and Puerto Rico with those of the United States', async () => {
    answer(place({ admin1: 'Ohio' }));
    expect(await names('cities?q=spring&country_id=1')).toEqual(['Springfield']);
    expect(sent('open-meteo').map(({ countryCode }) => countryCode)).toEqual(['US', 'PR']);
  });

  it('leaves out the cities of other states', async () => {
    answer(
      place({ name: 'Springfield', admin1: 'Virginia' }),
      place({ name: 'Springdale', admin1: 'West Virginia' }),
      place({ name: 'Springboro', admin1: 'Ohio' })
    );
    expect(await names('cities?q=spring&country_id=1&state_id=10')).toEqual(['Springfield']);
    expect(sent('open-meteo')).toEqual([expect.objectContaining({ countryCode: 'US' })]);
  });

  it('asks for the cities of Puerto Rico as those of a country', async () => {
    answer(place({ name: 'San Juan', country_code: 'PR', admin1: 'San Juan' }));
    expect(await names('cities?q=san&state_id=13')).toEqual(['San Juan']);
    expect(sent('open-meteo')).toEqual([expect.objectContaining({ countryCode: 'PR' })]);
  });

  const square = (west: number, south: number, size: number) => [
    [west, south],
    [west + size, south],
    [west + size, south + size],
    [west, south + size],
    [west, south],
  ];
  const attraction = (name: string, lat: number, lon: number) => ({
    xid: name,
    name,
    kinds: 'museums',
    point: { lat, lon },
  });
  /** A large square with a hole, and a small one far away */
  const geojson = {
    type: 'MultiPolygon',
    coordinates: [[square(100, 60, 1)], [square(0, 0, 10), square(4, 4, 2)]],
  };
  const museums = [
    attraction('Museum inside', 1, 1),
    attraction('Museum overseas', 60.5, 100.5),
    attraction('Museum in the hole', 5, 5),
    attraction('Museum outside', 5, 11),
  ];

  it('leaves out attractions outside the borders, which are looked up once', async () => {
    lookup.mockImplementation(async (url: string) => ({
      data: url.includes('nominatim') ? [{ geojson }] : museums,
    }));
    const path = 'attractions?q=museum&country_id=1&state_id=10';
    expect(await names(path)).toEqual(['Museum inside', 'Museum overseas']);
    expect(await names(path)).toHaveLength(2);

    expect(sent('nominatim')).toEqual([
      expect.objectContaining({ state: 'Virginia', countrycodes: 'us' }),
    ]);
    // The parts are far apart, so each has its own search, twice for lesser known places.
    const centers = sent('opentripmap').map(({ lat, lon }) => [lat, lon]);
    expect(centers.slice(0, 4)).toEqual([
      [5, 5],
      [60.5, 100.5],
      [5, 5],
      [60.5, 100.5],
    ]);
    // The corners of the large part are 5 degrees away in both directions.
    expect(sent('opentripmap')[0].radius).toBe(Math.ceil((Math.hypot(5, 5) * 20_040_000) / 180));
  });

  it('covers a country with many parts in at most four searches', async () => {
    const parts = [0, 20, 40, 60, 80].map((west) => [square(west, 0, 2)]);
    lookup.mockImplementation(async (url: string) => ({
      data: url.includes('nominatim')
        ? [{ geojson: { type: 'MultiPolygon', coordinates: parts } }]
        : [attraction('Museum of the last part', 1, 81)],
    }));
    expect(await names('attractions?q=museum&state_id=11')).toEqual(['Museum of the last part']);
    const wellKnown = sent('opentripmap').filter(({ rate }) => rate);
    expect(wellKnown).toHaveLength(4);
    // The last one reaches everything that is left.
    expect(wellKnown[3].radius).toBeGreaterThan((81 * 20_040_000) / 180);
  });

  it('tries a search again that came too soon after others', async () => {
    let refused = false;
    lookup.mockImplementation(async (url: string) => {
      if (url.includes('nominatim')) return { data: [{ geojson }] };
      if (!refused) {
        refused = true;
        throw { response: { status: 429 } };
      }
      return { data: museums };
    });
    expect(await names('attractions?q=museum&state_id=13')).toContain('Museum inside');
  });

  it('looks the borders up again after a failure, and shows no other attractions meanwhile', async () => {
    jest.spyOn(console, 'error').mockImplementation();
    lookup.mockImplementation(async (url: string) => ({
      data: url.includes('nominatim') ? [] : museums,
    }));
    expect((await request('attractions?q=museum&country_id=1')).status).toBe(502);
    lookup.mockImplementation(async (url: string) => ({
      data: url.includes('nominatim')
        ? [{ geojson: { type: 'Polygon', coordinates: [square(0, 0, 3)] } }]
        : museums,
    }));
    expect(await names('attractions?q=museum&country_id=1')).toEqual(['Museum inside']);
  });

  it('refuses an unknown country or state', async () => {
    const bad = ['country_id=99', 'state_id=98', 'country_id=x', 'state_id=1&state_id=2'];
    for (const area of bad) {
      expect((await request(`cities?q=spring&${area}`)).status).toBe(400);
    }
    expect(lookup).not.toHaveBeenCalled();
  });
});
