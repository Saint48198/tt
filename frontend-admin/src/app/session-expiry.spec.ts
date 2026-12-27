import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { adminGuard, AuthService, sessionExpiryInterceptor } from '@shared/services';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

@Component({ standalone: true, changeDetection: ChangeDetectionStrategy.OnPush, template: '' })
class PageComponent {}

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
