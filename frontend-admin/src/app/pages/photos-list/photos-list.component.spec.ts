import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { AdminPhoto, AllPhotosResponse } from '@shared/types';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttractionsService } from '../../services/attractions.service';
import { CitiesService } from '../../services/cities.service';
import { PhotosService } from '../../services/photos.service';
import { StatesService } from '../../services/states.service';
import { PhotosListComponent } from './photos-list.component';
import { PhotoMasonryDirective } from './photo-masonry.directive';

function photo(id: number): AdminPhoto {
  return {
    id,
    url: `/photos/${id}.jpg`,
    photo_id: String(id),
    user_id: null,
    created_at: '2025-01-01',
    city_id: null,
    city_name: null,
    attraction_id: null,
    attraction_name: null,
    state_id: null,
    state_name: null,
    country_id: null,
    country_name: null,
    tags: [],
    source: 'database',
    in_database: true,
    in_cloudinary: false,
  };
}

function response(photos: AdminPhoto[], total = 101): AllPhotosResponse {
  return { photos, total, countries: [], stateIds: [] };
}

describe('Photos list sorting and editing', () => {
  const getAllPhotos = vi.fn<PhotosService['getAllPhotos']>();
  const addPhotoToDb = vi.fn();
  const scrollIntoView = vi.fn();
  let onIntersection: IntersectionObserverCallback;
  let dialogClosed: Subject<object>;

  beforeEach(() => {
    getAllPhotos.mockReset();
    scrollIntoView.mockClear();
    dialogClosed = new Subject();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          onIntersection = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );

    TestBed.configureTestingModule({
      imports: [PhotosListComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: EMPTY,
            snapshot: {
              queryParamMap: convertToParamMap({ sortBy: 'updated_date', sortOrder: 'asc' }),
            },
          },
        },
        { provide: PhotosService, useValue: { getAllPhotos, addPhotoToDb } },
        { provide: StatesService, useValue: { getAllStates: () => of({ states: [] }) } },
        { provide: CitiesService, useValue: { getAllCities: () => of({ cities: [] }) } },
        {
          provide: AttractionsService,
          useValue: { getAllAttractions: () => of({ attractions: [] }) },
        },
      ],
    });
    TestBed.overrideComponent(PhotosListComponent, {
      add: {
        providers: [
          { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => dialogClosed }) } },
        ],
      },
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  });

  afterEach(() => vi.unstubAllGlobals());

  function enterSentinel(): void {
    onIntersection(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
  }

  it('appends with the selected sort and discards a page still loading when the sort changes', () => {
    const pending = new Subject<AllPhotosResponse>();
    getAllPhotos
      .mockReturnValueOnce(of(response([photo(1)])))
      .mockReturnValueOnce(of(response([photo(2)])))
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(of(response([photo(3)])));

    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.detectChanges();
    enterSentinel();
    expect(getAllPhotos).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ page: 2, limit: 50, sortBy: 'updated_date', sortOrder: 'asc' })
    );
    expect(fixture.componentInstance.photos().map(({ id }) => id)).toEqual([1, 2]);

    enterSentinel();
    fixture.componentInstance.toggleDateSort();
    pending.next(response([photo(4)]));

    expect(fixture.componentInstance.photos().map(({ id }) => id)).toEqual([3]);
    expect(fixture.componentInstance.loadingMore()).toBe(false);
  });

  it('refreshes every loaded page after an edit and highlights the photo at its new position', () => {
    const edited = photo(2);
    getAllPhotos
      .mockReturnValueOnce(of(response([photo(1)])))
      .mockReturnValueOnce(of(response([edited])))
      .mockReturnValueOnce(of(response([edited, photo(1)])));
    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.detectChanges();
    enterSentinel();
    fixture.detectChanges();

    fixture.componentInstance.openEditDialog(edited);
    dialogClosed.next({ updated: true });

    const gallery = fixture.nativeElement as HTMLElement;
    const renderedPhoto = gallery.querySelector<HTMLElement>('.photo-card:last-child');
    if (!renderedPhoto) throw new Error('Expected a rendered photo card');
    renderedPhoto.scrollIntoView = scrollIntoView;
    fixture.detectChanges();

    expect(getAllPhotos).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, limit: 100, sortBy: 'updated_date', sortOrder: 'asc' })
    );
    expect(fixture.componentInstance.photos().map(({ id }) => id)).toEqual([2, 1]);
    expect(gallery.querySelector('.photo-card:first-child')).toBe(renderedPhoto);
    expect(renderedPhoto.classList.contains('edited-photo')).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('packs cards of different heights and leaves existing cards in place when appending', () => {
    getAllPhotos
      .mockReturnValueOnce(of(response([photo(1), photo(2), photo(3)])))
      .mockReturnValueOnce(of(response([photo(4)])));
    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.detectChanges();

    const grid = fixture.debugElement.query(By.directive(PhotoMasonryDirective));
    const host = grid.nativeElement as HTMLElement;
    const masonry = grid.injector.get(PhotoMasonryDirective);
    host.style.setProperty('--masonry-columns', '2');
    host.style.columnGap = '16px';
    Object.defineProperty(host, 'clientWidth', { value: 416 });
    const cards = () => Array.from(host.querySelectorAll<HTMLElement>('.photo-card'));

    [300, 100, 120].forEach((height, index) => {
      Object.defineProperty(cards()[index], 'offsetHeight', { value: height });
    });
    masonry.layout();

    const positions = cards().map((card) => card.style.transform);
    expect(positions).toEqual([
      'translate(0px, 0px)',
      'translate(216px, 0px)',
      'translate(216px, 116px)',
    ]);

    enterSentinel();
    fixture.detectChanges();
    Object.defineProperty(cards()[3], 'offsetHeight', { value: 110 });
    masonry.layout();

    expect(
      cards()
        .slice(0, 3)
        .map((card) => card.style.transform)
    ).toEqual(positions);
    expect(cards()[3].style.transform).toBe('translate(216px, 252px)');
    expect(host.style.height).toBe('362px');
  });

  it('reports a photo that could not be saved as an error, not as a duplicate', () => {
    getAllPhotos.mockReturnValue(of(response([])));
    const failure = (status: number, error: object) =>
      throwError(() => new HttpErrorResponse({ status, error }));
    addPhotoToDb
      .mockReturnValueOnce(of({ id: 1 }))
      .mockReturnValueOnce(failure(409, { code: 'DUPLICATE_PHOTO' }))
      .mockReturnValueOnce(failure(500, { error: 'DB offline' }));
    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.detectChanges();
    const snackBar = fixture.debugElement.injector.get(MatSnackBar);
    const open = vi.spyOn(snackBar, 'open').mockReturnValue(undefined as never);

    fixture.componentInstance.openUploadDialog();
    dialogClosed.next({
      uploaded: true,
      images: ['a.jpg', 'b.jpg', 'c.jpg'].map((original_filename) => ({ original_filename })),
      duplicates: [],
      failed: [],
    });
    expect(open.mock.calls[0][0]).toBe(
      '1 photo added. 1 duplicate skipped, already in the library: b.jpg. 1 photo failed: c.jpg (DB offline)'
    );
  });

  it('keeps the current page size and sort when refreshing list view after an edit', () => {
    const edited = photo(26);
    getAllPhotos.mockReturnValue(of(response([edited])));
    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.detectChanges();
    fixture.componentInstance.onViewModeChange('list');
    fixture.componentInstance.onPageChange({ pageIndex: 1, pageSize: 25, length: 101 });
    fixture.componentInstance.openEditDialog(edited);
    dialogClosed.next({ updated: true });

    expect(getAllPhotos).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2, limit: 25, sortBy: 'updated_date', sortOrder: 'asc' })
    );
    expect(fixture.componentInstance.listPageIndex()).toBe(1);
  });

  it('scrolls to the top of the page when a page button is clicked in list view', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    getAllPhotos.mockReturnValue(of(response([photo(1)])));
    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.componentInstance.viewMode.set('list');
    fixture.detectChanges();
    expect(scrollTo).not.toHaveBeenCalled();

    const nextButton = fixture.nativeElement.querySelector(
      '.mat-mdc-paginator-navigation-next'
    ) as HTMLButtonElement;
    nextButton.click();

    expect(getAllPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it('puts page=1 in the URL when it is missing', () => {
    getAllPhotos.mockReturnValue(of(response([photo(1)])));
    TestBed.createComponent(PhotosListComponent).detectChanges();
    expect(TestBed.inject(Router).navigate).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({
        queryParams: expect.objectContaining({ page: 1 }),
        replaceUrl: true,
      })
    );
  });

  it('shows the last page of the list view when the page is past the end', () => {
    TestBed.inject(ActivatedRoute).snapshot = {
      queryParamMap: convertToParamMap({ view: 'list', page: '99', limit: '25' }),
    } as ActivatedRoute['snapshot'];
    getAllPhotos.mockReturnValue(of(response([photo(1)])));
    const fixture = TestBed.createComponent(PhotosListComponent);
    fixture.detectChanges();
    expect(getAllPhotos.mock.calls.map(([params]) => params?.page)).toEqual([99, 5]);
    expect(fixture.componentInstance.listPageIndex()).toBe(4);
  });
});
