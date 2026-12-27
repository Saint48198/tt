import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { provideNativeDateAdapter } from '@angular/material/core';
import { MatDatepicker, MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

const MONTH_YEAR: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit' };
const MONTH_YEAR_FORMATS = {
  // Not used: the date is picked, because typed months are not parsed reliably.
  parse: { dateInput: null },
  display: {
    dateInput: MONTH_YEAR,
    monthYearLabel: { year: 'numeric', month: 'short' },
    dateA11yLabel: { year: 'numeric', month: 'long' },
    monthYearA11yLabel: { year: 'numeric', month: 'long' },
  },
};

export interface VisitDateDialogData {
  name: string;
  last_visited?: string;
}

/** The first day of the chosen month as YYYY-MM-DD, or null for no visit */
export interface VisitDateDialogResult {
  last_visited: string | null;
}

/** Asks for the month in which the signed-in user last visited a place. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-visit-date-dialog',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatDatepickerModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  templateUrl: './visit-date-dialog.component.html',
  styleUrl: './visit-date-dialog.component.scss',
  // On the component itself, because the calendar opens outside the dialog.
  providers: [provideNativeDateAdapter(MONTH_YEAR_FORMATS)],
})
export class VisitDateDialogComponent {
  private readonly dialogRef =
    inject<MatDialogRef<VisitDateDialogComponent, VisitDateDialogResult>>(MatDialogRef);
  readonly data = inject<VisitDateDialogData>(MAT_DIALOG_DATA);
  readonly date = new FormControl<Date | null>(this.initialMonth());

  private initialMonth(): Date | null {
    if (!this.data.last_visited) return null;
    const [year, month] = this.data.last_visited.split('-');
    return new Date(+year, +month - 1, 1);
  }

  onMonthSelected(month: Date, picker: MatDatepicker<Date>): void {
    this.date.setValue(new Date(month.getFullYear(), month.getMonth(), 1));
    picker.close();
  }

  save(): void {
    const date = this.date.value;
    const month = date && String(date.getMonth() + 1).padStart(2, '0');
    this.dialogRef.close({ last_visited: date && `${date.getFullYear()}-${month}-01` });
  }
}
