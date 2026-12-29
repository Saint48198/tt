import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { catchError, EMPTY, filter, Observable, switchMap, tap } from 'rxjs';
import {
  VisitDateDialogComponent,
  VisitDateDialogData,
  VisitDateDialogResult,
} from '../components/visit-date-dialog/visit-date-dialog.component';

export type VisitedType = 'country' | 'state' | 'city' | 'attraction';

@Injectable({ providedIn: 'root' })
export class VisitsService {
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);

  /** Lets the signed-in user change their own visited date. Emits once it is saved. */
  editDate(type: VisitedType, place: VisitDateDialogData & { id: number }): Observable<unknown> {
    return this.dialog
      .open<VisitDateDialogComponent, VisitDateDialogData, VisitDateDialogResult>(
        VisitDateDialogComponent,
        { data: place, width: '420px' }
      )
      .afterClosed()
      .pipe(
        // Cancel closes the dialog with an empty string, and Escape with undefined.
        filter((result) => !!result),
        switchMap((result) => this.http.put(`/api/visits/${type}/${place.id}`, result)),
        tap(() => this.snackBar.open('Visited date saved', 'Close', { duration: 3000 })),
        catchError((err) => {
          this.snackBar.open(err?.error?.error || 'Failed to save the visited date', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          return EMPTY;
        })
      );
  }
}
