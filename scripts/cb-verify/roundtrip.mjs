/**
 * Round trip a save the offline Character Builder wrote: import it into OUR builder (signed out, the same
 * file input a user clicks), read what our sheet says, export .dnd4e again, and keep both next to each other
 * so the result can be loaded back into the Character Builder and compared with the original's numbers.
 *
 *   node scripts/cb-verify/roundtrip.mjs <devUrl> <file.dnd4e> [<file.dnd4e> ...]
 *
 * Writes .local/cb-verify/RT_<name>.dnd4e and RT_<name>.json (import report + our sheet's numbers +
 * the original's numbers from its <CharacterSheet> block).
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

const [BASE, ...FILES] = process.argv.slice(2);
const OUT = resolve('.local/cb-verify');
mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log('[rt]', ...a);

/** The numbers the Character Builder itself wrote into a save's <StatBlock>. */
function cbNumbers(xml) {
  const stat = (name) => {
    const re = new RegExp(`<Stat name="${name}" value="(-?\\d+)"`, 'i');
    const hit = re.exec(xml);
    if (hit) return Number(hit[1]);
    // Aliased stats: <Stat value="n"><alias name="Hit Points" />
    const re2 = new RegExp(`<Stat value="(-?\\d+)"[^>]*>\\s*(?:<alias name="[^"]*"\\s*/>\\s*)*?<alias name="${name}"\\s*/>`, 'i');
    const hit2 = re2.exec(xml);
    return hit2 ? Number(hit2[1]) : null;
  };
  const out = {};
  for (const n of ['Hit Points', 'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense', 'Initiative', 'Speed',
    'Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma', 'Healing Surges',
    'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering', 'Endurance', 'Heal', 'History',
    'Insight', 'Intimidate', 'Nature', 'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery']) out[n] = stat(n);
  return out;
}

const browser = await chromium.launch({ channel: 'chromium', headless: true });
for (const file of FILES) {
  const name = basename(file).replace(/\.dnd4e$/i, '');
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 950 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(`${BASE}/builder`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    await page.setInputFiles('input[type=file][accept*=".dnd4e"]', file);
    // The import resolves every element against the compendium; large epic saves take a while.
    await page.waitForFunction(() => {
      const s = document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.get('builder-v3');
      return s && s.className;
    }, null, { timeout: 240000 });
    await page.waitForTimeout(8000);
    const ours = await page.evaluate(() => {
      const app = document.querySelector('#app').__vue_app__;
      const s = app.config.globalProperties.$pinia._s.get('builder-v3');
      return { name: s.characterName, level: s.level, race: s.raceName, className: s.className, hp: s.hp,
        theme: s.themeName ?? null, deity: s.deityName ?? null, alignment: s.alignment ?? null, background: s.backgroundName ?? null,
        gear: (s.selectedEquipment ?? []).map(e => e?.name ?? e?.internalId ?? String(e)).slice(0, 40) };
    });
    const report = await page.evaluate(() => {
      const el = document.querySelector('.import-report, [class*="import-report"], [class*="importReport"]');
      return el ? el.textContent.replace(/\s+/g, ' ').trim().slice(0, 3000) : null;
    });
    log(name, JSON.stringify(ours));
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/sheet'));
    await page.waitForTimeout(9000);
    const sheet = await page.evaluate(() => {
      const app = document.querySelector('#app').__vue_app__;
      const s = app.config.globalProperties.$pinia._s.get('builder-v3');
      return { hp: s.hp, defenses: s.defenses ?? null, surges: s.healingSurges ?? null };
    });
    await page.click('text=Export / Print');
    await page.waitForTimeout(2000);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.click('text=.dnd4e (WotC Format)')]);
    const target = resolve(OUT, `RT_${name}.dnd4e`);
    await dl.saveAs(target);
    const original = cbNumbers(readFileSync(file, 'utf8'));
    const exported = cbNumbers(readFileSync(target, 'utf8'));
    const diffs = Object.keys(original).filter(k => original[k] !== null && exported[k] !== original[k]).map(k => `${k}: CB ${original[k]} / ours ${exported[k]}`);
    writeFileSync(resolve(OUT, `RT_${name}.json`), JSON.stringify({ ours, sheet, report, original, exported, diffs, errors }, null, 1));
    log(name, 'saved', target, diffs.length ? `DIFFS ${diffs.join('; ')}` : 'numbers match', errors.length ? `pageerrors ${errors.length}` : '');
  } catch (e) {
    log(name, 'FAILED', e.message, errors.slice(0, 3).join(' | '));
    await page.screenshot({ path: resolve(OUT, `RT_${name}-fail.png`) }).catch(() => {});
  }
  await ctx.close();
  // A breath between characters: an import resolves every element against the live API, and back-to-back
  // imports met its per-client rate limit (a refused gear read left one character's armor without rules).
  if (FILES.indexOf(file) < FILES.length - 1) await new Promise(r => setTimeout(r, 15000));
}
await browser.close();
