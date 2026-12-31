import axios from 'axios';
import type {
  AttractionGuess,
  AttractionSuggestion,
  CityGuess,
  CitySuggestion,
  PlaceResponse,
} from '@shared/types';
import { db } from '../db';
import { distanceKm } from '../utils/coordinates';

interface GeocodeReverseResult {
  city: string;
  state: string;
  country: string;
}

interface GeocodeForwardResult {
  lat: number;
  lng: number;
}

interface ReverseGeocodeParams {
  latitude: number;
  longitude: number;
}

interface ForwardGeocodeParams {
  city?: string;
  country?: string;
  place?: string;
  state?: string;
}

/** One result from Open-Meteo. Territories such as Puerto Rico come without a country name. */
interface OpenMeteoPlace {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  /** GeoNames feature code, such as PPL for a populated place or AIRP for an airport */
  feature_code?: string;
  country_code?: string;
  country?: string;
  admin1?: string;
  admin2?: string;
}

/** One result from OpenTripMap */
interface OpenTripMapPlace {
  xid: string;
  name: string;
  /** Categories, such as "museums,cultural,interesting_places" */
  kinds: string;
  /** Popularity, from 1 to 3, or 7 for cultural heritage */
  rate?: number;
  wikidata?: string;
  point: { lat: number; lon: number };
}

// Leaves out OpenTripMap's shops, restaurants, hotels and other facilities
const ATTRACTION_KINDS = 'interesting_places,amusements,stadiums';
// Half the Earth's circumference, so that the search covers the whole world
const WORLD_RADIUS_M = 20_040_000;
const METERS_PER_DEGREE = WORLD_RADIUS_M / 180;
const WORLD: Circle = { lat: 0, lng: 0, radius: 180 };

function openTripMapKey(): string {
  const key = process.env.OPEN_TRIP_MAP_KEY?.trim();
  if (!key) throw new Error('OPEN_TRIP_MAP_KEY is not set');
  return key;
}

const toAttraction = ({ xid, name, kinds, wikidata, point }: OpenTripMapPlace) => ({
  id: xid,
  name,
  kind: kindLabel(kinds),
  wikidata: wikidata || undefined,
  // Six decimals is about 10 cm.
  lat: Number(point.lat.toFixed(6)),
  lng: Number(point.lon.toFixed(6)),
});

/** The most telling category in words: "historic_architecture" is "Historic architecture". */
function kindLabel(kinds: string): string {
  const general = ['interesting_places', 'tourist_facilities', 'other', 'unclassified_objects'];
  const kind = kinds.split(',').find((k) => k && !general.includes(k)) ?? 'attraction';
  const words = kind.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const MAX_SUGGESTIONS = 15;

const plainText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Each attraction once: exact names, then names that start with the query, then the rest. */
function bestMatches(places: OpenTripMapPlace[], query: string): OpenTripMapPlace[] {
  const wanted = plainText(query);
  const wantedWords = wanted.split(/\s+/);
  const score = (place: OpenTripMapPlace) => {
    const name = plainText(place.name);
    // Stations are often named after the attraction next to them.
    const isStation = place.kinds.includes('railway_stations');
    if (name === wanted && !isStation) return 3;
    if (name.startsWith(wanted) && !isStation) return 2;
    const words = name.split(/[^\p{L}\p{N}]+/u);
    // The search also returns names that only look a bit like the query.
    return wantedWords.every((w) => words.some((word) => word.startsWith(w))) ? 1 : 0;
  };

  const unique = new Map<string, OpenTripMapPlace>();
  places
    .map((place) => ({ place, score: score(place) }))
    .filter((match) => match.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.place.rate ?? 0) - (a.place.rate ?? 0) ||
        a.place.name.length - b.place.name.length
    )
    .forEach(({ place }) => {
      // The same attraction can be listed once for each data source.
      const { lat, lon } = place.point;
      const key = place.wikidata || `${place.name}|${lat.toFixed(2)}|${lon.toFixed(2)}`;
      if (!unique.has(key)) unique.set(key, place);
    });
  return [...unique.values()];
}

// Populated places, without sections of a city and places that no longer exist
const isCity = (code = '') =>
  code.startsWith('PPL') && !['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH'].includes(code);

interface StateRow {
  id: number;
  name: string;
  country_id: number;
}

/** Match a state by name, also when it comes as "Special Region of Yogyakarta". */
function findState(states: StateRow[], name = ''): StateRow | undefined {
  const wanted = name.toLowerCase();
  return (
    states.find((s) => s.name.toLowerCase() === wanted) ??
    states.find((s) => wanted.endsWith(` of ${s.name.toLowerCase()}`))
  );
}

/** A country in our lists, or one of its states, to which suggestions are limited */
export interface Area {
  country: { id: number; name: string; abbreviation: string };
  state?: { id: number; name: string };
}

/** One ring of points as [longitude, latitude] */
type Ring = [number, number][];
/** The first ring of a polygon is its outline, and the others are holes. */
type Polygon = Ring[];

interface Circle {
  lat: number;
  lng: number;
  /** In degrees. OpenTripMap counts a degree of longitude as 111 km everywhere. */
  radius: number;
}

/** The borders of an area, and circles that together cover it */
interface Border {
  polygons: Polygon[];
  circles: Circle[];
}

/** Whether the point is within the ring: a line from it to the east crosses the ring an odd number of times. */
function isInRing(ring: Ring, lat: number, lng: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[j];
    if (y1 > lat !== y2 > lat && lng < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

const isWithin = ({ polygons }: Border, lat: number, lng: number) =>
  polygons.some(
    ([outline, ...holes]) =>
      isInRing(outline, lat, lng) && !holes.some((hole) => isInRing(hole, lat, lng))
  );

/** Distance in degrees to the farthest point of the ring */
const reach = ({ lat, lng }: Circle, ring: Ring) =>
  ring.reduce((max, [x, y]) => Math.max(max, Math.hypot(x - lng, y - lat)), 0);

const MAX_PARTS = 3;

/**
 * A search returns at most 100 matches, so one circle around a country with parts far away
 * would mostly find places in other countries. Such parts get their own circle.
 */
function toBorder(polygons: Polygon[]): Border {
  const parts = polygons
    .map(([ring]) => {
      const lngs = ring.map(([lng]) => lng);
      const lats = ring.map(([, lat]) => lat);
      const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
      const [south, north] = [Math.min(...lats), Math.max(...lats)];
      const center = { lat: (south + north) / 2, lng: (west + east) / 2, radius: 0 };
      return { ring, center, size: (east - west) * (north - south) };
    })
    .sort((a, b) => b.size - a.size);

  const circles: Circle[] = [];
  const others: Ring[] = [];
  for (const { ring, center } of parts) {
    const near = circles.find((circle) => reach(circle, ring) <= circle.radius * 1.5);
    if (near) near.radius = Math.max(near.radius, reach(near, ring));
    else if (circles.length < MAX_PARTS) circles.push({ ...center, radius: reach(center, ring) });
    else others.push(ring);
  }
  if (others.length > 0) {
    const [{ center }] = parts;
    const radius = Math.max(...others.map((ring) => reach(center, ring)));
    circles.push({ ...center, radius: Math.min(180, radius) });
  }
  return { polygons, circles };
}

/** One of our cities, with its aliases */
interface CityRow {
  id: number;
  name: string;
  lat: number | null;
  lng: number | null;
  state_id: number | null;
  state: string | null;
  country_id: number;
  country: string;
  aliases: string[];
}

const CITY_COLUMNS = `
  c.id, c.name, c.lat, c.lng, c.state_id, s.name AS state, c.country_id, co.name AS country,
  ARRAY(SELECT alias FROM city_aliases WHERE city_id = c.id) AS aliases`;
/** Distance in kilometers between a photo and the point ($1, $2) */
const PHOTO_DISTANCE = `
  CROSS JOIN LATERAL (
    SELECT 111.2 * SQRT(
      POWER(p.latitude - $1::float8, 2) +
      POWER((p.longitude - $2::float8) * COS(RADIANS($1::float8)), 2)
    ) AS km
  ) distance`;
const CITY_JOINS = `
  JOIN countries co ON co.id = c.country_id
  LEFT JOIN states s ON s.id = c.state_id`;

const toGuess = (city: CityRow, source: CityGuess['source']): CityGuess => ({
  city_id: city.id,
  name: city.name,
  state: city.state ?? undefined,
  state_id: city.state_id ?? undefined,
  country: city.country,
  country_id: city.country_id,
  source,
});

// How far a photo can be from what the guess is based on, in kilometers
const NEAR_PHOTO_KM = 1;
const IN_CITY_KM = 3;
const NEAR_CITY_KM = 10;
/** The center of a city with the right name can be far away, as on Maui. */
const SAME_NAME_KM = 50;

/** A new city is only offered if it is close, because the same name can also be another place. */
const NEW_CITY_KM = 15;

/** "Glen Arbor Township" is the area around Glen Arbor. */
const withoutTownship = (name: string) => name.replace(/( charter)? township$/i, '');

/** "La Verkin" and "LaVerkin" are the same name. */
const letters = (name: string) => plainText(name).replace(/[^\p{L}\p{N}]/gu, '');

/** One of our attractions, with its aliases */
interface AttractionRow {
  id: number;
  name: string;
  lat: number;
  lng: number;
  country_id: number;
  country_name: string;
  country_code: string;
  states: { id: number; name: string }[];
  aliases: string[];
}

const ATTRACTION_COLUMNS = `
  a.id, a.name, a.lat, a.lng, a.country_id, co.name AS country_name,
  co.abbreviation AS country_code,
  ARRAY(SELECT alias FROM attraction_aliases WHERE attraction_id = a.id) AS aliases,
  COALESCE(
    (SELECT json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY s.name)
     FROM attraction_state_assignments x JOIN states s ON s.id = x.state_id
     WHERE x.attraction_id = a.id),
    '[]'
  ) AS states`;

const toAttractionGuess = (
  { id, name, country_id, country_name, states }: AttractionRow,
  source: AttractionGuess['source']
): AttractionGuess => ({ listed: { id, name, country_id, country_name, states }, source });

// How far a photo can be from what the guess of an attraction is based on, in kilometers.
// Attractions such as parks are larger than most cities.
const NEAR_ATTRACTION_PHOTO_KM = 2;
const AT_ATTRACTION_KM = 1;
const AT_NEW_ATTRACTION_KM = 0.3;
/** The point of a large park can be more than 100 km from a photo taken in it. */
const SAME_ATTRACTION_KM = 200;
/** Each takes a lookup of about a second the first time. */
const MAX_BORDERS_CHECKED = 4;

const PUERTO_RICO = 'Puerto Rico';

const regionNames = new Intl.DisplayNames('en', { type: 'region' });

class GeocodeService {
  private static instance: GeocodeService;
  private readonly nominatimUrl = 'https://nominatim.openstreetmap.org';
  // Nominatim forbids type-ahead, so suggestions come from Open-Meteo. It is free
  // for non-commercial use, up to 10,000 calls a day, and its GeoNames data may be
  // stored with attribution (CC BY 4.0).
  private readonly citySearchUrl = 'https://geocoding-api.open-meteo.com/v1/search';
  private readonly cityByIdUrl = 'https://geocoding-api.open-meteo.com/v1/get';
  private readonly attractionSearchUrl = 'https://api.opentripmap.com/0.1/en/places/autosuggest';
  private readonly attractionsNearUrl = 'https://api.opentripmap.com/0.1/en/places/radius';
  private readonly attractionByIdUrl = 'https://api.opentripmap.com/0.1/en/places/xid';
  private readonly userAgent = 'TripTracker/1.0';
  /** Borders by area or attraction. They hardly change, and Nominatim asks not to repeat lookups. */
  private readonly borders = new Map<string, Promise<Border>>();
  private nextBorderLookup = 0;

  private constructor() {
    // Private constructor prevents direct instantiation
  }

  public static getInstance(): GeocodeService {
    if (!GeocodeService.instance) {
      GeocodeService.instance = new GeocodeService();
    }
    return GeocodeService.instance;
  }

  /**
   * Reverse Geocoding: Convert latitude and longitude to city, state, country
   */
  public async reverseGeocode(params: ReverseGeocodeParams): Promise<GeocodeReverseResult> {
    const { latitude, longitude } = params;

    const response = await axios.get(`${this.nominatimUrl}/reverse`, {
      params: {
        lat: latitude,
        lon: longitude,
        format: 'json',
        addressdetails: 1,
      },
      headers: {
        'User-Agent': this.userAgent,
        'Accept-Language': 'en',
      },
    });

    const address = response.data?.address;

    if (address) {
      const cityName =
        address.city || address.town || address.village || address.municipality || 'Unknown City';
      const stateName = address.state || 'Unknown State';
      const countryName = address.country || 'Unknown Country';

      return {
        city: cityName,
        state: stateName,
        country: countryName,
      };
    }

    throw new Error('No results found for the given coordinates.');
  }

  /**
   * Forward Geocoding: Convert city, country, or place to latitude and longitude
   */
  public async forwardGeocode(params: ForwardGeocodeParams): Promise<GeocodeForwardResult> {
    const { city, country, place, state } = params;

    // Validate input — need at least one of city, country, or place
    if (!city && !country && !place) {
      throw new Error('At least one of city, country, or place is required.');
    }

    const query = place || [city, state, country].filter(Boolean).join(', ');

    const response = await axios.get(`${this.nominatimUrl}/search`, {
      params: {
        q: query,
        format: 'json',
        limit: 1,
      },
      headers: {
        'User-Agent': this.userAgent,
        'Accept-Language': 'en',
      },
    });

    const results = response.data;

    if (results && results.length > 0) {
      const { lat, lon } = results[0];
      return { lat: parseFloat(lat), lng: parseFloat(lon) };
    }

    throw new Error('No results found for the given query.');
  }

  /**
   * The country or state with this id. A state decides the country. Undefined if it is
   * not in our lists.
   */
  public async getArea(countryId?: number, stateId?: number): Promise<Area | undefined> {
    const [state] =
      stateId === undefined
        ? []
        : await db.all<StateRow>(
            'SELECT id, name, country_id FROM states WHERE id = $1 AND disabled_date IS NULL',
            [stateId]
          );
    if (stateId !== undefined && !state) return undefined;
    const [country] = await db.all<Area['country']>(
      'SELECT id, name, abbreviation FROM countries WHERE id = $1 AND disabled_date IS NULL',
      [state?.country_id ?? countryId]
    );
    return country && { country, state };
  }

  /**
   * Type-ahead: find cities whose name starts with the query, largest first
   */
  public async suggestCities(query: string, area?: Area): Promise<CitySuggestion[]> {
    // Puerto Rico has its own country code, but is a state in our lists.
    const isUs = area?.country.abbreviation === 'US';
    const codes = !area
      ? [undefined]
      : isUs && area.state?.name === PUERTO_RICO
        ? ['PR']
        : isUs && !area.state
          ? ['US', 'PR']
          : [area.country.abbreviation];
    const responses = await Promise.all(
      codes.map((countryCode) =>
        // Ask for more than we show, because airports, parks and the like are dropped,
        // and so are the cities of other states.
        this.searchCities(query, area?.state ? 100 : 30, countryCode)
      )
    );

    const places = new Map<string, OpenMeteoPlace>();
    for (const place of responses.flat()) {
      // The same place can be listed twice.
      const key = [place.name, place.admin2, place.admin1, place.country_code].join('|');
      if (isCity(place.feature_code) && place.country_code && !places.has(key)) {
        places.set(key, place);
      }
    }
    const { state } = area ?? {};
    if (!state) return this.toSuggestions([...places.values()].slice(0, 10));
    const suggestions = await this.toSuggestions([...places.values()]);
    return suggestions.filter(({ state_id }) => state_id === state.id).slice(0, 10);
  }

  /**
   * Look up one suggested city again by its id. Undefined if it is not a city.
   */
  public async getSuggestedCity(id: number): Promise<CitySuggestion | undefined> {
    const { data } = await axios.get<OpenMeteoPlace>(this.cityByIdUrl, {
      params: { id, language: 'en' },
      headers: { 'User-Agent': this.userAgent },
      timeout: 5000,
    });
    if (!isCity(data.feature_code) || !data.country_code) return undefined;
    const [suggestion] = await this.toSuggestions([data]);
    return suggestion;
  }

  /**
   * Type-ahead: find attractions with the query in their name, best match first
   */
  public async suggestAttractions(query: string, area?: Area): Promise<AttractionSuggestion[]> {
    const border = area && (await this.getBorder(area));
    const search = async (wellKnown: boolean) => {
      const found = await Promise.all(
        (border?.circles ?? [WORLD]).map((circle) =>
          this.searchAttractions(query, wellKnown, circle)
        )
      );
      return found.flat().filter(({ point }) => !border || isWithin(border, point.lat, point.lon));
    };
    // Well-known attractions first. Only the 100 nearest matches come back, so
    // without this, common names would crowd out the famous places.
    let places = bestMatches(await search(true), query);
    if (places.length < MAX_SUGGESTIONS) {
      const others = await search(false).catch((error) => {
        if (places.length === 0) throw error;
        return [];
      });
      places = bestMatches([...places, ...others], query);
    }
    return places.slice(0, MAX_SUGGESTIONS).map(toAttraction);
  }

  /**
   * Look up one suggested attraction again by its id. Undefined if it is not an attraction.
   */
  public async getSuggestedAttraction(id: string): Promise<AttractionSuggestion | undefined> {
    const { data, status } = await axios.get<OpenTripMapPlace>(
      `${this.attractionByIdUrl}/${encodeURIComponent(id)}`,
      {
        params: { apikey: openTripMapKey() },
        headers: { 'User-Agent': this.userAgent },
        timeout: 10_000,
        validateStatus: (code) => code === 200 || code === 404,
      }
    );
    if (status === 404 || !data.name || !data.point) return undefined;
    const kinds = (data.kinds ?? '').split(',');
    if (!ATTRACTION_KINDS.split(',').some((kind) => kinds.includes(kind))) return undefined;
    return toAttraction(data);
  }

  private getBorder(area: Area): Promise<Border> {
    return this.remember(`${area.country.id}|${area.state?.id ?? ''}`, () =>
      this.lookUpBorder(area)
    );
  }

  private remember(key: string, lookUp: () => Promise<Border>): Promise<Border> {
    let border = this.borders.get(key);
    if (!border) {
      border = lookUp();
      this.borders.set(key, border);
      // Try again the next time.
      border.catch(() => this.borders.delete(key));
    }
    return border;
  }

  private async lookUpBorder({ country, state }: Area): Promise<Border> {
    const code = country.abbreviation.toLowerCase();
    const { data } = await axios.get<
      { geojson?: { type: string; coordinates: Polygon | Polygon[] } }[]
    >(`${this.nominatimUrl}/search`, {
      params: {
        // The code of a country is surer than its name, which can be written in many ways.
        ...(state
          ? { state: state.name, featureType: 'state' }
          : { country: code, featureType: 'country' }),
        countrycodes: code,
        format: 'jsonv2',
        limit: 1,
        polygon_geojson: 1,
        // Leaves out details of less than about 200 m.
        polygon_threshold: 0.002,
      },
      headers: { 'User-Agent': this.userAgent, 'Accept-Language': 'en' },
      timeout: 10_000,
    });
    const shape = data[0]?.geojson;
    if (shape?.type === 'Polygon') return toBorder([shape.coordinates as Polygon]);
    if (shape?.type === 'MultiPolygon') return toBorder(shape.coordinates as Polygon[]);
    throw new Error(`No borders were found for ${state?.name ?? country.name}`);
  }

  private async searchAttractions(
    name: string,
    wellKnown: boolean,
    { lat, lng, radius }: Circle
  ): Promise<OpenTripMapPlace[]> {
    const apiKey = openTripMapKey();

    const search = () =>
      axios.get<OpenTripMapPlace[]>(this.attractionSearchUrl, {
        params: {
          name,
          lat,
          lon: lng,
          radius: Math.ceil(radius * METERS_PER_DEGREE),
          kinds: ATTRACTION_KINDS,
          ...(wellKnown && { rate: 2 }),
          format: 'json',
          limit: 100,
          apikey: apiKey,
        },
        headers: { 'User-Agent': this.userAgent },
        // The first search for a name can take several seconds.
        timeout: 10_000,
      });
    // OpenTripMap allows ten requests a second, and a country can take several.
    const { data } = await search().catch(async (error) => {
      if (error?.response?.status !== 429) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return search();
    });
    return data;
  }

  /**
   * Find the country and state of a point. Undefined if it is not in a country, such as at sea.
   */
  public async findPlace(lat: number, lng: number): Promise<PlaceResponse | undefined> {
    // Zoom 10 is precise enough for the state.
    const address = await this.lookUpAddress(lat, lng, 10);
    if (!address?.country_code) return undefined;
    const code = address.country_code.toUpperCase();
    const [place] = await this.matchLists([
      { country_code: code, country: address.country || code, state: address.state },
    ]);
    const { country, state, country_id, state_id } = place;
    return { country, state, country_id, state_id };
  }

  /**
   * Guess the city in which a photo was taken. Undefined if there is none nearby, such as in
   * a national park. The photo itself is left out, because its city can be wrong.
   */
  public async guessCity(
    lat: number,
    lng: number,
    photoId?: number
  ): Promise<CityGuess | undefined> {
    // The city chosen for a photo taken nearby is the surest: it also covers islands, and
    // cities for which the lookup gives the name of a district.
    const [filed] = await db.all<CityRow>(
      `SELECT ${CITY_COLUMNS}
       FROM photos p
       JOIN cities c ON c.id = p.city_id AND c.disabled_date IS NULL
       ${CITY_JOINS}
       ${PHOTO_DISTANCE}
       WHERE p.disabled_date IS NULL AND p.id IS DISTINCT FROM $3::int AND km <= $4
       ORDER BY km, p.id
       LIMIT 1`,
      [lat, lng, photoId ?? null, NEAR_PHOTO_KM]
    );
    if (filed) return toGuess(filed, 'photos');

    // Zoom 14 is precise enough for a village.
    const address = await this.lookUpAddress(lat, lng, 14);
    if (!address?.country_code) return undefined;
    const isPuertoRico = address.country_code === 'pr';
    const code = address.country_code.toUpperCase();
    const names = [address.city, address.town, address.village, address.municipality]
      .filter((name): name is string => !!name)
      .map(withoutTownship);

    const rows = await db.all<CityRow>(
      `SELECT ${CITY_COLUMNS}
       FROM cities c
       ${CITY_JOINS}
       WHERE c.disabled_date IS NULL AND co.abbreviation = $1`,
      [isPuertoRico ? 'US' : code]
    );
    const nearest = rows
      .filter((city) => city.lat !== null && city.lng !== null)
      .map((city) => ({ city, km: distanceKm(lat, lng, Number(city.lat), Number(city.lng)) }))
      .sort((a, b) => a.km - b.km);

    for (const name of names) {
      const same = nearest.find(
        ({ city, km }) =>
          km <= SAME_NAME_KM &&
          [city.name, ...city.aliases].some((known) => letters(known) === letters(name))
      );
      if (same) return toGuess(same.city, 'location');
    }
    if (nearest[0]?.km <= IN_CITY_KM) return toGuess(nearest[0].city, 'location');

    for (const name of names) {
      const found = (await this.searchCities(name, 30, code))
        .filter((place) => isCity(place.feature_code) && letters(place.name) === letters(name))
        .map((place) => ({ place, km: distanceKm(lat, lng, place.latitude, place.longitude) }))
        .filter(({ km }) => km <= NEW_CITY_KM)
        .sort((a, b) => a.km - b.km);
      if (found.length > 0) {
        const [city] = await this.toSuggestions([found[0].place]);
        return {
          place_id: city.id,
          name: city.name,
          state: city.state,
          state_id: city.state_id ?? undefined,
          country: city.country,
          country_id: city.country_id,
          source: 'location',
        };
      }
    }
    return nearest[0]?.km <= NEAR_CITY_KM ? toGuess(nearest[0].city, 'location') : undefined;
  }

  /**
   * Guess the attraction at which a photo was taken. Undefined if there is none nearby. The
   * photo itself is left out, because its attraction can be wrong.
   */
  public async guessAttraction(
    lat: number,
    lng: number,
    photoId?: number
  ): Promise<AttractionGuess | undefined> {
    // The surest, because it is how the photos are filed: at an old town as a whole, for
    // example, and not at each sight in it.
    const [filed] = await db.all<AttractionRow>(
      `SELECT ${ATTRACTION_COLUMNS}
       FROM photos p
       JOIN attractions a ON a.id = p.attraction_id AND a.disabled_date IS NULL
       JOIN countries co ON co.id = a.country_id
       ${PHOTO_DISTANCE}
       WHERE p.disabled_date IS NULL AND p.id IS DISTINCT FROM $3::int AND km <= $4
       ORDER BY km, p.id
       LIMIT 1`,
      [lat, lng, photoId ?? null, NEAR_ATTRACTION_PHOTO_KM]
    );
    if (filed) return toAttractionGuess(filed, 'photos');

    const rows = await db.all<AttractionRow>(
      `SELECT ${ATTRACTION_COLUMNS}
       FROM attractions a
       JOIN countries co ON co.id = a.country_id
       WHERE a.disabled_date IS NULL`
    );
    const nearest = rows
      .map((row) => ({ row, km: distanceKm(lat, lng, row.lat, row.lng) }))
      .filter(({ km }) => km <= SAME_ATTRACTION_KM)
      .sort((a, b) => a.km - b.km);

    let failure: unknown;
    for (const { row } of nearest.slice(0, MAX_BORDERS_CHECKED)) {
      try {
        if (isWithin(await this.getAttractionBorder(row), lat, lng)) {
          return toAttractionGuess(row, 'location');
        }
      } catch (error) {
        failure = error;
        break;
      }
    }
    if (nearest[0]?.km <= AT_ATTRACTION_KM) return toAttractionGuess(nearest[0].row, 'location');

    // A new attraction could be within one of ours, so it is not offered without the borders.
    if (failure) throw failure;

    const place = await this.famousPlaceAt(lat, lng);
    if (place) {
      const listed = nearest.find(({ row }) =>
        [row.name, ...row.aliases].some((name) => letters(name) === letters(place.name))
      );
      return listed
        ? toAttractionGuess(listed.row, 'location')
        : { found: toAttraction(place), source: 'location' };
    }
    return undefined;
  }

  /** The borders of one of our attractions. It has no polygons if they are not known. */
  private getAttractionBorder(attraction: AttractionRow): Promise<Border> {
    return this.remember(`attraction|${attraction.id}|${attraction.name}`, async () => {
      // Nominatim allows one request a second.
      const wait = this.nextBorderLookup - Date.now();
      this.nextBorderLookup = Math.max(Date.now(), this.nextBorderLookup) + 1000;
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const { data } = await axios.get<
        { lat: string; lon: string; geojson?: { type: string; coordinates: unknown } }[]
      >(`${this.nominatimUrl}/search`, {
        params: {
          q: attraction.name,
          countrycodes: attraction.country_code.toLowerCase(),
          format: 'jsonv2',
          limit: 5,
          polygon_geojson: 1,
          polygon_threshold: 0.002,
        },
        headers: { 'User-Agent': this.userAgent, 'Accept-Language': 'en' },
        timeout: 5000,
      });
      const polygons = data
        .filter(
          ({ lat, lon }) =>
            distanceKm(attraction.lat, attraction.lng, Number(lat), Number(lon)) <=
            SAME_ATTRACTION_KM
        )
        .flatMap(({ geojson }) =>
          geojson?.type === 'Polygon'
            ? [geojson.coordinates as Polygon]
            : geojson?.type === 'MultiPolygon'
              ? (geojson.coordinates as Polygon[])
              : []
        );
      return toBorder(polygons);
    });
  }

  /** The most popular well-known attraction right at the point */
  private async famousPlaceAt(lat: number, lng: number): Promise<OpenTripMapPlace | undefined> {
    const { data } = await axios.get<(OpenTripMapPlace & { dist?: number })[]>(
      this.attractionsNearUrl,
      {
        params: {
          lat,
          lon: lng,
          radius: AT_NEW_ATTRACTION_KM * 1000,
          kinds: ATTRACTION_KINDS,
          rate: 3,
          format: 'json',
          limit: 50,
          apikey: openTripMapKey(),
        },
        headers: { 'User-Agent': this.userAgent },
        timeout: 10_000,
      }
    );
    return data
      .filter(({ name }) => name)
      .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || (a.dist ?? 0) - (b.dist ?? 0))[0];
  }

  private async searchCities(
    name: string,
    count: number,
    countryCode?: string
  ): Promise<OpenMeteoPlace[]> {
    const { data } = await axios.get<{ results?: OpenMeteoPlace[] }>(this.citySearchUrl, {
      params: { name, count, language: 'en', countryCode },
      headers: { 'User-Agent': this.userAgent },
      timeout: 5000,
    });
    return data.results ?? [];
  }

  /** The address of a point. A higher zoom gives more detail. */
  private async lookUpAddress(
    lat: number,
    lng: number,
    zoom: number
  ): Promise<Record<string, string | undefined> | undefined> {
    const lookUp = () =>
      axios.get<{ address?: Record<string, string> }>(`${this.nominatimUrl}/reverse`, {
        params: { lat, lon: lng, format: 'json', addressdetails: 1, zoom },
        headers: { 'User-Agent': this.userAgent, 'Accept-Language': 'en' },
        timeout: 5000,
      });
    // Try once more after a passing failure. Nominatim allows one request a second.
    const { data } = await lookUp().catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return lookUp();
    });
    return data.address;
  }

  /** Puts places in our own terms, with the matching country and state in our lists. */
  private async toSuggestions(places: OpenMeteoPlace[]): Promise<CitySuggestion[]> {
    if (places.length === 0) return [];
    const found = places.map((place) => {
      // Puerto Rico has its own country code, but is a state in our lists.
      const isPuertoRico = place.country_code === 'PR';
      const code = isPuertoRico ? 'US' : (place.country_code ?? '');
      const state = isPuertoRico ? PUERTO_RICO : place.admin1;
      return {
        id: place.id,
        name: place.name,
        county: place.admin2 === state ? undefined : place.admin2,
        state,
        country: (!isPuertoRico && place.country) || regionNames.of(code) || code,
        country_code: code,
        lat: place.latitude,
        lng: place.longitude,
      };
    });
    return this.matchLists(found);
  }

  /** Adds the matching country and state in our lists. */
  private async matchLists<T extends { country_code: string; state?: string }>(
    found: T[]
  ): Promise<(T & { country_id: number | null; state_id: number | null })[]> {
    const countries = await db.all<{ id: number; abbreviation: string }>(
      'SELECT id, abbreviation FROM countries WHERE abbreviation = ANY($1) AND disabled_date IS NULL',
      [found.map((place) => place.country_code)]
    );
    const states = await db.all<StateRow>(
      'SELECT id, name, country_id FROM states WHERE country_id = ANY($1) AND disabled_date IS NULL',
      [countries.map((country) => country.id)]
    );
    return found.map((place) => {
      const country = countries.find((c) => c.abbreviation === place.country_code);
      const own = states.filter((s) => s.country_id === country?.id);
      return {
        ...place,
        country_id: country?.id ?? null,
        state_id: findState(own, place.state)?.id ?? null,
      };
    });
  }
}

export const geocodeService = GeocodeService.getInstance();
