import { expect, Page, test } from '@playwright/test';

const explorePath = '/explore-tester/explore';
const unitedStates = { id: 1, name: 'United States', abbreviation: 'US' };
const france = { id: 2, name: 'France', abbreviation: 'FR' };
// Explore lists only places that have a visit date.
const last_visited = '2024-06-01';
const newYorkState = { id: 3, country_id: 1, name: 'New York', abbr: 'NY', last_visited };
const newYorkCity = {
  id: 4,
  country_id: 1,
  country_name: 'United States',
  state_id: 3,
  state_name: 'New York',
  name: 'New York City',
  lat: 40.7128,
  lng: -74.006,
  last_visited,
};
const paris = {
  id: 5,
  country_id: 2,
  country_name: 'France',
  name: 'Paris',
  lat: 48.8566,
  lng: 2.3522,
  last_visited,
};
const eiffelTower = {
  id: 6,
  country_id: 2,
  country_name: 'France',
  name: 'Eiffel Tower',
  lat: 48.8584,
  lng: 2.2945,
  last_visited,
};

test.beforeEach(async ({ page }) => {
  const responses: Record<string, unknown> = {
    '/api/countries/visited/explore-tester': [unitedStates, france],
    '/api/states?username=explore-tester&country_id=1&all=true': { states: [newYorkState] },
    '/api/states?username=explore-tester&country_id=2&all=true': { states: [] },
    '/api/cities?username=explore-tester&country_id=1&all=true&state_id=3': {
      cities: [newYorkCity],
    },
    '/api/cities?username=explore-tester&country_id=2&all=true': { cities: [paris] },
    '/api/attractions?username=explore-tester&country_id=2&all=true': {
      attractions: [eiffelTower],
    },
    '/api/cities/4?username=explore-tester': newYorkCity,
    '/api/cities/5?username=explore-tester': paris,
    '/api/attractions/6?username=explore-tester': eiffelTower,
  };
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname.startsWith('/api/photos/')) {
      return route.fulfill({ json: { photos: [], page: 1, total: 0 } });
    }
    const query = searchParams.toString();
    const key = query ? `${pathname}?${query}` : pathname;
    return key in responses
      ? route.fulfill({ json: responses[key] })
      : route.fulfill({ status: 404 });
  });
  await page.route('https://en.wikipedia.org/**', (route) => route.fulfill({ json: {} }));
  await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort());
  await page.goto(explorePath);
});

/** The card with exactly this name, not the "View photos" button inside it. */
const card = (page: Page, name: string) =>
  page
    .locator('app-entity-list .explore-card')
    .filter({ has: page.getByRole('heading', { name, exact: true, level: 3 }) });

const destinations = [
  {
    label: 'a U.S. city through its state',
    selections: ['United States', 'New York', 'New York City'],
    path: '/US/NY/new-york-city',
    heading: 'New York City',
  },
  {
    label: 'a non-U.S. city directly from its country',
    selections: ['France', 'Paris'],
    path: '/FR/paris',
    heading: 'Paris',
  },
  {
    label: 'an attraction through the country attractions list',
    selections: ['France', 'View Attractions', 'Eiffel Tower'],
    path: '/FR/attractions/eiffel-tower',
    heading: 'Eiffel Tower',
  },
];

for (const destination of destinations) {
  test(`navigates to ${destination.label} and restores it on reload`, async ({ page }) => {
    for (const name of destination.selections) {
      const target =
        name === 'View Attractions' ? page.getByRole('button', { name }) : card(page, name);
      await target.click();
    }

    const detailHeading = page.getByRole('heading', {
      name: destination.heading,
      exact: true,
      level: 2,
    });
    await expect(page).toHaveURL(`${explorePath}${destination.path}`);
    await expect(detailHeading).toBeVisible();
    await page.reload();
    await expect(detailHeading).toBeVisible();
  });
}
