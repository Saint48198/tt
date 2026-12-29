import { HarnessLoader } from '@angular/cdk/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CitySuggestion } from '../../interfaces';
import { CountriesService } from '../../services/countries.service';
import { StatesService } from '../../services/states.service';
import { CityEditComponent } from './city-edit.component';

const countries = [
  { id: 1, name: 'United States', abbreviation: 'US' },
  { id: 2, name: 'Portugal', abbreviation: 'PT' },
  { id: 3, name: 'Indonesia', abbreviation: 'ID' },
];
const states = [
  { id: 10, name: 'Virginia', country_id: 1 },
  { id: 11, name: 'West Virginia', country_id: 1 },
  { id: 12, name: 'Yogyakarta', country_id: 3 },
];
const place = (changes: Partial<CitySuggestion>): CitySuggestion => ({
  id: 77,
  name: 'Charleston',
  state: 'West Virginia',
  country: 'United States',
  country_code: 'US',
  country_id: 1,
  state_id: 11,
  lat: 38.35,
  lng: -81.63,
  ...changes,
});

describe('City type-ahead', () => {
  let fixture: ComponentFixture<CityEditComponent>;
  let http: HttpTestingController;
  let name: MatAutocompleteHarness;
  let page: HarnessLoader;
  let overlay: HarnessLoader;

  async function open(...roles: string[]) {
    const payload = { id: 1, username: 'fixture', roles };
    localStorage.setItem('auth_token', `header.${btoa(JSON.stringify(payload))}.signature`);
    TestBed.configureTestingModule({
      imports: [CityEditComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        { provide: CountriesService, useValue: { getAllCountries: () => of({ countries }) } },
        { provide: StatesService, useValue: { getAllStates: () => of({ states }) } },
      ],
    });
    fixture = TestBed.createComponent(CityEditComponent);
    http = TestBed.inject(HttpTestingController);
    page = TestbedHarnessEnvironment.loader(fixture);
    overlay = TestbedHarnessEnvironment.documentRootLoader(fixture);
    name = await page.getHarness(
      MatAutocompleteHarness.with({ selector: '[formControlName="name"]' })
    );
  }
  // Typing on replaces a lookup that has not answered yet.
  afterEach(() => {
    localStorage.removeItem('auth_token');
    http.verify({ ignoreCancelled: true });
  });

  /** The lookup is sent once typing has paused. */
  const lookup = (q: string) => vi.waitFor(() => http.expectOne(`/api/geocode/cities?q=${q}`));

  const listOpens = () => vi.waitFor(async () => expect(await name.isOpen()).toBe(true));

  const shown = () =>
    [...fixture.nativeElement.querySelectorAll('app-location-details dd')].map((dd) =>
      dd.textContent.trim()
    );

  const article = () => http.expectOne((request) => request.url === '/api/info/city');

  async function choose(suggestion: CitySuggestion, title: string | null = null) {
    await name.clear();
    await name.enterText('Char');
    (await lookup('Char')).flush({ suggestions: [suggestion] });
    await listOpens();
    await name.selectOption({ text: new RegExp(suggestion.name) });
    article().flush({ title: title });
    return fixture.componentInstance.form.value;
  }

  describe('for admins', () => {
    beforeEach(() => open('admin'));

    it('fills in the name, country, state and coordinates', async () => {
      expect(await choose(place({}))).toMatchObject({
        name: 'Charleston',
        country_id: 1,
        state_id: 11,
        lat: 38.35,
        lng: -81.63,
      });
      expect(await name.getValue()).toBe('Charleston');
      expect(shown()).toEqual(['United States', 'West Virginia', '38.35', '-81.63']);
      expect(fixture.componentInstance.suggestionNote()).toBe('');
    });

    it('leaves the state empty for a country without states', async () => {
      const value = await choose(
        place({
          name: 'Lisbon',
          state: undefined,
          country: 'Portugal',
          country_id: 2,
          state_id: null,
        })
      );
      expect(value).toMatchObject({ country_id: 2, state_id: null });
      expect(fixture.componentInstance.suggestionNote()).toBe('');
    });

    it('says so when the state or the country is not in the lists', async () => {
      await choose(place({ state: 'Ohio', state_id: null }));
      expect(fixture.componentInstance.suggestionNote()).toContain(
        'Ohio is not in the states list'
      );

      const value = await choose(place({ country: 'Atlantis', country_id: null, state_id: null }));
      expect(value).toMatchObject({ country_id: null, state_id: null });
      expect(fixture.componentInstance.suggestionNote()).toContain('Atlantis is not in the');
    });

    it('fills in the Wikipedia term, and replaces it for another city', async () => {
      const term = () => fixture.componentInstance.form.value.wiki_term;
      await choose(place({}), 'Charleston, West Virginia');
      expect(term()).toBe('Charleston, West Virginia');
      await choose(place({ state: 'Virginia' }));
      expect(term()).toBe('');
      expect(fixture.componentInstance.wikiNote()).toContain('No Wikipedia article');
    });

    it('keeps a Wikipedia term typed by the admin', async () => {
      const term = fixture.componentInstance.form.get('wiki_term');
      term?.setValue('My own term');
      await name.enterText('Char');
      (await lookup('Char')).flush({ suggestions: [place({})] });
      await listOpens();
      await name.selectOption({ text: /Charleston/ });
      http.expectNone((request) => request.url === '/api/info/city');
      expect(term?.value).toBe('My own term');
    });

    it('waits for three characters', async () => {
      await name.enterText('Ch');
      await new Promise((resolve) => setTimeout(resolve, 400));
      http.expectNone(() => true);
    });

    it('keeps working after a failed lookup', async () => {
      await name.enterText('Lis');
      (await lookup('Lis')).flush(null, { status: 502, statusText: 'Bad Gateway' });
      expect(fixture.componentInstance.suggestionStatus()).toBe('failed');

      await name.enterText('bon');
      (await lookup('Lisbon')).flush({ suggestions: [place({ name: 'Lisbon' })] });
      await listOpens();
      expect(await name.getOptions()).toHaveLength(1);
    });

    describe('city details', () => {
      const button = (text: string) => page.getHarness(MatButtonHarness.with({ text }));
      const link = (): HTMLButtonElement => fixture.nativeElement.querySelector('.details-link');
      const openDetails = async () => {
        link().click();
        return overlay.getHarness(MatDialogHarness);
      };
      const field = (dialog: MatDialogHarness, control: string) =>
        dialog.getHarness(MatInputHarness.with({ selector: `[formControlName="${control}"]` }));
      const press = async (dialog: MatDialogHarness, text: string) =>
        (await dialog.getHarness(MatButtonHarness.with({ text }))).click();

      it('are read-only on the page and changed by saving the dialog', async () => {
        await choose(place({}));
        expect(fixture.nativeElement.querySelector('[formControlName="lat"]')).toBeNull();

        const dialog = await openDetails();
        expect(await (await field(dialog, 'lat')).getValue()).toBe('38.35');
        await (await field(dialog, 'lat')).setValue('40.5');
        const state = await dialog.getHarness(MatSelectHarness);
        await state.clickOptions({ text: 'Virginia' });
        expect(shown()[2]).toBe('38.35');
        await press(dialog, 'Save');

        expect(shown()).toEqual(['United States', 'Virginia', '40.5', '-81.63']);
        expect(fixture.componentInstance.form.value).toMatchObject({ state_id: 10, lat: 40.5 });
      });

      it('stay the same after cancel', async () => {
        await choose(place({}));
        const dialog = await openDetails();
        await (await field(dialog, 'lat')).setValue('1');
        await press(dialog, 'Cancel');
        expect(shown()[2]).toBe('38.35');
      });

      it('drop the state when another country is chosen, and need a country to save', async () => {
        await choose(place({}));
        const dialog = await openDetails();
        const country = await dialog.getHarness(MatAutocompleteHarness);
        expect(await country.getValue()).toBe('United States');
        await country.clear();
        const save = await dialog.getHarness(MatButtonHarness.with({ text: 'Save' }));
        expect(await save.isDisabled()).toBe(true);
        await country.enterText('Port');
        await country.selectOption({ text: 'Portugal' });
        await save.click();
        expect(shown().slice(0, 2)).toEqual(['Portugal', '—']);
      });

      it('open without the country list covering the fields', async () => {
        await choose(place({}));
        const dialog = await openDetails();
        const country = await dialog.getHarness(MatAutocompleteHarness);
        expect(await country.isOpen()).toBe(false);
      });

      it('can only be edited once there is a city name', async () => {
        expect(link().disabled).toBe(true);
        await name.enterText(' ');
        expect(link().disabled).toBe(true);
        await name.enterText('Xy');
        expect(link().disabled).toBe(false);
      });

      it('are asked for when creating a city without them', async () => {
        expect(fixture.nativeElement.querySelector('.details-error')).toBeNull();
        await (await button('Create City')).click();
        expect(fixture.nativeElement.textContent).toContain('Name is required');
        expect(fixture.nativeElement.querySelector('.details-error')).not.toBeNull();
      });
    });
  });

  describe('for other users', () => {
    beforeEach(() => open('user'));
    const wiki = () =>
      page.getHarness(MatInputHarness.with({ selector: '[formControlName="wiki_term"]' }));
    const create = async () =>
      (await page.getHarness(MatButtonHarness.with({ text: 'Create City' }))).click();

    it('adds the chosen city and sends only its id and the visited date', async () => {
      await choose(place({}), 'Charleston, West Virginia');
      expect(fixture.nativeElement.querySelector('.details-link')).toBeNull();
      expect(await (await wiki()).isReadonly()).toBe(true);
      expect(await (await wiki()).getValue()).toBe('Charleston, West Virginia');
      await create();
      const request = http.expectOne('/api/cities');
      expect(request.request.body).toEqual({ place_id: 77, last_visited: null });
    });

    it('needs a new choice after the name is changed', async () => {
      await choose(place({}), 'Charleston, West Virginia');
      await name.clear();
      await name.enterText('X');
      expect(shown()).toEqual(['—', '—', '—', '—']);
      expect(await (await wiki()).getValue()).toBe('');
      await create();
      http.expectNone('/api/cities');
      expect(fixture.nativeElement.querySelector('.details-error').textContent).toContain(
        'pick a suggestion'
      );
    });
  });
});
