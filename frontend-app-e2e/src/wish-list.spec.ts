import { expect, test, type Page } from '@playwright/test';

const listPath = '/wish-list-tester/wish-list';
const wishListApi = '/api/wish-list';
const countryWish = {
  type: 'country',
  country_id: 42,
  city_id: null,
  attraction_id: null,
  notes: 'Visit in spring',
  priority: 0,
} as const;
const existingWish = { ...countryWish, id: 7, name: 'Japan', country_name: 'Japan' };
type Wish = Omit<typeof existingWish, 'notes' | 'priority'> & {
  notes: string;
  priority: number;
};

async function mockWishList(page: Page, initialWish?: Wish) {
  let wish = initialWish;
  await page.route('**/api/countries?*', (route) =>
    route.fulfill({ json: { countries: [{ id: 42, name: 'Japan' }], total: 1 } })
  );
  await page.route(`**${wishListApi}`, async (route) => {
    switch (route.request().method()) {
      case 'GET':
        return route.fulfill({ json: wish ? [wish] : [] });
      case 'POST':
        wish = { ...existingWish, ...route.request().postDataJSON() };
        return route.fulfill({ status: 201, json: { id: existingWish.id } });
      default:
        return route.fulfill({ status: 405 });
    }
  });
  await page.route(`**${wishListApi}/${existingWish.id}`, async (route) => {
    if (route.request().method() !== 'PUT' || !wish) {
      return route.fulfill({ status: 405 });
    }
    wish = { ...wish, ...route.request().postDataJSON() };
    return route.fulfill({ json: { changes: 1 } });
  });
}

test('creates a country wish and displays it in the list', async ({ page }) => {
  await mockWishList(page);
  await page.goto(listPath);
  await page.getByRole('button', { name: 'Add your first wish' }).click();

  const save = page.getByRole('button', { name: 'Add Wish' });
  await expect(save).toBeDisabled();
  await page.getByPlaceholder('Search countries...').fill('Jap');
  await page.getByRole('option', { name: 'Japan' }).click();
  await page.getByRole('textbox', { name: 'Notes' }).fill('  Visit in spring  ');

  const requestPromise = page.waitForRequest(
    (request) => request.method() === 'POST' && new URL(request.url()).pathname === wishListApi
  );
  await save.click();
  expect((await requestPromise).postDataJSON()).toEqual(countryWish);

  await expect(page).toHaveURL(new RegExp(`${listPath}$`));
  const card = page.getByRole('article');
  await expect(card.getByRole('heading', { name: 'Japan' })).toBeVisible();
  await expect(card.getByText(countryWish.notes)).toBeVisible();
});

test('updates the selected wish and displays the saved changes', async ({ page }) => {
  await mockWishList(page, existingWish);
  await page.goto(listPath);
  const card = page.getByRole('article');
  await card.getByRole('button', { name: 'Edit wish' }).click();

  const notes = page.getByRole('textbox', { name: 'Notes' });
  await expect(notes).toHaveValue(countryWish.notes);
  await notes.fill('Visit in autumn');
  await page.getByRole('combobox', { name: 'Priority' }).click();
  await page.getByRole('option', { name: 'High' }).click();

  const requestPromise = page.waitForRequest(
    (request) =>
      request.method() === 'PUT' &&
      new URL(request.url()).pathname === `${wishListApi}/${existingWish.id}`
  );
  await page.getByRole('button', { name: 'Save Changes' }).click();
  expect((await requestPromise).postDataJSON()).toEqual({
    ...countryWish,
    notes: 'Visit in autumn',
    priority: 1,
  });

  await expect(page).toHaveURL(new RegExp(`${listPath}$`));
  await expect(card.getByText('Visit in autumn')).toBeVisible();
  await expect(card.getByText('High', { exact: true })).toBeVisible();
});
