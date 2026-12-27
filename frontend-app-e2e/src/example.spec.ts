import { test, expect } from '@playwright/test';

test('renders the public About page', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByRole('heading', { name: 'About Travel Tracker' })).toBeVisible();
});
