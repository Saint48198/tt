import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
  HostListener,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { EMPTY, Subject, catchError, map, of, startWith, switchMap, timer } from 'rxjs';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDatepickerModule, MatDatepicker } from '@angular/material/datepicker';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog, MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { escapeHtml, MapComponent, MapMarker } from '@shared/components';
import { AuthService, HasUnsavedChanges } from '@shared/services';
import {
  LocationDetails,
  LocationDetailsDialogComponent,
  LocationDetailsDialogData,
} from '../../components/location-details-dialog/location-details-dialog.component';
import { LocationDetailsComponent } from '../../components/location-details/location-details.component';
import { LocationFieldsComponent } from '../../components/location-fields/location-fields.component';
import { PhotoGalleryComponent } from '../../components/photo-gallery/photo-gallery.component';
import { provideMonthYearDates } from '../../utils/month-year-date';
import { CitiesService } from '../../services/cities.service';
import { CountriesService } from '../../services/countries.service';
import { StatesService } from '../../services/states.service';
import { GeocodeService } from '../../services/geocode.service';
import { InfoService, InfoResult } from '../../services/info.service';
import { City, CityAlias, CitySuggestion, Country, State } from '../../interfaces';

type SuggestionStatus = 'idle' | 'loading' | 'done' | 'failed';

/** Shortest text worth looking up. The API refuses anything shorter. */
const MIN_LOOKUP_LENGTH = 3;

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-city-edit',
  imports: [
    ReactiveFormsModule,
    RouterModule,
    MatFormFieldModule,
    MatInputModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatDatepickerModule,
    MatTooltipModule,
    MatChipsModule,
    MatDialogModule,
    MapComponent,
    LocationDetailsComponent,
    LocationFieldsComponent,
    PhotoGalleryComponent,
  ],
  templateUrl: './city-edit.component.html',
  styleUrl: './city-edit.component.scss',
  providers: [provideMonthYearDates()],
})
export class CityEditComponent implements OnInit, HasUnsavedChanges {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly citiesService = inject(CitiesService);
  private readonly countriesService = inject(CountriesService);
  private readonly statesService = inject(StatesService);
  private readonly geocodeService = inject(GeocodeService);
  private readonly infoService = inject(InfoService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  /** Others can only pick a city. The API enforces this as well. */
  readonly isAdmin = inject(AuthService).hasRole('admin');

  form!: FormGroup;
  isEditMode = signal(false);
  loading = signal(false);
  saving = signal(false);
  loadingWiki = signal(false);
  wikiInfo = signal<InfoResult | null>(null);
  cityId: number | null = null;
  countries = signal<Country[]>([]);
  states = signal<State[]>([]);
  mapMarkers = signal<MapMarker[]>([]);
  mapCenter = signal<[number, number]>([39.8283, -98.5795]);
  hasCoordinates = signal(false);
  private saved = false;

  // City details, shown read-only when adding a city
  details = signal<LocationDetails>({ country_id: null, state_id: null, lat: null, lng: null });
  countryName = computed(
    () => this.countries().find((c) => c.id === this.details().country_id)?.name
  );
  stateName = computed(() => this.states().find((s) => s.id === this.details().state_id)?.name);
  submitted = signal(false);
  detailsError = computed(() => {
    const { country_id, lat, lng } = this.details();
    const missing = country_id == null || lat == null || lng == null;
    if (!this.submitted() || !missing) return '';
    return this.isAdmin
      ? 'Enter a city name, then pick a suggestion or use Edit city details.'
      : 'Type a city name and pick a suggestion.';
  });

  // City type-ahead (only when adding a city)
  private readonly nameTyped = new Subject<string>();
  suggestions = signal<CitySuggestion[]>([]);
  suggestionStatus = signal<SuggestionStatus>('idle');
  /** What the chosen suggestion could not fill in, if anything */
  suggestionNote = signal('');

  // Wikipedia article of the chosen suggestion
  private readonly cityChosen = new Subject<CitySuggestion | null>();
  private chosenCity: CitySuggestion | null = null;
  /** The term that was filled in, to tell it from one the admin typed */
  private filledWikiTerm = '';
  wikiNote = signal('');

  // Alias management
  aliases = signal<CityAlias[]>([]);
  newAlias = signal('');
  addingAlias = signal(false);

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
    }
  }

  hasUnsavedChanges(): boolean {
    if (this.saved) return false;
    return this.form?.dirty ?? false;
  }

  ngOnInit(): void {
    this.initForm();
    this.loadCountries();
    this.loadStates();

    const id = this.route.snapshot.paramMap.get('id');
    if (id && id !== 'new') {
      this.isEditMode.set(true);
      this.cityId = +id;
      this.loadCity(this.cityId);
    } else {
      this.watchTypedName();
      this.watchChosenCity();
    }

    // React to lat/lng form changes to update the map
    this.form
      .get('lat')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.updateMapFromForm());
    this.form
      .get('lng')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.updateMapFromForm());
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ country_id, state_id, lat, lng }) =>
        this.details.set({ country_id, state_id, lat, lng })
      );
  }

  // --- City type-ahead ---

  private watchTypedName(): void {
    this.nameTyped
      .pipe(
        map((text) => text.trim()),
        switchMap((text) => {
          const idle = { status: 'idle' as SuggestionStatus, suggestions: [] as CitySuggestion[] };
          if (text.length < MIN_LOOKUP_LENGTH) return of(idle);
          return timer(300).pipe(
            switchMap(() => this.geocodeService.suggestCities(text)),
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

  private watchChosenCity(): void {
    const control = this.form.get('wiki_term');
    this.cityChosen
      .pipe(
        switchMap((city) => {
          if (!city) {
            this.wikiNote.set('');
            this.wikiInfo.set(null);
            return EMPTY;
          }
          // Leave a term the admin typed.
          if (control?.value && control.value !== this.filledWikiTerm) return EMPTY;
          control?.setValue('');
          this.wikiInfo.set(null);
          this.wikiNote.set('Looking for the Wikipedia article…');
          return this.infoService.findCityArticle(city).pipe(catchError(() => of(null)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((title) => {
        const typedMeanwhile = !!control?.value;
        this.wikiNote.set(title || typedMeanwhile ? '' : 'No Wikipedia article was found.');
        if (!title || typedMeanwhile) return;
        this.filledWikiTerm = title;
        control?.setValue(title);
      });
  }

  onNameTyped(text: string): void {
    this.suggestionNote.set('');
    this.nameTyped.next(text);
    // Only admins can combine a typed name with these details.
    if (!this.isAdmin && this.chosenCity) {
      this.chosenCity = null;
      this.cityChosen.next(null);
      this.form.patchValue({
        country_id: null,
        state_id: null,
        lat: null,
        lng: null,
        wiki_term: '',
      });
    }
  }

  displaySuggestion = (value: CitySuggestion | string | null): string =>
    typeof value === 'string' ? value : (value?.name ?? '');

  suggestionPlace(suggestion: CitySuggestion): string {
    return [suggestion.county, suggestion.state, suggestion.country].filter(Boolean).join(', ');
  }

  onSuggestionSelected(event: MatAutocompleteSelectedEvent): void {
    const suggestion = event.option.value as CitySuggestion;
    this.chosenCity = suggestion;
    const { name, country_id, state_id, lat, lng } = suggestion;
    this.form.patchValue({ name, country_id, state_id, lat, lng });
    this.form.markAsDirty();
    // Also drops a lookup that is still on its way.
    this.nameTyped.next('');
    this.cityChosen.next(suggestion);

    if (country_id === null) {
      this.suggestionNote.set(`${suggestion.country} is not in the countries list.`);
    } else if (state_id === null && this.states().some((s) => s.country_id === country_id)) {
      this.suggestionNote.set(
        suggestion.state
          ? `${suggestion.state} is not in the states list, so State was left empty.`
          : 'No state was found for this city.'
      );
    }
  }

  /** Correct the country, state and coordinates in a dialog. */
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
            type: 'city',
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
        this.form.patchValue(details);
        this.form.markAsDirty();
        this.suggestionNote.set('');
      });
  }

  private initForm(): void {
    this.form = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(255)]],
      lat: [null, [Validators.required]],
      lng: [null, [Validators.required]],
      country_id: [null, [Validators.required]],
      state_id: [null],
      last_visited: [null as Date | null],
      wiki_term: ['', [Validators.maxLength(255)]],
    });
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

  private loadCountries(): void {
    this.countriesService
      .getAllCountries('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.countries.set(response.countries);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load countries', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
        },
      });
  }

  private loadStates(): void {
    this.statesService
      .getAllStates('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.states.set(response.states);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load states', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
        },
      });
  }

  private loadCity(id: number): void {
    this.loading.set(true);
    this.citiesService
      .getCity(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (city: City) => {
          this.form.patchValue({
            name: city.name,
            lat: city.lat,
            lng: city.lng,
            country_id: city.country_id,
            state_id: city.state_id ?? null,
            last_visited: this.parseDate(city.last_visited),
            wiki_term: city.wiki_term || '',
          });
          if (city.aliases) {
            this.aliases.set(city.aliases);
          } else {
            this.loadAliases();
          }
          this.loading.set(false);
          this.updateMapFromForm();
          if (city.wiki_term) {
            this.lookupWikiInfo();
          }
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load city', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.loading.set(false);
          this.router.navigate(['/cities']);
        },
      });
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
            title: this.form.get('name')?.value || 'City',
            popup: `<strong>${escapeHtml(this.form.get('name')?.value || 'City')}</strong><br/>Lat: ${latNum}, Lng: ${lngNum}`,
          },
        ]);
        return;
      }
    }
    this.hasCoordinates.set(false);
    this.mapMarkers.set([]);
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

    this.saving.set(true);
    const formValue = this.form.value;

    const payload = {
      name: formValue.name,
      lat: +formValue.lat,
      lng: +formValue.lng,
      country_id: formValue.country_id,
      state_id: formValue.state_id || undefined,
      last_visited: this.formatDate(formValue.last_visited) ?? null,
      wiki_term: formValue.wiki_term || undefined,
    };

    const request$ =
      this.isEditMode() && this.cityId
        ? this.citiesService.updateCity(this.cityId, payload)
        : this.isAdmin || !this.chosenCity
          ? this.citiesService.createCity(payload)
          : this.citiesService.addSuggestedCity({
              place_id: this.chosenCity.id,
              last_visited: payload.last_visited,
            });

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saved = true;
        this.snackBar.open(
          `City ${this.isEditMode() ? 'updated' : 'created'} successfully`,
          'Close',
          { duration: 3000 }
        );
        this.router.navigate(['/cities']);
      },
      error: (err) => {
        this.snackBar.open(
          err?.error?.error ||
            err?.error?.message ||
            `Failed to ${this.isEditMode() ? 'update' : 'create'} city`,
          'Close',
          { duration: 5000, panelClass: 'error-snackbar' }
        );
        this.saving.set(false);
      },
    });
  }

  // --- Alias Management ---

  private loadAliases(): void {
    if (!this.cityId) return;
    this.citiesService
      .getAliases(this.cityId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => this.aliases.set(res.aliases),
      });
  }

  addAlias(): void {
    const alias = this.newAlias().trim();
    if (!alias || !this.cityId) return;

    this.addingAlias.set(true);
    this.citiesService
      .addAlias(this.cityId, alias)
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

  confirmDeleteAlias(alias: CityAlias): void {
    const { ConfirmDialogComponent } = this;
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      width: '400px',
      data: { aliasName: alias.alias },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed && this.cityId) {
          this.citiesService
            .removeAlias(this.cityId, alias.id)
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

  // Lazy-loaded reference to avoid circular import
  private get ConfirmDialogComponent() {
    return ConfirmDeleteCityAliasDialogComponent;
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
  selector: 'app-confirm-delete-city-alias-dialog',
  imports: [MatDialogModule, MatButtonModule],
  templateUrl: './confirm-delete-city-alias-dialog.component.html',
})
export class ConfirmDeleteCityAliasDialogComponent {
  readonly data: { aliasName: string } = inject(MAT_DIALOG_DATA);
}
