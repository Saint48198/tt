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
  /** OpenTripMap id, with which the API can look the attraction up again */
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

export interface CitySuggestionsResponse {
  suggestions: CitySuggestion[];
}
