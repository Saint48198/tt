import { test, expect } from '@playwright/test';

test('redirects signed-out visitors to the admin sign-in page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.getByText('Administration Portal')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
});
