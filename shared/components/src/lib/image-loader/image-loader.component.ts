import {
  ChangeDetectionStrategy,
  Component,
  input,
  signal,
  OnChanges,
  SimpleChanges,
} from '@angular/core';

@Component({
  selector: 'lib-image-loader',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.cover-mode]': 'cover()',
  },
  templateUrl: './image-loader.component.html',
  styleUrl: './image-loader.component.scss',
})
export class ImageLoaderComponent implements OnChanges {
  src = input.required<string>();
  alt = input<string>('');
  imgClass = input<string>('');
  borderRadius = input<string>('0');
  lazy = input<boolean>(false);
  /** When true, the image fills its parent container using object-fit: cover */
  cover = input<boolean>(false);

  loaded = signal(false);
  errored = signal(false);

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['src']) {
      this.loaded.set(false);
      this.errored.set(false);
    }
  }

  onLoad(): void {
    this.loaded.set(true);
    this.errored.set(false);
  }

  onError(): void {
    this.errored.set(true);
  }
}
