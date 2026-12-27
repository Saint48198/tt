import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { ExploreTileComponent, ExploreTileData } from '../explore-tile/explore-tile.component';

export interface EntityListItem extends ExploreTileData {
  id: number;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExploreTileComponent],
  selector: 'app-entity-list',
  templateUrl: './entity-list.component.html',
  styleUrl: './entity-list.component.scss',
})
export class EntityListComponent {
  /** The items to display in the card grid */
  items = input.required<EntityListItem[]>();

  /** Empty state message when no items are found */
  emptyMessage = input<string>('No items found.');

  /** Whether to show the photo button on each card */
  showPhotoButton = input<boolean>(true);

  /** Emitted when a card is clicked */
  cardClick = output<EntityListItem>();

  /** Emitted when the photo button is clicked, with the item */
  photoClick = output<EntityListItem>();
}
