import { DOCUMENT, Location } from '@angular/common';
import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { environment } from '../../environments/environment';

type GoogleTag = (...args: unknown[]) => void;
type AnalyticsWindow = Window & { dataLayer?: IArguments[]; gtag?: GoogleTag };

@Injectable({ providedIn: 'root' })
export class PageViewService {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private started = false;

  init(): void {
    const win: AnalyticsWindow | null = this.document.defaultView;
    const id = environment.gaId;
    if (
      this.started ||
      !environment.production ||
      !id ||
      win?.location.hostname !== 'traveltracker.online'
    )
      return;
    this.started = true;

    // Google reads queued commands as Arguments objects while gtag.js loads.
    const queue = (win.dataLayer ??= []);
    const gtag: GoogleTag = (win.gtag ??= function () {
      // eslint-disable-next-line prefer-rest-params
      queue.push(arguments);
    });
    const settings = {
      send_page_view: false,
      page_location: win.location.origin + '/',
      // Automatic events would otherwise send the tab title, which can name a trip or place.
      page_title: 'Travel Tracker',
      page_referrer: '',
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    };
    // Google's tag configures itself as it loads and ignores our config as a duplicate.
    // Without this earlier set, it sends its own page view with the real address and title.
    gtag('set', settings);
    gtag('js', new Date());
    gtag('config', id, settings);
    const script = this.document.createElement('script');
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id);
    this.document.head.appendChild(script);

    // Back/forward reaches both listeners below, so skip a URL that was just sent.
    // Paging through photos stays on the same page, so its number does not count as a new URL.
    let lastUrl: string | undefined;
    const track = (fullUrl: string) => {
      const url = withoutPageNumber(fullUrl);
      if (url === lastUrl) return;
      lastUrl = url;
      const { path, title } = analyticsPage(url);
      gtag('event', 'page_view', {
        page_location: win.location.origin + path,
        page_title: title,
      });
    };

    if (this.router.navigated) track(this.router.url);
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((event) => {
      if (event instanceof NavigationEnd) track(event.urlAfterRedirects);
    });

    // Explore changes levels using Location.replaceState outside the router.
    const unsubscribe = this.location.onUrlChange((url) => {
      if (this.router.navigated && !this.router.currentNavigation()) track(url);
    });
    this.destroyRef.onDestroy(unsubscribe);
  }
}

function withoutPageNumber(url: string): string {
  const [path, query] = url.split('?');
  const params = new URLSearchParams(query);
  if (!params.has('page')) return url;
  params.delete('page');
  return params.size ? `${path}?${params}` : path;
}

// Only send known page categories. Usernames, trip IDs and search parameters stay local.
function analyticsPage(url: string) {
  const [first, section, ...details] = url.split(/[?#]/)[0].split('/').filter(Boolean);
  if (!first) return { path: '/', title: 'Home' };
  if (!section && ['about', 'contact', 'profile', 'login'].includes(first)) {
    return { path: '/' + first, title: first[0].toUpperCase() + first.slice(1) };
  }
  switch (section) {
    case 'explore':
      if (details[0] === 'photo-map') return { path: '/explore/photo-map', title: 'Photos on Map' };
      if (details.includes('attractions'))
        return { path: '/explore/attractions', title: 'Attractions' };
      return { path: '/explore', title: 'Explore' };
    case 'trips':
      return details.length
        ? { path: '/trips/detail', title: 'Trip Detail' }
        : { path: '/trips', title: 'My Trips' };
    case 'wish-list':
      return { path: '/wish-list', title: 'Wish List' };
    default:
      return { path: '/map', title: 'Profile Map' };
  }
}
