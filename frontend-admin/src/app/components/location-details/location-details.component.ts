import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Shows the location of a place read-only, with an optional link to edit it. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-location-details',
  imports: [MatIconModule],
  templateUrl: './location-details.component.html',
  styleUrl: './location-details.component.scss',
})
export class LocationDetailsComponent {
  /** What the details belong to, such as "city" */
  readonly type = input.required<string>();
  readonly country = input<string>();
  readonly state = input<string>();
  readonly stateLabel = input('State');
  readonly lat = input<number | null>(null);
  readonly lng = input<number | null>(null);
  readonly error = input('');
  readonly canEdit = input(true);
  readonly editDisabled = input(false);
  readonly edit = output<void>();
}
