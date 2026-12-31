import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

export interface FilterOption {
  id: number;
  name: string;
}

const plainText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** A filter to choose from a list, which gets shorter while typing. Null is no filter. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-filter-combo-box',
  imports: [
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './filter-combo-box.component.html',
  styleUrl: './filter-combo-box.component.scss',
})
export class FilterComboBoxComponent {
  readonly label = input.required<string>();
  readonly options = input.required<FilterOption[]>();
  readonly value = input.required<number | null>();
  readonly disabled = input(false);
  readonly loading = input(false);

  readonly valueChange = output<number | null>();

  /** What is being typed. Null shows the name of the chosen option. */
  readonly typed = signal<string | null>(null);

  readonly text = computed(
    () => this.typed() ?? this.options().find(({ id }) => id === this.value())?.name ?? ''
  );

  readonly matches = computed(() => {
    const wanted = plainText(this.typed() ?? '');
    return wanted
      ? this.options().filter(({ name }) => plainText(name).includes(wanted))
      : this.options();
  });

  onSelected(event: MatAutocompleteSelectedEvent): void {
    this.choose((event.option.value as FilterOption | null)?.id ?? null);
  }

  /** Text without a choice changes nothing, but an emptied field removes the filter. */
  onClosed(): void {
    if (this.typed() === '') this.choose(null);
    else this.typed.set(null);
  }

  choose(id: number | null): void {
    this.typed.set(null);
    if (id !== this.value()) this.valueChange.emit(id);
  }

  displayName = (option: FilterOption | null): string => option?.name ?? '';
}
