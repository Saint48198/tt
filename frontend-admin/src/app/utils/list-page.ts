import { inject, signal } from '@angular/core';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { lastPage, pageFromUrl } from '@shared/services';
import { Observable, filter, map, skip, tap } from 'rxjs';

const defaultPageSize = 25;

/**
 * Emits the page to show when the URL changes while its list is already open, such as when
 * the menu link to the same list is clicked. Skips changes the list made itself.
 */
export function pageChangedInUrl(
  route: ActivatedRoute,
  currentPage: () => number
): Observable<number> {
  return route.queryParamMap.pipe(
    skip(1),
    filter((params) => !params.has('page') || pageFromUrl(params.get('page')) !== currentPage()),
    map((params) => pageFromUrl(params.get('page')))
  );
}

/**
 * The page a list is on, read from the URL and written back to it.
 * Uses inject(), so create it in a component's field initializer.
 */
export class ListPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly sizeOptions = [10, 25, 50, 100];
  readonly number = signal(pageFromUrl(this.route.snapshot.queryParamMap.get('page')));
  readonly size = signal(
    this.sizeOptions.find(
      (size) => String(size) === this.route.snapshot.queryParamMap.get('limit')
    ) ?? defaultPageSize
  );

  /** Follows page changes in the URL. The list has to load the new page. */
  readonly changedInUrl$ = pageChangedInUrl(this.route, this.number).pipe(
    tap((page) => this.number.set(page))
  );

  /**
   * Writes the page to the URL, along with any filters passed in. It replaces the current
   * history entry, so Back leaves the list instead of returning to a URL without a page.
   */
  updateUrl(filters: Params = {}): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        ...filters,
        page: this.number(),
        limit: this.size() === defaultPageSize ? null : this.size(),
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Moves to the last page if the current one is past the end. Returns true if it moved. */
  moveIntoRange(total: number): boolean {
    const last = lastPage(total, this.size());
    if (this.number() <= last) return false;
    this.number.set(last);
    return true;
  }
}
