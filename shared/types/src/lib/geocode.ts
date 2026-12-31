export interface ReverseGeocodeRequest {
  latitude: number;
  longitude: number;
}

export interface ForwardGeocodeRequest {
  city?: string;
  state?: string;
  country?: string;
  place?: string;
}

export interface ReverseGeocodeResponse {
  city: string;
  state: string;
  country: string;
}

export interface ForwardGeocodeResponse {
  lat: number;
  lng: number;
}

/** A city found by the place lookup. */
export interface CitySuggestion {
  /** GeoNames id, with which the API can look the city up again */
  id: number;
  name: string;
  county?: string;
  state?: string;
  country: string;
  /** Two-letter ISO code, the same as a country's abbreviation */
  country_code: string;
  /** The matching country and state in our lists, or null */
  country_id: number | null;
  state_id: number | null;
  lat: number;
  lng: number;
}

/** An attraction found by the attraction lookup. */
export interface AttractionSuggestion {
  /** OpenTripMap id, PAD- and the id of a US park, or WD- and the Wikidata id of a US stadium, with which the API can look the attraction up again */
  id: string;
  name: string;
  /** What kind of attraction it is, such as "Museums" */
  kind: string;
  /** Short description, such as "tower in Paris, France" */
  description?: string;
  /** Wikidata id, such as Q243. Not every attraction has one. */
  wikidata?: string;
  lat: number;
  lng: number;
}

/**
 * The attraction at which a photo was probably taken: one of our attractions, or one from
 * the attraction lookup, which does not know the country.
 */
export type AttractionGuess = {
  /** What the guess is based on: the attraction of other photos, or the place lookup */
  source: 'photos' | 'location';
  /** How far the photo is from the attraction's point on the map, in kilometers */
  km: number;
  /** Whether the photo is known to be within the borders of the attraction */
  inside: boolean;
} & (
  | {
      listed: {
        id: number;
        name: string;
        country_id: number;
        country_name: string;
        states: { id: number; name: string }[];
      };
      found?: undefined;
    }
  | { found: AttractionSuggestion; listed?: undefined }
);

/** Every attraction that fits, the best guess first */
export interface AttractionGuessesResponse {
  guesses: AttractionGuess[];
}

export interface AttractionSuggestionsResponse {
  suggestions: AttractionSuggestion[];
}

/** The country and state of a point. */
export interface PlaceResponse {
  state?: string;
  country: string;
  /** The matching country and state in our lists, or null */
  country_id: number | null;
  state_id: number | null;
}

/** The city in which a photo was probably taken: one of our cities, or one from the place lookup. */
export interface CityGuess {
  /** Set for one of our cities */
  city_id?: number;
  /** GeoNames id, set for a city that is not in our list */
  place_id?: number;
  name: string;
  state?: string;
  state_id?: number;
  country: string;
  /** Null if the country is not in our list */
  country_id: number | null;
  /** What the guess is based on: the city of other photos, or the place lookup */
  source: 'photos' | 'location';
}

export interface CitySuggestionsResponse {
  suggestions: CitySuggestion[];
}
