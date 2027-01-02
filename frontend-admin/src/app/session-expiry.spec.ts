import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import {
  adminGuard,
  AuthService,
  provideSessionWatch,
  sessionExpiryInterceptor,
} from '@shared/services';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { unsavedChangesGuard } from './guards/unsaved-changes.guard';

@Component({ standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
class PageComponent {}

@Component({ standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
class EditedPageComponent {
  hasUnsavedChanges = () => true;
}

const inOneHour = () => Math.floor(Date.now() / 1000) + 3600;
function tokenFor(exp: number, username = 'admin'): string {
  const payload = btoa(JSON.stringify({ id: 1, username, roles: ['admin'], exp }));
  return `header.${payload.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.signature`;
}

describe('Expired sessions', () => {
  let api: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    localStorage.removeItem('auth_token');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', component: PageComponent },
          { path: 'photos', component: PageComponent, canActivate: [adminGuard] },
        ]),
        provideHttpClient(withInterceptors([sessionExpiryInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    api = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
  });
  afterEach(() => {
    api.verify();
    localStorage.removeItem('auth_token');
  });

  async function reject(url: string, error: string) {
    TestBed.inject(HttpClient)
      .get(url)
      .subscribe({ error: () => undefined });
    api.expectOne(url).flush({ error }, { status: 401, statusText: 'Unauthorized' });
    await TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
  }

  it('does not restore an expired token and sends protected pages to login', async () => {
    localStorage.setItem('auth_token', tokenFor(1));
    expect(TestBed.inject(AuthService).currentUser).toBeNull();
    await router.navigateByUrl('/photos');
    expect(router.url).toBe('/login?returnUrl=photos');
    expect(localStorage.getItem('auth_token')).toBeNull();
  });

  it('accepts a current token that uses the URL-safe alphabet', async () => {
    const token = tokenFor(inOneHour(), 'a?>~?>~');
    expect(token).toMatch(/[-_]/);
    localStorage.setItem('auth_token', token);
    await router.navigateByUrl('/photos');
    expect(router.url).toBe('/photos');
  });

  it('opens login once when the server rejects the session, and remembers the page', async () => {
    localStorage.setItem('auth_token', tokenFor(inOneHour()));
    await router.navigateByUrl('/photos?page=2');
    await reject('/api/photos/all', 'Unauthorized');
    expect(router.url).toBe('/login?returnUrl=%2Fphotos%3Fpage%3D2');
    expect(TestBed.inject(AuthService).currentUser).toBeNull();
    await reject('/api/photos/all', 'Unauthorized');
    expect(router.url).toBe('/login?returnUrl=%2Fphotos%3Fpage%3D2');
  });

  it.each([
    ['/api/login', 'Invalid credentials'],
    ['/api/users/1/password', 'Current password is incorrect'],
  ])('keeps the session after a 401 from %s', async (url, error) => {
    localStorage.setItem('auth_token', tokenFor(inOneHour()));
    await router.navigateByUrl('/photos');
    await reject(url, error);
    expect(router.url).toBe('/photos');
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
  });
});

describe('A page left open when the session ends', () => {
  let router: Router;

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
    localStorage.removeItem('auth_token');
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    localStorage.removeItem('auth_token');
  });

  async function open(url: string, token = tokenFor(inOneHour())) {
    localStorage.setItem('auth_token', token);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', component: PageComponent },
          { path: 'photos', component: PageComponent, canActivate: [adminGuard] },
          {
            path: 'edit',
            component: EditedPageComponent,
            canActivate: [adminGuard],
            canDeactivate: [unsavedChangesGuard],
          },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        provideSessionWatch(),
      ],
    });
    router = TestBed.inject(Router);
    TestBed.createComponent(App).detectChanges();
    void router.navigateByUrl(url);
    await vi.advanceTimersByTimeAsync(10);
    expect(router.url).toBe(url);
  }

  const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);

  it('opens login at the expiry time, closes dialogs and remembers the page', async () => {
    await open('/photos?page=2');
    TestBed.inject(MatDialog).open(PageComponent);
    await minutes(59);
    expect(router.url).toBe('/photos?page=2');
    await minutes(2);
    expect(router.url).toBe('/login?returnUrl=%2Fphotos%3Fpage%3D2');
    expect(TestBed.inject(AuthService).currentUser).toBeNull();
    expect(TestBed.inject(MatDialog).openDialogs).toHaveLength(0);
  });

  it('follows a newer session from another tab', async () => {
    await open('/photos');
    await minutes(30);
    localStorage.setItem('auth_token', tokenFor(inOneHour()));
    await minutes(45);
    expect(router.url).toBe('/photos');
    await minutes(16);
    expect(router.url).toBe('/login?returnUrl=%2Fphotos');
  });

  it('notices on return that the session ended while the computer slept', async () => {
    await open('/photos');
    vi.setSystemTime(Date.now() + 2 * 3_600_000); // Moves the clock without running timers
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(10);
    expect(router.url).toBe('/login?returnUrl=%2Fphotos');
  });

  it('leaves when another tab signs out', async () => {
    await open('/photos');
    localStorage.removeItem('auth_token');
    window.dispatchEvent(new Event('storage'));
    await vi.advanceTimersByTimeAsync(10);
    expect(router.url).toBe('/login?returnUrl=%2Fphotos');
  });

  it('asks before dropping unsaved changes', async () => {
    await open('/edit');
    await minutes(61);
    expect(router.url).toBe('/edit');
    const [prompt] = TestBed.inject(MatDialog).openDialogs;
    expect(document.body.textContent).toContain('Session Expired');
    prompt.close(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(router.url).toBe('/login?returnUrl=%2Fedit');
  });
});
