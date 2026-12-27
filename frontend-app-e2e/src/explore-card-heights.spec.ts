import { expect, test } from '@playwright/test';

const countries = Array.from({ length: 6 }, (_, index) => ({
  id: index + 1,
  name: `Country ${index + 1}`,
  abbreviation: index === 0 ? 'EX' : `C${index + 1}`,
  last_visited: index === 0 ? '2024-06-01' : undefined,
}));

const states = Array.from({ length: 6 }, (_, index) => ({
  id: index + 1,
  name: `State ${index + 1}`,
  abbr: index === 0 ? 'S1' : undefined,
  country_id: 1,
  last_visited: '2024-06-01',
}));

const cities = Array.from({ length: 6 }, (_, index) => ({
  id: index + 1,
  name: `City ${index + 1}`,
  lat: 40 + index,
  lng: -80,
  country_id: 1,
  state_name: index === 0 ? 'Example State' : undefined,
  last_visited: '2024-06-01',
}));

const attractions = Array.from({ length: 6 }, (_, index) => ({
  id: index + 1,
  name: `Attraction ${index + 1}`,
  lat: 40 + index,
  lng: -80,
  country_id: 1,
  last_visited: '2024-06-01',
  types:
    index === 0
      ? [
          { id: 1, name: 'UNESCO', slug: 'unesco' },
          { id: 2, name: 'National Park', slug: 'national-park' },
          { id: 3, name: 'State Park', slug: 'state-park' },
          { id: 4, name: 'Landmark', slug: 'landmark' },
        ]
      : [],
}));

// The "Photos on Map" card sits inside a link; every other card is a direct child of the grid.
const cardSelector = ':scope > .explore-card, :scope > .photo-map-link > .explore-card';

test.use({ viewport: { width: 1000, height: 900 } });

for (const scenario of [
  { name: 'Countries', url: '/traveler/explore', count: 7 },
  { name: 'States', url: '/traveler/explore/EX', count: 6 },
  { name: 'Cities', url: '/traveler/explore/EX', count: 6 },
  { name: 'Attractions', url: '/traveler/explore/EX/attractions', count: 6 },
]) {
  test(`${scenario.name} cards match the tallest card in each row`, async ({ page }) => {
    await page.route('**/api/**', async (route) => {
      switch (new URL(route.request().url()).pathname) {
        case '/api/countries/visited/traveler':
          return route.fulfill({ json: countries });
        case '/api/states':
          return route.fulfill({
            json: {
              states:
                scenario.name === 'States'
                  ? [...states, { id: 7, name: 'Unvisited State', country_id: 1 }]
                  : [],
            },
          });
        case '/api/cities':
          return route.fulfill({
            json: {
              cities: [
                ...cities,
                { id: 7, name: 'Unvisited City', lat: 60, lng: -80, country_id: 1 },
              ],
            },
          });
        case '/api/attractions':
          return route.fulfill({
            json: {
              attractions: [
                ...attractions,
                { id: 7, name: 'Unvisited Attraction', lat: 60, lng: -80, country_id: 1 },
              ],
            },
          });
        default:
          return route.fulfill({ json: {} });
      }
    });
    await page.route('**/data/us-states.geojson', (route) =>
      route.fulfill({ json: { type: 'FeatureCollection', features: [] } })
    );
    await page.route(/https:\/\/(?:[^/]+\.tile\.openstreetmap\.org|unpkg\.com)\//, (route) =>
      route.abort()
    );

    await page.goto(scenario.url);
    const grid = page.locator('app-entity-list .card-grid');
    await expect(grid.locator(cardSelector)).toHaveCount(scenario.count);
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);

    // Verify that both desktop and tablet-sized layouts use each row's tallest card.
    for (const [width, columns] of [
      [768, 2],
      [1024, 3],
      [1600, 4],
    ]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await grid.evaluate(
          (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length
        )
      ).toBe(columns);
      expect(
        await page
          .locator('.app-main')
          .evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
      ).toBe(true);
      const rows = await grid.evaluate((element, selector) => {
        const grid = element as HTMLElement;
        const cards = Array.from(grid.querySelectorAll<HTMLElement>(selector));
        const originalAlignment = grid.style.alignItems;
        const actual = cards.map((card) => card.getBoundingClientRect());

        // Measure each card's intrinsic height without changing the row tracks.
        grid.style.alignItems = 'start';
        const intrinsic = cards.map((card) => card.getBoundingClientRect());
        grid.style.alignItems = originalAlignment;

        const rows = new Map<number, { actual: number; intrinsic: number }[]>();
        actual.forEach((rect, index) => {
          const row = Math.round(rect.top * 2) / 2;
          const measurements = rows.get(row) ?? [];
          measurements.push({ actual: rect.height, intrinsic: intrinsic[index].height });
          rows.set(row, measurements);
        });
        return [...rows.values()];
      }, cardSelector);

      expect(rows.filter((row) => row.length > 1).length).toBeGreaterThanOrEqual(2);
      const tallestHeights = rows.map((row) => Math.max(...row.map((card) => card.intrinsic)));
      expect(Math.max(...tallestHeights) - Math.min(...tallestHeights)).toBeGreaterThan(1);
      expect(
        rows.some(
          (row) =>
            Math.max(...row.map((card) => card.intrinsic)) -
              Math.min(...row.map((card) => card.intrinsic)) >
            1
        )
      ).toBe(true);
      rows.forEach((row, index) => {
        for (const card of row) {
          expect(card.actual).toBeCloseTo(tallestHeights[index], 1);
        }
      });
    }
  });
}
