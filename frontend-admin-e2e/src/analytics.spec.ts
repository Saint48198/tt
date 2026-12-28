import { expect, test } from '@playwright/test';

test('renders all seven analytics charts and redraws the country chart when filtering', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const user = { id: 1, username: 'analytics-test', roles: ['admin'] };
    localStorage.setItem('auth_token', 'fixture.' + btoa(JSON.stringify(user)) + '.fixture');
  });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/stats/analytics') {
      return route.fulfill({
        json: {
          entityBreakdown: [
            { name: 'Countries', value: 2 },
            { name: 'Cities', value: 3 },
          ],
          photosByMonth: [{ date: '2025-01', count: 8 }],
          photosByEntity: [{ entity: 'Cities', count: 8 }],
          countriesPerRegion: [{ region: 'Europe', count: 2 }],
          photosPerYear: [{ date: '2025', count: 8 }],
          photosByCountry: [
            { country: 'Italy', count: 5 },
            { country: 'United States', count: 3 },
          ],
          entityGrowth: [{ month: '2025-01', countries: 2, states: 1, cities: 3, attractions: 4 }],
        },
      });
    }
    if (path === '/api/stats') {
      return route.fulfill({
        json: {
          totalCountries: 2,
          totalStates: 1,
          totalCities: 3,
          totalAttractions: 4,
          totalPhotos: 8,
          visitedCountries: 1,
          visitedStates: 1,
          visitedCities: 2,
          visitedAttractions: 3,
        },
      });
    }
    return route.fulfill({ json: { tags: [], years: [], countries: [] } });
  });

  await page.goto('analytics');
  const charts = page.locator('.chart-container');
  await expect(charts).toHaveCount(7);
  await expect(charts.locator('svg')).toHaveCount(7);
  for (const chart of await charts.all()) {
    await expect(chart.locator('svg')).toBeVisible();
  }
  const bars = page.locator('.chart-container-tall svg rect');
  await expect(bars).toHaveCount(2);
  await page.getByRole('button', { name: 'Exclude US' }).click();
  await expect(bars).toHaveCount(1);
  await expect(charts.locator('svg')).toHaveCount(7);
  expect(errors).toEqual([]);
});
