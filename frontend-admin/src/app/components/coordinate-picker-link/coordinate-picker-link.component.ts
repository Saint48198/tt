import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  output,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { CoordinatePickerDialogComponent, MapCoordinates } from '@shared/components';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-coordinate-picker-link',
  imports: [MatIconModule],
  template: `
    <button type="button" class="coordinate-picker-link" (click)="open()" [disabled]="disabled()">
      <mat-icon>map</mat-icon>
      <span>Pick on map</span>
    </button>
  `,
  styleUrl: './coordinate-picker-link.component.scss',
})
export class CoordinatePickerLinkComponent {
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  readonly center = input<[number, number] | null>(null);
  readonly disabled = input(false);
  readonly coordinatesChange = output<MapCoordinates>();

  protected open(): void {
    const center = this.center();
    const data =
      center && Math.abs(center[0]) <= 90 && Math.abs(center[1]) <= 180
        ? { lat: center[0], lng: center[1] }
        : null;

    this.dialog
      .open<CoordinatePickerDialogComponent, MapCoordinates | null, MapCoordinates>(
        CoordinatePickerDialogComponent,
        { data, width: '720px', maxWidth: 'calc(100vw - 32px)' }
      )
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((coordinates) => {
        if (coordinates && (coordinates.lat !== data?.lat || coordinates.lng !== data?.lng)) {
          this.coordinatesChange.emit(coordinates);
        }
      });
  }
}
