import axios from 'axios';
import type { AttractionSuggestion, CitySuggestion, PlaceResponse } from '@shared/types';
import { db } from '../db';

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
  private readonly attractionByIdUrl = 'https://api.opentripmap.com/0.1/en/places/xid';
  private readonly userAgent = 'TripTracker/1.0';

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
   * Type-ahead: find cities whose name starts with the query, largest first
   */
  public async suggestCities(query: string): Promise<CitySuggestion[]> {
    const response = await axios.get<{ results?: OpenMeteoPlace[] }>(this.citySearchUrl, {
      // Ask for more than we show, because airports, parks and the like are dropped.
      params: { name: query, count: 30, language: 'en' },
      headers: { 'User-Agent': this.userAgent },
      timeout: 5000,
    });

    const places = new Map<string, OpenMeteoPlace>();
    for (const place of response.data.results ?? []) {
      // The same place can be listed twice.
      const key = [place.name, place.admin2, place.admin1, place.country_code].join('|');
      if (isCity(place.feature_code) && place.country_code && !places.has(key)) {
        places.set(key, place);
      }
    }
    return this.toSuggestions([...places.values()].slice(0, 10));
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
  public async suggestAttractions(query: string): Promise<AttractionSuggestion[]> {
    // Well-known attractions first. Only the 100 nearest matches come back, so
    // without this, common names would crowd out the famous places.
    let places = bestMatches(await this.searchAttractions(query, true), query);
    if (places.length < MAX_SUGGESTIONS) {
      const others = await this.searchAttractions(query, false).catch((error) => {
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

  private async searchAttractions(name: string, wellKnown: boolean): Promise<OpenTripMapPlace[]> {
    const apiKey = openTripMapKey();

    const response = await axios.get<OpenTripMapPlace[]>(this.attractionSearchUrl, {
      params: {
        name,
        lat: 0,
        lon: 0,
        radius: WORLD_RADIUS_M,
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
    return response.data;
  }

  /**
   * Find the country and state of a point. Undefined if it is not in a country, such as at sea.
   */
  public async findPlace(lat: number, lng: number): Promise<PlaceResponse | undefined> {
    const lookUp = () =>
      axios.get<{ address?: { country_code?: string; country?: string; state?: string } }>(
        `${this.nominatimUrl}/reverse`,
        {
          // Zoom 10 is precise enough for the state.
          params: { lat, lon: lng, format: 'json', addressdetails: 1, zoom: 10 },
          headers: { 'User-Agent': this.userAgent, 'Accept-Language': 'en' },
          timeout: 5000,
        }
      );
    // Try once more after a passing failure. Nominatim allows one request a second.
    const { data } = await lookUp().catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return lookUp();
    });
    const address = data.address;
    if (!address?.country_code) return undefined;
    const code = address.country_code.toUpperCase();
    const [place] = await this.matchLists([
      { country_code: code, country: address.country || code, state: address.state },
    ]);
    const { country, state, country_id, state_id } = place;
    return { country, state, country_id, state_id };
  }

  /** Puts places in our own terms, with the matching country and state in our lists. */
  private async toSuggestions(places: OpenMeteoPlace[]): Promise<CitySuggestion[]> {
    if (places.length === 0) return [];
    const found = places.map((place) => {
      // Puerto Rico has its own country code, but is a state in our lists.
      const isPuertoRico = place.country_code === 'PR';
      const code = isPuertoRico ? 'US' : (place.country_code ?? '');
      const state = isPuertoRico ? 'Puerto Rico' : place.admin1;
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
