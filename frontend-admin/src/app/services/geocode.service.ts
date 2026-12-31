import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';

/** The country and state to which suggestions are limited. Null is no limit. */
export interface SuggestionArea {
  countryId: number | null;
  stateId: number | null;
}

import {
  AttractionGuess,
  AttractionGuessesResponse,
  AttractionSuggestion,
  AttractionSuggestionsResponse,
  CityGuess,
  CitySuggestion,
  CitySuggestionsResponse,
  ForwardGeocodeRequest,
  PlaceResponse,
  ReverseGeocodeResponse,
  ForwardGeocodeResponse,
} from '../interfaces';

@Injectable({
  providedIn: 'root',
})
export class GeocodeService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/geocode';

  /**
   * Reverse geocode: Convert latitude/longitude to city, state, country
   */
  reverseGeocode(latitude: number, longitude: number): Observable<ReverseGeocodeResponse> {
    return this.http.post<ReverseGeocodeResponse>(this.apiUrl, {
      latitude,
      longitude,
    });
  }

  /**
   * Forward geocode: Convert city/country/place to latitude/longitude
   */
  forwardGeocode(request: ForwardGeocodeRequest): Observable<ForwardGeocodeResponse> {
    return this.http.post<ForwardGeocodeResponse>(this.apiUrl, request);
  }

  /**
   * Find cities whose name matches what has been typed so far
   */
  suggestCities(query: string, area?: SuggestionArea): Observable<CitySuggestion[]> {
    return this.http
      .get<CitySuggestionsResponse>(`${this.apiUrl}/cities`, {
        params: this.suggestionParams(query, area),
      })
      .pipe(map((response) => response.suggestions));
  }

  /**
   * Find attractions whose name matches what has been typed so far
   */
  suggestAttractions(query: string, area?: SuggestionArea): Observable<AttractionSuggestion[]> {
    return this.http
      .get<AttractionSuggestionsResponse>(`${this.apiUrl}/attractions`, {
        params: this.suggestionParams(query, area),
      })
      .pipe(map((response) => response.suggestions));
  }

  private suggestionParams(query: string, area?: SuggestionArea): HttpParams {
    let params = new HttpParams().set('q', query);
    if (area?.countryId) params = params.set('country_id', area.countryId);
    if (area?.stateId) params = params.set('state_id', area.stateId);
    return params;
  }

  /**
   * Find the country and state of a point
   */
  findPlace(lat: number, lng: number): Observable<PlaceResponse> {
    return this.http.get<PlaceResponse>(`${this.apiUrl}/place`, { params: { lat, lng } });
  }

  /**
   * Guess the city in which a photo was taken
   */
  guessCity(lat: number, lng: number, photoId?: number | null): Observable<CityGuess> {
    return this.http.get<CityGuess>(`${this.apiUrl}/city-guess`, {
      params: this.guessParams(lat, lng, photoId),
    });
  }

  /**
   * Find the attractions at which a photo may have been taken, the best guess first
   */
  guessAttractions(
    lat: number,
    lng: number,
    photoId?: number | null
  ): Observable<AttractionGuess[]> {
    return this.http
      .get<AttractionGuessesResponse>(`${this.apiUrl}/attraction-guess`, {
        params: this.guessParams(lat, lng, photoId),
      })
      .pipe(map(({ guesses }) => guesses));
  }

  private guessParams(lat: number, lng: number, photoId?: number | null): HttpParams {
    const params = new HttpParams().set('lat', lat).set('lng', lng);
    return photoId ? params.set('photo_id', photoId) : params;
  }

  /**
   * Geocode by place name
   */
  geocodePlace(place: string): Observable<ForwardGeocodeResponse> {
    return this.http.post<ForwardGeocodeResponse>(this.apiUrl, { place });
  }

  /**
   * Geocode by city and country
   */
  geocodeCityCountry(
    city: string,
    country: string,
    state?: string
  ): Observable<ForwardGeocodeResponse> {
    return this.http.post<ForwardGeocodeResponse>(this.apiUrl, {
      city,
      country,
      state,
    });
  }
}
