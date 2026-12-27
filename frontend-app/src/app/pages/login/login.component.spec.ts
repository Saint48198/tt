import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CaptchaLoaderService, TurnstileOptions } from '@shared/components';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginComponent } from './login.component';

describe('Public sign-in page', () => {
  const turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
  const siteKey = vi.fn();
  let http: HttpTestingController;
  let fixture: ComponentFixture<LoginComponent>;

  const button = () =>
    fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
  const pass = (token: string) =>
    (turnstile.render.mock.lastCall?.[1] as TurnstileOptions).callback(token);

  async function open() {
    fixture = TestBed.createComponent(LoginComponent);
    fixture.componentInstance.loginForm.patchValue({ username: 'fixture', password: 'example' });
    await fixture.whenStable();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    turnstile.render.mockReturnValue('widget');
    siteKey.mockReturnValue(of('site-key'));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CaptchaLoaderService, useValue: { siteKey, turnstile$: of(turnstile) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('needs a new captcha after a wrong password', async () => {
    await open();
    expect(button().disabled).toBe(true);
    pass('token-1');
    await fixture.whenStable();
    expect(button().disabled).toBe(false);

    button().click();
    const login = http.expectOne('/api/login');
    expect(login.request.headers.get('X-Captcha-Token')).toBe('token-1');
    expect(login.request.body).toEqual({ username: 'fixture', password: 'example' });
    login.flush({ error: 'Invalid credentials' }, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    expect(turnstile.reset).toHaveBeenCalledWith('widget');
    expect(button().disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Invalid credentials');
  });

  it('signs in without a captcha when it is off', async () => {
    siteKey.mockReturnValue(of(null));
    await open();
    expect(button().disabled).toBe(false);
    button().click();
    const login = http.expectOne('/api/login');
    expect(login.request.headers.has('X-Captcha-Token')).toBe(false);
    login.flush({ error: 'Invalid credentials' }, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    expect(button().disabled).toBe(false);
  });
});
