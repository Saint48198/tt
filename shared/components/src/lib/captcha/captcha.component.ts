import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  forwardRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ControlValueAccessor,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  ValidationErrors,
  Validator,
} from '@angular/forms';
import { map, of, switchMap, tap } from 'rxjs';
import { CaptchaLoaderService, Turnstile } from './captcha-loader.service';

/** Must match the header in api/src/utils/captcha.ts. */
export const CAPTCHA_HEADER = 'X-Captcha-Token';

/** Request headers for a form with a captcha. Empty when the captcha is off. */
export function captchaHeaders(token: string | null | undefined): Record<string, string> {
  return token ? { [CAPTCHA_HEADER]: token } : {};
}

/** Narrowest space, in pixels, that Cloudflare's full-width widget fits in. */
const FLEXIBLE_MIN_WIDTH = 300;

/**
 * Captcha form control. See README.md in this folder for how to add it to a form.
 *
 * The form stays invalid until the visitor passes the check. When the captcha is off on the
 * server, the component shows nothing and the control is valid.
 */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'lib-captcha',
  templateUrl: './captcha.component.html',
  styleUrl: './captcha.component.scss',
  host: { '[hidden]': 'off()' },
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => CaptchaComponent), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => CaptchaComponent), multi: true },
  ],
})
export class CaptchaComponent implements ControlValueAccessor, Validator {
  /** Names the form, using letters, digits, _ or -. Must match requireCaptcha() in the API. */
  readonly action = input.required<string>();
  readonly theme = input<'light' | 'dark' | 'auto'>('light');

  protected readonly failed = signal(false);
  protected readonly off = signal(false);

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private readonly loader = inject(CaptchaLoaderService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly changeDetector = inject(ChangeDetectorRef);

  private turnstile: Turnstile | null = null;
  private widgetId: string | null = null;
  private token: string | null = null;

  private onChange: (token: string | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;
  private onValidatorChange: () => void = () => undefined;

  constructor() {
    afterNextRender(() => this.load());
    this.destroyRef.onDestroy(() => this.removeWidget());
  }

  /** Forms call this with an empty value on reset, which starts a new check. */
  writeValue(value: string | null): void {
    if (value) return; // Only Cloudflare can supply a token
    this.token = null;
    if (this.widgetId !== null) {
      this.failed.set(false);
      this.turnstile?.reset(this.widgetId);
    }
  }

  registerOnChange(fn: (token: string | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  registerOnValidatorChange(fn: () => void): void {
    this.onValidatorChange = fn;
  }

  validate(): ValidationErrors | null {
    return this.off() || this.token ? null : { captcha: true };
  }

  protected retry(): void {
    this.removeWidget();
    this.setToken(null);
    this.load();
  }

  private load(): void {
    this.failed.set(false);
    this.loader
      .siteKey()
      .pipe(
        switchMap((siteKey) =>
          siteKey
            ? this.loader.turnstile$.pipe(map((turnstile) => ({ turnstile, siteKey })))
            : of(null)
        ),
        // Inside the stream, so that an error from Cloudflare's script shows the retry message.
        tap((ready) => {
          if (ready) this.renderWidget(ready.turnstile, ready.siteKey);
          else this.turnOff();
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({ error: () => this.failed.set(true) });
  }

  private turnOff(): void {
    this.off.set(true);
    this.onValidatorChange();
    this.changeDetector.markForCheck();
  }

  private renderWidget(turnstile: Turnstile, sitekey: string): void {
    this.turnstile = turnstile;
    const element = this.container().nativeElement;
    const clear = () => this.setToken(null);
    const fail = () => {
      this.setToken(null);
      this.failed.set(true);
    };
    const widgetId = turnstile.render(element, {
      sitekey,
      action: this.action(),
      theme: this.theme(),
      size: element.clientWidth < FLEXIBLE_MIN_WIDTH ? 'compact' : 'flexible',
      'response-field': false,
      callback: (token) => {
        this.failed.set(false);
        this.setToken(token);
        this.onTouched();
      },
      'expired-callback': clear,
      'timeout-callback': clear,
      'error-callback': () => {
        fail();
        return true;
      },
      'unsupported-callback': fail,
    });
    if (widgetId === undefined) fail();
    else this.widgetId = widgetId;
  }

  private setToken(token: string | null): void {
    this.token = token;
    this.onChange(token);
    // Cloudflare calls back outside Angular, so the form's own template needs a refresh too.
    this.changeDetector.markForCheck();
  }

  private removeWidget(): void {
    if (this.widgetId !== null) this.turnstile?.remove(this.widgetId);
    this.widgetId = null;
  }
}
