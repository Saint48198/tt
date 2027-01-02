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
import { Attraction, AttractionSuggestion } from '../../interfaces';
import { GeocodeService, SuggestionArea } from '../../services/geocode.service';
import { WikidataService } from '../../services/wikidata.service';

type ListedAttraction = Pick<Attraction, 'id' | 'name' | 'country_id' | 'country_name' | 'states'>;

/** An attraction from our list, or from the lookup, which does not know the country. */
export type PickedAttraction =
  | { listed: ListedAttraction; found?: undefined }
  | { found: AttractionSuggestion; listed?: undefined };

interface AttractionOption {
  name: string;
  detail: string;
  picked: PickedAttraction;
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

/** The same name within about 50 km */
const isSameAttraction = (attraction: Attraction, suggestion: AttractionSuggestion) =>
  plainText(attraction.name) === plainText(suggestion.name) &&
  Math.abs(attraction.lat - suggestion.lat) < 0.5 &&
  Math.abs(attraction.lng - suggestion.lng) < 0.5;

/** An attraction without a state is kept, because it might be in the state. */
const isInArea = (attraction: Attraction, { countryId, stateId }: SuggestionArea) =>
  (countryId === null || attraction.country_id === countryId) &&
  (stateId === null ||
    !attraction.states?.length ||
    attraction.states.some(({ id }) => id === stateId));

/** Type-ahead for an attraction. It only picks an attraction, and never adds one to our list. */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-attraction-field',
  imports: [
    ReactiveFormsModule,
    MatAutocompleteModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './attraction-field.component.html',
  styleUrl: './attraction-field.component.scss',
})
export class AttractionFieldComponent {
  private readonly geocodeService = inject(GeocodeService);
  private readonly wikidataService = inject(WikidataService);

  /** Holds the name of the attraction */
  readonly control = input.required<FormControl<string | null>>();
  /** The attractions in our list. They are suggested first. */
  readonly attractions = input<Attraction[]>([]);
  /** Suggest only places in this country and state. Null is no limit. */
  readonly countryId = input<number | null>(null);
  readonly stateId = input<number | null>(null);
  /** The name of that country and state */
  readonly areaName = input('');
  /** What to say about the picked attraction */
  readonly note = input('');

  /** Offer to enter a place that is not found */
  readonly allowEntry = input(false);
  /** The name is that of an entered place, so it does not matter that it was not found */
  readonly entered = input(false);

  readonly picked = output<PickedAttraction>();
  /** The name was changed by typing */
  readonly typed = output<void>();
  readonly removed = output<void>();
  /** The attraction with this name is to be entered by hand */
  readonly entryWanted = output<string>();

  readonly text = signal('');
  private readonly textTyped = new Subject<string>();
  private readonly suggestions = signal<AttractionSuggestion[]>([]);
  readonly status = signal<LookupStatus>('idle');

  private readonly area = computed(() => ({
    countryId: this.countryId(),
    stateId: this.stateId(),
  }));

  readonly options = computed((): AttractionOption[] => {
    const wanted = plainText(this.text());
    if (!wanted) return [];
    const startsWithText = (attraction: Attraction) =>
      plainText(attraction.name).startsWith(wanted);
    const listed = this.attractions()
      .filter(
        (attraction) =>
          isInArea(attraction, this.area()) && plainText(attraction.name).includes(wanted)
      )
      .sort(
        (a, b) =>
          Number(startsWithText(b)) - Number(startsWithText(a)) || a.name.localeCompare(b.name)
      )
      .slice(0, MAX_LISTED)
      .map((attraction) => ({
        name: attraction.name,
        detail: attraction.description || attraction.country_name || '',
        picked: { listed: attraction },
      }));
    const found = this.suggestions()
      .filter((suggestion) => !this.attractions().some((a) => isSameAttraction(a, suggestion)))
      .map((suggestion) => ({
        name: suggestion.name,
        detail:
          suggestion.description ||
          `${suggestion.kind} (${suggestion.lat.toFixed(2)}, ${suggestion.lng.toFixed(2)})`,
        picked: { found: suggestion },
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
          const idle = {
            status: 'idle' as LookupStatus,
            suggestions: [] as AttractionSuggestion[],
          };
          if (text.length < MIN_LOOKUP_LENGTH) return of(idle);
          return timer(300).pipe(
            switchMap(() => this.geocodeService.suggestAttractions(text, area)),
            switchMap((suggestions) => this.wikidataService.describe(suggestions)),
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
    this.search(text);
    this.typed.emit();
  }

  onSelected(event: MatAutocompleteSelectedEvent): void {
    const value = event.option.value as AttractionOption | string;
    if (typeof value === 'string') {
      this.entryWanted.emit(value.trim());
      return;
    }
    const { name, picked } = value;
    this.control().setValue(name);
    this.search('');
    this.picked.emit(picked);
  }

  remove(): void {
    this.control().setValue('');
    this.search('');
    this.removed.emit();
  }

  displayAttraction = (value: AttractionOption | string | null): string =>
    typeof value === 'string' ? value : (value?.name ?? '');

  /** An empty text also drops a lookup that is still on its way. */
  private search(text: string): void {
    this.text.set(text);
    this.textTyped.next(text);
  }
}
