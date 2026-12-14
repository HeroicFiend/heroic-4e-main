import { test, expect, type Page } from '@playwright/test';

/**
 * Session-mode smoke — the live-table flows that must never regress:
 * temp HP absorption, heal clamping, surge two-tap, milestone→AP grant,
 * and the turn engine cycle (encounter → start turn → end turn).
 *
 * Needs a signed-in account owning a cloud character named "Audit Swordmage".
 * Credentials come from env so CI without them skips instead of failing:
 *   E2E_TEST_EMAIL / E2E_TEST_PASSWORD
 *
 * Run: E2E_TEST_EMAIL=... E2E_TEST_PASSWORD=... npm run test:e2e:prod -- session-smoke
 */

const EMAIL = process.env.E2E_TEST_EMAIL;
const PASSWORD = process.env.E2E_TEST_PASSWORD;

function trapErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function signIn(page: Page) {
  await page.goto('/characters');
  await page.locator('.chars-signin-btn').click();
  await page.getByPlaceholder('Email address').fill(EMAIL!);
  await page.getByPlaceholder('Password').fill(PASSWORD!);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  // Signed-in characters page shows the cloud saves list.
  await expect(page.getByText('Audit Swordmage').first()).toBeVisible({ timeout: 20_000 });
}

async function hpText(page: Page): Promise<string> {
  return (await page.locator('.sc-hp-text').innerText()).replace(/\s+/g, ' ').trim();
}

async function dmg(page: Page, amount: number) {
  await page.locator('.sc-hp-input').first().fill(String(amount));
  await page.getByRole('button', { name: 'Dmg', exact: true }).click();
  await page.waitForTimeout(1200);
}

test('session mode: THP, surge confirm, milestones, turn cycle', async ({ page }) => {
  test.skip(!EMAIL || !PASSWORD, 'E2E_TEST_EMAIL/PASSWORD not set');
  test.setTimeout(180_000);
  const errors = trapErrors(page);

  await signIn(page);

  // Load the character via the sheet sidebar and start a session.
  await page.getByRole('button', { name: 'View', exact: true }).first().click();
  await page.getByRole('button', { name: /Audit Swordmage/ }).first().click();
  await page.getByRole('button', { name: /Start Session/ }).click({ timeout: 30_000 });
  await expect(page.locator('.sc')).toBeVisible({ timeout: 20_000 });

  // Reset to a known state regardless of what earlier runs left behind.
  await page.getByRole('button', { name: 'Extended Rest' }).click();
  await page.getByRole('button', { name: 'Take Extended Rest' }).click();
  await page.waitForTimeout(1500);
  const [cur, max] = (await hpText(page)).match(/\d+/g)!.map(Number);
  expect(max).toBeGreaterThan(0);
  expect(cur).toBe(max); // extended rest → full

  // ── Temp HP absorbs first; healing clamps to max ──
  await page.locator('input[placeholder="Temp HP"]').fill('5');
  await page.getByRole('button', { name: 'Set Temp' }).click();
  await page.waitForTimeout(1000);
  await dmg(page, 3);
  expect(await hpText(page)).toBe(`${max} / ${max} +2 temp`); // THP ate all 3
  await dmg(page, 8);
  expect(await hpText(page)).toBe(`${max - 6} / ${max}`);     // 2 absorbed, 6 through
  await page.locator('.sc-hp-input').first().fill('99');
  await page.getByRole('button', { name: 'Heal', exact: true }).click();
  await page.waitForTimeout(1200);
  expect(await hpText(page)).toBe(`${max} / ${max}`);          // clamped, no overheal

  // ── Surge spend is two-tap; value shown; stepper corrects ──
  const surgeBtn = page.getByRole('button', { name: /Healing Surge \(\+\d+\)/ });
  await surgeBtn.click();
  await expect(page.getByRole('button', { name: 'Tap again to confirm' })).toBeVisible();
  await page.getByRole('button', { name: 'Tap again to confirm' }).click();
  await page.waitForTimeout(1200);
  await expect(page.locator('.sc-res-stepper .sc-res-value').first()).not.toHaveText(/8 \/ 8/);
  await page.locator('button[title="Undo a spent surge"]').click();
  await page.waitForTimeout(1000);

  // ── Milestone grants an AP; spending AP leaves milestones alone ──
  await page.locator('button[title="Milestone reached (grants +1 AP)"]').click();
  await page.waitForTimeout(1000);
  await expect(page.locator('button[title="Tap to edit"]')).toHaveText('2');
  await page.locator('button[title="Undo milestone (removes its AP)"]').click();
  await page.waitForTimeout(1000);
  await expect(page.locator('button[title="Tap to edit"]')).toHaveText('1');

  // ── Turn engine: encounter → start turn resets chips → end turn advances round ──
  await page.getByRole('button', { name: /Start Encounter/ }).click();
  await expect(page.locator('.sc-round')).toHaveText('Round 1', { timeout: 10_000 });
  await page.locator('.sc-action-chip', { hasText: 'Std' }).click();  // spend standard
  await expect(page.locator('.sc-action-chip.spent')).toHaveCount(1);
  await page.getByRole('button', { name: /Start Turn/ }).click();
  await page.waitForTimeout(1500);
  await expect(page.locator('.sc-action-chip.spent')).toHaveCount(0); // chips refreshed
  await page.getByRole('button', { name: /End Turn/ }).click();
  await page.waitForTimeout(1500);
  await expect(page.locator('.sc-round')).toHaveText('Round 2');
  await page.getByRole('button', { name: 'End Encounter' }).click();
  await page.waitForTimeout(1200);
  await expect(page.getByRole('button', { name: /Start Encounter/ })).toBeVisible();

  // ── Leave the character clean for the next run ──
  await page.getByRole('button', { name: 'Extended Rest' }).click();
  await page.getByRole('button', { name: 'Take Extended Rest' }).click();
  await page.waitForTimeout(1200);

  expect(errors).toEqual([]);
});
