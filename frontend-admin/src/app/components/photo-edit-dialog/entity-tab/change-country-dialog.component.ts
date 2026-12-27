import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
  computed,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { CountriesService } from '../../../services/countries.service';
import { Country } from '../../../interfaces';

export interface ChangeCountryDialogResult {
  changed: boolean;
  countryId?: number;
  countryName?: string;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-change-country-dialog',
  imports: [
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatListModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './change-country-dialog.component.html',
  styleUrl: './change-country-dialog.component.scss',
})
export class ChangeCountryDialogComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<ChangeCountryDialogComponent>);
  private readonly countriesService = inject(CountriesService);
  private readonly destroyRef = inject(DestroyRef);

  searchQuery = '';
  loading = signal(false);
  private allCountries = signal<Country[]>([]);

  filteredCountries = computed(() => {
    const q = this.searchQuery.toLowerCase();
    const all = this.allCountries();
    return q ? all.filter((c) => c.name.toLowerCase().includes(q)) : all;
  });

  ngOnInit(): void {
    this.loading.set(true);
    this.countriesService
      .getAllCountries('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.allCountries.set(res.countries);
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }

  selectCountry(country: Country): void {
    this.dialogRef.close({
      changed: true,
      countryId: country.id,
      countryName: country.name,
    } as ChangeCountryDialogResult);
  }

  cancel(): void {
    this.dialogRef.close({ changed: false } as ChangeCountryDialogResult);
  }
}
