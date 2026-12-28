import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSortHarness } from '@angular/material/sort/testing';
import { MatTableHarness } from '@angular/material/table/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AttractionsListComponent } from './attractions-list/attractions-list.component';
import { CitiesListComponent } from './cities-list/cities-list.component';
import { CountriesListComponent } from './countries-list/countries-list.component';
import { StatesListComponent } from './states-list/states-list.component';

const lists: { name: string; component: Type<unknown> }[] = [
  { name: 'attractions', component: AttractionsListComponent },
  { name: 'cities', component: CitiesListComponent },
  { name: 'countries', component: CountriesListComponent },
  { name: 'states', component: StatesListComponent },
];

const older = { id: 1, name: 'Older', last_visited: '2020-01-01T00:00:00.000Z' };
const newer = { id: 2, name: 'Newer', last_visited: '2025-01-01T00:00:00.000Z' };
const never = { id: 3, name: 'Never', last_visited: null };

describe.each(lists)('Last Visited order in the $name list', ({ name, component }) => {
  it('keeps never-visited places last in both directions', async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: name, component }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/${name}`);
    const http = TestBed.inject(HttpTestingController);
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);

    /** Answers the list request with these rows and returns the names in the table. */
    const show = async (rows: unknown[]) => {
      http
        .match((req) => req.params.get('all') === 'true')
        .forEach((req) => req.flush({ total: 0, countries: [], states: [] }));
      await harness.fixture.whenStable();
      const request = http.expectOne((req) => req.url === `/api/${name}` && req.params.has('page'));
      request.flush({ total: rows.length, [name]: rows });
      harness.detectChanges();
      const table = await loader.getHarness(MatTableHarness);
      const names = (await table.getCellTextByColumnName())['name'].text;
      return names.map((text) => /Older|Newer|Never/.exec(text)?.[0]);
    };
    await show([never]);

    const sort = await loader.getHarness(MatSortHarness);
    const [header] = await sort.getSortHeaders({ label: 'Last Visited' });
    await header.click();
    expect(await show([older, newer, never])).toEqual(['Older', 'Newer', 'Never']);
    await header.click();
    expect(await show([newer, older, never])).toEqual(['Newer', 'Older', 'Never']);
  });
});
