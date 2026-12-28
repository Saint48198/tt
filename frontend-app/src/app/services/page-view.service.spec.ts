import { DOCUMENT, Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { environment } from '../../environments/environment';
import { PageViewService } from './page-view.service';

describe('PageViewService', () => {
  const original = { ...environment };
  afterEach(() => {
    Object.assign(environment, original);
  });

  function setup(hostname = 'traveltracker.online') {
    const events = new Subject<NavigationStart | NavigationEnd>();
    const router = { events, navigated: false, url: '/', currentNavigation: vi.fn() };
    const location = {
      onUrlChange: vi.fn<(callback: (url: string) => void) => VoidFunction>(() => vi.fn()),
    };
    const dataLayer: IArguments[] = [];
    const head = document.createElement('head');
    const doc = {
      defaultView: { location: { hostname, origin: 'https://' + hostname }, dataLayer },
      head,
      createElement: () => document.createElement('script'),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: Location, useValue: location },
        { provide: DOCUMENT, useValue: doc },
      ],
    });
    const service = TestBed.inject(PageViewService);
    return { service, router, head, dataLayer, location };
  }

  beforeEach(() => {
    Object.assign(environment, { production: true, gaId: 'G-TEST123456' });
  });

  it('loads one tag and queues one sanitized page view per completed navigation', () => {
    const { service, router, head, dataLayer } = setup();
    service.init();
    service.init();
    expect(head.querySelectorAll('script')).toHaveLength(1);
    expect(head.querySelector('script')?.src).toBe(
      'https://www.googletagmanager.com/gtag/js?id=G-TEST123456'
    );
    router.events.next(new NavigationStart(1, '/'));
    expect(dataLayer).toHaveLength(3);
    // Must come first: Google ignores the config call, so only this stops its own page view.
    expect(Array.from(dataLayer[0])).toEqual([
      'set',
      expect.objectContaining({
        send_page_view: false,
        page_location: 'https://traveltracker.online/',
        page_title: 'Travel Tracker',
      }),
    ]);
    expect(Array.from(dataLayer[2])).toEqual([
      'config',
      'G-TEST123456',
      expect.objectContaining({ send_page_view: false, page_title: 'Travel Tracker' }),
    ]);
    router.events.next(new NavigationEnd(1, '/', '/traveler/explore?private=abc#photos'));
    router.events.next(new NavigationEnd(2, '/traveler/trips/123', '/traveler/trips/123'));
    expect(dataLayer.slice(3).map((command) => Array.from(command))).toEqual([
      [
        'event',
        'page_view',
        { page_location: 'https://traveltracker.online/explore', page_title: 'Explore' },
      ],
      [
        'event',
        'page_view',
        { page_location: 'https://traveltracker.online/trips/detail', page_title: 'Trip Detail' },
      ],
    ]);
  });

  it('tracks Explore history replacements without duplicating a router navigation', () => {
    const { service, router, location, dataLayer } = setup();
    router.navigated = true;
    router.url = '/traveler/explore';
    service.init();
    const listener = location.onUrlChange.mock.calls[0][0];
    listener('/traveler/explore/IT/attractions');
    router.currentNavigation.mockReturnValue({ id: 2 });
    listener('/about');
    router.events.next(new NavigationEnd(2, '/about', '/about'));
    expect(dataLayer.slice(3).map((command) => Array.from(command)[2])).toEqual([
      { page_location: 'https://traveltracker.online/explore', page_title: 'Explore' },
      {
        page_location: 'https://traveltracker.online/explore/attractions',
        page_title: 'Attractions',
      },
      { page_location: 'https://traveltracker.online/about', page_title: 'About' },
    ]);
  });

  it('does not count a page number added to or changed in the URL', () => {
    const { service, router, location, dataLayer } = setup();
    router.navigated = true;
    router.url = '/traveler/explore/FR/paris';
    service.init();
    const listener = location.onUrlChange.mock.calls[0][0];
    listener('/traveler/explore/FR/paris?page=1');
    listener('/traveler/explore/FR/paris?page=2');
    expect(dataLayer.slice(3)).toHaveLength(1);
    listener('/traveler/explore/FR/lyon');
    expect(dataLayer.slice(3)).toHaveLength(2);
  });

  it('counts a back or forward navigation once', () => {
    const { service, router, location, dataLayer } = setup();
    router.navigated = true;
    router.url = '/traveler/trips';
    service.init();
    // The browser reports the new URL before the router starts navigating.
    location.onUrlChange.mock.calls[0][0]('/about');
    router.events.next(new NavigationEnd(2, '/about', '/about'));
    router.events.next(new NavigationEnd(3, '/traveler/trips', '/traveler/trips'));
    expect(dataLayer.slice(3).map((command) => Array.from(command)[2].page_title)).toEqual([
      'My Trips',
      'About',
      'My Trips',
    ]);
  });

  it.each([
    { hostname: 'localhost', production: true, gaId: 'G-TEST123456' },
    { hostname: 'traveltracker.online', production: false, gaId: 'G-TEST123456' },
    { hostname: 'traveltracker.online', production: true, gaId: '' },
  ])(
    'skips tracking on $hostname with production=$production and ID "$gaId"',
    ({ hostname, production, gaId }) => {
      Object.assign(environment, { production, gaId });
      const { service, head, dataLayer } = setup(hostname);
      service.init();
      expect(head.querySelector('script')).toBeNull();
      expect(dataLayer).toHaveLength(0);
    }
  );
});
