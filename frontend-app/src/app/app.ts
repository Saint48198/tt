import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import {
  RouterModule,
  Router,
  NavigationEnd,
  NavigationStart,
  NavigationCancel,
  NavigationError,
} from '@angular/router';
import { AsyncPipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { HeaderComponent, FooterComponent } from '@shared/components';
import { AuthService } from '@shared/services';
import { filter, map, startWith } from 'rxjs';
import { PageViewService } from './services/page-view.service';
import { environment } from '../environments/environment';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterModule, AsyncPipe, HeaderComponent, FooterComponent],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  protected title = 'Travel Tracker';
  protected adminUrl = environment.adminUrl;
  private authService = inject(AuthService);
  private router = inject(Router);
  private pageViewService = inject(PageViewService);

  currentUser$ = this.authService.currentUser$;

  footerLinks = [
    { label: 'About', path: '/about' },
    { label: 'Contact', path: '/contact' },
  ];

  /** True when on a full-screen map page (home or user profile) */
  isLandingPage$ = this.router.events.pipe(
    filter((e) => e instanceof NavigationEnd),
    map((e) => this.isMapRoute((e as NavigationEnd).urlAfterRedirects)),
    startWith(this.isMapRoute(this.router.url))
  );

  /** Nav links are reactive — prefixed with /:username when signed in */
  navLinks$ = this.currentUser$.pipe(
    map((user) => {
      const prefix = user ? `/${user.username}` : '';
      return [
        { label: 'Home', path: prefix || '/' },
        { label: 'Explore', path: `${prefix}/explore` },
        { label: 'My Trips', path: `${prefix}/trips` },
        { label: 'Wish List', path: `${prefix}/wish-list` },
      ];
    })
  );

  /** True while the router is resolving a navigation */
  protected isNavigating = toSignal(
    this.router.events.pipe(
      filter(
        (e) =>
          e instanceof NavigationStart ||
          e instanceof NavigationEnd ||
          e instanceof NavigationCancel ||
          e instanceof NavigationError
      ),
      map((e) => e instanceof NavigationStart),
      startWith(false)
    ),
    { initialValue: false }
  );

  ngOnInit(): void {
    // Start page-view usage tracking
    this.pageViewService.init();

    // Redirect / to /:username whenever a signed-in user lands on root
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe((e) => {
      const user = this.authService.currentUser;
      if (user && (e as NavigationEnd).urlAfterRedirects === '/') {
        this.router.navigate([`/${user.username}`], { replaceUrl: true });
      }
    });

    // Also redirect on initial load — only if the browser URL is truly "/"
    const user = this.authService.currentUser;
    const browserPath = window.location.pathname;
    if (user && browserPath === '/') {
      this.router.navigate([`/${user.username}`], { replaceUrl: true });
    }
  }

  /** Routes that use standard (non-landing) layout even though they are single-segment */
  private static readonly STATIC_ROUTES = new Set(['/about', '/contact', '/login', '/profile']);

  private isMapRoute(url: string): boolean {
    // Root "/" or single-segment "/:username" paths use the full-screen map layout
    // Multi-segment paths like "/:username/explore" use the standard layout
    // Known static routes (e.g. /about) are excluded so the header doesn't overlay content
    // Photo map page also uses full-screen layout
    const basePath = url.split('?')[0];
    if (App.STATIC_ROUTES.has(basePath)) return false;
    if (/^\/[^/]+\/explore\/photo-map$/.test(basePath)) return true;
    return url === '/' || /^\/[^/]+$/.test(url);
  }
}
