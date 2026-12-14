#!/usr/bin/env node
import { chromium } from 'playwright';
import { mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import { requireSiteOrigin } from './lib/site-settings.mjs';

// The site photographed: BASE_URL, else SITE_ORIGIN from scripts/lib/site-settings.mjs; with neither it stops.
const BASE = process.env.BASE_URL || requireSiteOrigin('builder-shots (it photographs the deployed site)');
const OUT  = '/tmp/builder-shots';
const HEIGHT = 2400;
const WIDTH_LABELS = { 375: 'mobile', 768: 'tablet', 1024: 'laptop', 1440: 'desktop' };
mkdirSync(OUT, { recursive: true });

async function discardIfPresent(page) {
  try {
    const d = page.locator('button', { hasText: /^Discard$/ }).first();
    if (await d.isVisible({ timeout: 600 })) await d.click();
  } catch {}
}
async function clickFighter(page) {
  await page.waitForSelector('button.class-row', { timeout: 8000 });
  await page.locator('button.class-row').filter({ hasText: /^Fighter/ }).first().click();
  await page.waitForTimeout(350);
}
async function clickContinue(page) {
  await page.locator('button', { hasText: /Continue/ }).first().click();
  await page.waitForTimeout(700);
}
async function clickHuman(page) {
  await page.waitForSelector('button.race-row', { timeout: 8000 });
  await page.locator('button.race-row').filter({ hasText: /^Human/ }).first().click();
  await page.waitForTimeout(350);
}
async function bumpToLevel5(page) {
  try {
    const candidates = page.locator('button').filter({ hasText: /^\+$/ });
    const count = await candidates.count();
    for (let i = 0; i < count; i++) {
      const btn = candidates.nth(i);
      if (await btn.isVisible({ timeout: 200 })) {
        for (let j = 0; j < 4; j++) { await btn.click({ timeout: 1500 }); await page.waitForTimeout(80); }
        await page.waitForTimeout(150);
        return;
      }
    }
  } catch (e) {}
}
async function gotoStep(page, label) {
  try {
    await page.locator('button', { hasText: new RegExp('^' + label + '$') }).first().click({ timeout: 5000 });
    await page.waitForTimeout(700);
  } catch (e) { console.log('  (could not click ' + label + ': ' + e.message.split('\n')[0] + ')'); }
}
async function shoot(page, name, label, w) {
  const file = join(OUT, name + '-' + label + '-' + w + '.png');
  if (existsSync(file)) { console.log('  skip ' + name); return; }
  await page.screenshot({ path: file, fullPage: true });
  console.log('  + ' + name);
}

async function captureWidth(w) {
  const label = WIDTH_LABELS[w];
  console.log('==> ' + label + ' (' + w + 'px)');
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: w, height: HEIGHT }, deviceScaleFactor: 1, colorScheme: 'dark' });
  const page = await ctx.newPage();
  await page.goto(BASE + '/builder', { waitUntil: 'networkidle', timeout: 15000 });
  await page.waitForTimeout(400);
  await discardIfPresent(page);
  await page.waitForTimeout(300);
  await shoot(page, '01-class', label, w);
  await clickFighter(page);
  await clickContinue(page);
  await shoot(page, '02-race', label, w);
  await clickHuman(page);
  await bumpToLevel5(page);
  await gotoStep(page, 'Ability Scores'); await shoot(page, '03-abilities', label, w);
  await gotoStep(page, 'Skills');         await shoot(page, '04-skills', label, w);
  await gotoStep(page, 'Powers');         await shoot(page, '05-powers', label, w);
  await gotoStep(page, 'Feats');          await shoot(page, '06-feats', label, w);
  await gotoStep(page, 'Equipment');      await shoot(page, '07-equipment', label, w);
  try {
    await page.locator('button.browse-btn').first().click({ timeout: 3000 });
    await page.waitForTimeout(2000);
    await shoot(page, '08-equipment-drawer', label, w);
    try { await page.locator('.picker-close').first().click(); await page.waitForTimeout(300); } catch {}
  } catch (e) { console.log('  (could not open browse drawer)'); }
  await gotoStep(page, 'Details');        await shoot(page, '09-details', label, w);
  await ctx.close();
  await browser.close();
}

const arg = process.argv[2];
if (!arg) { console.error('usage: node builder-shots.mjs <375|768|1024|1440>'); process.exit(1); }
await captureWidth(parseInt(arg, 10));
console.log('done');
