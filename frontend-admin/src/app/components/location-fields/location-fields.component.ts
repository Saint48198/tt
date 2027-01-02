import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MapCoordinates } from '@shared/components';
import { Country, State } from '../../interfaces';
import { GeocodeService } from '../../services/geocode.service';
import { CoordinatePickerLinkComponent } from '../coordinate-picker-link/coordinate-picker-link.component';

/**
 * Country, state and coordinate fields of a place. The form it is given needs the
 * controls country_id, lat, lng, and either state_id or, for several states, state_ids.
 */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-location-fields',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSnackBarModule,
    CoordinatePickerLinkComponent,
  ],
  templateUrl: './location-fields.component.html',
  styleUrl: './location-fields.component.scss',
})
export class LocationFieldsComponent implements OnInit {
  private readonly geocodeService = inject(GeocodeService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly changeDetector = inject(ChangeDetectorRef);

  readonly form = input.required<FormGroup>();
  /** Used to look up the coordinates */
  readonly name = input('');
  readonly countries = input.required<Country[]>();
  readonly states = input.required<State[]>();
  readonly disabled = input(false);

  readonly geocoding = signal(false);

  // Country combo box (search input + single-select via mat-autocomplete)
  readonly countryQuery = signal('');
  readonly countryOptions = computed<Country[]>(() => {
    const q = this.countryQuery().trim().toLowerCase();
    const all = this.countries();
    if (!q) return all;
    return all.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.abbreviation ?? '').toLowerCase().includes(q)
    );
  });

  constructor() {
    // The countries can arrive after the form has its country.
    effect(() => {
      this.countries();
      this.syncCountryQuery(this.form().get('country_id')?.value);
    });
  }

  ngOnInit(): void {
    // The form belongs to the parent, which can change it or mark it as touched.
    this.form()
      .events.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.changeDetector.markForCheck());

    this.form()
      .get('country_id')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((countryId: number | null) => {
        this.syncCountryQuery(countryId);
        // If the selected state no longer belongs to the new country, clear it.
        const stateIds = this.form().get('state_ids');
        if (stateIds && countryId != null) {
          const own = this.filteredStates().map((s) => s.id);
          stateIds.setValue(stateIds.value.filter((id: number) => own.includes(id)));
        }
        const stateId = this.form().get('state_id')?.value;
        if (stateId != null) {
          const state = this.states().find((s) => s.id === stateId);
          if (!state || (countryId != null && Number(state.country_id) !== Number(countryId))) {
            this.form().get('state_id')?.setValue(null);
          }
        }
      });
  }

  /** Set the visible input text from a country id (no-op if not loaded yet). */
  private syncCountryQuery(countryId: number | null): void {
    if (countryId == null) {
      // Keep what is being typed: that also clears the id.
      return;
    }
    const country = this.countries().find((c) => c.id === countryId);
    if (country) this.countryQuery.set(country.name);
  }

  onCountryQueryChange(text: string): void {
    this.countryQuery.set(text);
    // Text that is not the chosen country's name means no country is chosen.
    const control = this.form().get('country_id');
    const current = this.countries().find((c) => c.id === control?.value);
    if (control?.value != null && current?.name !== text) {
      control.setValue(null);
      control.markAsDirty();
    }
  }

  onCountrySelected(event: MatAutocompleteSelectedEvent): void {
    const country = event.option.value as Country;
    this.countryQuery.set(country.name);
    this.form().get('country_id')?.setValue(country.id);
    this.form().get('country_id')?.markAsDirty();
  }

  clearCountry(): void {
    this.countryQuery.set('');
    this.form().get('country_id')?.setValue(null);
    this.form().get('country_id')?.markAsDirty();
    this.form().get('country_id')?.markAsTouched();
  }

  displayCountry = (country: Country | string | null): string => {
    if (!country) return '';
    return typeof country === 'string' ? country : country.name;
  };

  filteredStates(): State[] {
    const countryId = this.form().get('country_id')?.value;
    if (!countryId) return this.states();
    return this.states().filter((s) => s.country_id === countryId);
  }

  /** Where the map picker starts */
  get center(): [number, number] | null {
    const { lat, lng } = this.form().value;
    if (lat == null || lng == null || lat === '' || lng === '') return null;
    return isNaN(+lat) || isNaN(+lng) ? null : [+lat, +lng];
  }

  updateCoordinates(coordinates: MapCoordinates): void {
    this.form().patchValue(coordinates);
    this.form().markAsDirty();
  }

  lookupCoordinates(): void {
    const name = this.name().trim();
    if (!name) return;

    const { country_id, state_id, state_ids } = this.form().value;
    const country = this.countries().find((c) => c.id === country_id);
    const wanted = state_ids?.length === 1 ? state_ids[0] : state_id;
    const state = this.states().find((s) => s.id === wanted);

    this.geocoding.set(true);

    const request = country
      ? { city: name, country: country.name, state: state?.name }
      : { place: name };

    this.geocodeService
      .forwardGeocode(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.updateCoordinates({ lat: result.lat, lng: result.lng });
          this.snackBar.open(`Coordinates found: ${result.lat}, ${result.lng}`, 'Close', {
            duration: 3000,
          });
          this.geocoding.set(false);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.error || 'Failed to look up coordinates', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.geocoding.set(false);
        },
      });
  }
}
