import { test, expect, type Page } from '@playwright/test';

/**
 * Deploy smoke: the four ways users first touch the app. Each test fails on
 * any uncaught page error — the "silent empty page" class this exists for.
 */

function trapErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

test('compendium loads entries', async ({ page }) => {
  const errors = trapErrors(page);
  await page.goto('/compendium');
  await expect(page.locator('main a[href*="/entry/"]').first()).toBeVisible({ timeout: 20_000 });
  expect(await page.locator('main a[href*="/entry/"]').count()).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test('category route loads entries directly', async ({ page }) => {
  const errors = trapErrors(page);
  await page.goto('/compendium/feat');
  await expect(page.locator('main a[href*="/entry/"]').first()).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('builder shows the class list', async ({ page }) => {
  const errors = trapErrors(page);
  await page.goto('/builder');
  await expect(page.getByRole('button', { name: /Fighter/ }).first()).toBeVisible({ timeout: 25_000 });
  expect(await page.getByRole('button', { name: /Player's Handbook|Heroes of/ }).count()).toBeGreaterThan(30);
  expect(errors).toEqual([]);
});

test('static data manifest is served with a valid version', async ({ request }) => {
  const res = await request.get('/data/manifest.json');
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.dataVersion).toMatch(/^[0-9a-f]{12}$/);
  const dataRes = await request.get(body.scaffolding);
  expect(dataRes.ok()).toBeTruthy();
});
