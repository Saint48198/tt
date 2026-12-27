import { Injectable, Provider } from '@angular/core';
import {
  DateAdapter,
  MAT_DATE_FORMATS,
  MatDateFormats,
  NativeDateAdapter,
} from '@angular/material/core';

const MONTH_YEAR_FORMATS: MatDateFormats = {
  parse: { dateInput: null },
  display: {
    dateInput: { year: 'numeric', month: '2-digit' },
    monthYearLabel: { year: 'numeric', month: 'short' },
    dateA11yLabel: { year: 'numeric', month: 'long' },
    monthYearA11yLabel: { year: 'numeric', month: 'long' },
  },
};

/**
 * Reads typed months as the first day of that month. The native adapter rejects
 * 05/2024, and takes 2024-05 as UTC, which is the month before in the Americas.
 */
@Injectable()
export class MonthYearDateAdapter extends NativeDateAdapter {
  override parse(value: unknown): Date | null {
    const text = String(value ?? '').trim();
    if (!text) return null;
    // 05/2024 or 5/1/2024, and 2024-05 or 2024-05-01
    const monthFirst = /^(\d{1,2})[/-](?:\d{1,2}[/-])?(\d{4})$/.exec(text);
    const yearFirst = /^(\d{4})[/-](\d{1,2})(?:[/-]\d{1,2})?$/.exec(text);
    const month = Number(monthFirst?.[1] ?? yearFirst?.[2]);
    const year = Number(monthFirst?.[2] ?? yearFirst?.[1]);
    return month >= 1 && month <= 12 && year >= 1000
      ? new Date(year, month - 1, 1)
      : this.invalid();
  }
}

/** For the `providers` of a component with a month and year date field */
export function provideMonthYearDates(): Provider[] {
  return [
    { provide: DateAdapter, useClass: MonthYearDateAdapter },
    { provide: MAT_DATE_FORMATS, useValue: MONTH_YEAR_FORMATS },
  ];
}
