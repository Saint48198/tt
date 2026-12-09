import { expect, test } from '@playwright/test';

const explorePath = '/explore-tester/explore';
const unitedStates = { id: 1, name: 'United States', abbreviation: 'US' };
const france = { id: 2, name: 'France', abbreviation: 'FR' };
const newYorkState = { id: 3, country_id: 1, name: 'New York', abbr: 'NY' };
const newYorkCity = {
  id: 4,
  country_id: 1,
  country_name: 'United States',
  state_id: 3,
  state_name: 'New York',
  name: 'New York City',
  lat: 40.7128,
  lng: -74.006,
};
const paris = {
  id: 5,
  country_id: 2,
  country_name: 'France',
  name: 'Paris',
  lat: 48.8566,
  lng: 2.3522,
};
const eiffelTower = {
  id: 6,
  country_id: 2,
  country_name: 'France',
  name: 'Eiffel Tower',
  lat: 48.8584,
  lng: 2.2945,
};

test.beforeEach(async ({ page }) => {
  const responses: Record<string, unknown> = {
    '/api/countries/visited/explore-tester': [unitedStates, france],
    '/api/states?country_id=1&all=true': { states: [newYorkState] },
    '/api/states?country_id=2&all=true': { states: [] },
    '/api/cities?country_id=1&limit=100&state_id=3': { cities: [newYorkCity] },
    '/api/cities?country_id=2&limit=100': { cities: [paris] },
    '/api/attractions?country_id=2&limit=100': { attractions: [eiffelTower] },
    '/api/cities/4': newYorkCity,
    '/api/cities/5': paris,
    '/api/attractions/6': eiffelTower,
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

const destinations = [
  {
    label: 'a U.S. city through its state',
    selections: [/United States/, /New York/, /New York City/],
    path: '/US/NY/new-york-city',
    heading: 'New York City',
  },
  {
    label: 'a non-U.S. city directly from its country',
    selections: [/France/, /Paris/],
    path: '/FR/paris',
    heading: 'Paris',
  },
  {
    label: 'an attraction through the country attractions list',
    selections: [/France/, /View Attractions/, /Eiffel Tower/],
    path: '/FR/attractions/eiffel-tower',
    heading: 'Eiffel Tower',
  },
];

for (const destination of destinations) {
  test(`navigates to ${destination.label} and restores it on reload`, async ({ page }) => {
    for (const name of destination.selections) {
      await page.getByRole('button', { name }).click();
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
