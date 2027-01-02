import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  computed,
  ViewChild,
  ElementRef,
  AfterViewInit,
  afterNextRender,
  Injector,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin, of, Subscription } from 'rxjs';
import { filter, map, switchMap, catchError } from 'rxjs/operators';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { PhotosService } from '../../services/photos.service';
import { StatesService } from '../../services/states.service';
import { CitiesService } from '../../services/cities.service';
import { AttractionsService } from '../../services/attractions.service';
import { AuthService, HasUnsavedChanges, lastPage, pageFromUrl } from '@shared/services';
import { pageChangedInUrl } from '../../utils/list-page';
import { AdminPhoto } from '@shared/types';
import {
  PhotoEditDialogComponent,
  PhotoEditDialogResult,
} from '../../components/photo-edit-dialog/photo-edit-dialog.component';
import {
  BulkUploadDialogComponent,
  BulkUploadDialogResult,
} from '../../components/bulk-upload-dialog/bulk-upload-dialog.component';
import { uploadSummary } from '../../components/bulk-upload-dialog/upload-summary';
import { FilterComboBoxComponent } from '../../components/filter-combo-box/filter-combo-box.component';
import { ConfirmDialogComponent } from '../../components/confirm-dialog/confirm-dialog.component';
import { ImageLoaderComponent } from '@shared/components';
import { PhotoMasonryDirective } from './photo-masonry.directive';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-photos-list',
  imports: [
    DatePipe,
    MatPaginatorModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatTooltipModule,
    MatChipsModule,
    MatMenuModule,
    MatDialogModule,
    MatButtonToggleModule,
    MatSlideToggleModule,
    FilterComboBoxComponent,
    ImageLoaderComponent,
    PhotoMasonryDirective,
    DecimalPipe,
  ],
  templateUrl: './photos-list.component.html',
  styleUrl: './photos-list.component.scss',
})
export class PhotosListComponent implements OnInit, AfterViewInit, HasUnsavedChanges {
  private readonly photosService = inject(PhotosService);
  private readonly statesService = inject(StatesService);
  private readonly citiesService = inject(CitiesService);
  private readonly attractionsService = inject(AttractionsService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly authService = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  photos = signal<AdminPhoto[]>([]);
  total = signal(0);
  loading = signal(false);
  loadingMore = signal(false);
  viewMode = signal<'masonry' | 'list'>('masonry');

  // Individual entity filters
  countryFilter = signal<number | null>(null);
  stateFilter = signal<number | null>(null);
  cityFilter = signal<number | null>(null);
  attractionFilter = signal<number | null>(null);
  unassignedFilter = signal(false);
  tagsFilter = signal(false);
  dateSortOrder = signal<'asc' | 'desc'>('desc');
  dateSortField = signal<'created_date' | 'updated_date' | 'created_at'>('created_at');

  // Entity option lists
  countryOptions = signal<Array<{ id: number; name: string }>>([]);
  stateIdsWithPhotos = signal<ReadonlySet<number>>(new Set());
  stateOptions = signal<Array<{ id: number; name: string; country_id: number }>>([]);
  cityOptions = signal<Array<{ id: number; name: string; country_id?: number; state_id?: number }>>(
    []
  );
  attractionOptions = signal<
    Array<{ id: number; name: string; country_id?: number; state_ids: number[] }>
  >([]);
  loadingStates = signal(false);
  loadingCities = signal(false);
  loadingAttractions = signal(false);

  filteredStateOptions = computed(() => {
    const countryId = this.countryFilter();
    const stateIds = this.stateIdsWithPhotos();
    return this.stateOptions().filter(
      (state) => stateIds.has(state.id) && (countryId === null || state.country_id === countryId)
    );
  });

  filteredCityOptions = computed(() => {
    const countryId = this.countryFilter();
    const stateId = this.stateFilter();
    return this.cityOptions().filter(
      (city) =>
        (countryId === null || city.country_id === countryId) &&
        (stateId === null || city.state_id === stateId)
    );
  });

  filteredAttractionOptions = computed(() => {
    const countryId = this.countryFilter();
    const stateId = this.stateFilter();
    return this.attractionOptions().filter(
      (attraction) =>
        (countryId === null || attraction.country_id === countryId) &&
        (stateId === null || attraction.state_ids.includes(stateId))
    );
  });

  selectedFilterLabels = computed(() => {
    const labels: string[] = [];
    const entityFilters = [
      { label: 'Country', id: this.countryFilter(), options: this.countryOptions() },
      { label: 'State', id: this.stateFilter(), options: this.stateOptions() },
      { label: 'City', id: this.cityFilter(), options: this.cityOptions() },
      { label: 'Attraction', id: this.attractionFilter(), options: this.attractionOptions() },
    ];

    for (const filter of entityFilters) {
      if (filter.id !== null) {
        const name = filter.options.find((option) => option.id === filter.id)?.name;
        labels.push(`${filter.label}: ${name ?? filter.id}`);
      }
    }

    return labels;
  });

  // Determine the active entity filter to pass to the API
  private get activeEntityType(): string | undefined {
    if (this.unassignedFilter()) return 'unassigned';
    if (this.attractionFilter()) return 'attraction';
    if (this.cityFilter()) return 'city';
    if (this.stateFilter()) return 'state';
    if (this.countryFilter()) return 'country';
    return undefined;
  }

  private get activeEntityId(): number | undefined {
    return (
      this.attractionFilter() ??
      this.cityFilter() ??
      this.stateFilter() ??
      this.countryFilter() ??
      undefined
    );
  }

  // Client-side filtered photos (ensures noTags filter always works)
  filteredPhotos = computed(() => {
    const all = this.photos();
    if (this.tagsFilter()) {
      return all.filter((p) => !p.tags || p.tags.length === 0);
    }
    return all;
  });

  // Infinite scroll state
  private currentPage = 1;
  private readonly pageSize = 50;
  readonly listPageSizes = [25, 50, 100];
  listPageSize = signal(this.pageSize);
  listPageIndex = signal(0);
  editedPhotoKey = signal<number | string | null>(null);
  private photoRequest?: Subscription;
  hasMore = signal(true);
  private scrollObserver: IntersectionObserver | null = null;

  @ViewChild(PhotoMasonryDirective) private masonry?: PhotoMasonryDirective;
  @ViewChild('scrollSentinel') scrollSentinel!: ElementRef<HTMLDivElement>;

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;

    // Restore filters from URL
    const country = params.get('country');
    if (country) this.countryFilter.set(+country);
    const state = params.get('state');
    if (state) this.stateFilter.set(+state);
    const city = params.get('city');
    if (city) this.cityFilter.set(+city);
    const attraction = params.get('attraction');
    if (attraction) this.attractionFilter.set(+attraction);
    if (params.get('unassigned') === '1') this.unassignedFilter.set(true);
    if (params.get('noTags') === '1') this.tagsFilter.set(true);
    const sortBy = params.get('sortBy');
    if (sortBy === 'created_date' || sortBy === 'updated_date' || sortBy === 'created_at') {
      this.dateSortField.set(sortBy);
    }
    const sortOrder = params.get('sortOrder');
    if (sortOrder === 'asc' || sortOrder === 'desc') {
      this.dateSortOrder.set(sortOrder);
    }
    const view = params.get('view');
    if (view === 'masonry' || view === 'list') {
      this.viewMode.set(view);
    }

    const limit = this.listPageSizes.find((size) => String(size) === params.get('limit'));
    if (limit) this.listPageSize.set(limit);
    this.openPage(pageFromUrl(params.get('page')));
    pageChangedInUrl(this.route, () => this.currentPage)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((page) => this.openPage(page));
    this.loadAllEntityOptions();
  }

  ngAfterViewInit(): void {
    this.setupScrollObserver();
    this.destroyRef.onDestroy(() => this.scrollObserver?.disconnect());
  }

  private setupScrollObserver(): void {
    this.scrollObserver?.disconnect();

    // Defer observer setup until after the next render cycle so the
    // conditionally-rendered scroll sentinel element is in the DOM.
    afterNextRender(
      () => {
        if (!this.scrollSentinel?.nativeElement) return;

        this.scrollObserver = new IntersectionObserver(
          (entries) => {
            const entry = entries[0];
            if (
              entry.isIntersecting &&
              this.viewMode() === 'masonry' &&
              !this.loading() &&
              !this.loadingMore() &&
              this.hasMore()
            ) {
              this.loadMorePhotos();
            }
          },
          { rootMargin: '200px' }
        );

        this.scrollObserver.observe(this.scrollSentinel.nativeElement);
      },
      { injector: this.injector }
    );
  }

  /** Sync all filter state and page number to URL query params */
  private updateUrlParams(): void {
    const limit = this.viewMode() === 'list' ? this.listPageSize() : this.pageSize;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        page: this.currentPage,
        limit: limit !== this.pageSize ? limit : null,
        country: this.countryFilter() || null,
        state: this.stateFilter() || null,
        city: this.cityFilter() || null,
        attraction: this.attractionFilter() || null,
        unassigned: this.unassignedFilter() ? '1' : null,
        noTags: this.tagsFilter() ? '1' : null,
        sortBy: this.dateSortField() !== 'created_at' ? this.dateSortField() : null,
        sortOrder: this.dateSortOrder() !== 'desc' ? this.dateSortOrder() : null,
        view: this.viewMode() !== 'masonry' ? this.viewMode() : null,
      },
      replaceUrl: true,
    });
  }

  private openPage(page: number): void {
    if (page > 1 && this.viewMode() === 'masonry') {
      this.loadPhotosUpToPage(page);
    } else {
      this.loadPhotos(page);
    }
  }

  private loadPhotosUpToPage(targetPage: number, editedPhoto?: AdminPhoto): void {
    this.requestPhotos(1, this.pageSize * targetPage, targetPage, false, editedPhoto);
  }

  loadPhotos(page = 1, limit = this.listPageSize()): void {
    const pageSize = this.viewMode() === 'list' ? limit : this.pageSize;
    this.requestPhotos(page, pageSize, page);
  }

  private loadMorePhotos(): void {
    const nextPage = this.currentPage + 1;
    this.requestPhotos(nextPage, this.pageSize, nextPage, true);
  }

  private requestPhotos(
    page: number,
    limit: number,
    loadedPage: number,
    append = false,
    editedPhoto?: AdminPhoto
  ): void {
    this.photoRequest?.unsubscribe();
    this.loading.set(!append);
    this.loadingMore.set(append);
    if (!append && !editedPhoto) {
      this.editedPhotoKey.set(null);
    }

    this.photoRequest = this.photosService
      .getAllPhotos({
        page,
        limit,
        entityType: this.activeEntityType,
        entityId: this.activeEntityId,
        noTags: this.tagsFilter(),
        sortBy: this.dateSortField(),
        sortOrder: this.dateSortOrder(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          const isList = this.viewMode() === 'list';
          const last = lastPage(response.total, isList ? limit : this.pageSize);
          if (isList && page > last) {
            this.requestPhotos(last, limit, last, append, editedPhoto);
            return;
          }
          this.countryOptions.set(response.countries);
          this.stateIdsWithPhotos.set(new Set(response.stateIds));
          this.currentPage = Math.min(loadedPage, last);
          this.listPageIndex.set(isList ? this.currentPage - 1 : 0);
          this.updateUrlParams();
          this.photos.update((current) =>
            append ? [...current, ...response.photos] : response.photos
          );
          this.total.set(response.total);
          this.hasMore.set(this.photos().length < response.total);
          this.loading.set(false);
          this.loadingMore.set(false);
          if (editedPhoto) {
            this.revealEditedPhoto(editedPhoto);
          }
        },
        error: (err) => {
          this.loading.set(false);
          this.loadingMore.set(false);
          if (!append) {
            this.snackBar.open(err?.error?.message || 'Failed to load photos', 'Close', {
              duration: 5000,
              panelClass: 'error-snackbar',
            });
          }
        },
      });
  }

  private revealEditedPhoto(photo: AdminPhoto): void {
    this.editedPhotoKey.set(photo.id ?? photo.url);
    afterNextRender(
      () => {
        this.masonry?.layout();
        this.host.nativeElement
          .querySelector<HTMLElement>(
            this.viewMode() === 'masonry' ? '.photo-card.edited-photo' : '.list-item.edited-photo'
          )
          ?.scrollIntoView({ block: 'nearest' });
      },
      { injector: this.injector }
    );
  }

  onFilterChange(): void {
    this.loadPhotos();
  }

  onCountryChange(id: number | null): void {
    this.countryFilter.set(id);
    if (id !== null) {
      if (!this.filteredStateOptions().some((state) => state.id === this.stateFilter())) {
        this.stateFilter.set(null);
      }
      if (!this.filteredCityOptions().some((city) => city.id === this.cityFilter())) {
        this.cityFilter.set(null);
      }
      if (
        !this.filteredAttractionOptions().some(
          (attraction) => attraction.id === this.attractionFilter()
        )
      ) {
        this.attractionFilter.set(null);
      }
    }
    this.onFilterChange();
  }

  onStateChange(id: number | null): void {
    this.stateFilter.set(id);
    if (!this.filteredCityOptions().some((city) => city.id === this.cityFilter())) {
      this.cityFilter.set(null);
    }
    if (
      !this.filteredAttractionOptions().some(
        (attraction) => attraction.id === this.attractionFilter()
      )
    ) {
      this.attractionFilter.set(null);
    }
    this.onFilterChange();
  }

  onCityChange(id: number | null): void {
    this.cityFilter.set(id);
    this.onFilterChange();
  }

  onAttractionChange(id: number | null): void {
    this.attractionFilter.set(id);
    this.onFilterChange();
  }

  onUnassignedChange(checked: boolean): void {
    this.unassignedFilter.set(checked);
    // Clear other filters when showing unassigned
    if (checked) {
      this.countryFilter.set(null);
      this.stateFilter.set(null);
      this.cityFilter.set(null);
      this.attractionFilter.set(null);
    }
    this.onFilterChange();
  }

  toggleDateSort(): void {
    this.dateSortOrder.update((current) => (current === 'asc' ? 'desc' : 'asc'));
    this.onFilterChange();
  }

  onViewModeChange(mode: 'masonry' | 'list'): void {
    this.viewMode.set(mode);
    this.loadPhotos();
    this.setupScrollObserver();
  }

  clearFilters(): void {
    this.countryFilter.set(null);
    this.stateFilter.set(null);
    this.cityFilter.set(null);
    this.attractionFilter.set(null);
    this.unassignedFilter.set(false);
    this.tagsFilter.set(false);
    this.onFilterChange();
  }

  hasActiveFilters(): boolean {
    return !!(
      this.countryFilter() ||
      this.stateFilter() ||
      this.cityFilter() ||
      this.attractionFilter() ||
      this.unassignedFilter() ||
      this.tagsFilter()
    );
  }

  private loadAllEntityOptions(): void {
    this.loadingStates.set(true);
    this.statesService
      .getAllStates()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.stateOptions.set(
            res.states.map((s) => ({
              id: s.id,
              country_id: s.country_id,
              name: `${s.name}${s.country_name ? ' (' + s.country_name + ')' : ''}`,
            }))
          );
          this.loadingStates.set(false);
        },
        error: () => this.loadingStates.set(false),
      });

    this.loadingCities.set(true);
    this.citiesService
      .getAllCities()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.cityOptions.set(
            res.cities.map((c) => ({
              id: c.id,
              country_id: c.country_id,
              state_id: c.state_id,
              name: `${c.name}${c.country_name ? ' (' + c.country_name + ')' : ''}`,
            }))
          );
          this.loadingCities.set(false);
        },
        error: () => this.loadingCities.set(false),
      });

    this.loadingAttractions.set(true);
    this.attractionsService
      .getAllAttractions('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.attractionOptions.set(
            res.attractions.map((a) => ({
              id: a.id,
              country_id: a.country_id,
              state_ids: a.states?.length
                ? a.states.map((state) => state.id)
                : a.state_id != null
                  ? [a.state_id]
                  : [],
              name: `${a.name}${a.country_name ? ' (' + a.country_name + ')' : ''}`,
            }))
          );
          this.loadingAttractions.set(false);
        },
        error: () => this.loadingAttractions.set(false),
      });
  }

  onPageChange(event: PageEvent): void {
    this.listPageSize.set(event.pageSize);
    this.loadPhotos(event.pageIndex + 1, event.pageSize);
    window.scrollTo({ top: 0 });
  }

  deletePhoto(photo: AdminPhoto): void {
    if (!photo.in_database || photo.id == null) {
      this.snackBar.open('Cannot delete: photo is not in the database', 'Close', {
        duration: 5000,
        panelClass: 'error-snackbar',
      });
      return;
    }

    const photoId = photo.id;

    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: 'Delete Photo',
          message: 'Are you sure you want to delete this photo?',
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
        switchMap(() => {
          const entityType = photo.city_id
            ? ('cities' as const)
            : photo.attraction_id
              ? ('attractions' as const)
              : null;
          const entityId = photo.city_id || photo.attraction_id;

          return entityType && entityId
            ? this.photosService.deletePhoto(entityType, entityId, photoId)
            : this.photosService.deletePhotoById(photoId);
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.snackBar.open('Photo deleted successfully', 'Close', {
            duration: 3000,
          });
          this.photos.update((list) => list.filter((p) => p.id !== photoId));
          this.total.update((t) => t - 1);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to delete photo', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
        },
      });
  }

  /** Work in an open dialog counts only when the session ended. The dialogs handle other exits. */
  hasUnsavedChanges(): boolean {
    if (this.authService.currentUser) return false;
    return this.dialog.openDialogs.some(({ componentInstance: open }) =>
      open instanceof PhotoEditDialogComponent
        ? open.state.hasChanges()
        : open instanceof BulkUploadDialogComponent && open.files().length > 0
    );
  }

  openEditDialog(photo: AdminPhoto): void {
    const dialogRef = this.dialog.open(PhotoEditDialogComponent, {
      data: { photo },
      width: '900px',
      maxWidth: '95vw',
      maxHeight: '90vh',
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result: PhotoEditDialogResult | undefined) => {
        if (result?.updated) {
          if (this.viewMode() === 'masonry') {
            this.loadPhotosUpToPage(this.currentPage, photo);
          } else {
            this.requestPhotos(
              this.currentPage,
              this.listPageSize(),
              this.currentPage,
              false,
              photo
            );
          }
        }
      });
  }

  openUploadDialog(): void {
    const dialogRef = this.dialog.open(BulkUploadDialogComponent, {
      data: { showCountrySelect: true },
      width: '600px',
      maxWidth: '95vw',
      maxHeight: '90vh',
      disableClose: false,
    });

    dialogRef
      .afterClosed()
      .pipe(
        filter((result?: BulkUploadDialogResult) => !!result?.uploaded),
        switchMap((result) => {
          const images = result?.images ?? [];
          const saveRequests = images.map((img) => {
            const filename = img.original_filename || 'Unnamed photo';
            return this.photosService
              .addPhotoToDb({
                photo_id: img.public_id,
                url: img.secure_url || img.url,
                caption: img.exif?.title || null,
                tags: img.exif?.keywords || [],
                latitude: img.exif?.latitude ?? null,
                longitude: img.exif?.longitude ?? null,
                country_id: result?.country_id ?? null,
                created_date: img.exif?.created_date || null,
                original_filename: img.original_filename || null,
                content_hash: img.content_hash || null,
              })
              .pipe(
                map(() => ({ status: 'added' as const, filename, error: '' })),
                catchError((err: HttpErrorResponse) =>
                  of({
                    status:
                      err.error?.code === 'DUPLICATE_PHOTO'
                        ? ('duplicate' as const)
                        : ('failed' as const),
                    filename,
                    error: err.error?.error || 'Could not save the photo',
                  })
                )
              );
          });
          return (saveRequests.length ? forkJoin(saveRequests) : of([])).pipe(
            map((saved) => ({
              added: saved.filter((r) => r.status === 'added').length,
              duplicates: [
                ...(result?.duplicates ?? []),
                ...saved.filter((r) => r.status === 'duplicate'),
              ].map((r) => r.filename),
              failed: [...(result?.failed ?? []), ...saved.filter((r) => r.status === 'failed')],
            }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (outcome) => {
          this.snackBar.open(uploadSummary(outcome), 'Close', {
            duration: outcome.failed.length ? 15000 : 6000,
            panelClass: outcome.failed.length ? 'error-snackbar' : undefined,
          });
          this.loadPhotos();
        },
        error: () => this.loadPhotos(),
      });
  }
}
