import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, of } from 'rxjs';

interface WikidataResponse {
  entities?: Record<string, { descriptions?: { en?: { value: string } } }>;
}

/**
 * Reads Wikidata straight from the browser. Wikidata allows a browser 200 requests a
 * minute, but our API only 10, which is too few while someone is typing.
 */
@Injectable({
  providedIn: 'root',
})
export class WikidataService {
  private readonly http = inject(HttpClient);
  private readonly url = 'https://www.wikidata.org/w/api.php';

  /** Short English descriptions by Wikidata id. Takes up to 50 ids. */
  getDescriptions(ids: string[]): Observable<Map<string, string>> {
    if (ids.length === 0) return of(new Map());
    const params = {
      action: 'wbgetentities',
      ids: ids.join('|'),
      props: 'descriptions',
      languages: 'en',
      format: 'json',
      origin: '*',
    };
    return this.http.get<WikidataResponse>(this.url, { params }).pipe(
      map(({ entities }) => {
        const descriptions = new Map<string, string>();
        for (const [id, entity] of Object.entries(entities ?? {})) {
          const text = entity.descriptions?.en?.value;
          if (text) descriptions.set(id, text);
        }
        return descriptions;
      })
    );
  }
}
