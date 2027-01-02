import { DestroyRef, EnvironmentProviders, inject, provideAppInitializer } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { EMPTY, defer, filter, fromEvent, merge, repeat, switchMap } from 'rxjs';
import { AuthService } from '../login/login.service';

/**
 * Opens the login page as soon as the session ends, without waiting for a click or a request.
 * For apps where every page needs a session.
 */
export function provideSessionWatch(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const auth = inject(AuthService);
    const router = inject(Router);

    auth.currentUser$
      .pipe(
        switchMap((user) =>
          user
            ? merge(
                // Repeats because signing in from another tab replaces the session with a later one.
                defer(() => auth.sessionExpiry()).pipe(repeat()),
                // Timers pause while the computer sleeps, so check again when the page is back.
                fromEvent(document, 'visibilitychange'),
                fromEvent(window, 'focus'),
                // Another tab signed out
                fromEvent(window, 'storage')
              )
            : EMPTY
        ),
        filter(() => !auth.isAuthenticated()),
        takeUntilDestroyed(inject(DestroyRef))
      )
      .subscribe(() => {
        auth.clearSession();
        if (router.url.split('?')[0] !== '/login') {
          void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
        }
      });
  });
}
