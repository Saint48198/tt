import type {
  AttractionArticleRequest,
  AttractionFactsResponse,
  CityArticleRequest,
} from '@shared/types';
import { distanceKm } from '../utils/coordinates';

interface WikipediaPage {
  title: string;
  extract: string;
  fullurl: string;
  missing?: boolean;
}

interface WikipediaApiResponse {
  query?: {
    pages?: Record<string, WikipediaPage>;
  };
}

interface TitleChange {
  from: string;
  to: string;
}

interface ArticleApiResponse {
  query?: {
    normalized?: TitleChange[];
    redirects?: TitleChange[];
    pages?: {
      title: string;
      missing?: boolean;
      coordinates?: { lat: number; lon: number }[];
      pageprops?: { disambiguation?: string };
    }[];
  };
}

interface WikidataEntity {
  labels?: { en?: { value: string } };
  descriptions?: { en?: { value: string } };
  sitelinks?: { enwiki?: { title: string } };
  claims?: Record<
    string,
    { rank: string; mainsnak: { datavalue?: { value: string | { id?: string } } } }[]
  >;
}

// Wikidata's names for the facts we read
const INSTANCE_OF = 'P31';
const PART_OF = 'P361';
const LOCATION = 'P276';
const PROTECTED_AREA = 'P3018';
const HERITAGE_STATUS = 'P1435';
const WORLD_HERITAGE_ID = 'P757';
const WORLD_HERITAGE_SITE = 'Q9259';

/** The values of one fact, leaving out those marked as wrong. */
function values(entity: WikidataEntity | undefined, fact: string): string[] {
  return (entity?.claims?.[fact] ?? [])
    .filter(({ rank }) => rank !== 'deprecated')
    .flatMap(({ mainsnak }) => {
      const value = mainsnak.datavalue?.value;
      return (typeof value === 'string' ? value : value?.id) ?? [];
    });
}

const isWorldHeritage = (entity?: WikidataEntity): boolean =>
  values(entity, WORLD_HERITAGE_ID).length > 0 ||
  values(entity, HERITAGE_STATUS).includes(WORLD_HERITAGE_SITE);

/** What Wikidata knows about an attraction */
interface AttractionRecord {
  title?: string;
  description?: string;
  worldHeritage: boolean;
  /** What it is, such as "national park" */
  kinds: string[];
}

/** Our type slugs for an attraction, or landmark when it is none of the others. */
function attractionTypes(name: string, record?: AttractionRecord): string[] {
  const is = (inName: RegExp, inKind: RegExp) =>
    inName.test(name) || !!record?.kinds.some((kind) => inKind.test(kind));
  const types = [
    ...(record?.worldHeritage ? ['unesco'] : []),
    // Not "Passport to Your National Parks", which also covers memorials and forts.
    ...(is(/\bnational park\b/i, /\bnational park\b(?! system)/i) ? ['national-park'] : []),
    ...(is(/\bstate park\b/i, /\bstate (historic )?park\b/i) ? ['state-park'] : []),
    ...(is(
      /\b(stadium|ballpark)\b/i,
      /^(?!.*\b(ancient|roman|greek|defunct)\b).*\b(stadium|arena|ballpark|(sports|baseball|football|basketball) venue)\b/i
    )
      ? ['stadium']
      : []),
  ];
  return types.length ? types : ['landmark'];
}

/** How many attractions to remember */
const MAX_RECORDS = 200;

/** How far an article's coordinates may be from the place it is about */
const MAX_ARTICLE_DISTANCE_KM = 40;

interface InfoResult {
  title: string;
  intro: string;
  url: string;
}

class InfoService {
  private static instance: InfoService;
  private readonly WIKIPEDIA_API_URL = 'https://en.wikipedia.org/w/api.php';
  private readonly WIKIDATA_API_URL = 'https://www.wikidata.org/w/api.php';

  /** Attractions looked up before. Wikidata allows us only 10 requests a minute. */
  private readonly records = new Map<string, AttractionRecord>();

  private constructor() {
    // Private constructor prevents direct instantiation
  }

  public static getInstance(): InfoService {
    if (!InfoService.instance) {
      InfoService.instance = new InfoService();
    }
    return InfoService.instance;
  }

  /**
   * Fetch information from Wikipedia
   */
  public async getInfo(query: string): Promise<InfoResult> {
    if (!query || typeof query !== 'string') {
      throw new Error('Query parameter is required and must be a string.');
    }

    const url = new URL(this.WIKIPEDIA_API_URL);
    url.searchParams.set('action', 'query');
    url.searchParams.set('format', 'json');
    url.searchParams.set('prop', 'extracts|info');
    url.searchParams.set('exintro', '1');
    url.searchParams.set('explaintext', '1');
    url.searchParams.set('titles', query);
    url.searchParams.set('inprop', 'url');
    url.searchParams.set('redirects', '1');

    const response = await fetch(url.toString(), {
      headers: { 'User-Agent': 'TripTracker/1.0' },
    });

    if (!response.ok) {
      throw new Error('Failed to fetch data from Wikipedia.');
    }

    const data = (await response.json()) as WikipediaApiResponse;

    const pages = data.query?.pages;
    if (!pages) {
      throw new Error('No results found.');
    }

    const pageId = Object.keys(pages)[0];
    const page = pages[pageId];

    if (!page || page.missing) {
      throw new Error('Page not found.');
    }

    return {
      title: page.title,
      intro: page.extract,
      url: page.fullurl,
    };
  }

  /**
   * Find the Wikipedia article about a city. Tries the titles Wikipedia uses for
   * cities and checks the article's coordinates, so that a name shared with
   * another place or thing does not give the wrong article.
   */
  public async findCityArticle(city: CityArticleRequest): Promise<string | null> {
    const { name, state, country, lat, lng } = city;
    const withState = state && `${name}, ${state}`;
    const candidates = [withState, `${name}, ${country}`, name].filter((t): t is string => !!t);
    return this.findArticle(candidates, lat, lng, withState);
  }

  /**
   * Find the Wikipedia article, types and description of an attraction. UNESCO also counts
   * for a place that is part of or in a World Heritage Site.
   */
  public async getAttractionFacts(
    place: AttractionArticleRequest
  ): Promise<AttractionFactsResponse> {
    const { name, wikidata, lat, lng } = place;
    const record = wikidata ? await this.getRecord(wikidata) : undefined;
    // The other facts are still useful without an article.
    const title = record?.title ?? (await this.findArticle([name], lat, lng).catch(() => null));
    return { title, types: attractionTypes(name, record), description: record?.description };
  }

  private async getRecord(id: string): Promise<AttractionRecord> {
    const known = this.records.get(id);
    if (known) return known;

    const place = (await this.getEntities([id], 'claims|descriptions|sitelinks'))[id];
    const kinds = values(place, INSTANCE_OF);
    const wholes = [PART_OF, LOCATION, PROTECTED_AREA].flatMap((fact) => values(place, fact));
    // Wikidata takes up to 50 ids at once.
    const related = [...new Set([...kinds, ...wholes])].slice(0, 50);
    const found = related.length ? await this.getEntities(related, 'claims|labels') : {};
    const record: AttractionRecord = {
      title: place?.sitelinks?.enwiki?.title,
      description: place?.descriptions?.en?.value,
      worldHeritage:
        isWorldHeritage(place) || wholes.some((whole) => isWorldHeritage(found[whole])),
      kinds: kinds.flatMap((kind) => found[kind]?.labels?.en?.value ?? []),
    };
    if (this.records.size >= MAX_RECORDS) this.records.clear();
    this.records.set(id, record);
    return record;
  }

  private async getEntities(ids: string[], props: string): Promise<Record<string, WikidataEntity>> {
    const url = new URL(this.WIKIDATA_API_URL);
    url.searchParams.set('action', 'wbgetentities');
    url.searchParams.set('format', 'json');
    url.searchParams.set('ids', ids.join('|'));
    url.searchParams.set('props', props);
    url.searchParams.set('languages', 'en');
    url.searchParams.set('sitefilter', 'enwiki');
    const { entities } = await this.fetchJson<{ entities?: Record<string, WikidataEntity> }>(url);
    return entities ?? {};
  }

  /**
   * The first of these titles with an article at the given place. An article without
   * coordinates counts only if its title is specific enough.
   */
  private async findArticle(
    candidates: string[],
    lat: number,
    lng: number,
    specificTitle?: string
  ): Promise<string | null> {
    const url = new URL(this.WIKIPEDIA_API_URL);
    url.searchParams.set('action', 'query');
    url.searchParams.set('format', 'json');
    url.searchParams.set('formatversion', '2');
    url.searchParams.set('prop', 'coordinates|pageprops');
    url.searchParams.set('ppprop', 'disambiguation');
    url.searchParams.set('redirects', '1');
    // A | would separate titles
    url.searchParams.set('titles', candidates.map((t) => t.replace(/\|/g, ' ')).join('|'));

    const { query } = await this.fetchJson<ArticleApiResponse>(url);

    const findPage = (candidate: string) => {
      const follow = (title: string, changes: TitleChange[] = []) =>
        changes.find((c) => c.from === title)?.to ?? title;
      const title = follow(follow(candidate, query?.normalized), query?.redirects);
      return query?.pages?.find(
        (p) => p.title === title && !p.missing && p.pageprops?.disambiguation === undefined
      );
    };

    for (const candidate of candidates) {
      const page = findPage(candidate);
      const position = page?.coordinates?.[0];
      if (
        page &&
        position &&
        distanceKm(lat, lng, position.lat, position.lon) <= MAX_ARTICLE_DISTANCE_KM
      ) {
        return page.title;
      }
    }
    const page = specificTitle ? findPage(specificTitle) : undefined;
    return page && !page.coordinates?.length ? page.title : null;
  }

  private async fetchJson<T>(url: URL): Promise<T> {
    const response = await fetch(url.toString(), {
      headers: { 'User-Agent': 'TripTracker/1.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`${url.hostname} answered ${response.status}`);
    return (await response.json()) as T;
  }
}

export const infoService = InfoService.getInstance();
