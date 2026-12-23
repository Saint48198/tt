import { expect, Page, test } from '@playwright/test';

const countries = [{ id: 1, name: 'Example Country', abbreviation: 'EX', lat: 40, lng: -80 }];
const attractions = [
  { id: 1, name: 'Example Attraction', lat: 40, lng: -80, last_visited: '2024-06-01' },
];
const trips = Array.from({ length: 8 }, (_, index) => ({
  id: index + 1,
  name: `Trip ${index + 1}`,
  notes: 'Travel plans and places to explore.',
  plan: [],
}));
const wishes = Array.from({ length: 8 }, (_, index) => ({
  id: index + 1,
  user_id: 1,
  type: 'country',
  name: `Destination ${index + 1}`,
  priority: 0,
}));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'auth_token',
      'fixture.' + btoa(JSON.stringify({ id: 1, username: 'traveler', roles: [] })) + '.fixture'
    );
  });
  await page.route('**/api/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/countries/visited/traveler':
        return route.fulfill({ json: countries });
      case '/api/countries':
        return route.fulfill({ json: { countries } });
      case '/api/attractions':
        return route.fulfill({ json: { attractions } });
      case '/api/attractions/1':
        return route.fulfill({ json: attractions[0] });
      case '/api/photos/attractions/1':
        return route.fulfill({ json: { photos: [], total: 0, page: 1, limit: 15 } });
      case '/api/photos/map':
        return route.fulfill({ json: { photos: [], entityName: null } });
      case '/api/trips':
        return route.fulfill({ json: trips });
      case '/api/trips/1':
        return route.fulfill({ json: trips[0] });
      case '/api/wish-list':
        return route.fulfill({ json: wishes });
      default:
        return route.fulfill({ json: {} });
    }
  });
  await page.route('**/data/countries.geojson', (route) =>
    route.fulfill({ json: { type: 'FeatureCollection', features: [] } })
  );
  await page.route(/https:\/\/(?:[^/]+\.tile\.openstreetmap\.org|unpkg\.com)\//, (route) =>
    route.abort()
  );
});

async function expectPageFitsViewport(page: Page): Promise<void> {
  for (const selector of ['.app-main', '.header-content', '.footer-content']) {
    expect(
      await page
        .locator(selector)
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
    ).toBe(true);
  }
  await expect(page.locator('.header-content .nav')).toBeVisible();
}

for (const scenario of [
  {
    name: 'Trips',
    url: '/traveler/trips',
    grid: '.trip-grid',
    cards: '.trip-card',
    count: 8,
    columns: [2, 3],
  },
  {
    name: 'Wish List',
    url: '/traveler/wish-list',
    grid: '.wish-grid',
    cards: '.wish-card',
    count: 8,
    columns: [2, 4],
  },
  {
    name: 'About',
    url: '/about',
    grid: '.about-page .content',
    cards: '.about-page .card',
    count: 4,
    columns: [2, 2],
  },
  {
    name: 'Contact',
    url: '/contact',
    grid: '.contact-page .content',
    cards: '.contact-page .card',
    count: 4,
    columns: [2, 2],
  },
]) {
  test(`${scenario.name} adapts its content grid to medium and large screens`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(scenario.url);
    await expect(page.locator(scenario.cards)).toHaveCount(scenario.count);
    const grid = page.locator(scenario.grid);
    await expect(grid).toBeVisible();

    let mediumWidth = 0;
    for (const [index, width] of [1024, 1600].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await expectPageFitsViewport(page);
      const layout = await grid.evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
      }));
      expect(layout.columns).toBe(scenario.columns[index]);
      if (index === 0) {
        mediumWidth = layout.width;
      } else {
        expect(layout.width).toBeGreaterThan(mediumWidth);
      }
    }
  });
}

test('attraction detail maps scale on larger screens', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/traveler/explore/EX/attractions/example-attraction');
  const map = page.locator('app-entity-detail .leaflet-container');
  await expect(map).toBeVisible();
  await expectPageFitsViewport(page);
  const medium = await map.boundingBox();

  await page.setViewportSize({ width: 1600, height: 900 });
  await expectPageFitsViewport(page);
  const large = await map.boundingBox();
  expect(large!.width).toBeGreaterThan(medium!.width);
  expect(large!.height).toBeGreaterThan(medium!.height);
});

for (const scenario of [
  { name: 'Trip detail', url: '/traveler/trips/1', panel: '.trip-detail-page' },
  { name: 'Login', url: '/login', panel: '.login-card' },
  { name: 'Wish List form', url: '/traveler/wish-list/add', panel: '.wish-form' },
]) {
  test(`${scenario.name} fits medium and large screens`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(scenario.url);
    const panel = page.locator(scenario.panel);
    await expect(panel).toBeVisible();

    for (const width of [768, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await expectPageFitsViewport(page);
      const bounds = await panel.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(-1);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    }
  });
}

for (const scenario of [
  { name: 'Travel map', url: '/traveler', banner: '.profile-banner' },
  { name: 'Photo map', url: '/traveler/explore/photo-map', banner: '.map-banner' },
]) {
  test(`${scenario.name} fills the viewport on medium and large screens`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(scenario.url);
    const map = page.locator('.leaflet-container');
    await expect(map).toBeVisible();
    await expect(page.locator(scenario.banner)).toBeVisible();

    for (const width of [768, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await expectPageFitsViewport(page);
      const bounds = await map.boundingBox();
      expect(bounds!.width).toBeCloseTo(width, 0);
      expect(bounds!.height).toBeCloseTo(900, 0);
    }
  });
}
