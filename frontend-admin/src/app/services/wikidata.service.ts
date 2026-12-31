import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, catchError, map, of, startWith } from 'rxjs';
import { AttractionSuggestion } from '../interfaces';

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

  /** The suggestions at once, and again with their descriptions when those arrive. */
  describe(suggestions: AttractionSuggestion[]): Observable<AttractionSuggestion[]> {
    const ids = suggestions.flatMap(({ wikidata }) => wikidata ?? []);
    return this.getDescriptions(ids).pipe(
      map((descriptions) =>
        suggestions.map((suggestion) => ({
          ...suggestion,
          description: descriptions.get(suggestion.wikidata ?? ''),
        }))
      ),
      catchError(() => EMPTY),
      startWith(suggestions)
    );
  }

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
