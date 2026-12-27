import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Route, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { providePageTitles } from '@shared/services';
import { appRoutes } from './app.routes';
import { ExploreComponent } from './pages/explore/explore.component';

describe('Page titles', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes),
        providePageTitles(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
  });

  const tabTitle = () => TestBed.inject(Title).getTitle();

  it('gives every page except Explore a route title', () => {
    const untitled = appRoutes.filter(
      (route: Route) => route.title === undefined && route.redirectTo === undefined
    );
    expect(untitled.map((route) => route.path)).toEqual([':username/explore']);
  });

  it.each([
    ['/', 'Travel Tracker'],
    ['/about', 'About | Travel Tracker'],
    ['/contact', 'Contact | Travel Tracker'],
    ['/traveler/trips', 'My Trips | Travel Tracker'],
  ])('shows the page name for %s', async (url, expected) => {
    await RouterTestingHarness.create(url);
    expect(tabTitle()).toBe(expected);
  });

  it('shows the trip name once the trip loads', async () => {
    const harness = await RouterTestingHarness.create('/traveler/trips/7');
    expect(tabTitle()).toBe('Trip Details | Travel Tracker');
    TestBed.inject(HttpTestingController)
      .expectOne((request) => request.urlWithParams.endsWith('/trips/7?username=traveler'))
      .flush({ id: 7, name: 'Summer in Italy', plan: [] });
    harness.detectChanges();
    expect(tabTitle()).toBe('Summer in Italy | Travel Tracker');
  });

  it('follows Explore levels and gives way to the next page', async () => {
    const harness = await RouterTestingHarness.create();
    const explore = await harness.navigateByUrl('/traveler/explore', ExploreComponent);
    expect(tabTitle()).toBe('Explore | Travel Tracker');
    explore.selectedCountry.set({ id: 1, name: 'Italy' });
    explore.level.set('cities');
    harness.detectChanges();
    expect(tabTitle()).toBe('Italy | Travel Tracker');
    await TestBed.inject(Router).navigateByUrl('/about');
    harness.detectChanges();
    expect(tabTitle()).toBe('About | Travel Tracker');
  });
});
