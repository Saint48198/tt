import { expect, Locator, Page, test } from '@playwright/test';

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
      case '/api/states':
        return route.fulfill({ json: { states: [] } });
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

async function visibleBounds(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error('Expected a visible element: ' + locator);
  return bounds;
}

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

const phones = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
];

test.describe('Explore touch navigation', () => {
  test.use({ hasTouch: true });

  test('tapping a phone cluster separates nearby country pins for navigation', async ({ page }) => {
    await page.route('**/api/countries/visited/traveler', (route) =>
      route.fulfill({
        json: [
          { id: 1, name: 'Italy', abbreviation: 'IT', lat: 41.9, lng: 12.5, region: 'Europe' },
          {
            id: 2,
            name: 'Vatican City',
            abbreviation: 'VA',
            lat: 41.903,
            lng: 12.453,
            region: 'Europe',
          },
          { id: 3, name: 'Japan', abbreviation: 'JP', lat: 36, lng: 138, region: 'Asia' },
        ],
      })
    );
    await page.route('**/api/cities?*', (route) => route.fulfill({ json: { cities: [] } }));
    await page.setViewportSize(phones[0]);
    await page.goto('/traveler/explore');
    const map = page.locator('.country-map-section');
    const cluster = map.locator('.cluster-count');
    await expect(cluster).toHaveText('2');
    const pins = map.locator('.leaflet-marker-icon:not(.cluster-pin-wrapper)');
    await expect(pins).toHaveCount(1);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(pins).toHaveCount(3);
    await page.setViewportSize(phones[1]);
    // The map draws two clusters for a moment while it refits. The list form waits for exactly one.
    await expect(cluster).toHaveText(['2']);
    await expect(cluster.first()).toBeInViewport();
    await cluster.tap();
    await expect(cluster).toHaveCount(0);
    await expect(pins).toHaveCount(2);
    const positions = await pins.evaluateAll((elements) =>
      elements.map((el) => el.getBoundingClientRect().x)
    );
    const east = Math.max(...positions);
    expect(east - Math.min(...positions)).toBeGreaterThanOrEqual(25);
    // Italy lies east of Vatican City. Leaflet can reorder layers during zoom.
    const italy = pins.nth(positions.indexOf(east));
    await italy.tap();
    await expect(page).toHaveURL(/\/traveler\/explore\/IT$/);
    await expect(page.getByRole('heading', { name: 'Italy', exact: true })).toBeVisible();
  });
  test('tapping the US pin after expanding a cluster opens its states', async ({ page }) => {
    await page.route('**/api/countries/visited/traveler', (route) =>
      route.fulfill({
        json: [
          { id: 2, name: 'Canada', abbreviation: 'CA', lat: 56, lng: -106 },
          { id: 1, name: 'United States', abbreviation: 'US', lat: 40, lng: -98 },
          { id: 3, name: 'Japan', abbreviation: 'JP', lat: 36, lng: 138 },
        ],
      })
    );
    await page.route('**/api/states?*', (route) =>
      route.fulfill({
        json: {
          states: [
            { id: 3, country_id: 1, name: 'New York', abbr: 'NY', last_visited: '2024-06-01' },
          ],
        },
      })
    );
    await page.route('**/data/us-states.geojson', (route) =>
      route.fulfill({ json: { type: 'FeatureCollection', features: [] } })
    );
    await page.setViewportSize(phones[1]);
    await page.goto('/traveler/explore');
    const map = page.locator('.country-map-section');
    const cluster = map.locator('.cluster-count');
    await expect(cluster).toHaveText('2');
    await cluster.tap();
    await expect(cluster).toHaveCount(0);
    const pins = map.locator('.leaflet-marker-icon:not(.cluster-pin-wrapper)');
    await expect(pins).toHaveCount(2);
    // The US pin is south of Canada, regardless of Leaflet's layer order.
    const positions = await pins.evaluateAll((elements) =>
      elements.map((el) => el.getBoundingClientRect().y)
    );
    const statesRequest = page.waitForRequest('**/api/states?*');
    await pins.nth(positions.indexOf(Math.max(...positions))).tap();
    expect(new URL((await statesRequest).url()).searchParams.get('country_id')).toBe('1');
    await expect(page).toHaveURL(/\/traveler\/explore\/US$/);
    await expect(page.getByRole('heading', { name: 'United States', exact: true })).toBeVisible();
    await expect(page.locator('app-entity-list h3')).toHaveText(['New York']);
  });
});

for (const { path, portraitHeight } of [
  { path: '/traveler/explore', portraitHeight: '280px' },
  { path: '/traveler/explore/EX/attractions/example-attraction', portraitHeight: '300px' },
]) {
  test(`Explore map fits the landscape content area on ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const map = page.locator('.leaflet-container');
    await expect(map).toHaveCSS('height', portraitHeight);
    for (const viewport of [
      { width: 667, height: 375 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport);
      await expectPageFitsViewport(page);
      await map.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await expect(map).toBeInViewport({ ratio: 0.99 });
      const header = await visibleBounds(page.locator('.header'));
      const footer = await visibleBounds(page.locator('.footer'));
      const bounds = await visibleBounds(map);
      expect(bounds.height).toBeGreaterThanOrEqual(140);
      expect(bounds.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(footer.y + 1);
    }
  });
}

test('phone navigation stays tappable and long Explore titles wrap beside View photos', async ({
  page,
}) => {
  const name = 'Saint Vincent and the Grenadines';
  await page.route('**/api/countries/visited/traveler', (route) =>
    route.fulfill({ json: [{ ...countries[0], name }] })
  );
  await page.setViewportSize(phones[0]);
  await page.goto('/traveler/explore');
  const title = page.getByRole('heading', { name, exact: true });
  await expect(title).toBeVisible();
  const links = page.locator('.header-content .nav a');
  await expect(links).toHaveCount(4);
  const photos = page.locator('.card-photos-btn');
  for (const viewport of phones) {
    await page.setViewportSize(viewport);
    await expectPageFitsViewport(page);
    for (const link of await links.all()) {
      await expect(link).toBeInViewport();
      await expect(link).toHaveCSS('min-height', '44px');
    }
    await expect(title).toHaveCSS('white-space', 'normal');
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(photos).toHaveCSS('width', '44px');
    await expect(photos).toHaveCSS('height', '44px');
    await photos.click({ trial: true });
  }
});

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
  test(`${scenario.name} uses one column on phones`, async ({ page }) => {
    await page.setViewportSize(phones[0]);
    await page.goto(scenario.url);
    await expect(page.locator(scenario.cards)).toHaveCount(scenario.count);
    for (const viewport of phones) {
      await page.setViewportSize(viewport);
      await expectPageFitsViewport(page);
      const columns = await page
        .locator(scenario.grid)
        .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
      expect(columns).toBe(1);
    }
  });

  test(`${scenario.name} adapts its content grid to medium and large screens`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(scenario.url);
    await expect(page.locator(scenario.cards)).toHaveCount(scenario.count);
    const grid = page.locator(scenario.grid);
    await expect(grid).toBeVisible();

    const widths: number[] = [];
    for (const [index, width] of [1024, 1600].entries()) {
      await page.setViewportSize({ width, height: 900 });
      await expectPageFitsViewport(page);
      const layout = await grid.evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
      }));
      expect(layout.columns).toBe(scenario.columns[index]);
      widths.push(layout.width);
    }
    expect(widths[1]).toBeGreaterThan(widths[0]);
  });
}

test('attraction detail maps scale on larger screens', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/traveler/explore/EX/attractions/example-attraction');
  const map = page.locator('app-entity-detail .leaflet-container');
  await expect(map).toBeVisible();
  await expectPageFitsViewport(page);
  const medium = await visibleBounds(map);

  await page.setViewportSize({ width: 1600, height: 900 });
  await expectPageFitsViewport(page);
  const large = await visibleBounds(map);
  expect(large.width).toBeGreaterThan(medium.width);
  expect(large.height).toBeGreaterThan(medium.height);
});

for (const scenario of [
  { name: 'Trip detail', url: '/traveler/trips/1', panel: '.trip-detail-page' },
  { name: 'Login', url: '/login', panel: '.login-card' },
  { name: 'Wish List form', url: '/traveler/wish-list/add', panel: '.wish-form' },
]) {
  test(`${scenario.name} fits phone, medium and large screens`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(scenario.url);
    const panel = page.locator(scenario.panel);
    await expect(panel).toBeVisible();

    for (const width of [320, 390, 768, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await expectPageFitsViewport(page);
      const bounds = await visibleBounds(panel);
      expect(bounds.x).toBeGreaterThanOrEqual(-1);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    }
  });
}

for (const scenario of [
  { name: 'Travel map', url: '/traveler', banner: '.profile-banner' },
  { name: 'Photo map', url: '/traveler/explore/photo-map', banner: '.map-banner' },
]) {
  test(`${scenario.name} stays between the header and footer on phones`, async ({ page }) => {
    await page.setViewportSize(phones[0]);
    await page.goto(scenario.url);
    const map = page.locator('.leaflet-container');
    await expect(map).toBeVisible();
    await expect(page.locator(scenario.banner)).toBeVisible();
    for (const viewport of [...phones, { width: 667, height: 375 }]) {
      await page.setViewportSize(viewport);
      await expectPageFitsViewport(page);
      const header = await visibleBounds(page.locator('.header'));
      const footer = await visibleBounds(page.locator('.footer'));
      const bounds = await visibleBounds(map);
      expect(bounds.width).toBeCloseTo(viewport.width, 0);
      expect(bounds.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(footer.y + 1);
      expect(bounds.height).toBeGreaterThan(viewport.height / 2);
    }
  });

  test(`${scenario.name} fills the viewport on medium and large screens`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(scenario.url);
    const map = page.locator('.leaflet-container');
    await expect(map).toBeVisible();
    await expect(page.locator(scenario.banner)).toBeVisible();

    for (const width of [768, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await expectPageFitsViewport(page);
      const bounds = await visibleBounds(map);
      expect(bounds.width).toBeCloseTo(width, 0);
      expect(bounds.height).toBeCloseTo(900, 0);
    }
  });
}
