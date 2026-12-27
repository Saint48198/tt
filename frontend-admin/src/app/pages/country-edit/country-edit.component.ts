import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  HostListener,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDatepickerModule, MatDatepicker } from '@angular/material/datepicker';
import { MatNativeDateModule, MAT_DATE_FORMATS } from '@angular/material/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatSelectModule } from '@angular/material/select';
import { MatDialog, MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { escapeHtml, MapComponent, MapCoordinates, MapMarker } from '@shared/components';
import { HasUnsavedChanges } from '@shared/services';
import { CoordinatePickerLinkComponent } from '../../components/coordinate-picker-link/coordinate-picker-link.component';
import { WorldRegion, WorldSubRegion } from '@shared/types';
import { CountriesService } from '../../services/countries.service';
import { GeocodeService } from '../../services/geocode.service';
import { WorldRegionsService } from '../../services/world-regions.service';
import type { Country, CountryAlias } from '../../interfaces';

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
  selector: 'app-country-edit',
  imports: [
    ReactiveFormsModule,
    RouterModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatTooltipModule,
    MatChipsModule,
    MatSelectModule,
    MatDialogModule,
    MapComponent,
    CoordinatePickerLinkComponent,
  ],
  templateUrl: './country-edit.component.html',
  styleUrl: './country-edit.component.scss',
  providers: [{ provide: MAT_DATE_FORMATS, useValue: MONTH_YEAR_FORMATS }],
})
export class CountryEditComponent implements OnInit, HasUnsavedChanges {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly countriesService = inject(CountriesService);
  private readonly geocodeService = inject(GeocodeService);
  private readonly worldRegionsService = inject(WorldRegionsService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  form!: FormGroup;
  isEditMode = signal(false);
  loading = signal(false);
  saving = signal(false);
  geocoding = signal(false);
  countryId: number | null = null;
  mapMarkers = signal<MapMarker[]>([]);
  mapCenter = signal<[number, number]>([39.8283, -98.5795]);
  hasCoordinates = signal(false);
  private saved = false;

  // World region data
  worldRegions = signal<(WorldRegion & { sub_regions: WorldSubRegion[] })[]>([]);
  filteredSubRegions = signal<WorldSubRegion[]>([]);

  // Alias management
  aliases = signal<CountryAlias[]>([]);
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
    this.loadWorldRegions();

    const id = this.route.snapshot.paramMap.get('id');
    if (id && id !== 'new') {
      this.isEditMode.set(true);
      this.countryId = +id;
      this.loadCountry(this.countryId);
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

    // When region changes, update filtered sub-regions and clear sub-region selection
    this.form
      .get('world_region_id')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((regionId: number | null) => {
        this.updateFilteredSubRegions(regionId);
        // Clear sub-region when region changes (unless loading)
        if (!this.loading()) {
          this.form.get('world_sub_region_id')?.setValue(null);
        }
      });
  }

  private loadWorldRegions(): void {
    this.worldRegionsService
      .getRegions()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (regions) => this.worldRegions.set(regions),
      });
  }

  private updateFilteredSubRegions(regionId: number | null): void {
    if (!regionId) {
      this.filteredSubRegions.set([]);
      return;
    }
    const region = this.worldRegions().find((r) => r.id === regionId);
    this.filteredSubRegions.set(region?.sub_regions || []);
  }

  private initForm(): void {
    this.form = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(255)]],
      abbreviation: ['', [Validators.required, Validators.maxLength(10)]],
      lat: [null, [Validators.required]],
      lng: [null, [Validators.required]],
      slug: ['', [Validators.required, Validators.maxLength(255)]],
      world_region_id: [null as number | null],
      world_sub_region_id: [null as number | null],
      last_visited: [null as Date | null],
      geo_map_id: ['', [Validators.required, Validators.maxLength(255)]],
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
    if (!value || !(value instanceof Date) || isNaN(value.getTime())) return undefined;
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}-01`;
  }

  private loadCountry(id: number): void {
    this.loading.set(true);
    this.countriesService
      .getCountry(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (country: Country) => {
          this.form.patchValue({
            name: country.name,
            abbreviation: country.abbreviation || '',
            lat: country.lat ?? null,
            lng: country.lng ?? null,
            slug: country.slug || '',
            world_region_id: country.world_region_id ?? null,
            world_sub_region_id: country.world_sub_region_id ?? null,
            last_visited: this.parseDate(country.last_visited),
            geo_map_id: country.geo_map_id || '',
          });
          // Pre-populate sub-regions for the selected region
          this.updateFilteredSubRegions(country.world_region_id ?? null);
          if (country.aliases) {
            this.aliases.set(country.aliases);
          } else {
            this.loadAliases();
          }
          this.loading.set(false);
          this.updateMapFromForm();
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load country', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.loading.set(false);
          this.router.navigate(['/countries']);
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
            title: this.form.get('name')?.value || 'Country',
            popup: `<strong>${escapeHtml(this.form.get('name')?.value || 'Country')}</strong><br/>Lat: ${latNum}, Lng: ${lngNum}`,
          },
        ]);
        return;
      }
    }
    this.hasCoordinates.set(false);
    this.mapMarkers.set([]);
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
      abbreviation: formValue.abbreviation ?? '',
      lat: formValue.lat != null && formValue.lat !== '' ? +formValue.lat : undefined,
      lng: formValue.lng != null && formValue.lng !== '' ? +formValue.lng : undefined,
      slug: formValue.slug || undefined,
      world_region_id: formValue.world_region_id || null,
      world_sub_region_id: formValue.world_sub_region_id || null,
      last_visited: this.formatDate(formValue.last_visited),
      geo_map_id: formValue.geo_map_id || undefined,
    };

    const request$ =
      this.isEditMode() && this.countryId
        ? this.countriesService.updateCountry(this.countryId, payload)
        : this.countriesService.createCountry(payload);

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saved = true;
        this.snackBar.open(
          `Country ${this.isEditMode() ? 'updated' : 'created'} successfully`,
          'Close',
          { duration: 3000 }
        );
        this.router.navigate(['/countries']);
      },
      error: (err) => {
        this.snackBar.open(
          err?.error?.error || `Failed to ${this.isEditMode() ? 'update' : 'create'} country`,
          'Close',
          { duration: 5000, panelClass: 'error-snackbar' }
        );
        this.saving.set(false);
      },
    });
  }

  updateCoordinates(coordinates: MapCoordinates): void {
    this.form.patchValue(coordinates);
    this.form.markAsDirty();
  }

  lookupCoordinates(): void {
    const name = this.form.get('name')?.value?.trim();
    if (!name) {
      this.snackBar.open('Please enter a country name first', 'Close', { duration: 3000 });
      return;
    }

    this.geocoding.set(true);
    this.geocodeService
      .forwardGeocode({ country: name })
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

  // --- Alias Management ---

  private loadAliases(): void {
    if (!this.countryId) return;
    this.countriesService
      .getAliases(this.countryId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => this.aliases.set(res.aliases),
      });
  }

  addAlias(): void {
    const alias = this.newAlias().trim();
    if (!alias || !this.countryId) return;

    this.addingAlias.set(true);
    this.countriesService
      .addAlias(this.countryId, alias)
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

  confirmDeleteAlias(alias: CountryAlias): void {
    const { ConfirmDialogComponent } = this;
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      width: '400px',
      data: { aliasName: alias.alias },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed && this.countryId) {
          this.countriesService
            .removeAlias(this.countryId, alias.id)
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
    return ConfirmDeleteAliasDialogComponent;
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
  selector: 'app-confirm-delete-alias-dialog',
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
export class ConfirmDeleteAliasDialogComponent {
  readonly data: { aliasName: string } = inject(MAT_DIALOG_DATA);
}
