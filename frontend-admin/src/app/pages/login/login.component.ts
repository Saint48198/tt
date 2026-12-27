import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { Observable, map, of, switchMap } from 'rxjs';
import { CaptchaComponent, captchaHeaders } from '@shared/components';
import { AuthService } from '@shared/services';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-login',
  imports: [ReactiveFormsModule, CaptchaComponent],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  loginForm: FormGroup = this.fb.group({
    username: ['', [Validators.required]],
    password: ['', [Validators.required]],
    captcha: [''],
  });

  readonly isLoading = signal(false);
  readonly errorMessage = signal('');

  onSubmit(): void {
    if (this.loginForm.invalid) {
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set('');

    const { username, password, captcha } = this.loginForm.value;

    this.authService
      .login(username, password, captchaHeaders(captcha))
      .pipe(
        // Before switchMap, so that leaving the page does not cancel the sign-out below
        takeUntilDestroyed(this.destroyRef),
        switchMap(() => (this.authService.hasRole('admin') ? of('') : this.denyAccess()))
      )
      .subscribe({
        next: (denied) => {
          if (denied) {
            this.errorMessage.set(denied);
            this.finishAttempt();
            return;
          }
          const returnUrl = this.route.snapshot.queryParams['returnUrl'] || '/';
          this.router.navigateByUrl(returnUrl);
        },
        error: (error) => {
          this.finishAttempt();
          this.errorMessage.set(error?.error?.error || 'Login failed. Please try again.');
        },
      });
  }

  private finishAttempt(): void {
    this.isLoading.set(false);
    this.loginForm.controls['captcha'].reset(); // Each token works once
  }

  /** Ends the session of a user who is not an admin, and returns the message to show. */
  private denyAccess(): Observable<string> {
    return this.authService
      .logout()
      .pipe(
        map((signedOut) =>
          signedOut
            ? 'Access denied. Admin privileges required.'
            : 'Access denied. ' + this.authService.logoutError()
        )
      );
  }
}
