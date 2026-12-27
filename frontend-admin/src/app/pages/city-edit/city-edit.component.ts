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
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDatepickerModule, MatDatepicker } from '@angular/material/datepicker';
import { MatNativeDateModule, MAT_DATE_FORMATS } from '@angular/material/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog, MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { escapeHtml, MapComponent, MapCoordinates, MapMarker } from '@shared/components';
import { HasUnsavedChanges } from '@shared/services';
import { CoordinatePickerLinkComponent } from '../../components/coordinate-picker-link/coordinate-picker-link.component';
import { PhotoGalleryComponent } from '../../components/photo-gallery/photo-gallery.component';
import { CitiesService } from '../../services/cities.service';
import { CountriesService } from '../../services/countries.service';
import { StatesService } from '../../services/states.service';
import { GeocodeService } from '../../services/geocode.service';
import { InfoService, InfoResult } from '../../services/info.service';
import { City, CityAlias, Country, State } from '../../interfaces';

const MONTH_YEAR_FORMATS = {
  parse: { dateInput: 'MM/YYYY' },
  display: {
    dateInput: { year: 'numeric', month: '2-digit' } as Intl.DateTimeFormatOptions,
    monthYearLabel: { year: 'numeric', month: 'short' } as Intl.DateTimeFormatOptions,
    dateA11yLabel: { year: 'numeric', month: 'long' } as Intl.DateTimeFormatOptions,
    monthYearA11yLabel: { year: 'numeric', month: 'long' } as Intl.DateTimeFormatOptions,
  },
};

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-city-edit',
  imports: [
    ReactiveFormsModule,
    RouterModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatTooltipModule,
    MatChipsModule,
    MatDialogModule,
    MapComponent,
    CoordinatePickerLinkComponent,
    PhotoGalleryComponent,
  ],
  templateUrl: './city-edit.component.html',
  styleUrl: './city-edit.component.scss',
  providers: [{ provide: MAT_DATE_FORMATS, useValue: MONTH_YEAR_FORMATS }],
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

  form!: FormGroup;
  isEditMode = signal(false);
  loading = signal(false);
  saving = signal(false);
  geocoding = signal(false);
  loadingWiki = signal(false);
  wikiInfo = signal<InfoResult | null>(null);
  cityId: number | null = null;
  countries = signal<Country[]>([]);
  states = signal<State[]>([]);
  mapMarkers = signal<MapMarker[]>([]);
  mapCenter = signal<[number, number]>([39.8283, -98.5795]);
  hasCoordinates = signal(false);
  private saved = false;

  // Country combo box (search input + single-select via mat-autocomplete)
  countryQuery = signal('');
  countryOptions = computed<Country[]>(() => {
    const q = this.countryQuery().trim().toLowerCase();
    const all = this.countries();
    if (!q) return all;
    return all.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.abbreviation ?? '').toLowerCase().includes(q)
    );
  });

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

    // Keep the country combo box in sync with the country_id form control
    // (fires on both user selection and programmatic patch during load).
    this.form
      .get('country_id')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((countryId: number | null) => {
        this.syncCountryQueryFromId(countryId);
        // If the selected state no longer belongs to the new country, clear it.
        const stateId = this.form.get('state_id')?.value;
        if (stateId != null) {
          const state = this.states().find((s) => s.id === stateId);
          if (!state || (countryId != null && Number(state.country_id) !== Number(countryId))) {
            this.form.get('state_id')?.setValue(null, { emitEvent: false });
          }
        }
      });
  }

  /** Set the visible input text from a country id (no-op if not loaded yet). */
  private syncCountryQueryFromId(countryId: number | null): void {
    if (countryId == null) {
      this.countryQuery.set('');
      return;
    }
    const country = this.countries().find((c) => c.id === countryId);
    if (country) this.countryQuery.set(country.name);
  }

  // --- Country combo box handlers ---

  onCountryQueryChange(text: string): void {
    this.countryQuery.set(text);
    if (!text.trim()) {
      // Empty input means "no country picked" → invalidate required control.
      if (this.form.get('country_id')?.value != null) {
        this.form.get('country_id')?.setValue(null);
        this.form.get('country_id')?.markAsDirty();
      }
      return;
    }
    // If the text no longer matches the currently-selected country, clear id.
    const currentId = this.form.get('country_id')?.value as number | null;
    if (currentId != null) {
      const current = this.countries().find((c) => c.id === currentId);
      if (current && current.name !== text) {
        this.form.get('country_id')?.setValue(null);
      }
    }
  }

  onCountrySelected(event: MatAutocompleteSelectedEvent): void {
    const country = event.option.value as Country;
    this.countryQuery.set(country.name);
    this.form.get('country_id')?.setValue(country.id);
    this.form.get('country_id')?.markAsDirty();
  }

  clearCountry(): void {
    this.countryQuery.set('');
    this.form.get('country_id')?.setValue(null);
    this.form.get('country_id')?.markAsDirty();
    this.form.get('country_id')?.markAsTouched();
  }

  displayCountry = (country: Country | string | null): string => {
    if (!country) return '';
    return typeof country === 'string' ? country : country.name;
  };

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
          // If a country was already patched into the form before countries
          // finished loading, populate the visible search text now.
          const cid = this.form?.get('country_id')?.value as number | null;
          this.syncCountryQueryFromId(cid);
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

  get filteredStates(): State[] {
    const countryId = this.form.get('country_id')?.value;
    if (!countryId) return this.states();
    return this.states().filter((s) => s.country_id === countryId);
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

  updateCoordinates(coordinates: MapCoordinates): void {
    this.form.patchValue(coordinates);
    this.form.markAsDirty();
  }

  lookupCoordinates(): void {
    const name = this.form.get('name')?.value?.trim();
    if (!name) {
      this.snackBar.open('Please enter a city name first', 'Close', { duration: 3000 });
      return;
    }

    const countryId = this.form.get('country_id')?.value;
    const country = this.countries().find((c) => c.id === countryId);
    const stateId = this.form.get('state_id')?.value;
    const state = this.states().find((s) => s.id === stateId);

    this.geocoding.set(true);

    const request = country
      ? { city: name, country: country.name, state: state?.name }
      : { place: name };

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
      last_visited: this.formatDate(formValue.last_visited),
      wiki_term: formValue.wiki_term || undefined,
    };

    const request$ =
      this.isEditMode() && this.cityId
        ? this.citiesService.updateCity(this.cityId, payload)
        : this.citiesService.createCity(payload);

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
  template: `
    <h2 mat-dialog-title>Delete Alias</h2>
    <mat-dialog-content>
      Are you sure you want to delete the alias
      <strong>"{{ data.aliasName }}"</strong>?
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button [mat-dialog-close]="false">Cancel</button>
      <button mat-raised-button color="warn" [mat-dialog-close]="true">Delete</button>
    </mat-dialog-actions>
  `,
})
export class ConfirmDeleteCityAliasDialogComponent {
  readonly data: { aliasName: string } = inject(MAT_DIALOG_DATA);
}
