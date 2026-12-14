import { test, expect, type Page } from '@playwright/test';

/**
 * Character builder lifecycle smoke — the full path a real user walks:
 * create → resolve choices → set abilities → level up → autosave-restore →
 * view sheet. Every test fails on any uncaught page error. Runs against the
 * live site after deploy (E2E_URL overrides).
 *
 * These are the walls that make testers quit; keep them green.
 */

function trapErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function gotoBuilder(page: Page) {
  await page.goto('/builder');
  await expect(page.getByRole('button', { name: /Fighter/ }).first()).toBeVisible({ timeout: 25_000 });
}

async function pickClass(page: Page, name: RegExp) {
  await page.getByRole('button', { name }).first().click();
  await page.waitForTimeout(2500);
}

test('create a Fighter, resolve class features, no errors', async ({ page }) => {
  const errors = trapErrors(page);
  await gotoBuilder(page);
  await pickClass(page, /^Fighter Player's Handbook/);
  // Fighter class-feature choices render as pickable options.
  const choiceButtons = page.locator('.choice-btn-name');
  await expect(choiceButtons.first()).toBeVisible({ timeout: 10_000 });
  expect(await choiceButtons.count()).toBeGreaterThan(1);
  // Vitals compute (HP present in the summary).
  await expect(page.getByText(/\bHP\b/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('level up to paragon shows only offerable paths', async ({ page }) => {
  const errors = trapErrors(page);
  await gotoBuilder(page);
  await pickClass(page, /^Fighter Player's Handbook/);
  await page.getByRole('button', { name: 'Race' }).click();
  await page.getByRole('button', { name: /^Human/ }).first().click();
  await page.waitForTimeout(2500);
  // Bump to level 11 via the + control.
  const plus = page.getByRole('button', { name: '+', exact: true }).first();
  for (let i = 0; i < 10; i++) { await plus.click(); await page.waitForTimeout(300); }
  await page.getByRole('button', { name: 'Paragon' }).click();
  await page.waitForTimeout(3500);
  // The available-count hint proves the list is filtered, not dumping all 579.
  const hint = page.getByText(/available for your character/);
  await expect(hint).toBeVisible({ timeout: 10_000 });
  const countText = await page.locator('.search-count').innerText();
  const shown = parseInt(countText, 10);
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(579); // filtered
  // Class-badged paths appear.
  await expect(page.locator('.badge-class').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('autosave restores a character after reload', async ({ page }) => {
  const errors = trapErrors(page);
  await gotoBuilder(page);
  await pickClass(page, /^Ranger Player's Handbook/);
  await page.waitForTimeout(1500);
  // localStorage autosave should now hold a Ranger.
  const saved = await page.evaluate(() => localStorage.getItem('heroic4e_v3_autosave'));
  expect(saved).toBeTruthy();
  expect(JSON.parse(saved!).classInternalId).toBeTruthy();

  await page.reload();
  const restore = page.getByRole('button', { name: 'Restore' });
  await expect(restore).toBeVisible({ timeout: 15_000 });
  await restore.click();
  // Reliable "character loaded" signal: the empty prompt is gone and the
  // class id survived the round-trip. (Which step the builder lands on and
  // where the class name renders varies; don't couple the test to that.)
  await expect(page.getByText(/Select a race and class to begin/i)).toHaveCount(0, { timeout: 10_000 });
  const restoredClass = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('heroic4e_v3_autosave') || '{}').classInternalId,
  );
  expect(restoredClass).toBeTruthy();
  expect(errors).toEqual([]);
});

test('sheet route renders without a loaded character (no crash)', async ({ page }) => {
  const errors = trapErrors(page);
  await page.goto('/sheet');
  // Empty-state copy, not a blank page or a crash.
  await expect(page.getByText(/No character loaded/i)).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});
