// One headless round trip with every API status logged, to tell a rate-limited import from a real gap.
import { chromium } from 'playwright';
const [BASE, FILE] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ acceptDownloads: true });
const page = await ctx.newPage();
const codes = {};
page.on('response', r => { const u = r.url(); if (!/\/api\//.test(u)) return; const k = `${r.status()} ${u.replace(/\?.*$/, '').replace(/^https?:\/\/[^/]+/, '').replace(/\/(ID_|[0-9a-f]{8}-)[^/]*$/, '/:id')}`; codes[k] = (codes[k] ?? 0) + 1; });
await page.goto(`${BASE}/builder`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
await page.setInputFiles('input[type=file][accept*=".dnd4e"]', FILE);
await page.waitForFunction(() => document.querySelector('#app')?.__vue_app__?.config.globalProperties.$pinia._s.get('builder-v3')?.className, null, { timeout: 90000 });
for (let i = 0; i < 12; i++) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => { const st = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3'); return { ac: st.defenses?.ac ?? st.defenses?.AC ?? null, eq: (st.selectedEquipmentList ?? []).map(e => e?.name + (e?.rawRules?.length ? '' : '(no rules)')).slice(0, 12) }; });
  console.log(`t+${(i + 1) * 5}s`, JSON.stringify(s));
}
console.log(JSON.stringify(codes, null, 1));
await browser.close();
