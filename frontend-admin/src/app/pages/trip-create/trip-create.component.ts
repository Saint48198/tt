import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
  HostListener,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { HasUnsavedChanges } from '@shared/services';
import { TripsService } from '../../services/trips.service';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-trip-create',
  imports: [
    ReactiveFormsModule,
    RouterModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
  ],
  templateUrl: './trip-create.component.html',
  styleUrl: './trip-create.component.scss',
})
export class TripCreateComponent implements HasUnsavedChanges {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly tripsService = inject(TripsService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);

  saving = signal(false);
  private saved = false;

  form: FormGroup = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(255)]],
    notes: [''],
  });

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
    }
  }

  hasUnsavedChanges(): boolean {
    if (this.saved) return false;
    return this.form?.dirty ?? false;
  }

  onSubmit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    const { name, notes } = this.form.value;

    this.tripsService
      .createTrip({ name, notes: notes || undefined })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.saved = true;
          this.snackBar.open('Trip created successfully', 'Close', { duration: 3000 });
          // Navigate to the edit page so the user can build the plan
          this.router.navigate(['/trips', response.id]);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.error || 'Failed to create trip', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.saving.set(false);
        },
      });
  }
}
