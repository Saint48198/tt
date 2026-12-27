import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { AuthService } from '../login/login.service';

/**
 * Signs the user out locally and opens the login page when the API rejects their session.
 *
 * Only the API's session check answers 401 with "Unauthorized". A failed login or a wrong current
 * password also answers 401, with another message, and is left to the page that sent the request.
 */
export const sessionExpiryInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const token = auth.getToken();

  return next(req).pipe(
    tap({
      error: (error: unknown) => {
        if (
          !req.url.startsWith('/api') ||
          !(error instanceof HttpErrorResponse) ||
          error.status !== 401 ||
          error.error?.error !== 'Unauthorized'
        ) {
          return;
        }
        // Ignore visitors without a session, and late answers to a session already replaced.
        if (!token || token !== auth.getToken()) return;

        auth.clearSession();
        if (router.url.split('?')[0] !== '/login') {
          void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
        }
      },
    })
  );
};
