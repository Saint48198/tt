# Captcha

`<lib-captcha>` is a form control backed by [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/).
A form needs both parts below. Without the API check, the captcha protects nothing.

The public and admin sign-in forms use it, with the action `login`. They share `POST /api/login`.

## 1. The form

Import `CaptchaComponent` from `@shared/components`, add a control, and place the component:

```ts
form = this.fb.group({
  message: ['', Validators.required],
  captcha: [''],
});
```

```html
<lib-captcha formControlName="captcha" action="contact" />
```

The form is invalid until the visitor passes. `[(ngModel)]` works too.

Send the token with the request, and reset the control when the request fails. Each token works once.

```ts
const { captcha, ...body } = this.form.getRawValue();
this.http.post('/api/contact', body, { headers: captchaHeaders(captcha) }).subscribe({
  error: () => this.form.controls.captcha.reset(),
});
```

## 2. The API route

```ts
import { requireCaptcha } from '../utils/captcha';

router.post('/api/contact', requireCaptcha('contact'), handler);
```

Use the same action name in both places: up to 32 letters, digits, `_` or `-`.

## Settings

The API reads `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. The site gets the site key from
`GET /api/captcha`, so changing keys needs an API restart but no new build.

| Keys set | Result                                                  |
| -------- | ------------------------------------------------------- |
| Both     | Captcha is on                                           |
| Neither  | Captcha is off, nothing is shown, and requests go ahead |
| Only one | Forms with a captcha are refused with a 503             |

If Cloudflare can't be reached, forms with a captcha are refused with a 503. Clearing both keys and
restarting the API turns the captcha off.

`.env.example` has Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
for local use. They let everyone through, so the live site needs real ones.
