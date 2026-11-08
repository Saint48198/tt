import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { map } from 'rxjs/operators';
import * as GeoJSON from 'geojson';
import { Country } from '@shared/types';

export type { Country } from '@shared/types';

/**
 * Maps DB country names to GeoJSON feature names where they differ.
 */
const NAME_ALIASES: Record<string, string> = {
  'united states': 'united states of america',
  czechia: 'czech republic',
};

@Injectable({
  providedIn: 'root',
})
export class CountryService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/countries';

  private worldGeoJson: GeoJSON.FeatureCollection | null = null;

  /** Use the same country name when matching outlines and their explore links. */
  getMapCountryName(name: string): string {
    const normalized = name.trim().toLowerCase();
    return NAME_ALIASES[normalized] || normalized;
  }

  /**
   * Get all visited countries for a specific user
   */
  getVisitedCountries(username: string): Observable<Country[]> {
    return this.http.get<Country[]>(`${this.apiUrl}/visited/${encodeURIComponent(username)}`);
  }

  /**
   * Load the local world GeoJSON and filter to only features matching the given country names.
   */
  getCountryOutlines(countryNames: string[]): Observable<GeoJSON.FeatureCollection> {
    if (countryNames.length === 0) {
      return of({ type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection);
    }

    const source$ = this.worldGeoJson
      ? of(this.worldGeoJson)
      : this.http.get<GeoJSON.FeatureCollection>('/data/countries.geojson').pipe(
          map((data) => {
            this.worldGeoJson = data;
            return data;
          })
        );

    const nameSet = new Set(countryNames.map((name) => this.getMapCountryName(name)));

    return source$.pipe(
      map((world) => ({
        type: 'FeatureCollection' as const,
        features: world.features.filter(
          (f) => f.properties?.['name'] && nameSet.has(this.getMapCountryName(f.properties['name']))
        ),
      }))
    );
  }
}
