import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import {
  AttractionArticleRequest,
  AttractionFactsResponse,
  CityArticleRequest,
  ArticleResponse,
  InfoResult,
} from '@shared/types';

export type { InfoResult } from '@shared/types';

@Injectable({
  providedIn: 'root',
})
export class InfoService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/info';

  /**
   * Look up Wikipedia info by search term
   */
  getInfo(query: string): Observable<InfoResult> {
    const params = new HttpParams().set('query', query);
    return this.http.get<InfoResult>(this.apiUrl, { params });
  }

  /**
   * Find the title of the Wikipedia article about a city, or null
   */
  findCityArticle({
    name,
    state,
    country,
    lat,
    lng,
  }: CityArticleRequest): Observable<string | null> {
    let params = new HttpParams({ fromObject: { name, country, lat, lng } });
    if (state) params = params.set('state', state);
    return this.http
      .get<ArticleResponse>(`${this.apiUrl}/city`, { params })
      .pipe(map((response) => response.title));
  }

  /**
   * Find the Wikipedia article, types and description of an attraction
   */
  getAttractionFacts({
    name,
    wikidata,
    lat,
    lng,
  }: AttractionArticleRequest): Observable<AttractionFactsResponse> {
    let params = new HttpParams({ fromObject: { name, lat, lng } });
    if (wikidata) params = params.set('wikidata', wikidata);
    return this.http.get<AttractionFactsResponse>(`${this.apiUrl}/attraction`, { params });
  }
}
