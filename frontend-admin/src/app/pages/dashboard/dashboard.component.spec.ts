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

  it('revokes a member session when admin sign-in is denied', async () => {
    const fixture = TestBed.createComponent(LoginComponent);
    const login = fixture.componentInstance;
    login.loginForm.patchValue({ username: 'fixture', password: 'example' });
    login.onSubmit();
    loginResponse(['user']);
    expect(login.isLoading()).toBe(true);
    http.expectOne('/api/logout').flush({});
    await fixture.whenStable();
    expect(auth.currentUser).toBeNull();
    expect(login.isLoading()).toBe(false);
    expect(login.errorMessage()).toMatch(/denied/i);
  });

  it('keeps the session and explains when the sign-out after a denied sign-in fails', async () => {
    const fixture = TestBed.createComponent(LoginComponent);
    const login = fixture.componentInstance;
    login.loginForm.patchValue({ username: 'fixture', password: 'example' });
    login.onSubmit();
    loginResponse(['user']);
    http.expectOne('/api/logout').error(new ProgressEvent('error'));
    await fixture.whenStable();
    expect(auth.currentUser).not.toBeNull();
    expect(login.isLoading()).toBe(false);
    expect(login.errorMessage()).toBe('Access denied. Sign out failed. Please try again.');
  });

  it('finishes the sign-out when the sign-in page is closed meanwhile', async () => {
    const fixture = TestBed.createComponent(LoginComponent);
    fixture.componentInstance.loginForm.patchValue({ username: 'fixture', password: 'example' });
    fixture.componentInstance.onSubmit();
    loginResponse(['user']);
    fixture.destroy();
    http.expectOne('/api/logout').flush({});
    await TestBed.inject(ApplicationRef).whenStable();
    expect(auth.currentUser).toBeNull();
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
