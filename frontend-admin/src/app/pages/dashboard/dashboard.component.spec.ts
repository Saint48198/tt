import { ApplicationRef } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { CaptchaLoaderService } from '@shared/components';
import { AuthService } from '@shared/services';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { DashboardComponent } from './dashboard.component';
import { LoginComponent } from '../login/login.component';

describe('Admin session', () => {
  let http: HttpTestingController;
  let auth: AuthService;
  beforeEach(() => {
    localStorage.removeItem('auth_token');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CaptchaLoaderService, useValue: { siteKey: () => of(null) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem('auth_token');
    vi.restoreAllMocks();
  });

  function loginResponse(roles: string[]) {
    const payload = { id: 12, username: 'fixture', roles };
    http
      .expectOne('/api/login')
      .flush({ token: 'test.' + btoa(JSON.stringify(payload)) + '.signature' });
  }

  it('waits for revocation before leaving the admin dashboard', async () => {
    auth.login('fixture', 'example').subscribe();
    loginResponse(['admin']);
    const dashboard = TestBed.runInInjectionContext(() => new DashboardComponent());
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    dashboard.logout();
    const req = http.expectOne('/api/logout');
    expect(req.request.method).toBe('POST');
    expect(req.request.withCredentials).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    expect(auth.hasRole('admin')).toBe(true);
    req.flush({});
    await TestBed.inject(ApplicationRef).whenStable();
    expect(auth.currentUser).toBeNull();
    expect(auth.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/login'], { replaceUrl: true });
  });

  it('keeps a member who is not an admin signed in', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(LoginComponent);
    const login = fixture.componentInstance;
    login.loginForm.patchValue({ username: 'fixture', password: 'example' });
    login.onSubmit();
    loginResponse(['user']);
    await fixture.whenStable();
    expect(auth.isAuthenticated()).toBe(true);
    expect(login.errorMessage()).toBe('');
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('sends one sign-out request for a repeated click', async () => {
    const dashboard = TestBed.runInInjectionContext(() => new DashboardComponent());
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    dashboard.logout();
    dashboard.logout();
    http.expectOne('/api/logout').flush({});
    await TestBed.inject(ApplicationRef).whenStable();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(auth.signingOut()).toBe(false);
  });
});
