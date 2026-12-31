import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

export interface ExploreTileData {
  name: string;
  badge?: string;
  subtitle?: string;
  lastVisited?: string;
  icon:
    | 'pin'
    | 'capitol'
    | 'skyline'
    | 'unesco'
    | 'tree'
    | 'mountain'
    | 'building'
    | 'stadium'
    | 'globe'
    | 'photo-map';
  tags?: { id: number; name: string; slug: string }[];
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-explore-tile',
  host: { class: 'explore-card' },
  templateUrl: './explore-tile.component.html',
  styleUrl: './explore-tile.component.scss',
})
export class ExploreTileComponent {
  readonly tile = input.required<ExploreTileData>();
  readonly showPhotoButton = input(false);
  readonly photoClick = output<void>();

  formatDate(dateStr?: string): string {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  }
}
