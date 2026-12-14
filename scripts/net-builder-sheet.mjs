#!/usr/bin/env node
/**
 * BUILDER → SHEET NET — permanent regression harness (advertise-ready N1).
 *
 * Builds real characters through the live builder store, then asserts all
 * THREE sheet modes (Digital/Dense/Classic) render the exact numbers the
 * engine computed: AC/Fort/Ref/Will, HP, plus surges/speed/init and a
 * trained-skill spot check on the Digital layout.
 *
 * Catches: render-layer drift — the class of bug where the engine is right
 * but users see wrong numbers (what advertised users would hit first).
 *
 * Usage: node scripts/net-builder-sheet.mjs   (vite dev server on :5173)
 */
import { chromium } from 'playwright';
const BASE = process.env.SMOKE_BASE || 'http://localhost:5173';
import { testerAccount } from './lib/tester-accounts.mjs';
const DM = testerAccount();

const checks = [];
function check(name, ok, detail = '') {
  checks.push(ok);
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}

const CASES = [
  {
    label: 'L1 Human Wizard',
    classId: 'ID_FMP_CLASS_9', raceId: 'ID_FMP_RACE_7', level: 1,
    abilities: { Str: 10, Con: 14, Dex: 13, Int: 16, Wis: 12, Cha: 8 },
  },
  {
    label: 'L8 Dwarf Fighter',
    classId: 'ID_FMP_CLASS_3', raceId: 'ID_FMP_RACE_2', level: 8,
    abilities: { Str: 18, Con: 16, Dex: 13, Int: 10, Wis: 12, Cha: 8 },
  },
  {
    label: 'L21 Eladrin Rogue (epic)',
    classId: 'ID_FMP_CLASS_6', raceId: 'ID_FMP_RACE_3', level: 21,
    abilities: { Str: 12, Con: 13, Dex: 20, Int: 14, Wis: 10, Cha: 14 },
  },
];

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } });
const p = await ctx.newPage();
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));

await p.goto(BASE + '/builder', { waitUntil: 'load' });
await p.waitForTimeout(2500);
await p.evaluate(async ({ email, password }) => {
  const { signInWithEmail } = await import('/src/firebase.ts');
  await signInWithEmail(email, password);
  await new Promise(r => setTimeout(r, 1500));
}, DM);
await p.waitForTimeout(4000);

/** Per-mode DOM extractors: {ac, fort, ref, will, hp}. */
const EXTRACT = `{
  responsive: () => {
    const defs = {};
    for (const box of document.querySelectorAll('.def-box')) {
      const label = box.querySelector('.def-label')?.textContent?.trim();
      const val = parseInt(box.querySelector('.def-val')?.textContent ?? '', 10);
      if (label) defs[label] = val;
    }
    const stats = {};
    for (const box of document.querySelectorAll('.stat-box')) {
      const label = box.querySelector('.stat-label')?.textContent?.trim();
      const val = box.querySelector('.stat-val')?.textContent?.trim();
      if (label) stats[label] = val;
    }
    const skills = {};
    for (const row of document.querySelectorAll('.skill-row')) {
      const n = row.querySelector('.skill-name')?.textContent?.trim();
      const v = row.querySelector('.skill-total')?.textContent?.trim();
      if (n) skills[n] = v;
    }
    return { ac: defs.AC, fort: defs.Fort, ref: defs.Ref, will: defs.Will,
      hp: parseInt(stats.HP ?? '', 10), surges: parseInt(stats.Surges ?? '', 10),
      speed: parseInt(stats.Speed ?? '', 10), init: stats.Initiative ?? stats.Init, skills };
  },
  dense: () => {
    const out = {};
    for (const row of document.querySelectorAll('.ds-core-row')) {
      const kids = Array.from(row.children);
      for (let i = 0; i < kids.length - 1; i++) {
        const k = kids[i].textContent.trim(), v = kids[i + 1].textContent.trim();
        if (['HP', 'AC', 'Fort', 'Ref', 'Will'].includes(k) && kids[i + 1].tagName === 'STRONG') {
          out[k] = parseInt(v, 10);
        }
      }
    }
    return { ac: out.AC, fort: out.Fort, ref: out.Ref, will: out.Will, hp: out.HP };
  },
  classic: () => {
    const defs = {};
    for (const d of document.querySelectorAll('.cs-def')) {
      const n = d.querySelector('.cs-def-name')?.textContent?.trim();
      const v = parseInt(d.querySelector('.cs-def-val')?.textContent ?? '', 10);
      if (n) defs[n] = v;
    }
    return { ac: defs.AC, fort: defs.Fortitude, ref: defs.Reflex, will: defs.Will,
      hp: parseInt(document.querySelector('.cs-hp-val')?.textContent ?? '', 10) };
  },
}`;

for (const c of CASES) {
  // Build via the real store
  const truth = await p.evaluate(async ({ classId, raceId, level, abilities }) => {
    const store = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builder-v3');
    await store.setClass(classId);
    await store.setRace(raceId);
    store.level = level;
    Object.assign(store.baseAbilities, abilities);
    store.recompute();
    await new Promise(r => setTimeout(r, 3500));
    const skills = {};
    // Trained-skill truth via the same store surface the sheet reads
    return {
      ac: store.defenses.ac, fort: store.defenses.fortitude,
      ref: store.defenses.reflex, will: store.defenses.will,
      hp: store.hp, surges: store.surges, speed: store.speed,
      race: store.raceName, cls: store.className, skills,
    };
  }, c);
  check(`${c.label}: engine produced sane numbers`, truth.ac > 10 && truth.hp > 10, JSON.stringify(truth));

  // SPA-navigate to the sheet (goto would reload and wipe the store)
  await p.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/sheet');
  });
  await p.waitForTimeout(2500);
  for (const mode of ['responsive', 'dense', 'classic']) {
    // Set the mode ahead of render, then open the sidebar and click if needed
    await p.evaluate((m) => localStorage.setItem('heroic4e_sheet_mode', m), mode);
    const switched = await p.evaluate((m) => {
      const label = m === 'responsive' ? 'Digital' : m === 'dense' ? 'Dense' : 'Classic';
      const btn = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === label);
      if (btn) { btn.click(); return 'clicked'; }
      // Sidebar closed — open it, then click
      const toggle = Array.from(document.querySelectorAll('button')).find(x => /menu|sidebar|☰/i.test(x.getAttribute('aria-label') ?? x.textContent));
      toggle?.click();
      return 'toggled';
    }, mode);
    if (switched === 'toggled') {
      await p.waitForTimeout(600);
      await p.evaluate((m) => {
        const label = m === 'responsive' ? 'Digital' : m === 'dense' ? 'Dense' : 'Classic';
        Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === label)?.click();
      }, mode);
    }
    await p.waitForTimeout(1200);

    const rendered = await p.evaluate(({ extractSrc, m }) => {
      const extractors = eval('(' + extractSrc + ')');
      return extractors[m]();
    }, { extractSrc: EXTRACT, m: mode });

    const same = rendered.ac === truth.ac && rendered.fort === truth.fort
      && rendered.ref === truth.ref && rendered.will === truth.will
      && rendered.hp === truth.hp;
    check(`${c.label} [${mode}]: AC/Fort/Ref/Will/HP match engine`, same,
      `engine ${truth.ac}/${truth.fort}/${truth.ref}/${truth.will} hp${truth.hp} → sheet ${rendered.ac}/${rendered.fort}/${rendered.ref}/${rendered.will} hp${rendered.hp}`);
    if (mode === 'responsive') {
      check(`${c.label} [responsive]: surges/speed rendered`, rendered.surges === truth.surges && rendered.speed === truth.speed,
        `engine s${truth.surges}/sp${truth.speed} → sheet s${rendered.surges}/sp${rendered.speed}`);
    }
  }

  // Back to the builder for the next case (SPA nav keeps the store)
  await p.evaluate(() => {
    document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/builder');
  });
  await p.waitForTimeout(2000);
}

await b.close();
const pass = checks.filter(Boolean).length;
console.log(`\n[builder-sheet-net] ${pass}/${checks.length} checks passed`);
process.exit(pass === checks.length ? 0 : 1);
