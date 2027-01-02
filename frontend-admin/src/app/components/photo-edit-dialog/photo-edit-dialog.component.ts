import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTabsModule } from '@angular/material/tabs';
import {
  Observable,
  catchError,
  filter,
  forkJoin,
  map,
  of,
  switchMap,
  tap,
  throwError,
} from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { AdminPhoto } from '../../interfaces';
import { PhotosService } from '../../services/photos.service';
import { CitiesService } from '../../services/cities.service';
import { AttractionsService } from '../../services/attractions.service';
import { StatesService } from '../../services/states.service';
import { AuthService, UserPayload } from '@shared/services';
import { DetailsTabComponent } from './details-tab/details-tab.component';
import { EntityTabComponent } from './entity-tab/entity-tab.component';
import { LocationTabComponent } from './location-tab/location-tab.component';
import { InfoTabComponent } from './info-tab/info-tab.component';
import { ImageLoaderComponent } from '@shared/components';
import { PhotoEditStateService } from './photo-edit-state.service';
import {
  ConfirmDialogComponent,
  ConfirmDialogData,
} from '../confirm-dialog/confirm-dialog.component';

export interface PhotoEditDialogData {
  photo: AdminPhoto;
}

export interface PhotoEditDialogResult {
  updated: boolean;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-photo-edit-dialog',
  providers: [PhotoEditStateService],
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatTabsModule,
    DetailsTabComponent,
    EntityTabComponent,
    LocationTabComponent,
    InfoTabComponent,
    ImageLoaderComponent,
  ],
  templateUrl: './photo-edit-dialog.component.html',
  styleUrl: './photo-edit-dialog.component.scss',
})
export class PhotoEditDialogComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<PhotoEditDialogComponent>);
  private readonly data: PhotoEditDialogData = inject(MAT_DIALOG_DATA);
  private readonly photosService = inject(PhotosService);
  private readonly citiesService = inject(CitiesService);
  private readonly attractionsService = inject(AttractionsService);
  private readonly statesService = inject(StatesService);
  private readonly authService = inject(AuthService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  readonly state = inject(PhotoEditStateService);

  private currentUser: UserPayload | null = null;

  get photo(): AdminPhoto {
    return this.state.photo();
  }

  ngOnInit(): void {
    this.state.init(this.data.photo);

    // Prevent the dialog from closing on backdrop click or Escape key
    this.dialogRef.disableClose = true;

    // Intercept backdrop clicks
    this.dialogRef
      .backdropClick()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.tryClose());

    // Intercept Escape key
    this.dialogRef
      .keydownEvents()
      .pipe(
        filter((e) => e.key === 'Escape'),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => this.tryClose());

    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((u) => (this.currentUser = u));

    // Auto-populate state from keywords if state is not already set
    this.autoPopulateStateFromKeywords();
  }

  /** Attempt to close — prompts for confirmation if there are unsaved changes. */
  private tryClose(): void {
    if (!this.state.hasChanges()) {
      this.dialogRef.close({ updated: false });
      return;
    }

    const data: ConfirmDialogData = {
      title: 'Discard Changes?',
      message: 'You have unsaved changes. Are you sure you want to close without saving?',
      confirmText: 'Discard',
      cancelText: 'Keep Editing',
      icon: 'warning',
      color: 'warn',
    };

    this.dialog
      .open(ConfirmDialogComponent, {
        data,
        width: '420px',
        disableClose: true,
        autoFocus: false,
        panelClass: 'confirm-dialog-panel',
      })
      .afterClosed()
      .pipe(
        filter((confirmed) => confirmed === true),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => this.dialogRef.close({ updated: false }));
  }

  /**
   * Parse the photo's tags/keywords looking for a match against known states.
   * If found and stateId is not already set, populate it automatically.
   */
  private autoPopulateStateFromKeywords(): void {
    if (this.state.stateId() != null) return;

    const tags = this.state.tags();
    if (!tags || tags.length === 0) return;

    this.statesService
      .getAllStates('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((res) => {
        // Filter by country if one is set
        const countryId = this.state.countryId();
        const states = countryId
          ? res.states.filter((s) => Number(s.country_id) === Number(countryId))
          : res.states;

        // Normalize tags for comparison
        const normalizedTags = tags.map((t) => t.trim().toLowerCase());

        // Try to find a state whose name or abbreviation matches a keyword
        const match = states.find(
          (s) =>
            normalizedTags.includes(s.name.toLowerCase()) ||
            (s.abbr && normalizedTags.includes(s.abbr.toLowerCase()))
        );

        if (match && this.state.stateId() == null) {
          this.state.stateId.set(match.id);
        }
      });
  }

  // ── Save ──
  /** Add the picked places that are not in our list yet, and link them to the photo. */
  private addNewPlaces(): Observable<unknown> {
    const city = this.state.newCity();
    const attraction = this.state.newAttraction();
    return forkJoin([
      city
        ? this.idOf(
            city.details
              ? this.citiesService.createCity(city.details)
              : this.citiesService.addSuggestedCity({ place_id: city.place_id })
          ).pipe(tap((id) => this.state.linkCity(id, city.name)))
        : of(null),
      attraction
        ? this.idOf(
            attraction.details
              ? this.attractionsService.createAttraction(attraction.details)
              : this.attractionsService.addSuggestedAttraction({ place_id: attraction.place_id })
          ).pipe(tap((id) => this.state.linkAttraction(id, attraction.name)))
        : of(null),
    ]);
  }

  /** The id of the added place, or of the same place that was in our list already. */
  private idOf(added: Observable<{ id?: number }>): Observable<number> {
    return added.pipe(
      catchError((error: HttpErrorResponse) =>
        error.status === 409 && error.error?.id
          ? of({ id: error.error.id as number })
          : throwError(() => error)
      ),
      map(({ id }) => {
        if (id === undefined) throw new Error('The added place has no id.');
        return id;
      })
    );
  }

  save(): void {
    const problem = this.state.cityProblem() || this.state.attractionProblem();
    if (problem) {
      this.snackBar.open(problem, 'Close', { duration: 5000 });
      return;
    }

    const photo = this.state.photo();
    const caption = this.state.caption();
    const tags = this.state.tags();
    const latitude = this.state.latitude();
    const longitude = this.state.longitude();
    const stateId = this.state.stateId();

    if (!photo.in_database || photo.id == null) {
      // Photo only in Cloudinary — needs at least one entity to add to DB
      if (
        !this.state.cityId() &&
        !this.state.attractionId() &&
        !this.state.newCity() &&
        !this.state.newAttraction()
      ) {
        this.snackBar.open(
          'Select at least a city or attraction to add this photo to the database',
          'Close',
          {
            duration: 5000,
          }
        );
        return;
      }

      this.state.saving.set(true);
      this.addNewPlaces()
        .pipe(
          switchMap(() =>
            this.photosService.addPhotoToDb({
              photo_id: photo.photo_id,
              url: photo.url,
              caption: caption || null,
              city_id: this.state.cityId(),
              attraction_id: this.state.attractionId(),
              state_id: stateId,
              user_id: this.currentUser?.id,
              latitude,
              longitude,
              tags,
            })
          )
        )
        .subscribe({
          next: () => {
            this.snackBar.open('Photo added to database', 'Close', { duration: 3000 });
            this.state.saving.set(false);
            this.dialogRef.close({ updated: true });
          },
          error: (err) => {
            this.snackBar.open(err?.error?.error || 'Failed to save', 'Close', { duration: 5000 });
            this.state.saving.set(false);
          },
        });
      return;
    }

    // Photo exists in DB — update
    this.state.saving.set(true);
    const photoId = photo.id;
    this.addNewPlaces()
      .pipe(
        switchMap(() =>
          this.photosService.updatePhoto(photoId, {
            caption: caption || null,
            tags,
            city_id: this.state.cityId(),
            attraction_id: this.state.attractionId(),
            state_id: stateId,
            country_id: this.state.countryId(),
            latitude,
            longitude,
          })
        )
      )
      .subscribe({
        next: () => {
          this.snackBar.open('Photo updated successfully', 'Close', { duration: 3000 });
          this.state.saving.set(false);
          this.dialogRef.close({ updated: true });
        },
        error: (err) => {
          this.snackBar.open(err?.error?.error || 'Failed to update photo', 'Close', {
            duration: 5000,
          });
          this.state.saving.set(false);
        },
      });
  }

  cancel(): void {
    this.tryClose();
  }
}
