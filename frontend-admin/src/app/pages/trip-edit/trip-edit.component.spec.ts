import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { AnyPlanItem, CitySuggestion, PlanItemType } from '../../interfaces';
import { CitiesService } from '../../services/cities.service';
import { CountriesService } from '../../services/countries.service';
import { TripEditComponent } from './trip-edit.component';

const countries = [
  { id: 1, name: 'United States' },
  { id: 2, name: 'Portugal' },
];
const cities = [
  {
    id: 40,
    name: 'Portland',
    country_id: 1,
    country_name: 'United States',
    state_id: 7,
    state_name: 'Oregon',
  },
];
const place = (changes: Partial<CitySuggestion>): CitySuggestion => ({
  id: 77,
  name: 'Portland',
  state: 'Maine',
  country: 'United States',
  country_code: 'US',
  country_id: 1,
  state_id: 8,
  lat: 43.66,
  lng: -70.26,
  ...changes,
});
const day = { startDate: '2027-05-01', endDate: '2027-05-01' };

describe('Cities in a trip plan', () => {
  let fixture: ComponentFixture<TripEditComponent>;
  let http: HttpTestingController;
  let page: HarnessLoader;

  async function open(plan: object[] = []) {
    const payload = { id: 1, username: 'fixture', roles: ['admin'] };
    localStorage.setItem('auth_token', `header.${btoa(JSON.stringify(payload))}.signature`);
    TestBed.configureTestingModule({
      imports: [TripEditComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: CountriesService, useValue: { getAllCountries: () => of({ countries }) } },
        { provide: CitiesService, useValue: { getAllCities: () => of({ cities }) } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: '5' }) } },
        },
      ],
    });
    fixture = TestBed.createComponent(TripEditComponent);
    http = TestBed.inject(HttpTestingController);
    page = TestbedHarnessEnvironment.loader(fixture);
    fixture.detectChanges();
    http.expectOne('/api/trips/5').flush({ id: 5, name: 'Trip', plan });
    fixture.detectChanges();
  }
  afterEach(() => {
    localStorage.removeItem('auth_token');
    http.verify({ ignoreCancelled: true });
  });

  function add(type: PlanItemType) {
    fixture.componentInstance.startAddPlanItem(type);
    fixture.componentInstance.planItemForm().patchValue({
      startDate: new Date(2027, 4, 1),
      endDate: new Date(2027, 4, 1),
    });
    fixture.detectChanges();
  }

  const field = async (label: string): Promise<MatAutocompleteHarness> => {
    const labels = [...fixture.nativeElement.querySelectorAll('.plan-item-form mat-label')];
    const input = labels
      .find((element) => element.textContent.trim() === label)
      .closest('mat-form-field')
      .querySelector('input');
    return page.getHarness(MatAutocompleteHarness.with({ selector: `#${input.id}` }));
  };
  /** The state and country next to a city. They are text and not fields. */
  const shown = (label: string) =>
    ['State', 'Country'].map((part) => {
      const details = [...fixture.nativeElement.querySelectorAll('.city-detail')];
      const detail = details.find(
        (element) =>
          element.querySelector('.city-detail-label').textContent === `${label} ${part}`.trim()
      );
      expect(detail.querySelector('input, select, [contenteditable]')).toBeNull();
      return detail.querySelector('.city-detail-value').textContent;
    });
  const formValue = () => fixture.componentInstance.planItemForm().value;
  const press = async (text: string | RegExp) =>
    (await page.getHarness(MatButtonHarness.with({ text }))).click();

  async function pick(label: string, text: string, option: RegExp, ...found: CitySuggestion[]) {
    const input = await field(label);
    await input.clear();
    await input.enterText(text);
    const lookup = await vi.waitFor(() => http.expectOne(`/api/geocode/cities?q=${text}`));
    lookup.flush({ suggestions: found });
    await vi.waitFor(async () => expect(await input.getOptions()).not.toHaveLength(0));
    await input.selectOption({ text: option });
  }

  /** Saves the trip and returns the plan that was sent. */
  async function save(): Promise<AnyPlanItem[]> {
    await press(/Update Trip/);
    const request = http.expectOne({ method: 'PUT', url: '/api/trips/5' });
    return request.request.body.plan;
  }

  it.each<[PlanItemType, string, string]>([
    ['flight', 'fromCountryId', 'toCountryId'],
    ['ferry', 'countryIdFrom', 'countryIdTo'],
    ['train', 'countryIdFrom', 'countryIdTo'],
  ])(
    'fills in From and To of a %s, and adds nothing until the trip is saved',
    async (type, from, to) => {
      await open();
      add(type);
      await pick('From', 'Portl', /Maine/, place({}));
      await pick(
        'To',
        'Lis',
        /Lisbon/,
        place({ id: 78, name: 'Lisbon', state: undefined, country: 'Portugal', country_id: 2 })
      );

      expect(formValue()).toMatchObject({ from: 'Portland', [from]: 1, to: 'Lisbon', [to]: 2 });
      await press('Add');
      // Only the lookups were sent so far.
      http.expectNone((request) => request.method !== 'GET');

      const [item] = await save();
      expect(item).toMatchObject({
        from: 'Portland',
        to: 'Lisbon',
        cities: {
          from: { place_id: 77, state: 'Maine', country: 'United States' },
          to: { place_id: 78, country: 'Portugal' },
        },
      });
    }
  );

  it('shows the state and country read-only', async () => {
    await open();
    add('flight');
    expect(shown('From')).toEqual(['—', '—']);
    await pick('From', 'Portl', /Maine/, place({}));
    expect(shown('From')).toEqual(['Maine', 'United States']);
    await pick(
      'From',
      'Lis',
      /Lisbon/,
      place({ name: 'Lisbon', state: undefined, country: 'Portugal', country_id: 2 })
    );
    expect(shown('From')).toEqual(['—', 'Portugal']);
  });

  it('shows them for the locations of a car rental as well', async () => {
    await open();
    add('car_rental');
    await pick('Pickup Location', 'Portl', /Maine/, place({}));
    expect(shown('Pickup')).toEqual(['Maine', 'United States']);
    expect(shown('Dropoff')).toEqual(['—', '—']);
  });

  it('saves a typed place without a country', async () => {
    await open();
    add('ferry');
    await (await field('From')).enterText('Pier 9');
    await (await field('To')).enterText('Pier 10');
    await press('Add');
    const [item] = await save();
    expect(item).toMatchObject({ from: 'Pier 9', countryIdFrom: null, to: 'Pier 10', cities: {} });
  });

  it('keeps the country of an older item, and names its state', async () => {
    const item = { id: 1, order: 1, type: 'flight', ...day, from: 'Portland', to: 'Kuta, Bali' };
    await open([{ ...item, fromCountryId: 1, toCountryId: 2 }]);
    fixture.componentInstance.startEditPlanItem(fixture.componentInstance.planItems()[0]);
    fixture.detectChanges();
    expect(shown('From')).toEqual(['Oregon', 'United States']);
    expect(shown('To')).toEqual(['—', 'Portugal']);
    await press('Save');
    const [saved] = await save();
    expect(saved).toMatchObject({ fromCountryId: 1, to: 'Kuta, Bali', toCountryId: 2 });
  });

  it('suggests a city of our list once, and uses it', async () => {
    await open();
    add('flight');
    const input = await field('From');
    await input.enterText('Portl');
    (await vi.waitFor(() => http.expectOne('/api/geocode/cities?q=Portl'))).flush({
      suggestions: [place({ id: 76, state: 'Oregon', state_id: 7 }), place({})],
    });
    const options = await input.getOptions();
    expect(await Promise.all(options.map((option) => option.getText()))).toEqual([
      expect.stringContaining('Oregon'),
      expect.stringContaining('Maine'),
    ]);
    await options[0].click();
    expect(formValue().cities.from).toMatchObject({ city_id: 40, state: 'Oregon' });
    expect(formValue().cities.from.place_id).toBeUndefined();
  });

  it('removes a city with its state and country', async () => {
    await open();
    add('flight');
    const remove = () =>
      page.getHarnessOrNull(MatButtonHarness.with({ selector: '[aria-label="Remove From city"]' }));
    expect(await remove()).toBeNull();
    await pick('From', 'Portl', /Maine/, place({}));
    await (await remove())?.click();
    expect(formValue()).toMatchObject({ from: '', fromCountryId: null, cities: {} });
    expect(shown('From')).toEqual(['—', '—']);
    expect(await remove()).toBeNull();
  });

  it('forgets the picked city when its name is changed', async () => {
    await open();
    add('flight');
    await pick('From', 'Portl', /Maine/, place({}));
    await (await field('From')).enterText('x');
    expect(formValue()).toMatchObject({ from: 'Portlandx', fromCountryId: null, cities: {} });
  });

  it('does not add a city of a country that is not in the list', async () => {
    await open();
    add('flight');
    await pick('From', 'Atl', /Atlantis/, place({ country: 'Atlantis', country_id: null }));
    expect(formValue().cities.from.place_id).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('Atlantis is not in the countries list');
    expect(shown('From')).toEqual(['Maine', 'Atlantis']);
  });

  it('can remove and replace a city of a saved item', async () => {
    const item = { id: 1, order: 1, type: 'flight', ...day, from: 'Detroit', to: 'Kuta, Bali' };
    await open([{ ...item, fromCountryId: 1, toCountryId: 2 }]);
    fixture.componentInstance.startEditPlanItem(fixture.componentInstance.planItems()[0]);
    fixture.detectChanges();
    await (
      await page.getHarness(MatButtonHarness.with({ selector: '[aria-label="Remove To city"]' }))
    ).click();
    await pick('To', 'Portl', /Oregon/);
    await press('Save');
    const [saved] = await save();
    expect(saved).toMatchObject({
      from: 'Detroit',
      fromCountryId: 1,
      to: 'Portland',
      toCountryId: 1,
      cities: { to: { city_id: 40 } },
    });
  });

  it('has a country to choose and no button to add one for an attraction', async () => {
    await open();
    add('attraction');
    expect(fixture.nativeElement.textContent).not.toContain('Add new');
    await (await field('Country')).enterText('Port');
    await (await field('Country')).selectOption({ text: 'Portugal' });
    expect(formValue().countryId).toBe(2);
  });

  it.each<PlanItemType>(['flight', 'accommodation', 'car_rental', 'ferry', 'train'])(
    'has no button to add a city or country to a %s',
    async (type) => {
      await open();
      add(type);
      expect(fixture.nativeElement.textContent).not.toContain('Add new');
      expect(fixture.nativeElement.querySelector('app-city-field')).not.toBeNull();
    }
  );
});
