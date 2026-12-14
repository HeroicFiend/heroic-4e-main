// Headless import; print what the store holds for the named ids/names (grants, feats, choices).
import { chromium } from 'playwright';
const [BASE, FILE, ...WANT] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();
await page.goto(`${BASE}/builder`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
await page.setInputFiles('input[type=file][accept*=".dnd4e"]', FILE);
await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.get('builder-v3')?.className, null, { timeout: 90000 });
await page.waitForTimeout(15000);
const out = await page.evaluate((want) => {
  const s = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
  const granted = [...(s.grantedNames ?? [])];
  const feats = (s.selectedFeats ?? s.feats ?? []).map(f => f?.name ?? f);
  const rc = Object.entries(s.resolvedChoices ?? {}).map(([k, v]) => `${k} = ${v} (${s.nameMap?.[v] ?? ''})`);
  const hit = (x) => want.some(w => String(x).toLowerCase().includes(w.toLowerCase()));
  return { ac: s.defenses?.ac ?? s.defenses?.AC, ref: s.defenses?.ref ?? s.defenses?.Reflex ?? s.defenses?.reflex,
    grantedHits: granted.filter(hit), featHits: feats.filter(hit), choiceHits: rc.filter(hit),
    pending: (s.pendingSelections ?? []).filter(p => hit(p.sourceEntryName ?? '') || hit(p.name ?? '')).map(p => `${p.selectionType} <- ${p.sourceEntryName} cat=${p.category} n=${p.count}`) };
}, WANT);
console.log(JSON.stringify(out, null, 1));
await browser.close();
