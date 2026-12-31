import {
  ChangeDetectionStrategy,
  Component,
  inject,
  OnInit,
  OnDestroy,
  ChangeDetectorRef,
  signal,
  computed,
  effect,
} from '@angular/core';
import { Location } from '@angular/common';
import { BreakpointObserver } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, PRIMARY_OUTLET, Router, RouterLink } from '@angular/router';
import { Observable, Subject, EMPTY } from 'rxjs';
import { takeUntil, switchMap, tap, finalize, catchError } from 'rxjs/operators';
import {
  MapComponent,
  MapMarker,
  MapOverlay,
  OverlayClickEvent,
  LightboxComponent,
  LightboxPhoto,
} from '@shared/components';
import { formatPageTitle, pageFromUrl } from '@shared/services';
import {
  ExploreService,
  ExploreDetailService,
  ExploreCountry,
  ExploreState,
  ExploreCity,
  ExploreAttraction,
} from '../../services/explore.service';
import { PhotoService } from '../../services/photo.service';
import { attractionMarkerColor } from './attraction-marker-color';
import { EntityDetailComponent } from './entity-detail/entity-detail.component';
import { ExploreTileComponent, ExploreTileData } from './explore-tile/explore-tile.component';
import { EntityListComponent, EntityListItem } from './entity-list/entity-list.component';

type ExploreLevel = 'countries' | 'states' | 'cities' | 'city' | 'attractions' | 'attraction';
type AttractionFilter = NonNullable<MapMarker['color']> | 'blue';

interface BreadcrumbItem {
  label: string;
  url: string;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-explore',
  imports: [
    MatFormFieldModule,
    MatSelectModule,
    MatButtonModule,
    MatTooltipModule,
    MapComponent,
    RouterLink,
    EntityDetailComponent,
    LightboxComponent,
    EntityListComponent,
    ExploreTileComponent,
  ],
  templateUrl: './explore.component.html',
  styleUrl: './explore.component.scss',
})
export class ExploreComponent implements OnInit, OnDestroy {
  readonly compactMap = toSignal(
    inject(BreakpointObserver).observe([
      '(max-width: 767px)',
      '(orientation: landscape) and (max-width: 960px) and (max-height: 500px)',
    ])
  );
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private location = inject(Location);
  private title = inject(Title);
  private exploreService = inject(ExploreService);
  private photoService = inject(PhotoService);
  readonly detailService = inject(ExploreDetailService);
  private cdr = inject(ChangeDetectorRef);
  private destroy$ = new Subject<void>();

  username = signal<string>('');
  level = signal<ExploreLevel>('countries');
  loading = signal(false);

  selectedCountry = signal<ExploreCountry | null>(null);
  selectedState = signal<ExploreState | null>(null);

  /** Delegated to detail service */
  selectedCity = computed(() => this.detailService.city());
  selectedAttraction = computed(() => this.detailService.attraction());

  countries = signal<ExploreCountry[]>([]);
  selectedRegion = signal('');
  countrySortDirection = signal<'asc' | 'desc'>('asc');
  countrySortBy = signal<'name' | 'lastVisited'>('name');
  visitedSortDirection = signal<'asc' | 'desc'>('desc');
  visitedSortLabel = computed(() =>
    this.countrySortBy() === 'lastVisited' && this.visitedSortDirection() === 'desc'
      ? 'Sort countries by visited date: oldest first'
      : 'Sort countries by visited date: newest first'
  );
  countryRegions = computed(() =>
    [...new Set(this.countries().map((country) => this.getCountryRegion(country)))].sort((a, b) =>
      a.localeCompare(b)
    )
  );
  filteredCountries = computed(() => {
    const region = this.selectedRegion();
    const direction = this.countrySortDirection() === 'asc' ? 1 : -1;
    const sortBy = this.countrySortBy();
    const visitedDirection = this.visitedSortDirection() === 'asc' ? 1 : -1;
    return this.countries()
      .filter((country) => !region || this.getCountryRegion(country) === region)
      .sort((a, b) => {
        if (sortBy === 'name') return direction * a.name.localeCompare(b.name);
        const aDate = Date.parse(a.last_visited || '');
        const bDate = Date.parse(b.last_visited || '');
        if (!Number.isFinite(aDate) && !Number.isFinite(bDate)) {
          return a.name.localeCompare(b.name);
        }
        if (!Number.isFinite(aDate)) return 1;
        if (!Number.isFinite(bDate)) return -1;
        return visitedDirection * (aDate - bDate) || a.name.localeCompare(b.name);
      });
  });
  toggleCountrySort(): void {
    if (this.countrySortBy() === 'name') {
      this.countrySortDirection.update((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    }
    this.countrySortBy.set('name');
  }
  toggleVisitedSort(): void {
    if (this.countrySortBy() === 'lastVisited') {
      this.visitedSortDirection.update((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    }
    this.countrySortBy.set('lastVisited');
  }
  stateSortBy = signal<'name' | 'lastVisited'>('name');
  stateSortDirection = signal<'asc' | 'desc'>('asc');
  stateVisitedSortDirection = signal<'asc' | 'desc'>('desc');
  stateVisitedSortLabel = computed(() =>
    this.stateSortBy() === 'lastVisited' && this.stateVisitedSortDirection() === 'desc'
      ? 'Sort states by visited date: oldest first'
      : 'Sort states by visited date: newest first'
  );

  toggleStateSort(): void {
    if (this.stateSortBy() === 'name') {
      this.stateSortDirection.update((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    }
    this.stateSortBy.set('name');
  }

  toggleStateVisitedSort(): void {
    if (this.stateSortBy() === 'lastVisited') {
      this.stateVisitedSortDirection.update((direction) => (direction === 'asc' ? 'desc' : 'asc'));
    }
    this.stateSortBy.set('lastVisited');
  }

  states = signal<ExploreState[]>([]);
  showStatesButton = computed(() => !this.selectedState() && this.states().length > 0);
  sortedStates = computed(() => {
    const sortBy = this.stateSortBy();
    const direction = this.stateSortDirection() === 'asc' ? 1 : -1;
    const visitedDirection = this.stateVisitedSortDirection() === 'asc' ? 1 : -1;
    return this.states()
      .filter((state) => !!state.last_visited)
      .sort((a, b) => {
        if (sortBy === 'name') return direction * a.name.localeCompare(b.name);
        const aDate = Date.parse(a.last_visited || '');
        const bDate = Date.parse(b.last_visited || '');
        if (!Number.isFinite(aDate) && !Number.isFinite(bDate)) return a.name.localeCompare(b.name);
        if (!Number.isFinite(aDate)) return 1;
        if (!Number.isFinite(bDate)) return -1;
        return visitedDirection * (aDate - bDate) || a.name.localeCompare(b.name);
      });
  });
  cities = signal<ExploreCity[]>([]);
  visitedCities = computed(() => this.cities().filter((city) => !!city.last_visited));
  attractions = signal<ExploreAttraction[]>([]);
  attractionFilters = signal<AttractionFilter[]>([]);
  filteredAttractions = computed(() => {
    const visited = this.attractions().filter((attraction) => !!attraction.last_visited);
    const filters = this.attractionFilters();
    return filters.length
      ? visited.filter((attraction) =>
          filters.includes(attractionMarkerColor(attraction) ?? 'blue')
        )
      : visited;
  });

  entityTotal = computed(() => {
    switch (this.level()) {
      case 'countries':
        return this.filteredCountries().length;
      case 'states':
        return this.sortedStates().length;
      case 'cities':
        return this.visitedCities().length;
      case 'attractions':
        return this.filteredAttractions().length;
      default:
        return null;
    }
  });

  toggleAttractionFilter(filter: AttractionFilter): void {
    this.attractionFilters.update((active) =>
      active.includes(filter) ? active.filter((value) => value !== filter) : [...active, filter]
    );
  }

  readonly photoMapTile: ExploreTileData = {
    name: 'Photos on Map',
    subtitle: 'View all photos pinned to their locations',
    icon: 'photo-map',
  };

  // --- EntityListItem mappings ---
  countryItems = computed<EntityListItem[]>(() =>
    this.filteredCountries().map((c) => ({
      id: c.id,
      name: c.name,
      badge: c.abbreviation,
      icon: 'pin' as const,
      lastVisited: c.last_visited,
    }))
  );

  private getCountryRegion(country: ExploreCountry): string {
    return country.world_region_name?.trim() || country.region?.trim() || 'Unspecified';
  }

  stateItems = computed<EntityListItem[]>(() =>
    this.sortedStates().map((s) => ({
      id: s.id,
      name: s.name,
      badge: s.abbr,
      icon: 'capitol' as const,
      lastVisited: s.last_visited,
    }))
  );

  cityItems = computed<EntityListItem[]>(() =>
    this.visitedCities().map((c) => ({
      id: c.id,
      name: c.name,
      subtitle: c.state_name,
      icon: 'skyline' as const,
      lastVisited: c.last_visited,
    }))
  );

  attractionItems = computed<EntityListItem[]>(() =>
    this.filteredAttractions().map((a) => ({
      id: a.id,
      name: a.name,
      icon: this.getAttractionIcon(a),
      lastVisited: a.last_visited,
      tags: a.types,
    }))
  );

  // Plain array (not signal) to avoid repeated ngOnChanges on the map component
  countryMapOverlays: MapOverlay[] = [];

  private readonly stateColors = [
    { fill: '#1a365d', border: '#0d1b2a' },
    { fill: '#2a4a7f', border: '#1a365d' },
    { fill: '#2b6cb0', border: '#2a4a7f' },
    { fill: '#3182ce', border: '#2b6cb0' },
    { fill: '#4299e1', border: '#3182ce' },
    { fill: '#63b3ed', border: '#4299e1' },
    { fill: '#90cdf4', border: '#63b3ed' },
    { fill: '#2c5282', border: '#1a365d' },
    { fill: '#2563eb', border: '#1e40af' },
    { fill: '#3b82f6', border: '#2563eb' },
    { fill: '#60a5fa', border: '#3b82f6' },
    { fill: '#93c5fd', border: '#60a5fa' },
    { fill: '#1e40af', border: '#1e3a8a' },
    { fill: '#1d4ed8', border: '#1e40af' },
    { fill: '#0e7490', border: '#155e75' },
    { fill: '#0891b2', border: '#0e7490' },
    { fill: '#06b6d4', border: '#0891b2' },
    { fill: '#22d3ee', border: '#06b6d4' },
    { fill: '#0284c7', border: '#0369a1' },
    { fill: '#0ea5e9', border: '#0284c7' },
  ];

  private baseUrl = computed(() => `/${this.username()}/explore`);
  private attractionListUrl = computed(() => {
    const country = this.selectedCountry();
    const state = this.selectedState();
    const countryAbbr = country?.abbreviation || country?.name || '';
    const segments = [this.baseUrl(), countryAbbr];
    if (state) segments.push(state.abbr || state.name);
    return [...segments, 'attractions'].join('/');
  });
  photoMapLink = computed(() => `/${this.username()}/explore/photo-map`);

  /** Query params to filter photo map by selected country/state */
  photoMapQueryParams = computed<Record<string, string>>(() => {
    const params: Record<string, string> = {};
    const country = this.selectedCountry();
    if (country) {
      params['country'] = country.abbreviation || country.name;
    }
    const state = this.selectedState();
    if (state) {
      params['state'] = state.abbr || state.name;
    }
    return params;
  });

  /** Show city or attraction locations on their respective list maps. */
  countryMapMarkers = computed<MapMarker[]>(() => {
    const lvl = this.level();
    if (lvl === 'countries') {
      return this.filteredCountries().flatMap((country) => {
        const { lat, lng } = country;
        if (
          lat == null ||
          lng == null ||
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          Math.abs(lat) > 90 ||
          Math.abs(lng) > 180
        )
          return [];
        return [{ lat, lng, title: country.name, onClick: () => this.onCountryClick(country) }];
      });
    }
    if (lvl === 'attractions') {
      return this.filteredAttractions()
        .filter(
          (a) =>
            Number.isFinite(a.lat) &&
            Number.isFinite(a.lng) &&
            Math.abs(a.lat) <= 90 &&
            Math.abs(a.lng) <= 180
        )
        .map((a) => {
          const name = a.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          return {
            lat: a.lat,
            lng: a.lng,
            title: name,
            color: attractionMarkerColor(a),
            onClick: () => this.onAttractionClick(a),
          };
        });
    }
    if (lvl === 'cities') {
      return this.visitedCities()
        .filter(
          (c) =>
            Number.isFinite(c.lat) &&
            Number.isFinite(c.lng) &&
            Math.abs(c.lat) <= 90 &&
            Math.abs(c.lng) <= 180
        )
        .map((c) => {
          const name = c.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          return { lat: c.lat, lng: c.lng, title: name, onClick: () => this.onCityClick(c) };
        });
    }
    return [];
  });

  isUnitedStates = computed(() => {
    const country = this.selectedCountry();
    const abbr = (country?.abbreviation || '').toUpperCase();
    return (
      abbr === 'US' ||
      abbr === 'USA' ||
      (country?.name || '').toLowerCase().includes('united states')
    );
  });

  countryMapFitBounds(): boolean {
    if (this.level() === 'attractions') {
      const markers = this.countryMapMarkers();
      const first = markers[0];
      return (
        markers.some((marker) => marker.lat !== first.lat || marker.lng !== first.lng) ||
        (markers.length === 0 && !!this.selectedState() && this.countryMapOverlays.length > 0)
      );
    }
    if (this.isUnitedStates() && !this.selectedState()) return false;
    return (
      this.level() === 'states' ||
      (this.level() === 'cities' && !!this.selectedState()) ||
      (this.countryMapOverlays.length === 0 && this.countryMapMarkers().length > 1)
    );
  }

  /** Map center — when a state is selected, center on its cities; otherwise use country center */
  countryMapCenter = computed<[number, number]>(() => {
    if (this.level() === 'countries') {
      const [first] = this.countryMapMarkers();
      return first ? [first.lat, first.lng] : [20, 0];
    }
    if (this.level() === 'attractions') {
      const marker = this.countryMapMarkers()[0];
      if (marker) return [marker.lat, marker.lng];
    }

    // When viewing cities within a state, center on those cities
    if ((this.level() === 'cities' || this.level() === 'attractions') && this.selectedState()) {
      const stateCities = this.visitedCities().filter(
        (c) => Number.isFinite(c.lat) && Number.isFinite(c.lng)
      );
      if (stateCities.length > 0) {
        const avgLat = stateCities.reduce((sum, c) => sum + c.lat, 0) / stateCities.length;
        const avgLng = stateCities.reduce((sum, c) => sum + c.lng, 0) / stateCities.length;
        return [avgLat, avgLng];
      }
    }

    const country = this.selectedCountry();
    const abbr = (country?.abbreviation || '').toUpperCase();
    const name = (country?.name || '').toLowerCase();
    // Continental US center
    if (abbr === 'US' || abbr === 'USA' || name.includes('united states')) {
      return [39.8, -98.6];
    }
    // Canada center
    if (abbr === 'CA' || abbr === 'CAN' || name.includes('canada')) {
      return [56.1, -106.3];
    }
    if (country?.lat != null && country.lng != null) {
      return [country.lat, country.lng];
    }
    return [20, 0];
  });

  countryMapZoom = computed<number>(() => {
    if (this.level() === 'countries') return this.countryMapMarkers().length === 1 ? 5 : 1;
    const country = this.selectedCountry();
    const abbr = (country?.abbreviation || '').toUpperCase();
    const name = (country?.name || '').toLowerCase();
    if (this.isUnitedStates()) return 4;
    if (abbr === 'CA' || abbr === 'CAN' || name.includes('canada')) return 3;
    return 5;
  });

  breadcrumbs = computed<BreadcrumbItem[]>(() => {
    const crumbs: BreadcrumbItem[] = [{ label: 'Countries', url: this.baseUrl() }];
    const country = this.selectedCountry();
    const state = this.selectedState();
    const lvl = this.level();

    if (country) {
      const countryAbbr = country.abbreviation || country.name;
      crumbs.push({
        label: country.name,
        url: `${this.baseUrl()}/${countryAbbr}`,
      });
    }
    if (state) {
      const countryAbbr = country?.abbreviation || country?.name || '';
      const stateAbbr = state.abbr || state.name;
      crumbs.push({
        label: state.name,
        url: `${this.baseUrl()}/${countryAbbr}/${stateAbbr}`,
      });
    }
    if ((lvl === 'attractions' || lvl === 'attraction') && country) {
      crumbs.push({
        label: 'Attractions',
        url: this.attractionListUrl(),
      });
    }
    const city = this.selectedCity();
    if (lvl === 'city' && city && country) {
      const countryAbbr = country.abbreviation || country.name;
      const stateAbbr = state ? state.abbr || state.name : null;
      const segments = [this.baseUrl(), countryAbbr];
      if (stateAbbr) segments.push(stateAbbr);
      segments.push(this.toSlug(city.name));
      crumbs.push({
        label: city.name,
        url: segments.join('/'),
      });
    }
    const attraction = this.selectedAttraction();
    if (lvl === 'attraction' && attraction && country) {
      crumbs.push({
        label: attraction.name,
        url: `${this.attractionListUrl()}/${this.toSlug(attraction.name)}`,
      });
    }
    return crumbs;
  });

  currentTitle = computed(() => {
    const lvl = this.level();
    const country = this.selectedCountry();
    const state = this.selectedState();

    switch (lvl) {
      case 'countries':
        return 'Visited Countries';
      case 'states':
        return country?.name ?? '';
      case 'cities':
        return state ? `${state.name}, ${country?.name ?? ''}` : `${country?.name ?? ''}`;
      case 'attractions':
        return state
          ? `${state.name}, ${country?.name ?? ''} — Attractions`
          : `${country?.name ?? ''} — Attractions`;
      case 'city':
        return this.selectedCity()?.name ?? 'City';
      case 'attraction':
        return this.selectedAttraction()?.name ?? 'Attraction';
      default:
        return 'Explore';
    }
  });

  /** Keep the browser tab in step with the level, which can change without a route change. */
  private readonly tabTitle = effect(() => {
    const opening = this.loading() && !this.selectedCountry();
    this.title.setTitle(formatPageTitle((!opening && this.currentTitle()) || 'Explore'));
  });

  /** Keep the photo page in the URL whenever a city or attraction has more than one. */
  private readonly photosPageUrl = effect(() => {
    const isDetail = this.level() === 'city' || this.level() === 'attraction';
    if (!isDetail || this.detailService.photosLoading()) return;
    if (this.detailService.totalPhotoPages() === 1) return;
    const page = String(this.detailService.photosPage());
    const url = this.router.parseUrl(this.location.path());
    if (url.queryParams['page'] === page) return;
    url.queryParams = { ...url.queryParams, page };
    this.location.replaceState(this.router.serializeUrl(url));
  });

  ngOnInit(): void {
    // Get username from parent route
    let currentRoute: ActivatedRoute | null = this.route;
    while (currentRoute) {
      const uname = currentRoute.snapshot.paramMap.get('username');
      if (uname) {
        this.username.set(uname);
        break;
      }
      currentRoute = currentRoute.parent;
    }

    if (!this.username()) return;

    // Parse URL segments to restore state
    // Parsing decodes names such as "New%20Zealand" and drops the query string.
    const path = this.router.parseUrl(this.router.url).root.children[PRIMARY_OUTLET];
    const [, page, ...segments] = path?.segments.map((segment) => segment.path) ?? [];

    this.loadFromUrl(page === 'explore' ? segments : []);
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  // --- URL-driven loading ---

  private loadFromUrl(segments: string[]): void {
    this.loading.set(true);

    this.loadCountries$()
      .pipe(
        switchMap((countries) => {
          if (segments.length === 0) {
            this.level.set('countries');
            return EMPTY;
          }

          const countryAbbr = segments[0];
          const country = countries.find(
            (c) => (c.abbreviation || c.name).toLowerCase() === countryAbbr.toLowerCase()
          );

          if (!country) {
            this.level.set('countries');
            return EMPTY;
          }

          this.selectedCountry.set(country);

          if (segments.length >= 2 && segments[1].toLowerCase() === 'attractions') {
            // A direct link skips the country page, so resolve its navigation options here.
            return this.exploreService.getStates(this.username(), country.id).pipe(
              tap((states) => this.states.set(states)),
              switchMap(() => this.loadAttractionsForUrl$(country, segments[2]))
            );
          } else if (segments[2]?.toLowerCase() === 'attractions') {
            return this.loadStatesForUrl$(country, segments[1], segments[3], true);
          } else if (segments.length >= 3) {
            return this.loadStatesForUrl$(country, segments[1], segments[2]);
          } else if (segments.length >= 2) {
            return this.loadStatesForUrl$(country, segments[1]);
          } else {
            return this.loadCountryDrillDown$(country);
          }
        }),
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  private loadCountries$(): Observable<ExploreCountry[]> {
    return this.exploreService
      .getVisitedCountries(this.username())
      .pipe(tap((countries) => this.countries.set(countries)));
  }

  private loadCountryDrillDown$(country: ExploreCountry): Observable<void> {
    this.countryMapOverlays = [];
    // Always check for states in the DB; fall through to cities if none exist
    return this.exploreService.getStates(this.username(), country.id).pipe(
      switchMap((states) => {
        if (states.length > 0) {
          this.states.set(states);
          this.level.set('states');
          this.loadStateOverlays(country, states);
          return EMPTY;
        }
        this.states.set([]); // ensure no stale state data from a previous country
        return this.loadCitiesForCountry$(country.id);
      })
    );
  }

  /** Check if a country uses states/provinces (US or Canada) */
  private isStateCountry(country: ExploreCountry): boolean {
    const abbr = (country.abbreviation || '').toUpperCase();
    const name = country.name.toLowerCase();
    return (
      abbr === 'US' ||
      abbr === 'USA' ||
      name.includes('united states') ||
      abbr === 'CA' ||
      abbr === 'CAN' ||
      name.includes('canada')
    );
  }

  /** Load GeoJSON overlays for visited states/provinces (any country that has a GeoJSON mapping) */
  private loadStateOverlays(country: ExploreCountry, states: ExploreState[]): void {
    const abbr = (country.abbreviation || '').toUpperCase();
    const name = country.name.toLowerCase();
    const geoKey = abbr === 'CA' || abbr === 'CAN' || name.includes('canada') ? 'CA' : 'US';

    this.countryMapOverlays = [];
    const stateNames = states.filter((state) => !!state.last_visited).map((state) => state.name);
    if (stateNames.length === 0) return;

    this.exploreService
      .getStateOutlines(geoKey, stateNames)
      .pipe(
        takeUntil(this.destroy$),
        catchError((err) => {
          console.error('Failed to load state outlines for', country.name, err);
          return EMPTY;
        }),
        tap((geoJson) => {
          if (geoJson.features.length > 0) {
            const countryAbbr = country.abbreviation || country.name;
            this.countryMapOverlays = geoJson.features.map((feature, i) => {
              const palette = this.stateColors[i % this.stateColors.length];
              const featureName = feature.properties?.['name'] || '';
              const state = states.find((s) => s.name.toLowerCase() === featureName.toLowerCase());
              const stateAbbr = state ? state.abbr || state.name : featureName;
              return {
                type: 'state' as const,
                geoJson: {
                  type: 'FeatureCollection' as const,
                  features: [feature],
                },
                style: {
                  fillColor: palette.fill,
                  weight: 2,
                  opacity: 0.8,
                  color: palette.border,
                  fillOpacity: 0.35,
                },
                interactive: true,
                link: `${this.baseUrl()}/${countryAbbr}/${stateAbbr}`,
              };
            });

            // If a state was already selected before the GeoJSON arrived (URL navigation),
            // filter down to just that state now that overlays are populated.
            const alreadySelected = this.selectedState();
            if (alreadySelected) {
              this.filterOverlaysToState(alreadySelected);
            }

            this.cdr.detectChanges();
          }
        })
      )
      .subscribe();
  }

  private filterOverlaysToState(state: ExploreState): void {
    const stateOverlay = this.countryMapOverlays.find((o) => {
      const gj = o.geoJson as GeoJSON.FeatureCollection;
      return gj.features?.some(
        (f) => f.properties?.['name']?.toLowerCase() === state.name.toLowerCase()
      );
    });
    this.countryMapOverlays = stateOverlay ? [stateOverlay] : [];
  }

  private loadStatesForUrl$(
    country: ExploreCountry,
    stateAbbr: string,
    entityName?: string,
    showAttractions = false
  ): Observable<void> {
    this.countryMapOverlays = [];

    return this.exploreService.getStates(this.username(), country.id).pipe(
      tap((states) => {
        this.states.set(states);
        this.loadStateOverlays(country, states);
      }),
      switchMap((states) => {
        // Try to match the URL segment as a state abbreviation or name
        const state = states.find(
          (s) => (s.abbr || s.name).toLowerCase() === stateAbbr.toLowerCase()
        );
        if (state) {
          this.selectedState.set(state);
          // Filter overlays to only show the selected state
          this.filterOverlaysToState(state);
          if (showAttractions) {
            return this.loadAttractionsForUrl$(country, entityName);
          }
          return this.exploreService.getCities(this.username(), state.country_id, state.id).pipe(
            switchMap((cities) => {
              this.cities.set(cities);
              if (entityName) {
                const city = cities.find((c) => this.matchesSlug(c.name, entityName));
                if (city) {
                  return this.loadCityDetail$(city);
                }
              }
              this.level.set('cities');
              return EMPTY;
            })
          );
        }
        // No matching state — treat the segment as a city name instead
        if (!showAttractions && !entityName) {
          return this.loadCitiesAndFindCity$(country.id, stateAbbr);
        }
        this.level.set('states');
        return EMPTY;
      })
    );
  }

  private loadCitiesAndFindCity$(countryId: number, cityName: string): Observable<void> {
    return this.exploreService.getCities(this.username(), countryId).pipe(
      switchMap((cities) => {
        this.cities.set(cities);
        const city = cities.find((c) => this.matchesSlug(c.name, cityName));
        if (city) {
          return this.loadCityDetail$(city);
        }
        this.level.set('cities');
        return EMPTY;
      })
    );
  }

  private loadCityDetail$(city: ExploreCity): Observable<void> {
    this.level.set('city');
    return this.detailService.loadCityDetail$(city, this.username(), this.photosPageFromUrl());
  }

  /** Opening a place from a list clears the page, so only a direct link or reload has one. */
  private photosPageFromUrl(): number {
    return pageFromUrl(this.router.parseUrl(this.location.path()).queryParamMap.get('page'));
  }

  private loadAttractionsForUrl$(
    country: ExploreCountry,
    attractionName?: string
  ): Observable<void> {
    return this.exploreService
      .getAttractions(this.username(), country.id, this.selectedState()?.id)
      .pipe(
        switchMap((attractions) => {
          this.attractions.set(attractions);
          if (attractionName) {
            const attraction = attractions.find((a) => this.matchesSlug(a.name, attractionName));
            if (attraction) {
              return this.loadAttractionDetail$(attraction);
            }
          }
          this.level.set('attractions');
          return EMPTY;
        })
      );
  }

  private loadAttractionDetail$(attraction: ExploreAttraction): Observable<void> {
    this.level.set('attraction');
    return this.detailService.loadAttractionDetail$(
      attraction,
      this.username(),
      this.photosPageFromUrl()
    );
  }

  // --- Navigation (updates URL without re-routing) ---

  private updateUrl(path: string): void {
    this.location.replaceState(path);
  }

  /** Convert a name to a URL-safe slug: "New York" → "new-york" */
  toSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '');
  }

  /** Match a slug against a name: "new-york" matches "New York" */
  private matchesSlug(name: string, slug: string): boolean {
    return this.toSlug(name) === slug.toLowerCase();
  }

  onCountryClick(country: ExploreCountry): void {
    const abbr = country.abbreviation || country.name;
    this.updateUrl(`${this.baseUrl()}/${abbr}`);

    this.selectedCountry.set(country);
    this.selectedState.set(null);
    this.states.set([]); // clear stale states from any previous country
    this.loading.set(true);

    this.loadCountryDrillDown$(country)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  onOverlayClick(event: OverlayClickEvent): void {
    // Find the matching state by name and navigate to it
    if (event.name) {
      const eventName = event.name;
      const state = this.states().find((s) => s.name.toLowerCase() === eventName.toLowerCase());
      if (state) {
        this.onStateClick(state);
        return;
      }
    }
    // Fallback: navigate by URL
    this.router.navigateByUrl(event.link);
  }

  onStateClick(state: ExploreState): void {
    const country = this.selectedCountry();
    if (!country) return;
    const countryAbbr = country.abbreviation || country.name;
    const stateAbbr = state.abbr || state.name;
    this.updateUrl(`${this.baseUrl()}/${countryAbbr}/${stateAbbr}`);

    this.selectedState.set(state);
    this.loading.set(true);

    // Filter overlays to only show the selected state
    this.filterOverlaysToState(state);

    this.exploreService
      .getCities(this.username(), state.country_id, state.id)
      .pipe(
        tap((cities) => {
          this.cities.set(cities);
          this.level.set('cities');
        }),
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  onViewLocations(): void {
    const state = this.selectedState();
    if (state) {
      this.onStateClick(state);
      return;
    }

    const country = this.selectedCountry();
    if (!country) return;
    this.updateUrl(`${this.baseUrl()}/${country.abbreviation || country.name}`);
    if (this.states().length) {
      this.loadStateOverlays(country, this.states());
      this.level.set('states');
      return;
    }

    this.loading.set(true);
    this.loadCitiesForCountry$(country.id)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  onViewAttractions(): void {
    const country = this.selectedCountry();
    if (!country) return;
    this.attractionFilters.set([]);
    this.updateUrl(this.attractionListUrl());

    this.loading.set(true);
    this.loadAttractionsForUrl$(country)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  onCityClick(city: ExploreCity): void {
    const country = this.selectedCountry();
    if (!country) return;
    const countryAbbr = country.abbreviation || country.name;
    const state = this.selectedState();
    const stateAbbr = state ? state.abbr || state.name : null;
    const citySlug = this.toSlug(city.name);

    const segments = [this.baseUrl(), countryAbbr];
    if (stateAbbr) segments.push(stateAbbr);
    segments.push(citySlug);
    this.updateUrl(segments.join('/'));

    this.loading.set(true);
    this.loadCityDetail$(city)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  onAttractionClick(attraction: ExploreAttraction): void {
    const country = this.selectedCountry();
    if (!country) return;
    const attractionSlug = this.toSlug(attraction.name);
    this.updateUrl(`${this.attractionListUrl()}/${attractionSlug}`);

    this.loading.set(true);
    this.loadAttractionDetail$(attraction)
      .pipe(
        takeUntil(this.destroy$),
        finalize(() => this.loading.set(false))
      )
      .subscribe();
  }

  onBreadcrumbClick(crumb: BreadcrumbItem): void {
    this.updateUrl(crumb.url);

    const subPath = crumb.url.slice(this.baseUrl().length);
    const segments = subPath.split('/').filter(Boolean);

    if (segments.length === 0) {
      // Back to countries list
      this.selectedCountry.set(null);
      this.selectedState.set(null);
      this.detailService.reset();
      this.countryMapOverlays = [];
      this.level.set('countries');
    } else if (segments.length === 1) {
      // Back to country level (states or cities)
      this.selectedState.set(null);
      this.detailService.reset();
      const country = this.selectedCountry();
      if (country && this.states().length > 0) {
        // Country has states — restore all state overlays
        this.loadStateOverlays(country, this.states());
        this.level.set('states');
      } else {
        this.level.set('cities');
      }
    } else if (crumb.url === this.attractionListUrl()) {
      // Back to attractions list
      this.detailService.reset();
      this.level.set('attractions');
    } else if (segments.length === 2) {
      // Back to state's cities list
      this.detailService.reset();
      const state = this.selectedState();
      if (state && (this.level() === 'attractions' || this.level() === 'attraction')) {
        this.onStateClick(state);
      } else {
        this.level.set('cities');
      }
    }
  }

  goBack(): void {
    const lvl = this.level();
    const country = this.selectedCountry();
    const countryAbbr = country ? country.abbreviation || country.name : '';

    if (lvl === 'attraction') {
      this.detailService.reset();
      this.updateUrl(this.attractionListUrl());
      this.level.set('attractions');
    } else if (lvl === 'city') {
      this.detailService.reset();
      const state = this.selectedState();
      if (state) {
        const stateAbbr = state.abbr || state.name;
        this.updateUrl(`${this.baseUrl()}/${countryAbbr}/${stateAbbr}`);
      } else {
        this.updateUrl(`${this.baseUrl()}/${countryAbbr}`);
      }
      this.level.set('cities');
    } else if (lvl === 'attractions') {
      this.onViewLocations();
    } else if (lvl === 'cities') {
      if (this.states().length > 0) {
        this.updateUrl(`${this.baseUrl()}/${countryAbbr}`);
        this.selectedState.set(null);
        // Restore all state overlays
        const country = this.selectedCountry();
        if (country) {
          this.loadStateOverlays(country, this.states());
        }
        this.level.set('states');
      } else {
        this.updateUrl(this.baseUrl());
        this.selectedCountry.set(null);
        this.countryMapOverlays = [];
        this.level.set('countries');
      }
    } else if (lvl === 'states') {
      this.updateUrl(this.baseUrl());
      this.selectedCountry.set(null);
      this.selectedState.set(null);
      this.countryMapOverlays = [];
      this.level.set('countries');
    }
  }

  // --- Data Loading ---

  private loadCitiesForCountry$(countryId: number): Observable<void> {
    return this.exploreService.getCities(this.username(), countryId).pipe(
      tap((cities) => {
        this.cities.set(cities);
        this.level.set('cities');
      }),
      switchMap(() => EMPTY)
    );
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  }

  private getAttractionIcon(attraction: ExploreAttraction): EntityListItem['icon'] {
    switch (attractionMarkerColor(attraction)) {
      case 'gold':
        return 'unesco';
      case 'green':
        return 'mountain';
      case 'light-green':
        return 'tree';
      case 'red':
        return 'building';
      case 'purple':
        return 'stadium';
      default:
        return 'globe';
    }
  }

  // --- Entity list card click handlers ---
  onCountryCardClick(item: EntityListItem): void {
    const country = this.countries().find((c) => c.id === item.id);
    if (country) this.onCountryClick(country);
  }

  onStateCardClick(item: EntityListItem): void {
    const state = this.states().find((s) => s.id === item.id);
    if (state) this.onStateClick(state);
  }

  onCityCardClick(item: EntityListItem): void {
    const city = this.cities().find((c) => c.id === item.id);
    if (city) this.onCityClick(city);
  }

  onAttractionCardClick(item: EntityListItem): void {
    const attraction = this.attractions().find((a) => a.id === item.id);
    if (attraction) this.onAttractionClick(attraction);
  }

  // --- Lightbox for entity photos ---
  lightboxPhotos = signal<LightboxPhoto[]>([]);
  lightboxOpen = signal(false);
  lightboxIndex = signal(0);

  private openLightboxForEntity(
    fetchFn: (
      id: number,
      page: number,
      limit: number
    ) => Observable<{ photos: { url: string; caption?: string | null }[] }>,
    entityId: number
  ): void {
    fetchFn
      .call(this.photoService, entityId, 1, 100)
      .pipe(takeUntil(this.destroy$))
      .subscribe((res: { photos: { url: string; caption?: string | null }[] }) => {
        if (res.photos.length > 0) {
          this.lightboxPhotos.set(
            res.photos.map((p) => ({ url: p.url, caption: p.caption ?? undefined }))
          );
          this.lightboxIndex.set(0);
          this.lightboxOpen.set(true);
        }
      });
  }

  onCountryPhotoClick(item: EntityListItem): void {
    this.openLightboxForEntity(this.photoService.getCountryPhotos, item.id);
  }

  onStatePhotoClick(item: EntityListItem): void {
    this.openLightboxForEntity(this.photoService.getStatePhotos, item.id);
  }

  onCityPhotoClick(item: EntityListItem): void {
    this.openLightboxForEntity(this.photoService.getCityPhotos, item.id);
  }

  onAttractionPhotoClick(item: EntityListItem): void {
    this.openLightboxForEntity(this.photoService.getAttractionPhotos, item.id);
  }

  onViewAllStatePhotos(): void {
    const state = this.selectedState();
    if (!state) return;
    this.openLightboxForEntity(this.photoService.getStatePhotos, state.id);
  }

  onViewAllCountryPhotos(): void {
    const country = this.selectedCountry();
    if (!country) return;
    this.openLightboxForEntity(this.photoService.getCountryPhotos, country.id);
  }

  onLightboxClose(): void {
    this.lightboxOpen.set(false);
  }

  onLightboxIndexChange(index: number): void {
    this.lightboxIndex.set(index);
  }
}
