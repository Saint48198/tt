import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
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
