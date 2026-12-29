import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  computed,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatChipsModule } from '@angular/material/chips';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDatepickerModule, MatDatepicker } from '@angular/material/datepicker';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { EMPTY, forkJoin, merge, Observable, of, Subject, timer } from 'rxjs';
import { switchMap, tap, catchError, map, startWith } from 'rxjs/operators';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { escapeHtml, MapComponent, MapCoordinates, MapMarker } from '@shared/components';
import { AuthService } from '@shared/services';
import { CoordinatePickerLinkComponent } from '../../components/coordinate-picker-link/coordinate-picker-link.component';
import { LocationDetailsComponent } from '../../components/location-details/location-details.component';
import {
  LocationDetails,
  LocationDetailsDialogComponent,
  LocationDetailsDialogData,
} from '../../components/location-details-dialog/location-details-dialog.component';
import { PhotoGalleryComponent } from '../../components/photo-gallery/photo-gallery.component';
import { provideMonthYearDates } from '../../utils/month-year-date';
import { AttractionsService } from '../../services/attractions.service';
import { CountriesService } from '../../services/countries.service';
import { StatesService } from '../../services/states.service';
import { GeocodeService } from '../../services/geocode.service';
import { InfoService, InfoResult } from '../../services/info.service';
import { AttractionFactsResponse } from '@shared/types';
import { WikidataService } from '../../services/wikidata.service';
import {
  Country,
  State,
  AttractionType,
  AttractionAlias,
  AttractionSuggestion,
  PlaceResponse,
} from '../../interfaces';

type SuggestionStatus = 'idle' | 'loading' | 'done' | 'failed';

/** Shortest text worth looking up. The API refuses anything shorter. */
const MIN_LOOKUP_LENGTH = 3;

interface StateRequest {
  countryId: number | null;
  selectedIds: number[];
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-attraction-edit',
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    MatAutocompleteModule,
    RouterModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatChipsModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatDatepickerModule,
    MatTooltipModule,
    MatDialogModule,
    MapComponent,
    CoordinatePickerLinkComponent,
    LocationDetailsComponent,
    PhotoGalleryComponent,
  ],
  templateUrl: './attraction-edit.component.html',
  styleUrl: './attraction-edit.component.scss',
  providers: [provideMonthYearDates()],
})
export class AttractionEditComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly attractionsService = inject(AttractionsService);
  private readonly countriesService = inject(CountriesService);
  private readonly statesService = inject(StatesService);
  private readonly geocodeService = inject(GeocodeService);
  private readonly infoService = inject(InfoService);
  private readonly wikidataService = inject(WikidataService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  /** Others can only pick an attraction. The API enforces this as well. */
  readonly isAdmin = inject(AuthService).hasRole('admin');

  form!: FormGroup;
  isEditMode = signal(false);
  loading = signal(false);
  saving = signal(false);
  geocoding = signal(false);
  loadingWiki = signal(false);
  wikiInfo = signal<InfoResult | null>(null);
  attractionId: number | null = null;
  countries = signal<Country[]>([]);
  states = signal<State[]>([]);
  loadingStates = signal(false);
  statesError = signal(false);
  // Saving replaces every state assignment, so it has to wait until they are known.
  statesPending = computed(() => this.loadingStates() || this.statesError());
  private readonly stateRequests = new Subject<StateRequest>();
  private lastStateRequest: StateRequest | null = null;
  selectedCountryName = signal<string>('');
  // Show the state field whenever the selected country has any states in the DB.
  showStates = computed(() => this.states().length > 0 || this.loadingStates());
  mapMarkers = signal<MapMarker[]>([]);
  mapCenter = signal<[number, number]>([39.8283, -98.5795]);
  hasCoordinates = signal(false);
  attractionTypes = signal<AttractionType[]>([]);

  // Attraction details, shown read-only when adding an attraction
  details = signal<LocationDetails>({ country_id: null, state_ids: [], lat: null, lng: null });
  countryName = computed(
    () => this.countries().find((c) => c.id === this.details().country_id)?.name
  );
  stateNames = computed(() =>
    this.states()
      .filter((s) => this.details().state_ids?.includes(s.id))
      .map((s) => s.name)
      .join(', ')
  );
  submitted = signal(false);
  detailsError = computed(() => {
    const { country_id, lat, lng } = this.details();
    const missing = country_id == null || lat == null || lng == null;
    if (!this.submitted() || !missing) return '';
    return this.isAdmin
      ? 'Enter an attraction name, then pick a suggestion or use Edit attraction details.'
      : 'Type an attraction name and pick a suggestion.';
  });

  // Attraction type-ahead (only when adding an attraction)
  private readonly nameTyped = new Subject<string>();
  suggestions = signal<AttractionSuggestion[]>([]);
  suggestionStatus = signal<SuggestionStatus>('idle');
  /** What the chosen suggestion could not fill in, if anything */
  suggestionNote = signal('');
  private readonly placeRequests = new Subject<AttractionSuggestion | null>();
  private readonly factRequests = new Subject<AttractionSuggestion | null>();
  private chosenAttraction: AttractionSuggestion | null = null;
  /** What was filled in, to tell it from what the admin entered */
  private filled = { wiki_term: '', description: '', type_ids: [] as number[] };
  wikiNote = signal('');

  // Alias management
  aliases = signal<AttractionAlias[]>([]);
  newAlias = signal('');
  addingAlias = signal(false);

  ngOnInit(): void {
    this.initForm();

    const id = this.route.snapshot.paramMap.get('id');
    if (id && id !== 'new') {
      this.isEditMode.set(true);
      this.attractionId = +id;
    }

    if (this.isEditMode()) {
      this.listenForStateRequests();
      this.listenForCountryChanges();
    } else {
      this.loadAllStates();
      this.watchTypedName();
      this.watchChosenAttraction();
      this.form.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(({ country_id, state_ids, lat, lng }) =>
          this.details.set({ country_id, state_ids, lat, lng })
        );
    }
    this.loadInitialData();

    this.form
      .get('lat')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.updateMapFromForm());
    this.form
      .get('lng')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.updateMapFromForm());
  }

  // --- Attraction type-ahead ---

  private watchTypedName(): void {
    const idle = {
      status: 'idle' as SuggestionStatus,
      suggestions: [] as AttractionSuggestion[],
    };
    this.nameTyped
      .pipe(
        map((text) => text.trim()),
        switchMap((text) => {
          if (text.length < MIN_LOOKUP_LENGTH) return of(idle);
          return timer(300).pipe(
            switchMap(() => this.geocodeService.suggestAttractions(text)),
            switchMap((suggestions) => this.describe(suggestions)),
            map((suggestions) => ({ status: 'done' as SuggestionStatus, suggestions })),
            catchError(() => of({ ...idle, status: 'failed' as SuggestionStatus })),
            startWith({ ...idle, status: 'loading' as SuggestionStatus })
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ status, suggestions }) => {
        this.suggestionStatus.set(status);
        this.suggestions.set(suggestions);
      });
  }

  /** The suggestions at once, and again with their descriptions when those arrive. */
  private describe(suggestions: AttractionSuggestion[]): Observable<AttractionSuggestion[]> {
    const ids = suggestions.flatMap(({ wikidata }) => wikidata ?? []);
    return this.wikidataService.getDescriptions(ids).pipe(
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

  /** Fill in the country, state, description, types and Wikipedia term of the chosen attraction. */
  private watchChosenAttraction(): void {
    const place$ = this.placeRequests.pipe(
      switchMap((chosen) => {
        if (!chosen) return EMPTY;
        this.suggestionNote.set('Looking up the country and state…');
        return this.geocodeService.findPlace(chosen.lat, chosen.lng).pipe(
          tap((place) => this.fillPlace(place)),
          catchError(() => {
            this.suggestionNote.set(
              this.isAdmin
                ? 'The country was not found. Use Edit attraction details to choose it.'
                : 'The country was not found, so this attraction cannot be added right now.'
            );
            return EMPTY;
          })
        );
      })
    );

    const facts$ = this.factRequests.pipe(
      switchMap((chosen) => {
        this.wikiNote.set('');
        this.clearFilled();
        if (!chosen) return EMPTY;
        if (!this.form.get('wiki_term')?.value) {
          this.wikiInfo.set(null);
          this.wikiNote.set('Looking for the Wikipedia article…');
        }
        return this.infoService.getAttractionFacts(chosen).pipe(
          catchError(() => of({ title: null, types: [], description: chosen.description })),
          tap((facts) => this.fillFacts(facts))
        );
      })
    );

    merge(place$, facts$).pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  /** Empty the fields that were filled in, but leave what the admin entered. */
  private clearFilled(): void {
    const { wiki_term, description, type_ids } = this.filled;
    const isFilled = (name: string, value: unknown) => this.form.get(name)?.value === value;
    if (isFilled('wiki_term', wiki_term)) this.form.patchValue({ wiki_term: '' });
    if (isFilled('description', description)) this.form.patchValue({ description: '' });
    if (isFilled('type_ids', type_ids)) this.form.patchValue({ type_ids: [] });
  }

  private fillFacts({ title, types, description }: AttractionFactsResponse): void {
    const isEmpty = (name: string) => !this.form.get(name)?.value?.length;
    this.wikiNote.set(title || !isEmpty('wiki_term') ? '' : 'No Wikipedia article was found.');
    this.filled = {
      wiki_term: title ?? '',
      description: description ?? '',
      type_ids: this.attractionTypes()
        .filter(({ slug }) => types.includes(slug))
        .map(({ id }) => id),
    };
    const { wiki_term, type_ids } = this.filled;
    if (isEmpty('wiki_term')) this.form.patchValue({ wiki_term });
    if (isEmpty('description')) this.form.patchValue({ description: this.filled.description });
    if (isEmpty('type_ids')) this.form.patchValue({ type_ids });
  }

  private fillPlace({ country, state, country_id, state_id }: PlaceResponse): void {
    this.form.patchValue({ country_id, state_ids: state_id === null ? [] : [state_id] });
    if (country_id === null) {
      this.suggestionNote.set(`${country} is not in the countries list.`);
    } else if (state_id === null && this.states().some((s) => s.country_id === country_id)) {
      this.suggestionNote.set(
        state
          ? `${state} is not in the states list, so States was left empty.`
          : 'No state was found for this attraction.'
      );
    } else {
      this.suggestionNote.set('');
    }
  }

  onNameTyped(text: string): void {
    this.nameTyped.next(text);
    // Only admins can combine a typed name with these details.
    if (!this.isAdmin && this.chosenAttraction) {
      this.chosenAttraction = null;
      this.placeRequests.next(null);
      this.factRequests.next(null);
      this.suggestionNote.set('');
      this.wikiInfo.set(null);
      this.form.patchValue({ country_id: null, state_ids: [], lat: null, lng: null });
    }
  }

  displaySuggestion = (value: AttractionSuggestion | string | null): string =>
    typeof value === 'string' ? value : (value?.name ?? '');

  onSuggestionSelected(event: MatAutocompleteSelectedEvent): void {
    const chosen = event.option.value as AttractionSuggestion;
    this.chosenAttraction = chosen;
    const { name, lat, lng } = chosen;
    this.form.patchValue({ name, lat, lng, country_id: null, state_ids: [] });
    this.form.markAsDirty();
    // Also drops a lookup that is still on its way.
    this.nameTyped.next('');
    this.placeRequests.next(chosen);
    this.factRequests.next(chosen);
  }

  /** Correct the country, states and coordinates in a dialog. */
  editDetails(): void {
    this.dialog
      .open<LocationDetailsDialogComponent, LocationDetailsDialogData, LocationDetails>(
        LocationDetailsDialogComponent,
        {
          width: '640px',
          maxWidth: 'calc(100vw - 32px)',
          // Focusing the country field would open its list over the other fields.
          autoFocus: 'first-heading',
          data: {
            type: 'attraction',
            name: this.form.get('name')?.value ?? '',
            details: this.details(),
            countries: this.countries(),
            states: this.states(),
          },
        }
      )
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((details) => {
        if (!details) return;
        // A country lookup that is still on its way must not replace these.
        this.placeRequests.next(null);
        this.form.patchValue(details);
        this.form.markAsDirty();
        this.suggestionNote.set('');
      });
  }

  private loadAllStates(): void {
    this.statesService
      .getAllStates('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => this.states.set(response.states),
        error: () =>
          this.snackBar.open('Failed to load states', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          }),
      });
  }

  private initForm(): void {
    this.form = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(255)]],
      country_id: [null, [Validators.required]],
      state_ids: [[] as number[]],
      lat: [null, [Validators.required]],
      lng: [null, [Validators.required]],
      type_ids: [{ value: [] as number[], disabled: !this.isAdmin }],
      last_visited: [null as Date | null],
      wiki_term: ['', [Validators.maxLength(255)]],
      description: ['', [Validators.maxLength(255)]],
    });
  }

  /**
   * Load countries (always) and attraction (in edit mode) in parallel via forkJoin.
   * Once both resolve, patch the form and request the country's states.
   */
  private loadInitialData(): void {
    this.loading.set(true);

    const countries$ = this.countriesService.getAllCountries('name');
    const types$ = this.attractionsService.getAttractionTypes();
    const attraction$ = this.attractionId
      ? this.attractionsService.getAttraction(this.attractionId)
      : of(null);

    forkJoin({ countries: countries$, types: types$, attraction: attraction$ })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        // After both load, populate countries and patch form
        tap(({ countries, types, attraction }) => {
          this.countries.set(countries.countries);
          this.attractionTypes.set(types.types);

          if (attraction) {
            // Not a user change, so skip the country listener: it clears the states.
            this.form.patchValue(
              {
                name: attraction.name,
                country_id: attraction.country_id,
                lat: attraction.lat,
                lng: attraction.lng,
                type_ids: attraction.types?.map((t) => t.id) ?? [],
                last_visited: this.parseDate(attraction.last_visited),
                wiki_term: attraction.wiki_term || '',
                description: attraction.description || '',
              },
              { emitEvent: false }
            );
            // Prefer `states[]`; fall back to legacy `state_id` for old data.
            const stateIds = attraction.states?.length
              ? attraction.states.map((s) => s.id)
              : attraction.state_id
                ? [attraction.state_id]
                : [];
            this.loadStates(attraction.country_id ?? null, stateIds);
            this.updateMapFromForm();
            if (attraction.aliases) {
              this.aliases.set(attraction.aliases);
            } else {
              this.loadAliases();
            }
          }
        })
      )
      .subscribe({
        next: () => {
          this.loading.set(false);
          // Trigger wiki lookup after everything is settled
          if (this.form.get('wiki_term')?.value) {
            this.lookupWikiInfo();
          }
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load data', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.loading.set(false);
          if (this.isEditMode()) {
            this.router.navigate(['/attractions']);
          }
        },
      });
  }

  /** When the user changes country, clear the state selection and load that country's states. */
  private listenForCountryChanges(): void {
    this.form
      .get('country_id')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((countryId) => this.loadStates(countryId, []));
  }

  /** Load states for one country at a time. A newer request cancels the one in flight. */
  private listenForStateRequests(): void {
    this.stateRequests
      .pipe(
        switchMap(({ countryId, selectedIds }) => {
          this.states.set([]);
          this.statesError.set(false);
          this.form.get('state_ids')?.setValue([], { emitEvent: false });
          this.loadingStates.set(!!countryId);
          if (!countryId) return EMPTY;

          return this.statesService.getAllStates('name').pipe(
            tap((res) => {
              this.states.set(res.states.filter((s) => Number(s.country_id) === Number(countryId)));
              // Set the selection after the options exist so the multi-select can match them.
              this.form.get('state_ids')?.setValue(selectedIds, { emitEvent: false });
              this.loadingStates.set(false);
            }),
            catchError(() => {
              this.loadingStates.set(false);
              this.statesError.set(true);
              return EMPTY;
            })
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe();
  }

  private loadStates(countryId: number | null, selectedIds: number[]): void {
    this.selectedCountryName.set(this.countries().find((c) => c.id === countryId)?.name || '');
    this.lastStateRequest = { countryId, selectedIds };
    this.stateRequests.next(this.lastStateRequest);
  }

  /** Repeat the failed request, keeping the state assignments it was meant to select. */
  retryLoadStates(): void {
    if (this.lastStateRequest) this.stateRequests.next(this.lastStateRequest);
  }

  private parseDate(value: string | undefined): Date | null {
    if (!value) return null;
    const parts = value.split('-');
    if (parts.length >= 2) {
      return new Date(+parts[0], +parts[1] - 1, 1);
    }
    return null;
  }

  private formatDate(value: Date | null): string | undefined {
    if (!value || isNaN(value.getTime())) return undefined;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}-01`;
  }

  private updateMapFromForm(): void {
    const lat = this.form.get('lat')?.value;
    const lng = this.form.get('lng')?.value;

    if (lat != null && lng != null && lat !== '' && lng !== '') {
      const latNum = +lat;
      const lngNum = +lng;
      if (!isNaN(latNum) && !isNaN(lngNum)) {
        this.hasCoordinates.set(true);
        this.mapCenter.set([latNum, lngNum]);
        this.mapMarkers.set([
          {
            lat: latNum,
            lng: lngNum,
            title: this.form.get('name')?.value || 'Attraction',
            popup: `<strong>${escapeHtml(this.form.get('name')?.value || 'Attraction')}</strong><br/>Lat: ${latNum}, Lng: ${lngNum}`,
          },
        ]);
        return;
      }
    }
    this.hasCoordinates.set(false);
    this.mapMarkers.set([]);
  }

  updateCoordinates(coordinates: MapCoordinates): void {
    this.form.patchValue(coordinates);
    this.form.markAsDirty();
  }

  lookupCoordinates(): void {
    const name = this.form.get('name')?.value?.trim();
    if (!name) {
      this.snackBar.open('Please enter an attraction name first', 'Close', { duration: 3000 });
      return;
    }

    const countryId = this.form.get('country_id')?.value;
    const country = this.countries().find((c) => c.id === countryId);

    this.geocoding.set(true);

    const request = country ? { place: `${name}, ${country.name}` } : { place: name };

    this.geocodeService
      .forwardGeocode(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.form.patchValue({ lat: result.lat, lng: result.lng });
          this.snackBar.open(`Coordinates found: ${result.lat}, ${result.lng}`, 'Close', {
            duration: 3000,
          });
          this.geocoding.set(false);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to look up coordinates', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.geocoding.set(false);
        },
      });
  }

  onMonthSelected(date: Date, datepicker: MatDatepicker<Date>): void {
    this.form.get('last_visited')?.setValue(new Date(date.getFullYear(), date.getMonth(), 1));
    datepicker.close();
  }

  lookupWikiInfo(): void {
    const wikiTerm = this.form.get('wiki_term')?.value?.trim();
    if (!wikiTerm) {
      this.snackBar.open('Please enter a wiki term first', 'Close', { duration: 3000 });
      return;
    }

    this.loadingWiki.set(true);
    this.wikiInfo.set(null);
    this.infoService
      .getInfo(wikiTerm)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.wikiInfo.set(result);
          this.loadingWiki.set(false);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.error || 'Failed to look up wiki info', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.loadingWiki.set(false);
        },
      });
  }

  onSubmit(): void {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    if (this.statesPending()) return;

    this.saving.set(true);
    const formValue = this.form.value;

    const payload = {
      name: formValue.name,
      country_id: formValue.country_id,
      state_ids: Array.isArray(formValue.state_ids) ? formValue.state_ids : [],
      lat: +formValue.lat,
      lng: +formValue.lng,
      type_ids: formValue.type_ids || [],
      last_visited: this.formatDate(formValue.last_visited) ?? null,
      wiki_term: formValue.wiki_term || undefined,
      description: formValue.description?.trim() || '',
    };

    const request$ =
      this.isEditMode() && this.attractionId
        ? this.attractionsService.updateAttraction(this.attractionId, payload)
        : this.isAdmin || !this.chosenAttraction
          ? this.attractionsService.createAttraction(payload)
          : this.attractionsService.addSuggestedAttraction({
              place_id: this.chosenAttraction.id,
              last_visited: payload.last_visited,
            });

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.snackBar.open(
          `Attraction ${this.isEditMode() ? 'updated' : 'created'} successfully`,
          'Close',
          { duration: 3000 }
        );
        this.router.navigate(['/attractions']);
      },
      error: (err) => {
        this.snackBar.open(
          err?.error?.error ||
            err?.error?.message ||
            `Failed to ${this.isEditMode() ? 'update' : 'create'} attraction`,
          'Close',
          { duration: 5000, panelClass: 'error-snackbar' }
        );
        this.saving.set(false);
      },
    });
  }

  // --- Alias Management ---

  private loadAliases(): void {
    if (!this.attractionId) return;
    this.attractionsService
      .getAliases(this.attractionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (res) => this.aliases.set(res.aliases) });
  }

  addAlias(): void {
    const alias = this.newAlias().trim();
    if (!alias || !this.attractionId) return;

    this.addingAlias.set(true);
    this.attractionsService
      .addAlias(this.attractionId, alias)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.newAlias.set('');
          this.addingAlias.set(false);
          this.loadAliases();
          this.snackBar.open(`Alias "${alias}" added`, 'Close', { duration: 3000 });
        },
        error: (err) => {
          this.addingAlias.set(false);
          const msg = err?.error?.error || 'Failed to add alias';
          this.snackBar.open(msg, 'Close', { duration: 5000, panelClass: 'error-snackbar' });
        },
      });
  }

  confirmDeleteAlias(alias: AttractionAlias): void {
    const dialogRef = this.dialog.open(ConfirmDeleteAttractionAliasDialogComponent, {
      width: '400px',
      data: { aliasName: alias.alias },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed && this.attractionId) {
          this.attractionsService
            .removeAlias(this.attractionId, alias.id)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: () => {
                this.aliases.update((list) => list.filter((a) => a.id !== alias.id));
                this.snackBar.open(`Alias "${alias.alias}" removed`, 'Close', { duration: 3000 });
              },
              error: () => {
                this.snackBar.open('Failed to remove alias', 'Close', {
                  duration: 5000,
                  panelClass: 'error-snackbar',
                });
              },
            });
        }
      });
  }

  onAliasInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.addAlias();
    }
  }
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-confirm-delete-attraction-alias-dialog',
  imports: [MatDialogModule, MatButtonModule],
  templateUrl: './confirm-delete-attraction-alias-dialog.component.html',
})
export class ConfirmDeleteAttractionAliasDialogComponent {
  readonly data: { aliasName: string } = inject(MAT_DIALOG_DATA);
}
