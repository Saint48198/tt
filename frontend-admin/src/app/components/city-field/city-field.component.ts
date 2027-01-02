import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Subject, catchError, combineLatest, map, of, startWith, switchMap, timer } from 'rxjs';
import { City, CitySuggestion } from '../../interfaces';
import { GeocodeService, SuggestionArea } from '../../services/geocode.service';

/** A city from our list, which has a city_id, or from the lookup, which has a place_id. */
export interface PickedCity {
  name: string;
  city_id?: number;
  place_id?: number;
  state?: string;
  /** Not set if the city has no state, or one that is not in our list */
  state_id?: number;
  country: string;
  /** Null if the country is not in our list. Such a city cannot be added. */
  country_id: number | null;
}

type LookupStatus = 'idle' | 'loading' | 'done' | 'failed';

/** Shortest text worth looking up. The API refuses anything shorter. */
const MIN_LOOKUP_LENGTH = 3;
const MAX_LISTED = 10;

const plainText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** The API sees these as the same city: a missing state matches any state. */
const isSameCity = (city: City, suggestion: CitySuggestion) =>
  city.country_id === suggestion.country_id &&
  plainText(city.name) === plainText(suggestion.name) &&
  (!city.state_id || !suggestion.state_id || city.state_id === suggestion.state_id);

/** A city without a state is kept, because it might be in the state. */
const isInArea = (city: City, { countryId, stateId }: SuggestionArea) =>
  (countryId === null || city.country_id === countryId) &&
  (stateId === null || !city.state_id || city.state_id === stateId);

/** Type-ahead for a city. It only picks a city, and never adds one to our list. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-city-field',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './city-field.component.html',
  styleUrl: './city-field.component.scss',
})
export class CityFieldComponent {
  private readonly geocodeService = inject(GeocodeService);

  /** Holds the name of the city */
  readonly control = input.required<FormControl<string | null>>();
  readonly label = input.required<string>();
  readonly placeholder = input('');
  /** The cities in our list. They are suggested first. */
  readonly cities = input<City[]>([]);

  /** Suggest only places in this country and state. Null is no limit. */
  readonly countryId = input<number | null>(null);
  readonly stateId = input<number | null>(null);
  /** The name of that country and state */
  readonly areaName = input('');
  readonly icon = input('');
  /** Shown below the field */
  readonly hint = input('');

  /** Offer to enter a place that is not found */
  readonly allowEntry = input(false);
  /** The name is that of an entered place, so it does not matter that it was not found */
  readonly entered = input(false);

  readonly picked = output<PickedCity>();
  /** The name was changed by typing */
  readonly typed = output<void>();
  readonly removed = output<void>();
  /** The city with this name is to be entered by hand */
  readonly entryWanted = output<string>();

  readonly text = signal('');
  private readonly textTyped = new Subject<string>();
  private readonly suggestions = signal<CitySuggestion[]>([]);
  readonly status = signal<LookupStatus>('idle');
  readonly note = signal('');

  private readonly area = computed(() => ({
    countryId: this.countryId(),
    stateId: this.stateId(),
  }));

  readonly options = computed((): PickedCity[] => {
    const wanted = plainText(this.text());
    if (!wanted) return [];
    const startsWithText = (city: City) => plainText(city.name).startsWith(wanted);
    const listed = this.cities()
      .filter((city) => isInArea(city, this.area()) && plainText(city.name).includes(wanted))
      .sort(
        (a, b) =>
          Number(startsWithText(b)) - Number(startsWithText(a)) || a.name.localeCompare(b.name)
      )
      .slice(0, MAX_LISTED)
      .map((city) => ({
        name: city.name,
        city_id: city.id,
        state: city.state_name || undefined,
        state_id: city.state_id || undefined,
        country: city.country_name ?? '',
        country_id: city.country_id ?? null,
      }));
    const found = this.suggestions()
      .filter((suggestion) => !this.cities().some((city) => isSameCity(city, suggestion)))
      .map(({ id, name, state, state_id, country, country_id }) => ({
        name,
        place_id: country_id === null ? undefined : id,
        state,
        state_id: state_id ?? undefined,
        country,
        country_id,
      }));
    return [...listed, ...found];
  });

  readonly canEnter = computed(
    () => this.allowEntry() && this.status() !== 'loading' && this.text().trim().length > 1
  );

  constructor() {
    // Text that is still in the field is looked up again when the area changes.
    const text$ = this.textTyped.pipe(map((text) => text.trim()));
    combineLatest([text$, toObservable(this.area)])
      .pipe(
        switchMap(([text, area]) => {
          const idle = { status: 'idle' as LookupStatus, suggestions: [] as CitySuggestion[] };
          if (text.length < MIN_LOOKUP_LENGTH) return of(idle);
          return timer(300).pipe(
            switchMap(() => this.geocodeService.suggestCities(text, area)),
            map((suggestions) => ({ status: 'done' as LookupStatus, suggestions })),
            catchError(() => of({ ...idle, status: 'failed' as LookupStatus })),
            startWith({ ...idle, status: 'loading' as LookupStatus })
          );
        }),
        takeUntilDestroyed(inject(DestroyRef))
      )
      .subscribe(({ status, suggestions }) => {
        this.status.set(status);
        this.suggestions.set(suggestions);
      });
  }

  onTyped(text: string): void {
    this.note.set('');
    this.search(text);
    this.typed.emit();
  }

  onSelected(event: MatAutocompleteSelectedEvent): void {
    const value = event.option.value as PickedCity | string;
    if (typeof value === 'string') {
      this.entryWanted.emit(value.trim());
      return;
    }
    const city = value;
    this.control().setValue(city.name);
    this.search('');
    this.note.set(
      city.country_id === null
        ? `${city.country} is not in the countries list, so this city will not be added to Cities.`
        : ''
    );
    this.picked.emit(city);
  }

  remove(): void {
    this.control().setValue('');
    this.note.set('');
    this.search('');
    this.removed.emit();
  }

  displayCity = (value: PickedCity | string | null): string =>
    typeof value === 'string' ? value : (value?.name ?? '');

  place(city: PickedCity): string {
    return [city.state, city.country].filter(Boolean).join(', ');
  }

  /** An empty text also drops a lookup that is still on its way. */
  private search(text: string): void {
    this.text.set(text);
    this.textTyped.next(text);
  }
}
