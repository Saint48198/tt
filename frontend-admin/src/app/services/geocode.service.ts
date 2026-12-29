import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import {
  AttractionSuggestion,
  AttractionSuggestionsResponse,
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
  suggestCities(query: string): Observable<CitySuggestion[]> {
    return this.http
      .get<CitySuggestionsResponse>(`${this.apiUrl}/cities`, {
        params: new HttpParams().set('q', query),
      })
      .pipe(map((response) => response.suggestions));
  }

  /**
   * Find attractions whose name matches what has been typed so far
   */
  suggestAttractions(query: string): Observable<AttractionSuggestion[]> {
    return this.http
      .get<AttractionSuggestionsResponse>(`${this.apiUrl}/attractions`, {
        params: new HttpParams().set('q', query),
      })
      .pipe(map((response) => response.suggestions));
  }

  /**
   * Find the country and state of a point
   */
  findPlace(lat: number, lng: number): Observable<PlaceResponse> {
    return this.http.get<PlaceResponse>(`${this.apiUrl}/place`, { params: { lat, lng } });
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
