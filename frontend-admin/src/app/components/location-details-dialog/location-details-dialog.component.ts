import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { map } from 'rxjs';
import { Country, State } from '../../interfaces';
import { LocationFieldsComponent } from '../location-fields/location-fields.component';

export interface LocationDetails {
  country_id: number | null;
  /** Of a place that is in one state */
  state_id?: number | null;
  /** Of a place that can be in several states */
  state_ids?: number[];
  lat: number | null;
  lng: number | null;
}

export interface LocationDetailsDialogData {
  /** What is edited, such as "city" */
  type: string;
  /** Used to look up the coordinates */
  name: string;
  details: LocationDetails;
  countries: Country[];
  states: State[];
}

/** Edits the country, state and coordinates of a place. Returns nothing on cancel. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-location-details-dialog',
  imports: [MatButtonModule, MatDialogModule, LocationFieldsComponent],
  templateUrl: './location-details-dialog.component.html',
  styleUrl: './location-details-dialog.component.scss',
})
export class LocationDetailsDialogComponent {
  private readonly dialogRef =
    inject<MatDialogRef<LocationDetailsDialogComponent, LocationDetails>>(MatDialogRef);
  readonly data = inject<LocationDetailsDialogData>(MAT_DIALOG_DATA);
  readonly form: FormGroup = inject(FormBuilder).group({
    country_id: [this.data.details.country_id, [Validators.required]],
    ...(this.data.details.state_ids
      ? { state_ids: [this.data.details.state_ids] }
      : { state_id: [this.data.details.state_id ?? null] }),
    lat: [this.data.details.lat, [Validators.required]],
    lng: [this.data.details.lng, [Validators.required]],
  });
  readonly invalid = toSignal(this.form.statusChanges.pipe(map(() => this.form.invalid)), {
    initialValue: this.form.invalid,
  });

  save(): void {
    if (this.form.valid) this.dialogRef.close(this.form.value);
  }
}
