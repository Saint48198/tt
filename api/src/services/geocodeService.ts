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
/** Reaches from the middle of OpenTripMap's square map of the world to its corners */
const MAX_RADIUS = 255;
const WORLD: Circle = { lat: 0, lng: 0, radius: MAX_RADIUS };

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
  /** In degrees of longitude. OpenTripMap measures on a map, and not over the ground. */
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

/**
 * How far north a latitude is on a web map, which stretches more toward the poles. At 45
 * degrees, one degree of latitude is as long as 1.4 degrees of longitude.
 */
function mapY(lat: number): number {
  const radians = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return (Math.asinh(Math.tan(radians)) * 180) / Math.PI;
}

/** Distance on the map, in degrees of longitude, to the farthest point of the ring */
const reach = ({ lat, lng }: Circle, ring: Ring) =>
  ring.reduce((max, [x, y]) => Math.max(max, Math.hypot(x - lng, mapY(y) - mapY(lat))), 0);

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
    circles.push({ ...center, radius: Math.min(MAX_RADIUS, radius) });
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

// How far a photo can be from what the guess of an attraction is based on, in kilometers.
// Attractions such as parks are larger than most cities.
const NEAR_ATTRACTION_PHOTO_KM = 2;
/** A photo this close is surer than the borders of a park. */
const SAME_SPOT_KM = 0.25;
const RIGHT_AT_ATTRACTION_KM = 0.3;
const AT_ATTRACTION_KM = 1;
const AT_NEW_ATTRACTION_KM = 0.3;
/** The point of a large park can be more than 100 km from a photo taken in it. */
const SAME_ATTRACTION_KM = 200;
/** Each takes a lookup of about a second the first time. */
const MAX_BORDERS_CHECKED = 4;
const MAX_FAMOUS = 3;
/** Stadiums are large, so a photo of one can be taken this far from its center. */
const AT_STADIUM_KM = 0.5;
/** This close, the photo was taken in the stadium. */
const IN_STADIUM_KM = 0.15;
/** Many stadiums have the same name, such as Memorial Stadium. */
const SAME_STADIUM_KM = 1;
/**
 * The borders of a city park often leave out its paths, parking lots and water, so a photo taken
 * in it can be this far outside them.
 */
const BESIDE_PARK_M = 50;
const MAX_GUESSES = 10;

/** A state or city park in the USA */
interface UsPark {
  id: number;
  name: string;
  kind: 'State park' | 'City park';
  lat: number;
  lng: number;
}

/**
 * Codes for parks and recreation areas of a state, and for parks, recreation areas and nature
 * areas of a city, county or park district. Closed areas and other owners are left out.
 */
const US_PARKS = `Des_Tp IN ('SP','SREC','LP','LREC','LCA')
  AND Mang_Type IN ('STAT','LOC','DIST','JNT') AND Pub_Access <> 'XA'`;
const US_PARK_ID = /^PAD-(\d+)$/;

/** Includes parts of other countries, for which no parks are found. */
const isAroundUsa = (lat: number, lng: number) => lat > 17 && lat < 72 && lng > -180 && lng < -64;

/** "Belle Isle" and "Belle Isle Park" are the same park. */
const parkName = (name: string) =>
  letters(plainText(name).replace(/ (state |city |county )?park$/, ''));
const isPark = ({ name, aliases }: AttractionRow, park: UsPark) =>
  [name, ...aliases].some((known) => parkName(known) === parkName(park.name));

const fromUsPark = ({ id, name, kind, lat, lng }: UsPark): AttractionSuggestion => ({
  id: `PAD-${id}`,
  name,
  kind,
  lat,
  lng,
});

/** A stadium or arena in the USA */
interface UsStadium {
  /** Wikidata id, such as Q753529 */
  id: string;
  name: string;
  lat: number;
  lng: number;
}

const US_STADIUM_ID = /^WD-(Q\d+)$/;
/** NFL, MLB, American League, National League, NBA, WNBA, NHL, MLS and NWSL */
const US_PRO_LEAGUES =
  'wd:Q1215884 wd:Q1163715 wd:Q465469 wd:Q858082 wd:Q155223 wd:Q2593221 wd:Q1215892 wd:Q18543 wd:Q1101443';
/**
 * Sports venues in the USA that still exist, and are the home of a team in one of these leagues,
 * in a college conference or in the NCAA. The league can be that of the club the team is part of.
 */
const US_STADIUMS = `
  ?venue wdt:P17 wd:Q30; wdt:P31/wdt:P279* wd:Q1076486; rdfs:label ?name.
  FILTER(LANG(?name) = "en")
  FILTER NOT EXISTS { ?venue wdt:P576|wdt:P3999 ?closed }
  ?team wdt:P115|^wdt:P466 ?venue.
  FILTER NOT EXISTS { ?team wdt:P576 ?ended }
  ?team wdt:P361?/wdt:P118 ?league.
  { VALUES ?league { ${US_PRO_LEAGUES} } }
  UNION { VALUES ?conference { wd:Q2992826 wd:Q67476316 } ?league wdt:P31 ?conference }
  UNION { ?league rdfs:label ?title. FILTER(LANG(?title) = "en" && STRSTARTS(?title, "NCAA ")) }`;

const fromUsStadium = ({ id, name, lat, lng }: UsStadium): AttractionSuggestion => ({
  id: `WD-${id}`,
  name,
  kind: 'Stadium',
  wikidata: id,
  lat,
  lng,
});

const messageOf = (error: unknown) => (error instanceof Error ? error.message : error);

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
  // The Protected Areas Database of the U.S. Geological Survey. It is in the public domain.
  private readonly usParksUrl =
    'https://services.arcgis.com/v01gqwM5QqNysAAi/arcgis/rest/services/Manager_Type_PADUS/FeatureServer/0/query';
  private readonly wikidataUrl = 'https://query.wikidata.org/sparql';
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
    const usPark = US_PARK_ID.exec(id);
    if (usPark) {
      const [park] = await this.findUsParks({ objectIds: usPark[1] });
      return park && fromUsPark(park);
    }
    const usStadium = US_STADIUM_ID.exec(id);
    if (usStadium) {
      const [stadium] = await this.findUsStadiums(
        `VALUES ?venue { wd:${usStadium[1]} } ?venue wdt:P625 ?at.`
      );
      return stadium && fromUsStadium(stadium);
    }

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
   * Guess at which attraction a photo was taken. More than one can fit, such as a museum in an
   * old town, so this gives all of them, the best guess first. The photo itself is left out,
   * because its attraction can be wrong.
   */
  public async guessAttractions(
    lat: number,
    lng: number,
    photoId?: number
  ): Promise<AttractionGuess[]> {
    const failures: unknown[] = [];
    const orNothing = <T>(lookUp: Promise<T[]>) =>
      lookUp.catch((error): T[] => {
        console.error('Part of the attraction guess failed:', messageOf(error));
        failures.push(error);
        return [];
      });

    const [filed, rows] = await Promise.all([
      this.filedNear(lat, lng, photoId),
      db.all<AttractionRow>(
        `SELECT ${ATTRACTION_COLUMNS}
         FROM attractions a
         JOIN countries co ON co.id = a.country_id
         WHERE a.disabled_date IS NULL`
      ),
    ]);
    const nearest = rows
      .map((row) => ({ row, km: distanceKm(lat, lng, row.lat, row.lng) }))
      .filter(({ km }) => km <= SAME_ATTRACTION_KM)
      .sort((a, b) => a.km - b.km);

    let bordersFailed = false;
    const around = async () => {
      const found: AttractionRow[] = [];
      for (const { row } of nearest.slice(0, MAX_BORDERS_CHECKED)) {
        try {
          if (isWithin(await this.getAttractionBorder(row), lat, lng)) found.push(row);
        } catch (error) {
          failures.push(error);
          bordersFailed = true;
          break;
        }
      }
      return found;
    };
    /** The parks around the photo, or else those right beside it */
    const findParks = async () => {
      const parks = await orNothing(this.usParksAround(lat, lng));
      if (parks.length > 0) return { parks, beside: [] };
      return { parks, beside: await orNothing(this.usParksAround(lat, lng, BESIDE_PARK_M)) };
    };
    const [{ parks, beside }, inside, famous, stadiums] = await Promise.all([
      findParks(),
      around(),
      orNothing(this.famousPlacesAt(lat, lng)),
      orNothing(this.usStadiumsNear(lat, lng)),
    ]);

    const guesses = new Map<string, AttractionGuess>();
    const add = (source: AttractionGuess['source'], row: AttractionRow) => {
      const key = String(row.id);
      if (guesses.has(key)) return;
      const { id, name, country_id, country_name, states } = row;
      guesses.set(key, {
        listed: { id, name, country_id, country_name, states },
        source,
        km: distanceKm(lat, lng, row.lat, row.lng),
        inside: inside.some((other) => other.id === id) || parks.some((park) => isPark(row, park)),
      });
    };
    const addNew = (found: AttractionSuggestion, isInside: boolean) => {
      // A new attraction could be one of ours, so it is not offered without the borders.
      if (bordersFailed || guesses.has(letters(found.name))) return;
      const { wikidata } = found;
      if (wikidata && [...guesses.values()].some((guess) => guess.found?.wikidata === wikidata)) {
        return;
      }
      const km = distanceKm(lat, lng, found.lat, found.lng);
      guesses.set(letters(found.name), { found, source: 'location', km, inside: isInside });
    };

    // A photo nearby is the surest, because it shows how the photos are filed: at an old town as
    // a whole, for example, and not at each sight in it.
    const [sameSpot, nearby] = [
      filed.filter(({ photo_km }) => photo_km <= SAME_SPOT_KM),
      filed.filter(({ photo_km }) => photo_km > SAME_SPOT_KM),
    ];
    sameSpot.forEach((row) => add('photos', row));
    // City parks are small, so a photo nearby can be of a park that this one is not in.
    const other = await Promise.all(
      nearby.map(async (row) => {
        if ([...parks, ...beside].some((park) => isPark(row, park))) return false;
        const its = await this.usParksAround(row.photo_lat, row.photo_lng).catch(() => []);
        return its.some((park) => park.kind === 'City park' && isPark(row, park));
      })
    );
    const fitting = nearby.filter((_, i) => !other[i]);
    const inCityPark = parks.some(({ kind }) => kind === 'City park');
    if (!inCityPark) fitting.forEach((row) => add('photos', row));

    const newParks: UsPark[] = [];
    for (const park of [...parks, ...beside]) {
      const listed = nearest.find(({ row }) => isPark(row, park));
      if (listed) add('location', listed.row);
      else newParks.push(park);
    }
    inside.forEach((row) => add('location', row));
    nearest
      .filter(({ km }) => km <= RIGHT_AT_ATTRACTION_KM)
      .forEach(({ row }) => add('location', row));
    const addStadium = (stadium: UsStadium) => {
      const listed = nearest.find(
        ({ row }) =>
          distanceKm(stadium.lat, stadium.lng, row.lat, row.lng) <= SAME_STADIUM_KM &&
          [row.name, ...row.aliases].some((name) => letters(name) === letters(stadium.name))
      );
      if (listed) add('location', listed.row);
      else addNew(fromUsStadium(stadium), false);
    };
    // Many stadiums are in a city park.
    const isIn = (stadium: UsStadium) =>
      distanceKm(lat, lng, stadium.lat, stadium.lng) <= IN_STADIUM_KM;
    stadiums.filter(isIn).forEach(addStadium);
    newParks.forEach((park) => addNew(fromUsPark(park), parks.includes(park)));
    fitting.forEach((row) => add('photos', row));
    stadiums.forEach(addStadium);
    if (guesses.size === 0 && nearest[0]?.km <= AT_ATTRACTION_KM) add('location', nearest[0].row);
    for (const place of famous) {
      const listed = nearest.find(({ row }) =>
        [row.name, ...row.aliases].some((name) => letters(name) === letters(place.name))
      );
      if (listed) add('location', listed.row);
      else addNew(toAttraction(place), false);
    }

    if (guesses.size === 0 && failures.length > 0) throw failures[0];
    return [...guesses.values()].slice(0, MAX_GUESSES);
  }

  /** The attractions of other photos taken nearby, each with its closest photo */
  private filedNear(
    lat: number,
    lng: number,
    photoId?: number
  ): Promise<(AttractionRow & { photo_lat: number; photo_lng: number; photo_km: number })[]> {
    return db.all(
      `SELECT * FROM (
         SELECT DISTINCT ON (a.id) ${ATTRACTION_COLUMNS},
           p.latitude AS photo_lat, p.longitude AS photo_lng, km AS photo_km
         FROM photos p
         JOIN attractions a ON a.id = p.attraction_id AND a.disabled_date IS NULL
         JOIN countries co ON co.id = a.country_id
         ${PHOTO_DISTANCE}
         WHERE p.disabled_date IS NULL AND p.id IS DISTINCT FROM $3::int AND km <= $4
         ORDER BY a.id, km
       ) filed
       ORDER BY photo_km, id`,
      [lat, lng, photoId ?? null, NEAR_ATTRACTION_PHOTO_KM]
    );
  }

  /** The stadiums near the point, the closest first */
  private async usStadiumsNear(lat: number, lng: number): Promise<UsStadium[]> {
    if (!isAroundUsa(lat, lng)) return [];
    const stadiums = await this.findUsStadiums(`SERVICE wikibase:around {
      ?venue wdt:P625 ?at.
      bd:serviceParam wikibase:center "Point(${lng} ${lat})"^^geo:wktLiteral;
        wikibase:radius "${AT_STADIUM_KM}".
    }`);
    const km = (stadium: UsStadium) => distanceKm(lat, lng, stadium.lat, stadium.lng);
    return stadiums.sort((a, b) => km(a) - km(b));
  }

  /** The first part of the query gives the location. Asked for twice, nothing is found. */
  private async findUsStadiums(where: string): Promise<UsStadium[]> {
    const { data } = await axios.get<{
      results: { bindings: Record<'venue' | 'name' | 'at', { value: string }>[] };
    }>(this.wikidataUrl, {
      params: {
        query: `SELECT DISTINCT ?venue ?name ?at WHERE { ${where} ${US_STADIUMS} }`,
        format: 'json',
      },
      headers: { 'User-Agent': this.userAgent },
      timeout: 6000,
    });
    // A stadium with more than one location is listed more than once.
    const stadiums = new Map<string, UsStadium>();
    for (const { venue, name, at } of data.results.bindings) {
      const id = venue.value.slice(venue.value.lastIndexOf('/') + 1);
      const point = /^Point\(([-\d.]+) ([-\d.]+)\)$/i.exec(at.value);
      if (!point || stadiums.has(id)) continue;
      stadiums.set(id, {
        id,
        name: name.value,
        lat: Number(Number(point[2]).toFixed(6)),
        lng: Number(Number(point[1]).toFixed(6)),
      });
    }
    return [...stadiums.values()];
  }

  /** The state and city parks around the point, or within this many meters, the smallest first */
  private async usParksAround(lat: number, lng: number, meters = 0): Promise<UsPark[]> {
    if (!isAroundUsa(lat, lng)) return [];
    return this.findUsParks({
      geometry: `${lng},${lat}`,
      geometryType: 'esriGeometryPoint',
      inSR: 4326,
      spatialRel: 'esriSpatialRelIntersects',
      ...(meters > 0 && { distance: meters, units: 'esriSRUnit_Meter' }),
      orderByFields: 'GIS_Acres',
    });
  }

  private async findUsParks(where: Record<string, string | number>): Promise<UsPark[]> {
    const { data } = await axios.get<{
      features?: {
        attributes: { OBJECTID: number; Unit_Nm: string | null; Des_Tp: string };
        centroid?: { x: number; y: number };
      }[];
    }>(this.usParksUrl, {
      params: {
        ...where,
        where: US_PARKS,
        outFields: 'OBJECTID,Unit_Nm,Des_Tp',
        returnGeometry: false,
        returnCentroid: true,
        outSR: 4326,
        f: 'json',
      },
      headers: { 'User-Agent': this.userAgent },
      timeout: 6000,
    });
    // Errors come with status 200.
    if (!data.features) throw new Error('The US parks lookup gave no answer');
    return data.features.flatMap(({ attributes, centroid }) => {
      const name = attributes.Unit_Nm?.trim();
      if (!name || !centroid || /\b(unknown|unnamed|other)\b/i.test(name)) return [];
      return {
        id: attributes.OBJECTID,
        name,
        kind: attributes.Des_Tp.startsWith('S') ? 'State park' : 'City park',
        lat: Number(centroid.y.toFixed(6)),
        lng: Number(centroid.x.toFixed(6)),
      };
    });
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

  /** The most popular well-known attractions right at the point */
  private async famousPlacesAt(lat: number, lng: number): Promise<OpenTripMapPlace[]> {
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
      .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || (a.dist ?? 0) - (b.dist ?? 0))
      .slice(0, MAX_FAMOUS);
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
