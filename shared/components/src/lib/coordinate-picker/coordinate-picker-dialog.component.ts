import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { Util } from 'leaflet';
import { MapComponent } from '../map/map.component';

export interface MapCoordinates {
  lat: number;
  lng: number;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'lib-coordinate-picker-dialog',
  imports: [DecimalPipe, MapComponent, MatButtonModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title>Select coordinates</h2>
    <mat-dialog-content>
      <p>Click or tap the map to place a pin.</p>
      <lib-map
        [center]="center"
        [zoom]="zoom"
        [markers]="markers()"
        height="min(45dvh, 420px)"
        [enableClick]="true"
        [enableScrollZoom]="false"
        (mapClick)="select($event)"
      />
      <p aria-live="polite" class="coordinates">
        @if (coordinates(); as point) {
          Latitude {{ point.lat | number: '1.0-6' }}, Longitude {{ point.lng | number: '1.0-6' }}
        } @else {
          No location selected
        }
      </p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button
        mat-flat-button
        type="button"
        [disabled]="!coordinates()"
        [mat-dialog-close]="coordinates()"
      >
        Use coordinates
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .coordinates {
      margin: 0.75rem 0 0;
    }
  `,
})
export class CoordinatePickerDialogComponent {
  private readonly initial = inject<MapCoordinates | null>(MAT_DIALOG_DATA);
  private readonly selection = signal(this.initial);

  protected readonly center: [number, number] = this.initial
    ? [this.initial.lat, this.initial.lng]
    : [20, 0];
  protected readonly zoom = this.initial ? 5 : 2;
  protected readonly markers = computed(() => {
    const point = this.selection();
    return point ? [point] : [];
  });
  protected readonly coordinates = computed(() => {
    const point = this.selection();
    return point ? { lat: point.lat, lng: Util.wrapNum(point.lng, [-180, 180], true) } : null;
  });

  protected select(point: MapCoordinates): void {
    this.selection.set(point);
  }
}
