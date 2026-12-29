import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Title } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { appRoutes } from './app.routes';
import { PhotoGalleryComponent } from './components/photo-gallery/photo-gallery.component';
import { VisitDateDialogComponent } from './components/visit-date-dialog/visit-date-dialog.component';
import { CountriesListComponent } from './pages/countries-list/countries-list.component';
import { StatesListComponent } from './pages/states-list/states-list.component';
import { VisitsService } from './services/visits.service';
import { CitiesListComponent } from './pages/cities-list/cities-list.component';
import { AttractionsListComponent } from './pages/attractions-list/attractions-list.component';

function signIn(...roles: string[]) {
  const payload = { id: 1, username: 'fixture', roles };
  localStorage.setItem('auth_token', `header.${btoa(JSON.stringify(payload))}.signature`);
}

describe('Access to the admin panel', () => {
  beforeEach(() => {
    localStorage.removeItem('auth_token');
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
      ],
    });
  });
  afterEach(() => localStorage.removeItem('auth_token'));

  async function navLabels() {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const links = (fixture.nativeElement as HTMLElement).querySelectorAll('nav.nav a');
    return Array.from(links, (link) => link.textContent?.trim());
  }

  it('shows members only the pages they can use', async () => {
    signIn('user');
    expect(await navLabels()).toEqual([
      'Countries',
      'States',
      'Cities',
      'Attractions',
      'Trips',
      'Photos',
    ]);
  });

  it('shows admins every page', async () => {
    signIn('user', 'admin');
    expect(await navLabels()).toHaveLength(7);
  });

  it('sends members from admin pages to their photos', async () => {
    signIn('user');
    const harness = await RouterTestingHarness.create();
    for (const path of [
      '/',
      '/users',
      '/countries/1',
      '/states/1',
      '/cities/1',
      '/attractions/1',
    ]) {
      await harness.navigateByUrl(path);
      expect(TestBed.inject(Router).url).toBe('/photos');
    }
    for (const path of [
      '/countries',
      '/states',
      '/cities',
      '/cities/new',
      '/attractions',
      '/attractions/new',
      '/trips',
    ]) {
      await harness.navigateByUrl(path);
      expect(TestBed.inject(Router).url).toBe(path);
    }
  });

  it.each([
    ['user', '/cities/new', 'Add Visited City'],
    ['admin', '/cities/new', 'Add City'],
    ['user', '/attractions/new', 'Add Visited Attraction'],
    ['admin', '/attractions/new', 'Add Attraction'],
  ])('titles for %s the page %s "%s"', async (role, path, title) => {
    signIn(role);
    const harness = await RouterTestingHarness.create(path);
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent?.trim()).toBe(title);
    expect(TestBed.inject(Title).getTitle()).toBe(title);
  });

  it('sends signed-out visitors to the sign-in page', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/photos');
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=photos');
  });

  it.each([
    ['user', ['edit_calendar'], 'Request a new'],
    ['admin', ['edit', 'delete'], 'Add'],
  ])('shows %s the actions %j for each place', (role, actions, headerButton) => {
    signIn(role);
    const place = { id: 1, name: 'Rome', lat: 1, lng: 2, country_id: 1 };
    for (const [list, type] of [
      [CountriesListComponent, 'country'],
      [StatesListComponent, 'state'],
      [CitiesListComponent, 'city'],
      [AttractionsListComponent, 'attraction'],
    ] as const) {
      const fixture = TestBed.createComponent<{ dataSource: { data: unknown[] } }>(list);
      fixture.componentInstance.dataSource.data = [place];
      fixture.detectChanges();
      const icons = (fixture.nativeElement as HTMLElement).querySelectorAll('td mat-icon');
      // Admins edit their own visited date from the city and attraction lists too.
      const hasVisitDate = role === 'admin' && (type === 'city' || type === 'attraction');
      expect(Array.from(icons, (icon) => icon.textContent?.trim())).toEqual(
        hasVisitDate ? ['edit_calendar', ...actions] : actions
      );
      const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll(
        '.header-actions button.mat-mdc-button-base'
      );
      const label = buttons[0].textContent?.replace(/\s+/g, ' ').trim().toLowerCase();
      expect(buttons).toHaveLength(1);
      // Members can add a visited city or attraction, but only request the other places.
      const canAddVisited = role === 'user' && (type === 'city' || type === 'attraction');
      const expected = canAddVisited ? `Add Visited ${type}` : `${headerButton} ${type}`;
      expect(label).toContain(expected.toLowerCase());
    }
  });

  it('saves only the visited date from the date window', async () => {
    signIn('user');
    const saved = vi.fn();
    const place = { id: 4, name: 'Rome', last_visited: '2024-05-01T00:00:00.000Z' };
    TestBed.inject(VisitsService).editDate('city', place).subscribe(saved);
    const dialog = TestBed.inject(MatDialog).openDialogs[0];
    const window = dialog.componentInstance as VisitDateDialogComponent;
    expect(window.date.value).toEqual(new Date(2024, 4, 1));
    const click = async (selector: string, text = '') => {
      await new Promise((resolve) => setTimeout(resolve));
      const matches = Array.from(document.querySelectorAll<HTMLElement>(selector));
      matches.find((element) => element.textContent?.trim().startsWith(text))?.click();
    };
    await click('app-visit-date-dialog input');
    await click('.mat-calendar-body-cell', '2023');
    await click('.mat-calendar-body-cell', 'NOV');
    window.save();
    await new Promise((resolve) => dialog.afterClosed().subscribe(resolve));
    const request = TestBed.inject(HttpTestingController).expectOne('/api/visits/city/4');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ last_visited: '2023-11-01' });
    request.flush({});
    expect(saved).toHaveBeenCalledOnce();
  });

  it('saves nothing when the date window is cancelled', async () => {
    signIn('user');
    const saved = vi.fn();
    TestBed.inject(VisitsService).editDate('city', { id: 4, name: 'Rome' }).subscribe(saved);
    const dialog = TestBed.inject(MatDialog).openDialogs[0];
    const closed = new Promise((resolve) => dialog.afterClosed().subscribe(resolve));
    await new Promise((resolve) => setTimeout(resolve));
    document.querySelector<HTMLElement>('app-visit-date-dialog [mat-dialog-close]')?.click();
    await closed;
    TestBed.inject(HttpTestingController).expectNone('/api/visits/city/4');
    expect(saved).not.toHaveBeenCalled();
  });

  it.each([
    ['user', 1],
    ['admin', 2],
  ])('lets %s change %i of two photos in a city', (role, editable) => {
    signIn(role);
    const fixture = TestBed.createComponent(PhotoGalleryComponent);
    fixture.componentRef.setInput('entityType', 'cities');
    fixture.componentRef.setInput('entityId', 3);
    fixture.detectChanges();
    const photo = (id: number, user_id: number) => ({ id, user_id, url: `${id}.jpg`, tags: [] });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/photos/cities/3')
      .flush({ photos: [photo(1, 1), photo(2, 2)], total: 2, page: 1, limit: 15 });
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('.photo-card')).toHaveLength(2);
    expect(host.querySelectorAll('.delete-btn')).toHaveLength(editable);
    expect(host.querySelectorAll('.photo-card[role=button]')).toHaveLength(editable);
  });
});
