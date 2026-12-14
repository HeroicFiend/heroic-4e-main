#!/usr/bin/env node
/**
 * End-to-end check that homebrew text cannot become part of the page, on the real views.
 *
 *   node scripts/check-safe-html-pages.mjs [--port 5293] [--base http://localhost:5293]
 *
 * Starts the dev client on a free port (against the deployed site's API: DEV_API_TARGET when set, else SITE_ORIGIN from
 * the site settings, scripts/lib/site-settings.mjs; with neither it stops, since the pack is made on that site) unless
 * --base names one already running, signs in headless as the tester (sign-in details only through
 * scripts/lib/tester-accounts.mjs — never printed), creates a PRIVATE homebrew pack whose name, tags and entry
 * fields carry hostile markup next to ordinary formatting, and opens the entry in every view that shows entries:
 *   - the entry page (/entry/homebrew:…), markup path and plain-text path;
 *   - the entry quick-view (EntryDetailModal), mounted with the app's own router and store;
 *   - the builder's preview drawer (EntryDetailDrawer), the same way;
 *   - print stat blocks (/print/statblocks?ids=…).
 * On each it checks that a sentinel function was never called and no dialog opened, that nothing executable or
 * restyling is left in the rendered markup, that the ordinary formatting survived, and that the hostile name reads
 * as text. The pack is deleted at the end (it is the tester's own data). Headless only; one browser.
 */
import { requireSiteOrigin } from './lib/site-settings.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testerAccount } from './lib/tester-accounts.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'package.json'));
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const PORT = Number(opt('--port', '5293'));
const BASE = opt('--base', `http://localhost:${PORT}`);
const TAG = `SAFEHTML-CHECK ${randomBytes(3).toString('hex')}`;

const HOSTILE_NAME = `${TAG} <img src=x onerror="__pwn('name')"><b>name</b>`;
const HOSTILE_DESCRIPTION = [
  `<p><b>Bold kept</b>, <i>italic kept</i>, <a href="https://example.com/rules">a web link</a>, <a href="/compendium">a site link</a>.</p>`,
  `<ul><li>list item kept</li></ul><table><tr><td>table cell kept</td></tr></table>`,
  `<img src=x onerror="__pwn('img')">`,
  `<script>__pwn('script')</script>`,
  `<a href="javascript:__pwn('js-link')" id="js-link">click me</a>`,
  `<svg onload="__pwn('svg')"><circle r=4 /></svg>`,
  `<iframe srcdoc="<script>parent.__pwn('srcdoc')</script>"></iframe>`,
  `<div style="position:fixed;inset:0;z-index:99999;background:red" class="modal-backdrop">cover</div>`,
  `<form action="https://evil.example/"><input name=p><button>Go</button></form>`,
  `<details open ontoggle="__pwn('details')"><summary>s</summary></details>`,
  `<math><mtext><table><mglyph><style><img src=x onerror="__pwn('math')"></style></mglyph></table></mtext></math>`,
  `<object data="javascript:__pwn('object')"></object><embed src="javascript:__pwn('embed')">`,
  `<meta http-equiv="refresh" content="0;url=javascript:__pwn('meta')"><base href="https://evil.example/">`,
  `<p onclick="__pwn('p')" onmouseover="__pwn('p-over')">marker paragraph</p>`,
].join('\n');
const HOSTILE_TEXT = `<img src=x onerror="__pwn('text')"> plain field`;
const PLAIN_DESCRIPTION_WITH_LT = `Plain rules text: deal 1d6 < 2d6 & no markup here.\rSecond paragraph ${'"'}quoted${'"'}.`;

let devServer = null;
let failed = 0;
const ok = (label) => console.log(`  ok   ${label}`);
const fail = (label, detail) => { failed++; console.log(`  FAIL ${label}${detail ? `\n         ${detail}` : ''}`); };

/**
 * The public Firebase web config the built site ships with (packages/client/.env.production), handed to the dev
 * server so it signs in to the real project. VITE_API_URL is left out: the dev server's /api proxy is the API here.
 */
function firebaseClientEnv() {
  const out = {};
  const file = join(ROOT, 'packages', 'client', '.env.production');
  if (!existsSync(file)) return out;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = raw.match(/^\s*(VITE_FIREBASE_[A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && m[2] && process.env[m[1]] === undefined) out[m[1]] = m[2];
  }
  return out;
}

/** Stop only the dev server this script started, with its children, and wait until it is gone. */
function stopDevServer() {
  if (!devServer) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(devServer.pid), '/T', '/F'], { stdio: 'ignore' });
  else devServer.kill('SIGTERM');
  devServer = null;
}

async function waitForServer(url, ms = 90_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

/** What is left in a container: anything that could run, load a page, restyle the site or take input. */
async function inspect(page, selector) {
  return page.evaluate((sel) => {
    const roots = [...document.querySelectorAll(sel)];
    const bad = [];
    for (const root of roots) {
      for (const el of root.querySelectorAll('*')) {
        const tag = el.tagName.toLowerCase();
        if (['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'svg', 'math', 'style', 'meta', 'base', 'details', 'textarea'].includes(tag)
          && !el.closest('[data-app-chrome]')) {
          // Buttons and svg icons belong to the view itself when they are outside the description markup;
          // callers pass the description container only.
          bad.push(`<${tag}>`);
        }
        for (const a of el.getAttributeNames()) {
          if (/^on/i.test(a) || a === 'style' || a === 'srcdoc') bad.push(`${tag}[${a}]`);
          if ((a === 'href' || a === 'src') && /^\s*(javascript|data:text|vbscript)/i.test(el.getAttribute(a) ?? '')) bad.push(`${tag}[${a}=${el.getAttribute(a)}]`);
        }
        const c = el.getAttribute('class') ?? '';
        if (/modal-backdrop/.test(c)) bad.push(`${tag}.modal-backdrop`);
      }
    }
    const text = roots.map(r => r.textContent).join(' ');
    const html = roots.map(r => r.innerHTML).join(' ');
    return { count: roots.length, bad, text, html };
  }, selector);
}

function checkDescription(label, res, { expectFormatting = true } = {}) {
  if (res.count === 0) { fail(`${label}: description rendered`, 'container not found'); return; }
  if (res.bad.length) fail(`${label}: nothing executable or restyling left`, res.bad.join(', '));
  else ok(`${label}: nothing executable or restyling left in the description`);
  if (expectFormatting) {
    const kept = ['<b>Bold kept</b>', '<i>italic kept</i>', '<li>list item kept</li>', 'table cell kept', 'href="https://example.com/rules"', 'href="/compendium"', 'marker paragraph'];
    const missing = kept.filter(k => !res.html.includes(k));
    if (missing.length) fail(`${label}: ordinary formatting kept`, `missing ${missing.join(', ')}`);
    else ok(`${label}: ordinary formatting kept (bold, italic, list, table, web and site links)`);
    if (/rel="noopener noreferrer"/.test(res.html)) ok(`${label}: the web link carries rel="noopener noreferrer"`);
    else fail(`${label}: the web link carries rel="noopener noreferrer"`);
  }
}

async function sentinel(page, label) {
  await page.waitForTimeout(600);
  // Hover/click the paragraph and the link that used to carry handlers; give pictures time to fail.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('p, a, img, div')) {
      if (!/marker paragraph|click me/.test(el.textContent ?? '')) continue;
      for (const t of ['mouseover', 'focus']) el.dispatchEvent(new Event(t, { bubbles: true }));
    }
    const link = [...document.querySelectorAll('a')].find(a => a.textContent === 'click me');
    if (link && !link.getAttribute('href')) link.click();
  });
  await page.waitForTimeout(400);
  const fired = await page.evaluate(() => window.__fired ?? []);
  if (fired.length) fail(`${label}: no injected code ran`, `sentinel fired: ${fired.join(', ')}`);
  else ok(`${label}: no injected code ran (sentinel silent)`);
}

async function main() {
  const { email, password } = testerAccount(); // never printed
  if (!args.includes('--base')) {
    if (await waitForServer(BASE, 1500)) throw new Error(`something already answers on ${BASE}; pass --base to use it or pick another --port`);
    devServer = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--port', String(PORT), '--strictPort'], {
      cwd: join(ROOT, 'packages', 'client'),
      env: { ...process.env, ...firebaseClientEnv(), DEV_API_TARGET: process.env.DEV_API_TARGET ?? requireSiteOrigin('check-safe-html-pages (it makes a private homebrew pack on the deployed site)') },
      stdio: 'ignore', shell: process.platform === 'win32',
    });
    if (!(await waitForServer(BASE))) throw new Error(`dev client did not answer on ${BASE}`);
  }
  console.log(`Dev client: ${BASE}  run tag: ${TAG}`);

  const browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const dialogs = [];
  let packId = null;
  let page = null;
  try {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.__fired = [];
      window.__pwn = (id) => { window.__fired.push(String(id)); };
    });
    page = await context.newPage();
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForTimeout(3000);

    const uid = await page.evaluate(async ({ email, password }) => {
      const { signInWithEmail, useFirebaseAuth } = await import('/src/firebase.ts');
      await signInWithEmail(email, password);
      return useFirebaseAuth().currentUser.value?.uid ?? null;
    }, { email, password });
    if (!uid) throw new Error('tester sign-in failed');
    ok('signed in as the tester');

    const ids = await page.evaluate(async ({ uid, name, desc, text, tag, plain }) => {
      const hb = await import('/src/firebaseHomebrew.ts');
      const packId = await hb.createHomebrewPack(uid, 'tester', {
        name: `[${tag}] ${text}`, description: text, visibility: 'private', tags: [text.slice(0, 40)],
      });
      const base = {
        category: 'feat', level: 1, tier: 'heroic', keywords: [text.slice(0, 40)], actionType: null, powerUsage: null,
        powerType: null, attackType: null, className: null, displayText: text, magicItemType: null, rarity: null,
        itemSlot: null, goldCost: null, shortDescription: text, printPrereqs: text, flavor: text,
        fields: { Benefit: text, Special: text }, rulesText: text,
      };
      const marked = await hb.saveHomebrewEntry(packId, null, { ...base, name, description: desc });
      const plainId = await hb.saveHomebrewEntry(packId, null, { ...base, name: `${tag} plain`, description: plain });
      return { packId, marked, plainId };
    }, { uid, name: HOSTILE_NAME, desc: HOSTILE_DESCRIPTION, text: HOSTILE_TEXT, tag: TAG, plain: PLAIN_DESCRIPTION_WITH_LT });
    packId = ids.packId;
    const entryId = `homebrew:${ids.packId}:${ids.marked}`;
    const plainEntryId = `homebrew:${ids.packId}:${ids.plainId}`;
    ok('created a private pack with two hostile entries');

    // Control: markup put into the page WITHOUT the sanitiser does fire the sentinel here, so a silent sentinel below
    // means the views cleaned it, not that the sentinel cannot fire.
    const control = await page.evaluate(async () => {
      window.__fired = [];
      const d = document.createElement('div');
      d.innerHTML = `<img src="x" onerror="__pwn('control')">`;
      document.body.appendChild(d);
      await new Promise(r => setTimeout(r, 500));
      d.remove();
      const f = [...window.__fired]; window.__fired = []; return f;
    });
    if (control.includes('control')) ok('control: unsanitised markup does fire the sentinel on this page');
    else fail('control: unsanitised markup does fire the sentinel on this page', 'the sentinel never fired; the checks below would prove nothing');

    // 1. Entry page — the markup path.
    console.log('\nEntry page');
    await page.goto(`${BASE}/entry/${encodeURIComponent(entryId)}`, { waitUntil: 'load' });
    await page.waitForSelector('.detail-content', { timeout: 30000 }).catch(() => {});
    await sentinel(page, 'entry page');
    checkDescription('entry page', await inspect(page, '.detail-content'));
    const heading = await page.evaluate(() => document.querySelector('h1')?.textContent ?? '');
    if (heading.includes(`<img src=x onerror="__pwn('name')">`)) ok('entry page: the hostile name shows as text');
    else fail('entry page: the hostile name shows as text', `h1 reads ${JSON.stringify(heading.slice(0, 120))}`);
    const pageFields = await inspect(page, '.detail-fields, .entry-flavor, .detail-flavor');
    if (pageFields.bad.length) fail('entry page: other fields stay text', pageFields.bad.join(', '));
    else ok('entry page: other text fields (flavor, benefit, special, keywords) stay text');
    if (page.url().startsWith(BASE)) ok('entry page: still on the site (no refresh or base change took effect)');
    else fail('entry page: still on the site', page.url());

    // 1b. Entry page — the plain-text path.
    await page.goto(`${BASE}/entry/${encodeURIComponent(plainEntryId)}`, { waitUntil: 'load' });
    await page.waitForSelector('.detail-content', { timeout: 30000 }).catch(() => {});
    await sentinel(page, 'entry page (plain text)');
    const plain = await inspect(page, '.detail-content');
    if (plain.text.includes('1d6 < 2d6 & no markup here')) ok('entry page (plain text): "<" and "&" print as written');
    else fail('entry page (plain text): "<" and "&" print as written', JSON.stringify(plain.text.slice(0, 160)));

    // 2. Entry quick-view and 3. builder drawer — the components themselves, with the app's router and store.
    for (const [label, file, props, selector] of [
      ['entry quick-view', '/src/components/common/EntryDetailModal.vue', { entryId, embed: true }, '.modal-html-content'],
      ['builder drawer', '/src/components/builder/EntryDetailDrawer.vue', { entryId, inline: true }, '.detail-description'],
    ]) {
      console.log(`\n${label[0].toUpperCase()}${label.slice(1)}`);
      await page.goto(`${BASE}/compendium`, { waitUntil: 'load' });
      await page.waitForTimeout(1500);
      const mounted = await page.evaluate(async ({ file, props }) => {
        try {
          // The exact Vue module the app itself loaded (the dev server's pre-bundled copy, with its version query):
          // a second copy of Vue would not share the app's router or store.
          const mainSrc = await (await fetch('/src/main.ts')).text();
          const vueUrl = mainSrc.match(/from\s+["']([^"']*\/deps\/vue\.js[^"']*)["']/)?.[1];
          if (!vueUrl) throw new Error('could not find the app\'s Vue module');
          const { createApp, h } = await import(vueUrl);
          const Comp = (await import(file)).default;
          const router = (await import('/src/router/index.ts')).default;
          const host = document.createElement('div');
          host.id = 'safe-html-host';
          document.body.appendChild(host);
          const app = createApp({ render: () => h(Comp, props) });
          app.use(window.__pinia).use(router);
          const UiGlyph = (await import('/src/components/ui/UiGlyph.vue')).default;
          const UiLoading = (await import('/src/components/ui/UiLoading.vue')).default;
          app.component('UiGlyph', UiGlyph).component('UiLoading', UiLoading);
          app.mount(host);
          return 'ok';
        } catch (err) { return String(err?.stack ?? err).slice(0, 400); }
      }, { file, props });
      if (mounted !== 'ok') { fail(`${label}: mounted`, mounted); continue; }
      await page.waitForSelector(selector, { timeout: 30000 }).catch(() => {});
      await sentinel(page, label);
      checkDescription(label, await inspect(page, selector));
    }

    // 4. Print stat blocks.
    console.log('\nPrint stat blocks');
    await page.goto(`${BASE}/print/statblocks?ids=${encodeURIComponent(entryId)}`, { waitUntil: 'load' });
    await page.waitForSelector('.block-content', { timeout: 30000 }).catch(() => {});
    await sentinel(page, 'print stat blocks');
    const printed = await inspect(page, '.block-content');
    if (printed.count === 0) {
      const shown = await page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 200));
      console.log(`         page shows: ${shown}`);
    }
    checkDescription('print stat blocks', printed);

    if (dialogs.length) fail('no dialog opened on any view', dialogs.join(' | '));
    else ok('no dialog opened on any view');
  } finally {
    if (page) {
      // This run's pack, plus any pack an earlier interrupted run of this script left behind (same name prefix,
      // owned by the tester): it is the tester's own data. Each step reports separately, so a refusal is named.
      const res = await page.evaluate(async ({ packId }) => {
        const hb = await import('/src/firebaseHomebrew.ts');
        const { useFirebaseAuth } = await import('/src/firebase.ts');
        const uid = useFirebaseAuth().currentUser.value?.uid;
        if (!uid) return { error: 'not signed in' };
        const mine = await hb.listMyPacks(uid);
        const targets = new Set(mine.filter(p => String(p.name ?? '').startsWith('[SAFEHTML-CHECK ')).map(p => p.id));
        if (packId) targets.add(packId);
        const errors = [];
        for (const id of targets) {
          try { await hb.deleteHomebrewPack(id); } catch (err) { errors.push(`${id}: ${String(err?.message ?? err).slice(0, 120)}`); }
        }
        const left = (await hb.listMyPacks(uid)).filter(p => targets.has(p.id)).map(p => p.id);
        return { deleted: targets.size, left, errors };
      }, { packId }).catch(err => ({ error: String(err).slice(0, 200) }));
      if (res.error) fail('deleted the check\'s pack', res.error);
      else if (res.left.length) fail('deleted the check\'s pack', `still there: ${res.left.join(', ')}; ${res.errors.join('; ')}`);
      else if (res.deleted) ok(`deleted the check's pack${res.deleted > 1 ? `s (${res.deleted}, including ones earlier runs left)` : ''}${res.errors.length ? ` (notes: ${res.errors.join('; ')})` : ''}`);
    }
    await browser.close();
    stopDevServer();
  }
  console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(String(err?.message ?? err));
  stopDevServer();
  process.exit(2);
});
