import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CountriesService } from '../../services/countries.service';
import { StatesService } from '../../services/states.service';
import { AttractionEditComponent } from './attraction-edit.component';

const allStates = {
  states: [
    { id: 11, name: 'Utah', country_id: 1 },
    { id: 12, name: 'Arizona', country_id: 1 },
    { id: 21, name: 'Ontario', country_id: 2 },
  ],
};

describe('AttractionEditComponent states', () => {
  let http: HttpTestingController;

  function open(states: { id: number }[], countryId = 1) {
    TestBed.configureTestingModule({
      imports: [AttractionEditComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: '5' }) } },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AttractionEditComponent);
    fixture.detectChanges();
    http
      .expectOne((req) => req.url === '/api/countries')
      .flush({
        countries: [
          { id: 1, name: 'United States' },
          { id: 2, name: 'Canada' },
        ],
      });
    http.expectOne('/api/attraction-types').flush({ types: [] });
    http
      .expectOne('/api/attractions/5')
      .flush({ id: 5, name: 'Park', country_id: countryId, lat: 1, lng: 2, states, aliases: [] });
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes(text));
    return {
      page: fixture.componentInstance,
      host,
      statesRequest: () => http.expectOne((req) => req.url === '/api/states'),
      click: (text: string) => {
        button(text)?.click();
        fixture.detectChanges();
      },
      refresh: () => fixture.detectChanges(),
      saveDisabled: () => button('Update Attraction')?.disabled,
    };
  }

  const savedBody = () =>
    http.expectOne((req) => req.method === 'PUT' && req.url === '/api/attractions/5').request.body;

  it('blocks saving after a load error and keeps the states after a retry', () => {
    const { page, host, statesRequest, click, refresh, saveDisabled } = open([
      { id: 11 },
      { id: 12 },
    ]);
    expect(saveDisabled()).toBe(true);

    statesRequest().flush('', { status: 500, statusText: 'Server Error' });
    refresh();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load states');
    expect(saveDisabled()).toBe(true);
    page.onSubmit(); // Pressing Enter in the form reaches this without the button.
    http.expectNone((req) => req.method === 'PUT');

    click('Retry');
    statesRequest().flush(allStates);
    refresh();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    click('Update Attraction');
    expect(savedBody().state_ids).toEqual([11, 12]);
  });

  it('saves an attraction that has no states', () => {
    const { statesRequest, click, refresh } = open([]);
    statesRequest().flush({ states: [] });
    refresh();
    click('Update Attraction');
    expect(savedBody().state_ids).toEqual([]);
  });

  it('keeps the states when the country is missing from the list', () => {
    const { statesRequest, click, refresh } = open([{ id: 31 }], 3);
    statesRequest().flush({ states: [{ id: 31, name: 'Region', country_id: 3 }] });
    refresh();
    click('Update Attraction');
    expect(savedBody().state_ids).toEqual([31]);
  });

  it('clears the old selection when the country changes', () => {
    const { page, statesRequest, click, refresh } = open([{ id: 11 }]);
    statesRequest().flush(allStates);
    page.form.get('country_id')?.setValue(2);
    refresh();
    statesRequest().flush(allStates);
    refresh();
    expect(page.states().map((s) => s.name)).toEqual(['Ontario']);
    click('Update Attraction');
    expect(savedBody().state_ids).toEqual([]);
  });
});

describe('Attraction type-ahead', () => {
  const canyon = {
    id: 'W1',
    name: 'Grand Canyon',
    kind: 'Geological formations',
    wikidata: 'Q118841',
    lat: 36.1,
    lng: -112.1,
  };
  afterEach(() => localStorage.removeItem('auth_token'));

  const arizona = { country: 'United States', state: 'Arizona', country_id: 1, state_id: 12 };

  const described = (value: string) => ({
    entities: { Q118841: { descriptions: { en: { value } } } },
  });

  async function open(role = 'admin') {
    const payload = { id: 1, username: 'fixture', roles: [role] };
    localStorage.setItem('auth_token', `header.${btoa(JSON.stringify(payload))}.signature`);
    TestBed.configureTestingModule({
      imports: [AttractionEditComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
        {
          provide: CountriesService,
          useValue: {
            getAllCountries: () =>
              of({
                countries: [
                  { id: 1, name: 'United States' },
                  { id: 2, name: 'Canada' },
                ],
              }),
          },
        },
        { provide: StatesService, useValue: { getAllStates: () => of(allStates) } },
      ],
    });
    const fixture = TestBed.createComponent(AttractionEditComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/attraction-types').flush({
      types: [
        { id: 1, name: 'UNESCO', slug: 'unesco' },
        { id: 2, name: 'National Park', slug: 'national-park' },
        { id: 3, name: 'State Park', slug: 'state-park' },
        { id: 4, name: 'Landmark', slug: 'landmark' },
      ],
    });
    const page = TestbedHarnessEnvironment.loader(fixture);
    const name = await page.getHarness(
      MatAutocompleteHarness.with({ selector: '[formControlName="name"]' })
    );
    const host = fixture.nativeElement as HTMLElement;
    const descriptions = () => {
      const requests = http.match((r) => r.url === 'https://www.wikidata.org/w/api.php');
      const [request, ...more] = requests.filter((r) => !r.cancelled);
      expect(request).toBeDefined();
      expect(more).toEqual([]);
      return request;
    };
    return {
      http,
      name,
      form: fixture.componentInstance.form,
      note: () => fixture.componentInstance.suggestionNote(),
      place: () => http.expectOne((r) => r.url === '/api/geocode/place'),
      article: () => http.expectOne((r) => r.url === '/api/info/attraction'),
      shown: () =>
        Array.from(host.querySelectorAll('app-location-details dd'), (dd) =>
          dd.textContent?.trim()
        ),
      error: () => host.querySelector('.details-error')?.textContent,
      link: () => host.querySelector('.details-link') as HTMLButtonElement,
      create: async () =>
        (await page.getHarness(MatButtonHarness.with({ text: 'Create Attraction' }))).click(),
      dialog: () =>
        TestbedHarnessEnvironment.documentRootLoader(fixture).getHarness(MatDialogHarness),
      descriptions,
      input: (control: string) =>
        host.querySelector(`input[formControlName="${control}"]`) as HTMLInputElement,
      hint: () => host.querySelector('mat-hint')?.textContent,
      choose: async (description: string | null = 'canyon in Arizona') => {
        await name.enterText('Gran');
        const lookup = await vi.waitFor(() => http.expectOne('/api/geocode/attractions?q=Gran'));
        lookup.flush({ suggestions: [canyon] });
        if (description !== null) descriptions().flush(described(description));
        await vi.waitFor(async () => expect(await name.isOpen()).toBe(true));
        await name.selectOption({ text: /Grand Canyon/ });
      },
    };
  }

  it('fills in the details and Wikipedia term, and saves them', async () => {
    const { choose, place, article, shown, create, http, note } = await open();
    await choose();
    expect(shown()).toEqual(['—', '—', '36.1', '-112.1']);
    place().flush(arizona);
    const lookup = article();
    expect(lookup.request.params.get('wikidata')).toBe('Q118841');
    lookup.flush({ title: 'Grand Canyon', types: ['national-park'], description: 'canyon' });
    await create();
    expect(shown().slice(0, 2)).toEqual(['United States', 'Arizona']);
    expect(note()).toBe('');
    expect(http.expectOne('/api/attractions').request.body).toMatchObject({
      name: 'Grand Canyon',
      country_id: 1,
      state_ids: [12],
      lat: 36.1,
      lng: -112.1,
      wiki_term: 'Grand Canyon',
      description: 'canyon',
      type_ids: [2],
    });
  });

  it('shows the suggestions before their descriptions arrive', async () => {
    const { name, http, descriptions } = await open();
    const texts = async () => Promise.all((await name.getOptions()).map((o) => o.getText()));
    await name.enterText('Gran');
    const lookup = await vi.waitFor(() => http.expectOne('/api/geocode/attractions?q=Gran'));
    lookup.flush({ suggestions: [canyon] });
    const request = descriptions();
    expect(request.request.headers.keys()).toEqual([]);
    await vi.waitFor(async () => expect((await texts())[0]).toContain('Geological formations'));
    request.flush(described('canyon in Arizona'));
    await vi.waitFor(async () => expect((await texts())[0]).toContain('canyon in Arizona'));
  });

  it('fills in the types and description, but keeps what the admin entered', async () => {
    const { choose, article, form, name } = await open();
    await choose(null);
    article().flush({ title: null, types: ['unesco', 'national-park'], description: 'a canyon' });
    expect(form.value).toMatchObject({ type_ids: [1, 2], description: 'a canyon' });

    await name.clear();
    await choose();
    expect(form.value).toMatchObject({ type_ids: [], description: '' });
    article().flush({ title: null, types: ['landmark'], description: 'canyon in Arizona' });
    expect(form.value).toMatchObject({ type_ids: [4], description: 'canyon in Arizona' });

    form.patchValue({ type_ids: [3], description: 'My own words' });
    await name.clear();
    await choose();
    article().flush({ title: null, types: ['unesco'], description: 'canyon in Arizona' });
    expect(form.value).toMatchObject({ type_ids: [3], description: 'My own words' });
  });

  it('uses the description from the list when the lookup fails', async () => {
    const { choose, article, form } = await open();
    await choose();
    article().flush('', { status: 502, statusText: 'Bad Gateway' });
    expect(form.value).toMatchObject({ type_ids: [], description: 'canyon in Arizona' });
  });

  describe('for other users', () => {
    const facts = { title: 'Grand Canyon', types: ['unesco'], description: 'canyon in Arizona' };

    it('adds the chosen attraction and sends only its id and the visited date', async () => {
      const { choose, place, article, link, input, form, create, http } = await open('user');
      await choose();
      place().flush(arizona);
      article().flush(facts);
      expect(link()).toBeNull();
      expect(input('description')).toMatchObject({ readOnly: true, value: 'canyon in Arizona' });
      expect(input('wiki_term')).toMatchObject({ readOnly: true, value: 'Grand Canyon' });
      expect(form.get('type_ids')).toMatchObject({ disabled: true, value: [1] });
      await create();
      expect(http.expectOne('/api/attractions').request.body).toEqual({
        place_id: 'W1',
        last_visited: null,
      });
    });

    it('needs a new choice after the name is changed', async () => {
      const { choose, place, article, name, shown, form, error, create, http } = await open('user');
      await choose();
      place().flush(arizona);
      article().flush(facts);
      await name.clear();
      await name.enterText('X');
      expect(shown()).toEqual(['—', '—', '—', '—']);
      expect(form.getRawValue()).toMatchObject({ wiki_term: '', description: '', type_ids: [] });
      await create();
      http.expectNone('/api/attractions');
      expect(error()).toBe('Type an attraction name and pick a suggestion.');
    });
  });

  it('asks to pick from the list when a name is only typed', async () => {
    const { name, http, hint, choose } = await open();
    await name.enterText('Gra');
    (await vi.waitFor(() => http.expectOne('/api/geocode/attractions?q=Gra'))).flush({
      suggestions: [canyon],
    });
    await vi.waitFor(async () => expect(await name.isOpen()).toBe(true));
    expect(hint()).toContain('Pick an attraction from the list');
    http.match((r) => r.url.includes('wikidata'));
    await name.clear();
    await choose();
    expect(hint()).not.toContain('Pick an attraction from the list');
  });

  it('keeps a typed Wikipedia term and says when the country was not found', async () => {
    const { choose, place, article, form, note } = await open();
    form.get('wiki_term')?.setValue('My own term');
    await choose();
    place().flush(null, { status: 404, statusText: 'Not Found' });
    article().flush({ title: 'Grand Canyon', types: [] });
    expect(form.value.wiki_term).toBe('My own term');
    expect(note()).toContain('The country was not found');
  });

  it('changes the details, with several states, only by saving the dialog', async () => {
    const { choose, place, link, dialog, shown, create, http } = await open();
    expect(link().disabled).toBe(true);
    await choose();
    place().flush(arizona);
    link().click();
    const edit = await dialog();
    expect(await edit.getTitleText()).toBe('Edit attraction details');
    await (await edit.getHarness(MatSelectHarness)).clickOptions({ text: 'Utah' });
    await (
      await edit.getHarness(MatInputHarness.with({ selector: '[formControlName="lat"]' }))
    ).setValue('37');
    expect(shown()).toEqual(['United States', 'Arizona', '36.1', '-112.1']);
    await (await edit.getHarness(MatButtonHarness.with({ text: 'Save' }))).click();
    expect(shown()).toEqual(['United States', 'Utah, Arizona', '37', '-112.1']);
    await create();
    const { state_ids } = http.expectOne('/api/attractions').request.body;
    expect([...state_ids].sort()).toEqual([11, 12]);
  });

  it('does not replace saved details with a late country lookup', async () => {
    const { choose, place, link, dialog, shown } = await open();
    await choose();
    const late = place();
    link().click();
    const edit = await dialog();
    const country = await edit.getHarness(MatAutocompleteHarness);
    await country.enterText('Can');
    await country.selectOption({ text: 'Canada' });
    await (await edit.getHarness(MatButtonHarness.with({ text: 'Save' }))).click();
    expect(late.cancelled).toBe(true);
    expect(shown()[0]).toBe('Canada');
  });

  it('asks for the details when they are missing', async () => {
    const { error, create, name, http } = await open();
    await name.enterText('My');
    expect(error()).toBeUndefined();
    await create();
    expect(error()).toContain('pick a suggestion');
    http.expectNone('/api/attractions');
  });
});
