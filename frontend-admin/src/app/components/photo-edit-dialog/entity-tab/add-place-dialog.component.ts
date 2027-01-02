import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { EMPTY, catchError, forkJoin, map, of } from 'rxjs';
import { AttractionType } from '../../../interfaces';
import { AttractionsService } from '../../../services/attractions.service';
import { CountriesService } from '../../../services/countries.service';
import { StatesService } from '../../../services/states.service';
import { LocationFieldsComponent } from '../../location-fields/location-fields.component';

export interface AddPlaceDialogData {
  type: 'city' | 'attraction';
  /** What to start with */
  name: string;
  country_id: number | null;
  state_id: number | null;
  lat: number | null;
  lng: number | null;
}

/** A place with the details that were entered. It is not in our list yet. */
export interface EnteredPlace {
  name: string;
  country_id: number;
  country_name: string;
  /** A city has one at most */
  state_ids: number[];
  lat: number;
  lng: number;
  /** Of an attraction */
  type_ids: number[];
}

/** Six decimals is about 10 cm. */
const round = (degrees: number | null) => (degrees === null ? null : Number(degrees.toFixed(6)));

/** Asks for the details of a place that the lookup does not know. Returns nothing on cancel. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-add-place-dialog',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    LocationFieldsComponent,
  ],
  templateUrl: './add-place-dialog.component.html',
  styleUrl: './add-place-dialog.component.scss',
})
export class AddPlaceDialogComponent {
  private readonly dialogRef =
    inject<MatDialogRef<AddPlaceDialogComponent, EnteredPlace>>(MatDialogRef);
  private readonly formBuilder = inject(NonNullableFormBuilder);
  readonly data = inject<AddPlaceDialogData>(MAT_DIALOG_DATA);

  readonly failed = signal(false);
  readonly lists = toSignal(
    forkJoin({
      countries: inject(CountriesService)
        .getAllCountries('name')
        .pipe(map(({ countries }) => countries)),
      states: inject(StatesService)
        .getAllStates('name')
        .pipe(map(({ states }) => states)),
      types:
        this.data.type === 'attraction'
          ? inject(AttractionsService)
              .getAttractionTypes()
              .pipe(map(({ types }) => types))
          : of<AttractionType[]>([]),
    }).pipe(
      catchError(() => {
        this.failed.set(true);
        return EMPTY;
      })
    )
  );

  readonly form = this.formBuilder.group({
    name: [
      this.data.name,
      [Validators.required, Validators.pattern(/\S/), Validators.maxLength(255)],
    ],
    country_id: [this.data.country_id, [Validators.required]],
    ...(this.data.type === 'city'
      ? { state_id: [this.data.state_id] }
      : { state_ids: [this.data.state_id === null ? [] : [this.data.state_id]] }),
    lat: [round(this.data.lat), [Validators.required, Validators.min(-90), Validators.max(90)]],
    lng: [round(this.data.lng), [Validators.required, Validators.min(-180), Validators.max(180)]],
    type_ids: [[] as number[]],
  });
  readonly name = toSignal(this.form.controls.name.valueChanges, { initialValue: this.data.name });
  readonly invalid = toSignal(this.form.statusChanges.pipe(map(() => this.form.invalid)), {
    initialValue: this.form.invalid,
  });

  add(): void {
    const { name, country_id, lat, lng, type_ids, ...states } = this.form.getRawValue();
    const { state_id, state_ids }: { state_id?: number | null; state_ids?: number[] } = states;
    if (this.form.invalid || country_id === null || lat === null || lng === null) return;
    const country = this.lists()?.countries.find(({ id }) => id === country_id);
    this.dialogRef.close({
      name: name.trim(),
      country_id,
      country_name: country?.name ?? '',
      state_ids: state_ids ?? (state_id ? [state_id] : []),
      lat,
      lng,
      type_ids,
    });
  }
}
