import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  standalone: true,
  selector: 'lib-components',
  imports: [],
  templateUrl: './components.html',
  styleUrl: './components.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Components {}
