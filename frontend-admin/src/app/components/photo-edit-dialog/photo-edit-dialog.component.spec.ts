import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatTabGroupHarness } from '@angular/material/tabs/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { NEVER, Observable, Subject, of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AttractionsService } from '../../services/attractions.service';
import { CitiesService } from '../../services/cities.service';
import { GeocodeService } from '../../services/geocode.service';
import { PhotosService } from '../../services/photos.service';
import { StatesService } from '../../services/states.service';
import { WikidataService } from '../../services/wikidata.service';
import { LocationTabComponent } from './location-tab/location-tab.component';
import { PhotoEditDialogComponent } from './photo-edit-dialog.component';

const cities = [
  { id: 40, name: 'Portland', country_id: 1, country_name: 'United States', state_id: 7 },
  { id: 41, name: 'Porto', country_id: 2, country_name: 'Portugal' },
];
const attractions = [
  {
    id: 50,
    name: 'Livraria Lello',
    country_id: 2,
    country_name: 'Portugal',
    lat: 41.15,
    lng: -8.61,
    states: [],
  },
];
const states = [
  { id: 7, name: 'Oregon', country_id: 1 },
  { id: 8, name: 'Maine', country_id: 1 },
];
const maine = {
  id: 77,
  name: 'Portland',
  state: 'Maine',
  country: 'United States',
  country_code: 'US',
  country_id: 1,
  state_id: 8,
  lat: 43.66,
  lng: -70.26,
};
const tower = { id: 'R1', name: 'Belem Tower', kind: 'Towers', lat: 38.69, lng: -9.21 };
const photo = {
  id: 9,
  photo_id: 'a.jpg',
  url: '/a.jpg',
  city_id: 40,
  city_name: 'Portland',
  attraction_id: null,
  attraction_name: null,
  state_id: 7,
  state_name: 'Oregon',
  country_id: 1,
  country_name: 'United States',
  latitude: 41.15,
  longitude: -8.61,
  tags: [],
  in_database: true,
};

describe('Entity tab of the photo editor', () => {
  let fixture: ComponentFixture<PhotoEditDialogComponent>;
  let page: HarnessLoader;
  const updatePhoto = vi.fn();
  const addSuggestedCity = vi.fn();
  const addSuggestedAttraction = vi.fn();
  const findPlace = vi.fn();
  const guessCity = vi.fn();
  const guessAttractions = vi.fn();
  const suggestCities = vi.fn();
  const suggestAttractions = vi.fn();
  const close = vi.fn();

  beforeEach(async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      }
    );
    for (const mock of [updatePhoto, addSuggestedCity, addSuggestedAttraction, findPlace, close]) {
      mock.mockReset();
    }
    suggestCities.mockReset().mockReturnValue(of([maine]));
    suggestAttractions.mockReset().mockReturnValue(of([tower]));
    guessCity.mockReset();
    guessAttractions.mockReset();
    updatePhoto.mockReturnValue(of({ message: '' }));
    addSuggestedCity.mockReturnValue(of({ id: 90 }));
    addSuggestedAttraction.mockReturnValue(of({ id: 91 }));
    findPlace.mockReturnValue(of({ country: 'Portugal', country_id: 2, state_id: null }));
    TestBed.configureTestingModule({
      imports: [PhotoEditDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: MAT_DIALOG_DATA, useValue: { photo } },
        {
          provide: MatDialogRef,
          useValue: { close, backdropClick: () => NEVER, keydownEvents: () => NEVER },
        },
        { provide: PhotosService, useValue: { updatePhoto } },
        {
          provide: CitiesService,
          useValue: { getAllCities: () => of({ cities }), addSuggestedCity },
        },
        {
          provide: AttractionsService,
          useValue: { getAllAttractions: () => of({ attractions }), addSuggestedAttraction },
        },
        { provide: StatesService, useValue: { getAllStates: () => of({ states }) } },
        {
          provide: GeocodeService,
          useValue: {
            suggestCities,
            suggestAttractions,
            findPlace,
            guessCity,
            guessAttractions,
          },
        },
        { provide: WikidataService, useValue: { describe: (found: object[]) => of(found) } },
      ],
    });
    TestBed.overrideComponent(LocationTabComponent, { set: { template: '', imports: [] } });
    fixture = TestBed.createComponent(PhotoEditDialogComponent);
    page = TestbedHarnessEnvironment.loader(fixture);
    await (await page.getHarness(MatTabGroupHarness)).selectTab({ label: /Entity/ });
  });

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.unstubAllGlobals();
  });

  const field = (name: 'city' | 'attraction') =>
    page.getHarness(MatAutocompleteHarness.with({ ancestor: `app-${name}-field` }));

  async function type(name: 'city' | 'attraction', text: string) {
    const input = await field(name);
    await input.focus();
    await input.clear();
    await input.enterText(text);
    return input;
  }

  async function pick(name: 'city' | 'attraction', text: string, option: RegExp) {
    const input = await type(name, text);
    await vi.waitFor(async () =>
      expect(await input.getOptions({ text: option })).not.toHaveLength(0)
    );
    await input.selectOption({ text: option });
  }

  const save = async () =>
    (await page.getHarness(MatButtonHarness.with({ text: /Save Changes/ }))).click();
  const text = () => fixture.nativeElement.textContent.replace(/\s+/g, ' ');
  const saved = () => updatePhoto.mock.calls[0]?.[1];

  it('suggests only places in the country and state, and all of the country without a state', async () => {
    const names = async (input: MatAutocompleteHarness, count: number) => {
      const options = await vi.waitFor(async () => {
        const found = await input.getOptions();
        expect(found).toHaveLength(count);
        return found;
      });
      return Promise.all(options.map((option) => option.getText()));
    };
    expect(await names(await type('city', 'port'), 2)).toEqual([
      expect.stringContaining('Portland United States'),
      expect.stringContaining('Portland Maine, United States'),
    ]);
    expect(suggestCities).toHaveBeenLastCalledWith('port', { countryId: 1, stateId: 7 });
    await type('attraction', 'lello');
    await vi.waitFor(() =>
      expect(suggestAttractions).toHaveBeenLastCalledWith('lello', { countryId: 1, stateId: 7 })
    );
    expect(fixture.nativeElement.textContent).not.toContain('Livraria Lello');

    // The text in the field is looked up again for the new area.
    await (
      await page.getHarness(MatButtonHarness.with({ selector: '[mattooltip="Clear state"]' }))
    ).click();
    await vi.waitFor(() =>
      expect(suggestAttractions).toHaveBeenLastCalledWith('lello', { countryId: 1, stateId: null })
    );
  });

  it('says where it found nothing', async () => {
    suggestCities.mockReturnValue(of([]));
    await type('city', 'xyz');
    await vi.waitFor(() =>
      expect(text()).toContain('No matching cities in Oregon, United States.')
    );
  });

  it('adds a new city only when the photo is saved', async () => {
    await pick('city', 'portland', /Maine/);
    expect(text()).toContain('Portland will be added to Cities when you save.');
    expect(addSuggestedCity).not.toHaveBeenCalled();
    await save();
    expect(addSuggestedCity).toHaveBeenCalledWith({ place_id: 77 });
    expect(saved()).toMatchObject({ city_id: 90, state_id: 8, country_id: 1 });
    expect(close).toHaveBeenCalledWith({ updated: true });
  });

  it('uses the city that turns out to exist already', async () => {
    addSuggestedCity.mockReturnValue(throwError(() => ({ status: 409, error: { id: 12 } })));
    await pick('city', 'portland', /Maine/);
    await save();
    expect(saved()).toMatchObject({ city_id: 12 });
  });

  it('does not save the photo if the city cannot be added', async () => {
    addSuggestedCity.mockReturnValue(throwError(() => ({ status: 502, error: {} })));
    await pick('city', 'portland', /Maine/);
    await save();
    expect(updatePhoto).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('gives the photo the country of a new attraction, and clears what no longer fits', async () => {
    await pick('attraction', 'belem', /Belem Tower/);
    expect(await (await field('city')).getValue()).toBe('');
    await save();
    expect(addSuggestedAttraction).toHaveBeenCalledWith({ place_id: 'R1' });
    expect(saved()).toMatchObject({
      attraction_id: 91,
      city_id: null,
      state_id: null,
      country_id: 2,
    });
  });

  it('links an attraction of our list without adding it', async () => {
    const { state } = fixture.componentInstance;
    state.countryId.set(null);
    state.stateId.set(null);
    await pick('attraction', 'lello', /Lello/);
    await save();
    expect(addSuggestedAttraction).not.toHaveBeenCalled();
    expect(saved()).toMatchObject({ attraction_id: 50, country_id: 2 });
  });

  it('is not saved with typed text that was not picked, until it is cleared', async () => {
    const input = await type('city', 'port');
    await input.blur();
    await save();
    expect(updatePhoto).not.toHaveBeenCalled();
    await input.clear();
    await save();
    expect(saved()).toMatchObject({ city_id: null });
  });

  describe('Guess city', () => {
    const porto = { city_id: 41, name: 'Porto', country: 'Portugal', country_id: 2 };
    const button = () =>
      [...fixture.nativeElement.querySelectorAll('button')].find((b: HTMLButtonElement) =>
        /Guess(ing…| city)/.test(b.textContent ?? '')
      ) as HTMLButtonElement;
    async function guess(answer: Observable<unknown>) {
      guessCity.mockReturnValue(answer);
      button().click();
      await fixture.whenStable();
    }

    it('links the guessed city, with its country, and saves it with the photo', async () => {
      await guess(of({ ...porto, source: 'photos' }));
      expect(guessCity).toHaveBeenCalledWith(41.15, -8.61, 9);
      expect(await (await field('city')).getValue()).toBe('Porto');
      expect(text()).toContain('Guessed from photos nearby.');
      expect(updatePhoto).not.toHaveBeenCalled();
      await save();
      expect(saved()).toMatchObject({ city_id: 41, country_id: 2, state_id: null });
    });

    it('adds a guessed city that is new when the photo is saved', async () => {
      const { id: place_id, name, state, state_id, country, country_id } = maine;
      await guess(of({ place_id, name, state, state_id, country, country_id, source: 'location' }));
      expect(text()).toContain('Portland will be added to Cities when you save.');
      await save();
      expect(addSuggestedCity).toHaveBeenCalledWith({ place_id: 77 });
      expect(saved()).toMatchObject({ city_id: 90, state_id: 8 });
    });

    it.each([
      [404, 'No city found near this photo.'],
      [502, 'City lookup is unavailable.'],
    ])('keeps the city when the answer is %s', async (status, message) => {
      await guess(throwError(() => ({ status })));
      expect(text()).toContain(message);
      expect(await (await field('city')).getValue()).toBe('Portland');
      expect(button().disabled).toBe(false);
    });

    it('keeps the city when the guess is in a country that is not in the list', async () => {
      await guess(of({ name: 'Poseidonis', country: 'Atlantis', country_id: null }));
      expect(text()).toContain('Poseidonis, Atlantis: country not in list.');
      expect(fixture.componentInstance.state.cityId()).toBe(40);
    });

    it('drops a guess that comes after a city was picked', async () => {
      const answer = new Subject();
      await guess(answer);
      expect(button().disabled).toBe(true);
      await pick('city', 'portland', /Maine/);
      expect(button().disabled).toBe(false);
      answer.next({ ...porto, source: 'photos' });
      expect(await (await field('city')).getValue()).toBe('Portland');
    });

    it.each<[string, () => Observable<unknown>]>([
      ['Guessed from photos nearby.', () => of({ ...porto, source: 'photos' })],
      ['No city found near this photo.', () => throwError(() => ({ status: 404 }))],
    ])('shows "%s" for three seconds', (message, answer) => {
      vi.useFakeTimers();
      try {
        guessCity.mockImplementation(answer);
        button().click();
        fixture.detectChanges();
        vi.advanceTimersByTime(2900);
        fixture.detectChanges();
        expect(text()).toContain(message);
        vi.advanceTimersByTime(200);
        fixture.detectChanges();
        expect(text()).not.toContain(message);
      } finally {
        vi.useRealTimers();
      }
    });

    it('is disabled for a photo without a location', async () => {
      fixture.componentInstance.state.latitude.set(null);
      await fixture.whenStable();
      expect(button().disabled).toBe(true);
    });
  });

  describe('Guess attraction', () => {
    const listed = {
      id: 60,
      name: 'Yellowstone National Park',
      country_id: 1,
      country_name: 'United States',
      states: [{ id: 7, name: 'Oregon' }],
    };
    const link = () => field('attraction');
    const button = () =>
      fixture.nativeElement.querySelector('app-attraction-field .field-link') as HTMLButtonElement;
    async function guess(answer: Observable<unknown>) {
      guessAttractions.mockReturnValue(answer);
      button().click();
      await fixture.whenStable();
    }

    it('replaces the selected attraction with one of our attractions', async () => {
      fixture.componentInstance.state.linkAttraction(50, 'Livraria Lello');
      await guess(of([{ listed, source: 'photos', km: 5, inside: true }]));
      expect(guessAttractions).toHaveBeenCalledWith(41.15, -8.61, 9);
      expect(await (await link()).getValue()).toBe('Yellowstone National Park');
      expect(text()).toContain('Guessed from photos nearby.');
      await save();
      expect(saved()).toMatchObject({ attraction_id: 60, city_id: 40, country_id: 1 });
    });

    it('adds a guessed attraction that is new when the photo is saved', async () => {
      await guess(of([{ found: tower, source: 'location', km: 1, inside: false }]));
      expect(text()).toContain('Belem Tower will be added to Attractions when you save.');
      await save();
      expect(addSuggestedAttraction).toHaveBeenCalledWith({ place_id: 'R1' });
      expect(saved()).toMatchObject({ attraction_id: 91, country_id: 2, city_id: null });
    });

    it('lists the attractions with their distance if more than one fits', async () => {
      fixture.componentInstance.state.linkAttraction(50, 'Livraria Lello');
      await guess(
        of([
          { listed, source: 'photos', km: 43.5, inside: true },
          { found: tower, source: 'location', km: 0.02, inside: false },
          { found: { ...tower, name: 'Gate' }, source: 'location', km: 1, inside: false },
        ])
      );
      // Nothing changes until one is picked.
      expect(await (await link()).getValue()).toBe('Livraria Lello');
      const items = () => Array.from(document.querySelectorAll<HTMLElement>('.mat-mdc-menu-item'));
      expect(items().map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
        'Yellowstone National Park 27 mi, photo is inside',
        'Belem Tower 70 ft, new',
        'Gate 0.6 mi, new',
      ]);
      items()[0].click();
      await fixture.whenStable();
      expect(await (await link()).getValue()).toBe('Yellowstone National Park');
      expect(items()).toHaveLength(0);
      await save();
      expect(saved()).toMatchObject({ attraction_id: 60 });
    });

    it('keeps the attraction if none is found', async () => {
      fixture.componentInstance.state.linkAttraction(50, 'Livraria Lello');
      await guess(throwError(() => ({ status: 404 })));
      expect(text()).toContain('No attraction found near this photo.');
      expect(fixture.componentInstance.state.attractionId()).toBe(50);
      expect(fixture.componentInstance.state.attractionProblem()).toBe('');
    });

    it('drops a guess that comes after the field was changed', async () => {
      const answer = new Subject();
      await guess(answer);
      expect(button().disabled).toBe(true);
      await pick('attraction', 'belem', /Belem Tower/);
      answer.next([{ listed, source: 'photos', km: 5, inside: true }]);
      expect(await (await link()).getValue()).toBe('Belem Tower');
    });
  });

  it.each<[string, () => Observable<unknown>, string]>([
    ['is unknown', () => throwError(() => new Error('offline')), 'The country was not found'],
    [
      'is not in the list',
      () => of({ country: 'Atlantis', country_id: null, state_id: null }),
      'Atlantis is not in the countries list',
    ],
    ['is still being looked up', () => NEVER, 'Looking up the country of Belem Tower'],
  ])('does not link an attraction of which the country %s', async (_, place, message) => {
    findPlace.mockImplementation(place);
    await pick('attraction', 'belem', /Belem Tower/);
    expect(text()).toContain(message);
    await save();
    expect(updatePhoto).not.toHaveBeenCalled();
  });
});
