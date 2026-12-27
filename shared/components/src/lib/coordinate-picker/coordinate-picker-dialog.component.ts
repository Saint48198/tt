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
  templateUrl: './coordinate-picker-dialog.component.html',
  styleUrl: './coordinate-picker-dialog.component.scss',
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
