import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Subject, defer, of, throwError } from 'rxjs';
import { CaptchaComponent, captchaHeaders } from './captcha.component';
import { CaptchaLoaderService, TurnstileOptions } from './captcha-loader.service';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, CaptchaComponent],
  template: `
    <form [formGroup]="form">
      <lib-captcha formControlName="captcha" action="contact" />
      <button type="submit" [disabled]="form.invalid">Send</button>
    </form>
  `,
})
class HostComponent {
  form = inject(FormBuilder).group({ captcha: [''] });
}

describe('CaptchaComponent', () => {
  const turnstile = { render: jest.fn(), reset: jest.fn(), remove: jest.fn() };
  const scriptRequested = jest.fn();
  const loader = { siteKey: jest.fn(), turnstile$: defer(() => scriptRequested()) };
  let fixture: ComponentFixture<HostComponent>;

  const options = (): TurnstileOptions => turnstile.render.mock.lastCall[1];
  const page = () => fixture.nativeElement as HTMLElement;
  const sendDisabled = () =>
    (page().querySelector('button[type=submit]') as HTMLButtonElement).disabled;

  async function settle() {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }

  async function create() {
    fixture = TestBed.createComponent(HostComponent);
    await settle();
  }

  beforeEach(() => {
    jest.resetAllMocks();
    turnstile.render.mockReturnValue('widget-1');
    loader.siteKey.mockReturnValue(of('site-key'));
    scriptRequested.mockReturnValue(of(turnstile));
    TestBed.configureTestingModule({
      providers: [{ provide: CaptchaLoaderService, useValue: loader }],
    });
  });

  it('keeps the form invalid until the visitor passes, then again once the token expires', async () => {
    await create();
    expect(options()).toMatchObject({ sitekey: 'site-key', action: 'contact' });
    expect(sendDisabled()).toBe(true);

    options().callback('token-1');
    await settle();
    expect(fixture.componentInstance.form.value.captcha).toBe('token-1');
    expect(sendDisabled()).toBe(false);

    options()['expired-callback']();
    await settle();
    expect(sendDisabled()).toBe(true);
  });

  it('starts a new check when the control is reset', async () => {
    await create();
    options().callback('token-1');
    fixture.componentInstance.form.controls.captcha.reset();
    await settle();
    expect(turnstile.reset).toHaveBeenCalledWith('widget-1');
    expect(fixture.componentInstance.form.invalid).toBe(true);
  });

  it('shows nothing and leaves the form valid when the captcha is off', async () => {
    loader.siteKey.mockReturnValue(of(null));
    await create();
    expect(scriptRequested).not.toHaveBeenCalled();
    expect((page().querySelector('lib-captcha') as HTMLElement).hidden).toBe(true);
    expect(sendDisabled()).toBe(false);
  });

  it('explains a loading failure and recovers with the retry button', async () => {
    scriptRequested.mockReturnValueOnce(throwError(() => new Error('blocked')));
    await create();
    expect(page().querySelector('[role=alert]')).not.toBeNull();
    expect(sendDisabled()).toBe(true);

    (page().querySelector('[role=alert] button') as HTMLButtonElement).click();
    await settle();
    expect(page().querySelector('[role=alert]')).toBeNull();
    expect(turnstile.render).toHaveBeenCalledTimes(1);
  });

  it('removes the widget with the form', async () => {
    await create();
    fixture.destroy();
    expect(turnstile.remove).toHaveBeenCalledWith('widget-1');
  });

  it('does not add a widget when the form closes before the script loads', async () => {
    const script = new Subject();
    scriptRequested.mockReturnValue(script);
    await create();
    fixture.destroy();
    script.next(turnstile);
    expect(turnstile.render).not.toHaveBeenCalled();
  });

  it('sends the token header only when there is a token', () => {
    expect(captchaHeaders('token-1')).toEqual({ 'X-Captcha-Token': 'token-1' });
    expect(captchaHeaders('')).toEqual({});
  });
});
