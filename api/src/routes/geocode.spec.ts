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
    // The corners of the large part are 5 degrees away in both directions, and the lookup
    // measures on a map that is stretched a little there.
    const corner = (Math.hypot(5, 5) * 20_040_000) / 180;
    expect(sent('opentripmap')[0].radius).toBeGreaterThan(corner);
    expect(sent('opentripmap')[0].radius).toBeLessThan(corner * 1.01);
  });

  it('searches far enough to reach the south of Michigan', async () => {
    const michigan = [
      [-90.42, 41.7],
      [-82.13, 41.7],
      [-82.13, 48.31],
      [-90.42, 48.31],
      [-90.42, 41.7],
    ];
    const gallupPark = attraction('Gallup Park', 42.276, -83.698);
    lookup.mockImplementation(async (url: string) => ({
      data: url.includes('nominatim')
        ? [{ geojson: { type: 'Polygon', coordinates: [michigan] } }]
        : [gallupPark],
    }));
    (db.all as jest.Mock).mockImplementation(async (sql: string) =>
      sql.includes('FROM countries') ? [us] : [{ id: 14, name: 'Michigan', country_id: 1 }]
    );
    expect(await names('attractions?q=gallup&state_id=14')).toEqual(['Gallup Park']);
    // The lookup only answered with this park from about 510 km.
    expect(sent('opentripmap')[0].radius).toBeGreaterThan(511_000);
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

describe('city guess', () => {
  const city = (id: number, name: string, lat: number | null, lng: number | null, more = {}) => ({
    id,
    name,
    lat,
    lng,
    state_id: null,
    state: null,
    country_id: 1,
    country: 'United States',
    aliases: [],
    ...more,
  });
  let near: object[];
  let cities: object[];
  let address: object;
  let found: object[];

  beforeEach(() => {
    near = [];
    cities = [];
    address = { country_code: 'us' };
    found = [];
    const lists = (db.all as jest.Mock).getMockImplementation() as (sql: string) => object[];
    (db.all as jest.Mock).mockImplementation(async (sql: string) =>
      sql.includes('FROM photos') ? near : sql.includes('FROM cities c') ? cities : lists(sql)
    );
    lookup.mockImplementation(async (url: string) => ({
      data: url.includes('nominatim') ? { address } : { results: found },
    }));
  });

  const guess = async () => (await request('city-guess?lat=40&lng=-89&photo_id=9')).json();

  it('takes the city of the nearest photo, without the photo itself or a lookup', async () => {
    near = [city(5, 'Kauai', 22, -159, { state: 'Hawaii', state_id: 10 })];
    expect(await guess()).toEqual({
      city_id: 5,
      name: 'Kauai',
      state: 'Hawaii',
      state_id: 10,
      country: 'United States',
      country_id: 1,
      source: 'photos',
    });
    const sent = (db.all as jest.Mock).mock.calls.filter(([sql]) => sql.includes('FROM photos'));
    expect(sent[sent.length - 1][1]).toEqual([40, -89, 9, 1]);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('finds one of our cities by its name or an alias, but not one far away', async () => {
    address = { country_code: 'us', town: 'La Verkin' };
    cities = [city(1, 'Elsewhere', 40.01, -89), city(2, 'Laverkín', 40.2, -89)];
    expect(await guess()).toMatchObject({ city_id: 2, source: 'location' });
    cities = [city(3, 'Big Town', 40.1, -89, { aliases: ['La Verkin'] })];
    expect(await guess()).toMatchObject({ city_id: 3 });
    cities = [city(4, 'La Verkin', 45, -89)];
    expect((await request('city-guess?lat=40&lng=-89')).status).toBe(404);
  });

  it('offers a new city, unless the photo is in the middle of one of ours', async () => {
    address = { country_code: 'us', city: 'Springfield Charter Township' };
    found = [
      place({ id: 1, latitude: 47 }),
      place({ id: 2, latitude: 40.1, longitude: -89, admin1: 'Virginia' }),
      place({ id: 3, name: 'Springfield Park', latitude: 40, longitude: -89 }),
    ];
    cities = [city(1, 'Nearby', 40.05, -89), city(2, 'Unknown location', null, null)];
    expect(await guess()).toMatchObject({ place_id: 2, name: 'Springfield', state_id: 10 });
    cities = [city(1, 'Nearby', 40.02, -89)];
    expect(await guess()).toMatchObject({ city_id: 1 });
  });

  it('takes a city close by if the place has no name, and none in the wild', async () => {
    cities = [city(1, 'Taos', 40.05, -89)];
    expect(await guess()).toMatchObject({ city_id: 1 });
    cities = [city(1, 'Taos', 40.3, -89)];
    expect((await request('city-guess?lat=40&lng=-89')).status).toBe(404);
  });

  it('refuses bad input, and says when the lookup is down', async () => {
    for (const query of ['lat=1', 'lat=x&lng=1', 'lat=1&lng=1&photo_id=x']) {
      expect((await request(`city-guess?${query}`)).status).toBe(400);
    }
    jest.spyOn(console, 'error').mockImplementation();
    lookup.mockRejectedValue(new Error('offline'));
    expect((await request('city-guess?lat=40&lng=-89')).status).toBe(502);
  });
});

describe('attraction guess', () => {
  const park = (id: number, name: string, lat: number, more = {}) => ({
    id,
    name,
    lat,
    lng: -110,
    country_id: 1,
    country_name: 'United States',
    country_code: 'US',
    states: [{ id: 10, name: 'Virginia' }],
    aliases: [],
    ...more,
  });
  let near: object[];
  let attractions: object[];
  /** The borders of the attractions, by name: from this latitude to the next */
  let borders: Record<string, [number, number]> | undefined;
  let famous: object[];
  /** The US parks around a point, by latitude, and those right beside it */
  let parks: Record<string, [name: string, type: string][]> | undefined;

  /** The US stadiums near the photo */
  let stadiums: [id: string, name: string, lat: number][] | undefined;

  beforeEach(() => {
    process.env.OPEN_TRIP_MAP_KEY = 'test-key';
    [near, attractions, borders, famous] = [[], [], {}, []];
    parks = {};
    stadiums = [];
    (db.all as jest.Mock).mockImplementation(async (sql: string) =>
      sql.includes('FROM photos') ? near : attractions
    );
    lookup.mockImplementation(
      async (
        url: string,
        { params }: { params: { q: string; geometry?: string; distance?: number } }
      ) => {
        if (url.includes('PADUS')) {
          const beside = params.distance ? 'beside ' : '';
          const found = parks?.[beside + (params.geometry?.split(',')[1] ?? '')] ?? [];
          const features = found.map(([name, type]) => ({
            attributes: { OBJECTID: 7, Unit_Nm: name, Des_Tp: type },
            centroid: { x: -110.1, y: 44.1 },
          }));
          // It answers with status 200 when it fails.
          return { data: parks ? { features } : { error: { code: 500 } } };
        }
        if (url.includes('wikidata')) {
          if (!stadiums) throw new Error('down');
          const bindings = stadiums.map(([id, name, lat]) => ({
            venue: { value: `http://www.wikidata.org/entity/${id}` },
            name: { value: name },
            at: { value: `Point(-110 ${lat})` },
          }));
          return { data: { results: { bindings } } };
        }
        if (!url.includes('nominatim')) return { data: famous };
        if (!borders) throw new Error('down');
        if (!borders[params.q]) return { data: [{ lat: '44', lon: '-110' }] };
        const [south, north] = borders[params.q];
        const ring = [
          [-111, south],
          [-109, south],
          [-109, north],
          [-111, north],
          [-111, south],
        ];
        const geojson = { type: 'Polygon', coordinates: [ring] };
        return { data: [{ lat: '44', lon: '-110', geojson }] };
      }
    );
  });

  const ask = () => request('attraction-guess?lat=44&lng=-110&photo_id=9');
  const borderLookups = () => lookup.mock.calls.filter(([url]) => url.includes('nominatim')).length;
  const guesses = async () => (await (await ask()).json()).guesses;
  /** The best one */
  const guess = async () => (await guesses())[0];

  it('takes the attraction of the nearest photo', async () => {
    near = [park(5, 'Old Town', 44, { photo_km: 0.2 })];
    expect(await guess()).toEqual({
      listed: {
        id: 5,
        name: 'Old Town',
        country_id: 1,
        country_name: 'United States',
        states: [{ id: 10, name: 'Virginia' }],
      },
      source: 'photos',
      km: 0,
      inside: false,
    });
    const sent = (db.all as jest.Mock).mock.calls.filter(([sql]) => sql.includes('FROM photos'));
    expect(sent.slice(-1)[0][1]).toEqual([44, -110, 9, 2]);
  });

  it('finds the park around the photo, also far from its center, and remembers the borders', async () => {
    attractions = [
      park(1, 'Museum', 44.001),
      park(2, 'Other Park', 44.3),
      park(3, 'Big Park', 44.6),
    ];
    borders = { 'Other Park': [44.2, 44.4], 'Big Park': [43.9, 45] };
    expect(await guess()).toMatchObject({ listed: { id: 3 }, source: 'location' });
    expect(borderLookups()).toBe(3);
    expect(await guess()).toMatchObject({ listed: { id: 3 } });
    expect(borderLookups()).toBe(3);
  });

  it('takes an attraction close by without known borders, and none far away', async () => {
    attractions = [park(4, 'Small Museum', 44.005)];
    expect(await guess()).toMatchObject({ listed: { id: 4 } });
    attractions = [park(5, 'Distant Museum', 44.1)];
    expect((await ask()).status).toBe(404);
  });

  it('gives every attraction that fits, with its distance, and each one once', async () => {
    near = [park(21, 'Old Town', 44.01, { photo_km: 0.1 })];
    attractions = [
      park(22, 'Bridge', 44.002),
      park(21, 'Old Town', 44.01),
      park(23, 'Big Canyon', 44.4),
      park(24, 'Elsewhere', 44.5),
    ];
    borders = { 'Old Town': [43.9, 44.1], 'Big Canyon': [43, 45] };
    parks = { 44: [['River Park', 'LP']] };
    famous = [{ xid: 'N5', name: 'Bridge', kinds: 'bridges', point: { lat: 44, lon: -110 } }];
    const found = await guesses();
    expect(
      found.map((g: { listed?: { name: string }; found?: { name: string }; inside: boolean }) => [
        (g.listed ?? g.found)?.name,
        g.inside,
      ])
    ).toEqual([
      ['Old Town', true],
      ['Big Canyon', true],
      ['Bridge', false],
      ['River Park', true],
    ]);
    expect(found[1].km).toBeCloseTo(44.5, 0);
  });

  it('offers a well-known attraction that is not in our list', async () => {
    const at = (xid: string, name: string, rate: number, dist: number) => ({
      xid,
      name,
      rate,
      dist,
      kinds: 'museums',
      point: { lat: 44, lon: -110 },
    });
    famous = [at('N1', '', 7, 1), at('N2', 'Statue', 3, 5), at('N3', 'Great Museum', 7, 90)];
    expect(await guess()).toMatchObject({ found: { id: 'N3' }, source: 'location' });
    attractions = [park(8, 'Great Museum', 44.02)];
    expect(await guess()).toMatchObject({ listed: { id: 8 } });
  });

  it('does without the park borders if it can, and otherwise says the lookup is down', async () => {
    jest.spyOn(console, 'error').mockImplementation();
    borders = undefined;
    attractions = [park(6, 'Unreachable Park', 44.5)];
    famous = [{ xid: 'N2', name: 'Statue', kinds: 'museums', point: { lat: 44, lon: -110 } }];
    expect((await ask()).status).toBe(502);
    attractions = [park(7, 'Unreachable Museum', 44.001)];
    expect(await guess()).toMatchObject({ listed: { id: 7 } });
  });

  describe('in the USA', () => {
    it('offers the state or city park around the photo, and can look it up again', async () => {
      parks = { 44: [['Hidden Falls State Park', 'SP']] };
      expect(await guess()).toEqual({
        found: {
          id: 'PAD-7',
          name: 'Hidden Falls State Park',
          kind: 'State park',
          lat: 44.1,
          lng: -110.1,
        },
        source: 'location',
        km: expect.closeTo(13.7, 0),
        inside: true,
      });
      parks = {
        44: [
          ['Unknown', 'LP'],
          ['River Park', 'LP'],
        ],
      };
      expect(await guess()).toMatchObject({ found: { name: 'River Park', kind: 'City park' } });
      parks = { '': [['River Park', 'LP']] };
      expect(await geocodeService.getSuggestedAttraction('PAD-7')).toMatchObject({
        name: 'River Park',
      });
      expect(lookup.mock.calls.slice(-1)[0][1].params.objectIds).toBe('7');
      parks = {};
      expect(await geocodeService.getSuggestedAttraction('PAD-7')).toBeUndefined();
    });

    it('offers the park right beside the photo if it is not in one', async () => {
      parks = { 'beside 44': [['River Park', 'LREC']] };
      expect(await guesses()).toMatchObject([{ found: { name: 'River Park' }, inside: false }]);
      attractions = [park(16, 'River Park', 44.02)];
      expect(await guesses()).toMatchObject([{ listed: { id: 16 }, inside: false }]);
      parks[44] = [['Hill Park', 'LP']];
      expect(await guesses()).toMatchObject([{ found: { name: 'Hill Park' }, inside: true }]);
    });

    it('uses our own attraction for the park, or one right at the photo', async () => {
      parks = { 44: [['Belle Isle', 'LP']] };
      attractions = [park(11, 'Some Museum', 44.005), park(12, 'Belle Isle Park', 44.02)];
      expect(await guess()).toMatchObject({ listed: { id: 12 } });
      attractions = [park(13, 'Another Museum', 44.005)];
      expect(await guess()).toMatchObject({ found: { name: 'Belle Isle' } });
      attractions = [park(14, 'Third Museum', 44.001)];
      expect(await guess()).toMatchObject({ listed: { id: 14 } });
    });

    it('does not take a city park from a photo nearby if this photo is not in it', async () => {
      const filed = (photo_km: number, name = 'River Park') =>
        park(15, name, 44.01, { photo_km, photo_lat: 44.01, photo_lng: -110 });
      parks = { 44.01: [['River Park', 'LP']] };
      near = [filed(1.1)];
      expect((await ask()).status).toBe(404);
      parks = { 44: [['Hill Park', 'LP']] };
      expect(await guess()).toMatchObject({ found: { name: 'Hill Park' } });
      near = [filed(0.1)];
      expect(await guess()).toMatchObject({ listed: { id: 15 }, source: 'photos' });
      // Larger attractions are still taken from photos nearby.
      near = [filed(1.1, 'Big Canyon')];
      parks = {};
      expect(await guess()).toMatchObject({ listed: { id: 15 }, source: 'photos' });
    });

    it('offers stadiums, before a park only if the photo was taken in the stadium', async () => {
      const names = async () =>
        (await guesses()).map(
          (g: { listed?: { name: string }; found?: { name: string } }) =>
            (g.listed ?? g.found)?.name
        );
      parks = { 44: [['River Park', 'LP']] };
      stadiums = [
        ['Q5', 'Far Field', 44.004],
        ['Q4', 'Home Stadium', 44.001],
        ['Q4', 'Home Stadium', 44.0011],
      ];
      famous = [
        { xid: 'N7', name: 'Old Name', wikidata: 'Q4', kinds: 'x', point: { lat: 44, lon: -110 } },
      ];
      expect(await names()).toEqual(['Home Stadium', 'River Park', 'Far Field']);
      expect(await guess()).toMatchObject({
        found: { id: 'WD-Q4', kind: 'Stadium', wikidata: 'Q4', lat: 44.001, lng: -110 },
      });
      // Ours is used, but not another one with the same name.
      attractions = [park(30, 'Far Field', 44.0045), park(31, 'Home Stadium', 44.3)];
      const [home, , far] = await guesses();
      expect(home).toMatchObject({ found: { id: 'WD-Q4' } });
      expect(far).toMatchObject({ listed: { id: 30 } });
    });

    it('can look up a stadium again', async () => {
      stadiums = [['Q4', 'Home Stadium', 44]];
      expect(await geocodeService.getSuggestedAttraction('WD-Q4')).toMatchObject({
        name: 'Home Stadium',
      });
      expect(lookup.mock.calls.slice(-1)[0][1].params.query).toContain('VALUES ?venue { wd:Q4 }');
      stadiums = [];
      expect(await geocodeService.getSuggestedAttraction('WD-Q4')).toBeUndefined();
    });

    it('says the lookup is down if the stadiums cannot be checked', async () => {
      jest.spyOn(console, 'error').mockImplementation();
      stadiums = undefined;
      expect((await ask()).status).toBe(502);
    });

    it('says the lookup is down if the parks cannot be checked', async () => {
      jest.spyOn(console, 'error').mockImplementation();
      parks = undefined;
      expect((await ask()).status).toBe(502);
    });
  });
});
