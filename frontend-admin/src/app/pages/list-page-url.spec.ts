import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatPaginatorHarness } from '@angular/material/paginator/testing';
import { MatSlideToggleHarness } from '@angular/material/slide-toggle/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AttractionsListComponent } from './attractions-list/attractions-list.component';
import { CitiesListComponent } from './cities-list/cities-list.component';
import { CountriesListComponent } from './countries-list/countries-list.component';
import { StatesListComponent } from './states-list/states-list.component';
import { UsersListComponent } from './users-list/users-list.component';

const lists: { name: string; component: Type<unknown> }[] = [
  { name: 'attractions', component: AttractionsListComponent },
  { name: 'cities', component: CitiesListComponent },
  { name: 'countries', component: CountriesListComponent },
  { name: 'states', component: StatesListComponent },
  { name: 'users', component: UsersListComponent },
];

describe.each(lists)('Page number in the $name URL', ({ name, component }) => {
  async function open(query = '') {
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
    await harness.navigateByUrl(`/${name}${query}`);
    const http = TestBed.inject(HttpTestingController);

    /** Answers filter options, then returns the request for the list itself. */
    const listRequest = async (): Promise<TestRequest> => {
      http
        .match((req) => req.params.get('all') === 'true')
        .forEach((req) =>
          req.flush({ total: 1, countries: [{ id: 7, name: 'United States' }], states: [] })
        );
      await harness.fixture.whenStable();
      return http.expectOne((req) => req.url === `/api/${name}` && req.params.has('page'));
    };
    const respond = async (total = 60) => {
      const request = await listRequest();
      const page = request.request.params.get('page');
      request.flush({ total, [name]: [] });
      harness.detectChanges();
      await harness.fixture.whenStable();
      return page;
    };
    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const goTo = (query: string) => harness.navigateByUrl(`/${name}${query}`);
    return { respond, loader, goTo, url: () => TestBed.inject(Router).url };
  }

  it('shows the first page and adds page=1 when the page is missing', async () => {
    const { respond, url } = await open();
    expect(await respond()).toBe('1');
    expect(url()).toBe(`/${name}?page=1`);
  });

  it('opens the page in the URL and follows the paginator', async () => {
    const { respond, loader, url } = await open('?page=2');
    expect(await respond()).toBe('2');
    const paginator = await loader.getHarness(MatPaginatorHarness);
    expect(await paginator.getRangeLabel()).toBe('26 – 50 of 60');
    await paginator.goToNextPage();
    expect(await respond()).toBe('3');
    expect(url()).toBe(`/${name}?page=3`);
  });

  it('returns to the first page when its own menu link is clicked, and Back returns', async () => {
    const { respond, goTo, url } = await open('?page=2');
    await respond();
    await goTo('');
    expect(await respond()).toBe('1');
    expect(url()).toBe(`/${name}?page=1`);
    await goTo('?page=2');
    expect(await respond()).toBe('2');
  });

  it('treats an invalid page as the first', async () => {
    const { respond, url } = await open('?page=abc');
    expect(await respond()).toBe('1');
    expect(url()).toBe(`/${name}?page=1`);
  });

  it('moves to the last page when the page is past the end', async () => {
    const { respond, url } = await open('?page=99');
    expect(await respond()).toBe('99');
    expect(await respond()).toBe('3');
    expect(url()).toBe(`/${name}?page=3`);
  });

  it('returns to the first page once when a filter changes', async () => {
    const { respond, loader, url } = await open('?page=3');
    await respond();
    await (await loader.getHarness(MatSlideToggleHarness)).check();
    expect(await respond()).toBe('1');
    expect(url()).toMatch(/[?&]page=1(&|$)/);
    expect(await (await loader.getHarness(MatPaginatorHarness)).getRangeLabel()).toBe(
      '1 – 25 of 60'
    );
  });
});
