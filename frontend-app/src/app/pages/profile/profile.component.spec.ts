import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CaptchaLoaderService, HeaderComponent } from '@shared/components';
import { AuthService } from '@shared/services';
import { of } from 'rxjs';
import { appRoutes } from '../../app.routes';
import { ProfileComponent } from './profile.component';

describe('Member account menu', () => {
  let http: HttpTestingController;
  let auth: AuthService;
  const member = { id: 17, username: 'traveler', email: 'me@example.test', roles: ['user'] };
  const token = 'test.' + btoa(JSON.stringify(member)) + '.signature';

  beforeEach(() => {
    localStorage.removeItem('auth_token');
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CaptchaLoaderService, useValue: { siteKey: () => of(null) } },
      ],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    localStorage.removeItem('auth_token');
    http.verify();
  });

  function openMenu() {
    auth.login('traveler', 'example').subscribe();
    http.expectOne('/api/login').flush({ token });
    const fixture = TestBed.createComponent(HeaderComponent);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.user-menu-trigger').click();
    fixture.detectChanges();
    return fixture;
  }

  it('routes Profile to the signed-in member and saves only editable fields', async () => {
    const header = openMenu();
    const link = header.nativeElement.querySelector('a[href="/profile"]');
    expect(link.textContent).toContain('Profile');
    const harness = await RouterTestingHarness.create();
    const profile = await harness.navigateByUrl(link.getAttribute('href'), ProfileComponent);
    const get = http.expectOne('/api/users/17');
    expect(get.request.method).toBe('GET');
    get.flush({ ...member, instagram: 'travel', portfolio_url: null });
    harness.detectChanges();
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toBe('Profile');
    expect(
      harness.routeNativeElement?.querySelector<HTMLInputElement>('input[readonly]')?.value
    ).toBe(member.username);
    expect(profile.form.controls.email.value).toBe(member.email);
    profile.form.patchValue({ email: 'bad' });
    profile.save();
    http.expectNone('/api/users/17');
    profile.form.patchValue({
      email: 'new@example.test',
      instagram: '',
      portfolio_url: ' https://example.test ',
    });
    profile.save();
    const put = http.expectOne('/api/users/17');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({
      email: 'new@example.test',
      instagram: '',
      portfolio_url: 'https://example.test',
    });
    put.flush({ message: 'OK' });
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('Profile saved');
  });

  it('redirects signed-out visitors before loading any profile', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/profile');
    expect(TestBed.inject(Router).url).toMatch(/^\/login\?returnUrl=profile$/);
    http.expectNone((req) => req.url.startsWith('/api/users'));
  });

  it('waits for the API to sign out before clearing the member and redirecting', async () => {
    const fixture = openMenu();
    fixture.nativeElement.querySelector('.logout-btn').click();
    const req = http.expectOne('/api/logout');
    expect(req.request.method).toBe('POST');
    expect(req.request.withCredentials).toBe(true);
    expect(auth.currentUser?.id).toBe(17);
    expect(auth.getToken()).toBe(token);
    expect(TestBed.inject(Router).url).not.toBe('/login');
    req.flush({});
    await fixture.whenStable();
    expect(auth.currentUser).toBeNull();
    expect(auth.getToken()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('keeps sign out available for retry if the server is unreachable', async () => {
    const fixture = openMenu();
    const button = fixture.nativeElement.querySelector('.logout-btn');
    button.click();
    button.click();
    http.expectOne('/api/logout').error(new ProgressEvent('error'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain('try again');
    expect(auth.getToken()).toBe(token);
    expect(button.disabled).toBe(false);
    button.click();
    http.expectOne('/api/logout').flush({});
    await fixture.whenStable();
    expect(auth.getToken()).toBeNull();
  });
});
