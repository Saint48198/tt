import { computed, Injectable, signal } from '@angular/core';
import { FormControl } from '@angular/forms';
import { AdminPhoto, CreateAttractionRequest, CreateCityRequest } from '../../interfaces';

/**
 * A place that is not in our list yet, picked from the lookup or with details that were entered.
 * It is added when the photo is saved.
 */
export type NewPlace<Id, Details> = { name: string } & (
  | { place_id: Id; details?: undefined }
  | { details: Details; place_id?: undefined }
);
export type NewCity = NewPlace<number, CreateCityRequest>;
export type NewAttraction = NewPlace<string, CreateAttractionRequest>;

const PICK_CITY = 'Pick the city from the list, or clear the City field.';
const PICK_ATTRACTION = 'Pick the attraction from the list, or clear the Attraction field.';

/**
 * Shared state service for the photo-edit-dialog and its sub-components.
 * Provided at the dialog level so each dialog instance gets its own state.
 */
@Injectable()
export class PhotoEditStateService {
  // ── Read-only photo data ──
  private readonly currentPhoto = signal<AdminPhoto | null>(null);
  readonly photo = computed(() => {
    const photo = this.currentPhoto();
    if (!photo) throw new Error('Initialize the photo editor before reading the photo.');
    return photo;
  });

  // ── Editable fields ──
  readonly caption = signal<string>('');
  readonly tags = signal<string[]>([]);
  readonly latitude = signal<number | null>(null);
  readonly longitude = signal<number | null>(null);
  readonly cityId = signal<number | null>(null);
  readonly attractionId = signal<number | null>(null);
  readonly stateId = signal<number | null>(null);
  readonly countryId = signal<number | null>(null);
  readonly countryName = signal<string>('');

  // ── Entity type-aheads ──
  readonly cityName = new FormControl<string | null>('');
  readonly attractionName = new FormControl<string | null>('');
  readonly newCity = signal<NewCity | null>(null);
  readonly newAttraction = signal<NewAttraction | null>(null);
  /** Why the text in a field is not linked to the photo. The photo cannot be saved like that. */
  readonly cityProblem = signal('');
  readonly attractionProblem = signal('');

  // ── Saving state ──
  readonly saving = signal(false);

  // ── Initial snapshot (set on init, used for dirty checking) ──
  private initialCaption = '';
  private initialTags: string[] = [];
  private initialLatitude: number | null = null;
  private initialLongitude: number | null = null;
  private initialCityId: number | null = null;
  private initialAttractionId: number | null = null;
  private initialStateId: number | null = null;
  private initialCountryId: number | null = null;

  readonly hasChanges = computed(
    () =>
      this.newCity() !== null ||
      this.newAttraction() !== null ||
      this.cityProblem() !== '' ||
      this.attractionProblem() !== '' ||
      this.caption() !== this.initialCaption ||
      JSON.stringify([...this.tags()].sort()) !== JSON.stringify([...this.initialTags].sort()) ||
      this.latitude() !== this.initialLatitude ||
      this.longitude() !== this.initialLongitude ||
      this.cityId() !== this.initialCityId ||
      this.attractionId() !== this.initialAttractionId ||
      this.stateId() !== this.initialStateId ||
      this.countryId() !== this.initialCountryId
  );

  /** Link a city of our list */
  linkCity(id: number, name: string): void {
    this.unlinkCity();
    this.cityId.set(id);
    this.cityName.setValue(name);
  }

  linkNewCity(city: NewCity): void {
    this.unlinkCity();
    this.newCity.set(city);
    this.cityName.setValue(city.name);
  }

  /** The text stays if there is a problem with it, so that it can be corrected. */
  unlinkCity(problem = ''): void {
    this.cityId.set(null);
    this.newCity.set(null);
    this.cityProblem.set(problem);
    if (!problem) this.cityName.setValue('');
  }

  /** The city was typed, not picked */
  typeCity(): void {
    this.unlinkCity(this.cityName.value?.trim() ? PICK_CITY : '');
  }

  /** Link an attraction of our list */
  linkAttraction(id: number, name: string): void {
    this.unlinkAttraction();
    this.attractionId.set(id);
    this.attractionName.setValue(name);
  }

  linkNewAttraction(attraction: NewAttraction): void {
    this.unlinkAttraction();
    this.newAttraction.set(attraction);
    this.attractionName.setValue(attraction.name);
  }

  unlinkAttraction(problem = ''): void {
    this.attractionId.set(null);
    this.newAttraction.set(null);
    this.attractionProblem.set(problem);
    if (!problem) this.attractionName.setValue('');
  }

  typeAttraction(): void {
    this.unlinkAttraction(this.attractionName.value?.trim() ? PICK_ATTRACTION : '');
  }

  /**
   * Initialize the state from an AdminPhoto object.
   */
  init(photo: AdminPhoto): void {
    this.currentPhoto.set(photo);
    this.caption.set(photo.caption || '');
    this.tags.set([...(photo.tags || [])]);
    this.latitude.set(photo.latitude ?? null);
    this.longitude.set(photo.longitude ?? null);
    this.cityId.set(photo.city_id);
    this.attractionId.set(photo.attraction_id);
    this.stateId.set(photo.state_id ?? null);
    this.countryId.set(photo.country_id ?? null);
    this.countryName.set(photo.country_name || '');
    this.cityName.setValue(photo.city_name || '');
    this.attractionName.setValue(photo.attraction_name || '');

    // Store initial snapshot for dirty checking
    this.initialCaption = photo.caption || '';
    this.initialTags = [...(photo.tags || [])];
    this.initialLatitude = photo.latitude ?? null;
    this.initialLongitude = photo.longitude ?? null;
    this.initialCityId = photo.city_id ?? null;
    this.initialAttractionId = photo.attraction_id ?? null;
    this.initialStateId = photo.state_id ?? null;
    this.initialCountryId = photo.country_id ?? null;
  }
}
