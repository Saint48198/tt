export interface WikipediaContent {
  title: string;
  extract: string;
  thumbnail?: string;
  url: string;
}

export interface InfoResult {
  title: string;
  intro: string;
  url: string;
}

export interface CityArticleRequest {
  name: string;
  state?: string;
  country: string;
  lat: number;
  lng: number;
}

export interface AttractionArticleRequest {
  name: string;
  /** Wikidata id, which leads straight to the article */
  wikidata?: string;
  lat: number;
  lng: number;
}

export interface ArticleResponse {
  /** Title of the English Wikipedia article, or null if none was found */
  title: string | null;
}

/** What is known about an attraction, for filling in the form. */
export interface AttractionFactsResponse extends ArticleResponse {
  /** Slugs of the matching attraction types */
  types: string[];
  /** Short description, such as "tower in Paris, France" */
  description?: string;
}
