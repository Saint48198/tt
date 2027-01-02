import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
  computed,
  OnInit,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Observable,
  Subject,
  catchError,
  exhaustMap,
  filter,
  forkJoin,
  map,
  switchMap,
  take,
  timer,
} from 'rxjs';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { AuthService } from '@shared/services';
import {
  Attraction,
  AttractionGuess,
  AttractionSuggestion,
  City,
  CityGuess,
} from '../../../interfaces';
import { CitiesService } from '../../../services/cities.service';
import { AttractionsService } from '../../../services/attractions.service';
import { GeocodeService } from '../../../services/geocode.service';
import { StatesService } from '../../../services/states.service';
import {
  AttractionFieldComponent,
  PickedAttraction,
} from '../../attraction-field/attraction-field.component';
import { CityFieldComponent, PickedCity } from '../../city-field/city-field.component';
import { PhotoEditStateService } from '../photo-edit-state.service';
import { PlaceGuess, guessedFrom } from './place-guess';
import {
  AddPlaceDialogComponent,
  AddPlaceDialogData,
  EnteredPlace,
} from './add-place-dialog.component';
import {
  ChangeCountryDialogComponent,
  ChangeCountryDialogResult,
} from './change-country-dialog.component';

export interface EntityOption {
  id: number;
  name: string;
}

// No longer restricted to specific countries — states are loaded for any country that has them in the DB

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-entity-tab',
  imports: [
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatAutocompleteModule,
    MatProgressSpinnerModule,
    MatMenuModule,
    MatTooltipModule,
    MatDialogModule,
    MatSnackBarModule,
    AttractionFieldComponent,
    CityFieldComponent,
  ],
  templateUrl: './entity-tab.component.html',
  styleUrl: './entity-tab.component.scss',
})
export class EntityTabComponent implements OnInit {
  private readonly citiesService = inject(CitiesService);
  private readonly attractionsService = inject(AttractionsService);
  private readonly statesService = inject(StatesService);
  private readonly geocodeService = inject(GeocodeService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  readonly state = inject(PhotoEditStateService);

  /** Others can only pick a place. The API enforces this as well. */
  readonly isAdmin = inject(AuthService).hasRole('admin');

  readonly areaName = computed(() => {
    const state = this.allStates().find(({ id }) => id === this.state.stateId());
    return [state?.name, this.state.countryName()].filter(Boolean).join(', ');
  });

  /** Our cities and attractions, for the type-aheads. Loaded when one of these is first used. */
  readonly cities = signal<City[]>([]);
  readonly attractions = signal<Attraction[]>([]);
  readonly listsNeeded = new Subject<void>();

  /** An attraction from the lookup, of which the country has to be found. Null drops it. */
  private readonly attractionFound = new Subject<AttractionSuggestion | null>();
  readonly attractionNote = signal('');

  readonly cityGuess = new PlaceGuess<CityGuess>('city', (city) => {
    if (city.country_id === null) return `${city.name}, ${city.country}: country not in list.`;
    this.linkPicked(city);
    return guessedFrom(city.source);
  });
  readonly attractionGuess = new PlaceGuess<AttractionGuess[]>('attraction', (guesses) => {
    if (guesses.length > 1) {
      this.attractionChoices.set(guesses);
      this.attractionMenu()?.openMenu();
      return 'More than one fits. Pick one.';
    }
    this.linkPickedAttraction(guesses[0]);
    return guessedFrom(guesses[0].source);
  });
  /** The attractions that fit, if there is more than one */
  readonly attractionChoices = signal<AttractionGuess[]>([]);
  private readonly attractionMenu = viewChild(MatMenuTrigger);
  readonly hasLocation = computed(
    () => this.state.latitude() !== null && this.state.longitude() !== null
  );

  // State combobox
  stateInputValue = signal('');
  private allStates = signal<EntityOption[]>([]);
  loadingStates = signal(false);
  allStatesCount = computed(() => this.allStates().length);
  filteredStates = computed(() => {
    const q = this.stateInputValue().toLowerCase();
    const all = this.allStates();
    return q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all;
  });

  constructor() {
    this.listsNeeded
      .pipe(
        // After a failure, the next use tries again.
        exhaustMap(() =>
          forkJoin({
            cities: this.citiesService.getAllCities('name'),
            attractions: this.attractionsService.getAllAttractions('name'),
          }).pipe(catchError(() => EMPTY))
        ),
        take(1),
        takeUntilDestroyed()
      )
      .subscribe(({ cities, attractions }) => {
        this.cities.set(cities.cities);
        this.attractions.set(attractions.attractions);
      });

    this.attractionFound
      .pipe(
        switchMap((found) => {
          if (!found) return EMPTY;
          this.showAttractionProblem(`Looking up the country of ${found.name}…`);
          return this.geocodeService.findPlace(found.lat, found.lng).pipe(
            map((place) => ({ found, place })),
            catchError(() => {
              this.showAttractionProblem(
                'The country was not found, so this attraction cannot be linked right now.'
              );
              return EMPTY;
            })
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe(({ found, place }) => {
        if (place.country_id === null) {
          this.showAttractionProblem(
            `${place.country} is not in the countries list, so this attraction cannot be linked.`
          );
          return;
        }
        this.attractionNote.set('');
        this.state.linkNewAttraction({ place_id: found.id, name: found.name });
        this.followCountry(place.country_id, place.country, 'attraction');
        this.fillEmptyState(place.state_id);
      });

    // The state can also be set elsewhere, for example on the location tab.
    toObservable(this.state.stateId)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.showStateName());
  }

  ngOnInit(): void {
    this.stateInputValue.set(this.state.photo().state_name || '');
    this.loadStates();
  }

  private showStateName(): void {
    const stateId = this.state.stateId();
    const match = this.allStates().find((s) => s.id === stateId);
    if (match) this.stateInputValue.set(match.name);
  }

  private loadStates(): void {
    const cid = this.state.countryId();
    if (!cid) {
      this.allStates.set([]);
      return;
    }

    this.loadingStates.set(true);
    this.statesService
      .getAllStates('name')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          const states = res.states.filter((s) => Number(s.country_id) === Number(cid));
          this.allStates.set(states.map((s) => ({ id: s.id, name: s.name })));
          this.loadingStates.set(false);
          this.showStateName();
        },
        error: () => {
          this.allStates.set([]);
          this.loadingStates.set(false);
        },
      });
  }

  // ── City ──
  guessCity(): void {
    const { lat, lng, id } = this.photoPoint();
    if (lat === null || lng === null) return;
    this.cityGuess.start(this.geocodeService.guessCity(lat, lng, id));
  }

  private photoPoint() {
    return { lat: this.state.latitude(), lng: this.state.longitude(), id: this.state.photo().id };
  }

  onCityTyped(): void {
    this.cityGuess.drop();
    this.state.typeCity();
  }

  onCityRemoved(): void {
    this.cityGuess.drop();
    this.state.unlinkCity();
  }

  onCityPicked(city: PickedCity): void {
    this.cityGuess.drop();
    this.linkPicked(city);
  }

  private linkPicked(city: PickedCity): void {
    if (city.country_id === null) {
      this.state.unlinkCity(
        `${city.country} is not in the countries list, so ${city.name} cannot be linked.`
      );
      return;
    }
    if (city.city_id !== undefined) this.state.linkCity(city.city_id, city.name);
    else if (city.place_id !== undefined) {
      this.state.linkNewCity({ place_id: city.place_id, name: city.name });
    }
    this.followCountry(city.country_id, city.country, 'city');
    if (city.state_id) this.state.stateId.set(city.state_id);
  }

  /**
   * The photo gets the country of the picked place. A state and the other place of the
   * previous country no longer fit, so they are cleared.
   */
  private followCountry(id: number, name: string, picked: 'city' | 'attraction'): void {
    const previous = this.state.countryId();
    if (previous !== null && Number(previous) === id) return;

    const known = [...this.cities(), ...this.attractions()].find((p) => p.country_id === id);
    const countryName = known?.country_name ?? name;
    this.state.countryId.set(id);
    this.state.countryName.set(countryName);
    this.clearState();
    this.loadStates();
    if (previous === null) return;

    const { cityName, attractionName } = this.state;
    const other = picked === 'city' ? attractionName.value : cityName.value;
    if (picked === 'city') this.onAttractionRemoved();
    else this.onCityRemoved();
    const cleared = other ? ` ${other} was cleared, because it is in another country.` : '';
    this.snackBar.open(`Country changed to ${countryName}.${cleared}`, 'Close', {
      duration: 6000,
    });
  }

  // ── State combobox ──
  onStateInput(value: string): void {
    this.stateInputValue.set(value);
    if (!value) {
      this.state.stateId.set(null);
    }
  }

  onStateSelected(option: EntityOption): void {
    this.state.stateId.set(option.id);
    this.stateInputValue.set(option.name);
  }

  clearState(): void {
    this.state.stateId.set(null);
    this.stateInputValue.set('');
  }

  private fillEmptyState(stateId?: number | null): void {
    if (stateId && this.state.stateId() === null) this.state.stateId.set(stateId);
  }

  displayStateFn = (option: EntityOption): string => option?.name ?? '';

  // ── Attraction ──
  guessAttraction(): void {
    const { lat, lng, id } = this.photoPoint();
    if (lat === null || lng === null) return;
    this.attractionGuess.start(this.geocodeService.guessAttractions(lat, lng, id));
  }

  /** Such as "0.4 mi, photo is inside" */
  distance({ km, inside }: AttractionGuess): string {
    const miles = km / 1.609344;
    const text =
      miles < 0.1
        ? `${Math.round(miles * 528) * 10} ft`
        : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
    return inside ? `${text}, photo is inside` : text;
  }

  onAttractionPicked(picked: PickedAttraction): void {
    this.attractionGuess.drop();
    this.linkPickedAttraction(picked);
  }

  private linkPickedAttraction({ listed, found }: PickedAttraction): void {
    this.attractionFound.next(found ?? null);
    if (!listed) return;
    this.attractionNote.set('');
    this.state.linkAttraction(listed.id, listed.name);
    if (listed.country_id) {
      this.followCountry(listed.country_id, listed.country_name ?? '', 'attraction');
    }
    // With more than one state, only the person knows which one the photo is from.
    if (listed.states?.length === 1) this.fillEmptyState(listed.states[0].id);
  }

  onAttractionTyped(): void {
    this.dropAttractionLookup();
    this.state.typeAttraction();
  }

  onAttractionRemoved(): void {
    this.dropAttractionLookup();
    this.state.unlinkAttraction();
  }

  private dropAttractionLookup(): void {
    this.attractionGuess.drop();
    this.attractionFound.next(null);
    this.attractionNote.set('');
  }

  private showAttractionProblem(problem: string): void {
    this.attractionNote.set(problem);
    this.state.unlinkAttraction(problem);
  }

  // ── Places that the lookup does not know ──
  enterCity(name: string): void {
    this.cityGuess.drop();
    this.askForPlace('city', name).subscribe((city) => {
      const { country_id, country_name, lat, lng } = city;
      const [state_id] = city.state_ids;
      this.state.linkNewCity({
        name: city.name,
        details: { name: city.name, country_id, state_id, lat, lng },
      });
      this.followCountry(country_id, country_name, 'city');
      if (state_id) this.state.stateId.set(state_id);
    });
  }

  enterAttraction(name: string): void {
    this.dropAttractionLookup();
    this.askForPlace('attraction', name).subscribe((attraction) => {
      const { country_id, country_name, state_ids, type_ids, lat, lng } = attraction;
      this.state.linkNewAttraction({
        name: attraction.name,
        details: { name: attraction.name, country_id, state_ids, type_ids, lat, lng },
      });
      this.followCountry(country_id, country_name, 'attraction');
      if (state_ids.length === 1) this.fillEmptyState(state_ids[0]);
    });
  }

  /** Starts with the country, state and location of the photo. Gives nothing on cancel. */
  private askForPlace(type: AddPlaceDialogData['type'], name: string): Observable<EnteredPlace> {
    const { lat, lng } = this.photoPoint();
    return this.dialog
      .open<AddPlaceDialogComponent, AddPlaceDialogData, EnteredPlace>(AddPlaceDialogComponent, {
        width: '640px',
        maxWidth: 'calc(100vw - 32px)',
        // Focusing a field could open a list over the others.
        autoFocus: 'first-heading',
        data: {
          type,
          name,
          country_id: this.state.countryId(),
          state_id: this.state.stateId(),
          lat,
          lng,
        },
      })
      .afterClosed()
      .pipe(
        // Cancel gives an empty text.
        filter((place): place is EnteredPlace => !!place),
        takeUntilDestroyed(this.destroyRef)
      );
  }

  // ── Change Country ──
  openChangeCountry(): void {
    this.dialog
      .open(ChangeCountryDialogComponent, {
        width: '400px',
        maxHeight: '80vh',
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result: ChangeCountryDialogResult | undefined) => {
        if (result?.changed && result.countryId != null && result.countryName) {
          this.state.countryId.set(result.countryId);
          this.state.countryName.set(result.countryName);
          // The city, attraction and state belong to the previous country
          this.onCityRemoved();
          this.onAttractionRemoved();
          this.clearState();
          this.loadStates();
        }
      });
  }
}
