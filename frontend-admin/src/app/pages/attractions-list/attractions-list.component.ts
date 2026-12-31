import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  ViewChild,
  AfterViewInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription, filter, switchMap, tap } from 'rxjs';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterModule, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSortModule, MatSort, Sort } from '@angular/material/sort';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { AttractionsService } from '../../services/attractions.service';
import { AuthService } from '@shared/services';
import { CountriesService } from '../../services/countries.service';
import { Attraction, AttractionListParams, AttractionListResponse, Country } from '@shared/types';
import { VisitsService } from '../../services/visits.service';
import { ConfirmDialogComponent } from '../../components/confirm-dialog/confirm-dialog.component';
import { FilterComboBoxComponent } from '../../components/filter-combo-box/filter-combo-box.component';
import { ListPage } from '../../utils/list-page';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-attractions-list',
  imports: [
    DatePipe,
    DecimalPipe,
    RouterModule,
    FormsModule,
    MatTableModule,
    MatPaginatorModule,
    MatSortModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatTooltipModule,
    MatChipsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSlideToggleModule,
    MatButtonToggleModule,
    MatDialogModule,
    FilterComboBoxComponent,
  ],
  templateUrl: './attractions-list.component.html',
  styleUrl: './attractions-list.component.scss',
})
export class AttractionsListComponent implements OnInit, AfterViewInit {
  private readonly attractionsService = inject(AttractionsService);
  private readonly countriesService = inject(CountriesService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly visitsService = inject(VisitsService);
  /** Users share these entries, so others can only change their own visited dates. */
  readonly isAdmin = inject(AuthService).hasRole('admin');
  private searchTimeout: ReturnType<typeof setTimeout> | null = null;

  private static readonly SORT_STORAGE_KEY = 'attractions_sort';

  displayedColumns: string[] = [
    'name',
    'country_name',
    'tags',
    'lat',
    'lng',
    'last_visited',
    'updated_date',
    'actions',
  ];
  dataSource = new MatTableDataSource<Attraction>([]);

  readonly listPage = new ListPage();
  private request?: Subscription;
  total = signal(0);
  loading = signal(false);
  searchQuery = signal('');
  includeDisabled = signal(false);
  currentSortBy = signal('name');
  currentSortOrder = signal<'asc' | 'desc'>('asc');
  countries = signal<Country[]>([]);
  selectedCountryId = signal<number | null>(null);

  @ViewChild(MatSort) sort!: MatSort;

  ngOnInit(): void {
    this.listPage.changedInUrl$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.reload());
    this.restoreSort();
    this.restoreFromUrl(); // URL params override localStorage
    this.listPage.updateUrl();
    this.loading.set(true);

    // Load countries first, resolve ?country= from URL, then load attractions
    this.countriesService
      .getAllCountries('name')
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        tap((response) => {
          this.countries.set(response.countries);
          const countryParam = this.route.snapshot.queryParamMap.get('country');
          if (countryParam) {
            const normalized = countryParam.toLowerCase().replace(/-/g, ' ');
            const match = response.countries.find((c) => c.name.toLowerCase() === normalized);
            if (match) {
              this.selectedCountryId.set(match.id);
            }
          }
        }),
        switchMap(() => this.fetchAttractions())
      )
      .subscribe();
  }

  ngAfterViewInit(): void {
    const savedSortBy = this.currentSortBy();
    const savedSortOrder = this.currentSortOrder();
    if (this.sort && (savedSortBy !== 'name' || savedSortOrder !== 'asc')) {
      this.sort.active = savedSortBy;
      this.sort.direction = savedSortOrder;
    }
  }

  private restoreSort(): void {
    try {
      const stored = localStorage.getItem(AttractionsListComponent.SORT_STORAGE_KEY);
      if (stored) {
        const { sortBy, sortOrder } = JSON.parse(stored);
        if (sortBy) this.currentSortBy.set(sortBy);
        if (sortOrder === 'asc' || sortOrder === 'desc') this.currentSortOrder.set(sortOrder);
      }
    } catch {
      // ignore malformed data
    }
  }

  private saveSort(sortBy: string, sortOrder: 'asc' | 'desc'): void {
    this.currentSortBy.set(sortBy);
    this.currentSortOrder.set(sortOrder);
    localStorage.setItem(
      AttractionsListComponent.SORT_STORAGE_KEY,
      JSON.stringify({ sortBy, sortOrder })
    );
  }

  /**
   * Returns an observable that fetches attractions with current filter/sort/page state.
   * Handles loading flag and error display. Callers just subscribe.
   */
  private fetchAttractions(): Observable<AttractionListResponse> {
    this.loading.set(true);

    return this.attractionsService
      .getAttractions({
        page: this.listPage.number(),
        limit: this.listPage.size(),
        sortBy: this.currentSortBy() as AttractionListParams['sortBy'],
        sortOrder: this.currentSortOrder(),
        search: this.searchQuery() || undefined,
        includeDisabled: this.includeDisabled(),
        country_id: this.selectedCountryId() ?? undefined,
      })
      .pipe(
        tap({
          next: (response) => {
            if (this.listPage.moveIntoRange(response.total)) {
              this.reload();
              return;
            }
            this.dataSource.data = response.attractions;
            this.total.set(response.total);
            this.loading.set(false);
          },
          error: (err) => {
            this.snackBar.open(err?.error?.message || 'Failed to load attractions', 'Close', {
              duration: 5000,
              panelClass: 'error-snackbar',
            });
            this.loading.set(false);
          },
        })
      );
  }

  /** Updates the URL and fetches the current page (used by user-driven actions) */
  private reload(): void {
    this.updateUrlParams();
    this.request?.unsubscribe();
    this.request = this.fetchAttractions().pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  private reloadFromFirstPage(): void {
    this.listPage.number.set(1);
    this.reload();
  }

  private restoreFromUrl(): void {
    const params = this.route.snapshot.queryParamMap;

    const search = params.get('search');
    if (search) this.searchQuery.set(search);

    const validSortFields: string[] = [
      'name',
      'lat',
      'lng',
      'wiki_term',
      'country_name',
      'last_visited',
      'updated_date',
    ];
    const sortBy = params.get('sortBy');
    if (sortBy && validSortFields.includes(sortBy)) {
      this.currentSortBy.set(sortBy);
    }

    const sortOrder = params.get('sortOrder');
    if (sortOrder === 'asc' || sortOrder === 'desc') this.currentSortOrder.set(sortOrder);
  }

  private updateUrlParams(): void {
    const country = this.selectedCountryId()
      ? this.countries().find((c) => c.id === this.selectedCountryId())
      : null;
    const encodedCountry = country ? country.name.toLowerCase().replace(/\s+/g, '-') : null;

    this.listPage.updateUrl({
      search: this.searchQuery() || null,
      country: encodedCountry,
      sortBy: this.currentSortBy() !== 'name' ? this.currentSortBy() : null,
      sortOrder: this.currentSortOrder() !== 'asc' ? this.currentSortOrder() : null,
    });
  }

  onCountryChange(countryId: number | null): void {
    this.selectedCountryId.set(countryId);
    this.reloadFromFirstPage();
  }

  onSearch(value: string): void {
    this.searchQuery.set(value);
    if (this.searchTimeout) {
      clearTimeout(this.searchTimeout);
    }
    this.searchTimeout = setTimeout(() => {
      this.reloadFromFirstPage();
    }, 300);
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.reloadFromFirstPage();
  }

  onPageChange(event: PageEvent): void {
    this.listPage.number.set(event.pageIndex + 1);
    this.listPage.size.set(event.pageSize);
    this.reload();
  }

  onSortChange(event: Sort): void {
    const sortBy = event.active || 'name';
    const sortOrder = (event.direction || 'asc') as 'asc' | 'desc';
    this.saveSort(sortBy, sortOrder);
    this.reloadFromFirstPage();
  }

  onSortFieldChange(field: string): void {
    this.saveSort(field, this.currentSortOrder());
    this.reloadFromFirstPage();
  }

  toggleSortOrder(): void {
    const newOrder = this.currentSortOrder() === 'asc' ? 'desc' : 'asc';
    this.saveSort(this.currentSortBy(), newOrder);
    this.reloadFromFirstPage();
  }

  onToggleDisabled(checked: boolean): void {
    this.includeDisabled.set(checked);
    this.reloadFromFirstPage();
  }

  editVisit(attraction: Attraction): void {
    this.visitsService
      .editDate('attraction', attraction)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.reload());
  }

  deleteAttraction(attraction: Attraction): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: 'Delete Attraction',
          message: `Are you sure you want to delete "${attraction.name}"?`,
          confirmText: 'Delete',
          cancelText: 'Cancel',
          icon: 'delete',
          color: 'warn',
        },
        width: '420px',
        autoFocus: false,
        panelClass: 'confirm-dialog-panel',
      })
      .afterClosed()
      .pipe(
        filter((confirmed) => !!confirmed),
        switchMap(() => this.attractionsService.deleteAttraction(attraction.id)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.snackBar.open('Attraction deleted successfully', 'Close', {
            duration: 3000,
          });
          this.reload();
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to delete attraction', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
        },
      });
  }
}
