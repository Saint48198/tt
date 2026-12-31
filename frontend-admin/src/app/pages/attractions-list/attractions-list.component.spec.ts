import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { Location } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '@shared/services';
import { of } from 'rxjs';
import { AttractionsService } from '../../services/attractions.service';
import { CountriesService } from '../../services/countries.service';
import { VisitsService } from '../../services/visits.service';
import { AttractionsListComponent } from './attractions-list.component';

describe('Attractions list country filter', () => {
  const getAttractions = vi.fn();
  let fixture: ComponentFixture<unknown>;
  let box: MatAutocompleteHarness;

  async function open(url: string) {
    getAttractions.mockReset().mockReturnValue(of({ attractions: [], total: 0 }));
    const countries = [
      { id: 1, name: 'France' },
      { id: 2, name: 'United States' },
    ];
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideRouter([{ path: 'attractions', component: AttractionsListComponent }]),
        { provide: AttractionsService, useValue: { getAttractions } },
        { provide: CountriesService, useValue: { getAllCountries: () => of({ countries }) } },
        { provide: VisitsService, useValue: {} },
        { provide: AuthService, useValue: { hasRole: () => true } },
      ],
    });
    const harness = await RouterTestingHarness.create(url);
    fixture = harness.fixture;
    box = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatAutocompleteHarness);
  }
  const lastCountry = () => getAttractions.mock.calls.slice(-1)[0][0].country_id;

  it('lists the attractions of the country that is typed and picked', async () => {
    await open('/attractions');
    expect(lastCountry()).toBeUndefined();
    await box.enterText('unit');
    expect(await box.getOptions()).toHaveLength(1);
    await box.selectOption({ text: 'United States' });
    expect(lastCountry()).toBe(2);
    expect(TestBed.inject(Location).path()).toContain('country=united-states');
  });

  it('shows the country in the address, and lists all of them with All', async () => {
    await open('/attractions?country=france');
    expect(await box.getValue()).toBe('France');
    expect(lastCountry()).toBe(1);
    await box.focus();
    await box.selectOption({ text: 'All' });
    expect(lastCountry()).toBeUndefined();
    expect(TestBed.inject(Location).path()).not.toContain('country=');
  });
});
