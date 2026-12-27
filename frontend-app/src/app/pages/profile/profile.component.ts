import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '@shared/services';
import { User } from '@shared/types';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-profile',
  imports: [ReactiveFormsModule],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.scss',
})
export class ProfileComponent {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  readonly member = this.auth.currentUser;
  readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(255)]],
    instagram: ['', Validators.maxLength(255)],
    portfolio_url: ['', Validators.maxLength(1000)],
  });
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly saved = signal(false);

  constructor() {
    this.load();
  }

  load(): void {
    if (!this.member) return;
    this.error.set('');
    this.loadFailed.set(false);
    this.loading.set(true);
    this.http
      .get<User>(`/api/users/${this.member.id}`)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (user) => {
          this.form.reset({
            email: user.email,
            instagram: user.instagram ?? '',
            portfolio_url: user.portfolio_url ?? '',
          });
          this.loading.set(false);
        },
        error: () => {
          this.loadFailed.set(true);
          this.error.set('Could not load your profile. Please try again.');
          this.loading.set(false);
        },
      });
  }

  save(): void {
    if (!this.member || this.form.invalid || this.saving() || this.loading() || this.loadFailed())
      return;
    const { email, instagram, portfolio_url } = this.form.getRawValue();
    const changes = { email, instagram: instagram.trim(), portfolio_url: portfolio_url.trim() };
    this.error.set('');
    this.saved.set(false);
    this.saving.set(true);
    this.http
      .put(`/api/users/${this.member.id}`, changes)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.form.reset(changes);
          this.saving.set(false);
          this.saved.set(true);
        },
        error: () => {
          this.saving.set(false);
          this.error.set('Could not save your profile. Please try again.');
        },
      });
  }
}
