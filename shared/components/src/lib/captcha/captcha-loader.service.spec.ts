import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { CAPTCHA_LOAD_TIMEOUT_MS, CaptchaLoaderService } from './captcha-loader.service';

describe('CaptchaLoaderService', () => {
  const page = window as { turnstile?: unknown };
  const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[src*="turnstile"]');
  let service: CaptchaLoaderService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CaptchaLoaderService);
  });

  afterEach(() => {
    scripts().forEach((script) => script.remove());
    delete page.turnstile;
  });

  it('reads the site key from the API', () => {
    const received = jest.fn();
    service.siteKey().subscribe(received);
    TestBed.inject(HttpTestingController).expectOne('/api/captcha').flush({ siteKey: 'key' });
    expect(received).toHaveBeenCalledWith('key');
  });

  it('loads the script once for several forms', () => {
    const received = jest.fn();
    service.turnstile$.subscribe(received);
    service.turnstile$.subscribe(received);
    expect(scripts()).toHaveLength(1);

    page.turnstile = { render: jest.fn() };
    scripts()[0].dispatchEvent(new Event('load'));
    service.turnstile$.subscribe(received);
    expect(received.mock.calls).toEqual([[page.turnstile], [page.turnstile], [page.turnstile]]);
    expect(scripts()).toHaveLength(1);
  });

  it('gives up on a script that hangs, so that it can be tried again', () => {
    jest.useFakeTimers();
    const failed = jest.fn();
    service.turnstile$.subscribe({ error: failed });
    jest.advanceTimersByTime(CAPTCHA_LOAD_TIMEOUT_MS);
    jest.useRealTimers();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(scripts()).toHaveLength(0);
  });

  it('loads the script again after a failure', () => {
    const failed = jest.fn();
    service.turnstile$.subscribe({ error: failed });
    scripts()[0].dispatchEvent(new Event('error'));
    expect(failed).toHaveBeenCalledTimes(1);
    expect(scripts()).toHaveLength(0);

    service.turnstile$.subscribe({ error: failed });
    expect(scripts()).toHaveLength(1);
  });
});
