/**
 * The seated-sheet audit (Update 1, S13a; the gate from S13a on) — `node scripts/audit-coverage.mjs --seated`.
 *
 * Every character seated in a proving run in the last thirty days (the run clones, `characters` with kind
 * proving-clone, read with the admin SDK the way proving-telemetry-digest.mjs reads telemetry; a clone whose
 * run never started is skipped; the tester accounts excluded), compiled through the sheet's OWN path —
 * heroSetup's loaders and buildHeroSetup, the same three calls the delve's Start makes — and tallied:
 *
 *   per class   sheets · lines automated / manual / no play effect / noted
 *   the ranking every noted line, ranked by how many real sheets carry it (the next coverage
 *               sessions' order), with its family and its owner element
 *   the number  automated lines (automated + manual) over every line on every seated sheet — the gate
 *               number from S13a on (pinned in rules-coverage/gate.json under `seated` with --pin)
 *
 * Written to plans/proving-grounds/coverage/seated.{json,md}. Runs under the client runtime shim:
 *   node --import tsx --import ./scripts/lib/client-env.mjs scripts/lib/seated-audit.mjs [--days 30] [--limit N] [--pin] [--out <path>]
 * (audit-coverage.mjs --seated spawns exactly that.)
 */
import admin from 'firebase-admin';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { GATE_FILE, GATE_FILE_LABEL, coverageRunBase } from './coverage-paths.mjs';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const args = process.argv.slice(2);
const flag = (name, fallback = null) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const has = (name) => args.includes(name);
const DAYS = parseInt(flag('--days', '30'), 10);
const LIMIT = parseInt(flag('--limit', '0'), 10) || 0;
const OUT = flag('--out', coverageRunBase('seated'));
const PIN = has('--pin');
const VERBOSE = has('--verbose');

// The QA accounts (scripts/qa-tmp drivers): the matrix seats and the co-op probes are not real sheets.
import { testerEmails, testerUids } from './tester-accounts.mjs';
import { requireProjectId } from './site-settings.mjs';
const TESTER_EMAILS = testerEmails(4);
const TESTER_UIDS = testerUids();

const { buildHeroSetup, loadHeroSources } = await import('../../packages/client/src/proving/heroSetup.ts');
const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.ts');
const { FAMILY_BY_KEY, RESIDUAL_RULE } = await import('../../packages/shared/src/combat/families.ts');

admin.initializeApp({ projectId: requireProjectId('the seated audit (it reads the deployed site\'s proving runs)') });
const db = admin.firestore();
for (const email of TESTER_EMAILS) {
  try { const u = await admin.auth().getUserByEmail(email); TESTER_UIDS.add(u.uid); } catch { /* the configured ids stand */ }
}

const since = Date.now() - DAYS * 86400000;
const toMs = (ts) => ts?.toMillis?.() ?? (ts?._seconds ? ts._seconds * 1000 : null);

// ── 1. The clones of the window, with their runs ─────────────────────────
console.error(`[seated] reading proving clones (${DAYS} days)…`);
const cloneSnap = await db.collection('characters').where('kind', '==', 'proving-clone').get();
const clones = [];
let skipped = { old: 0, tester: 0, noCampaign: 0, notStarted: 0 };
const campaignCache = new Map();
const campaignOf = async (id) => {
  if (!id) return null;
  if (!campaignCache.has(id)) { const d = await db.doc(`campaigns/${id}`).get(); campaignCache.set(id, d.exists ? d.data() : null); }
  return campaignCache.get(id);
};
for (const d of cloneSnap.docs) {
  const x = d.data();
  const createdMs = toMs(x.createdAt) ?? 0;
  if (createdMs < since) { skipped.old += 1; continue; }
  if (TESTER_UIDS.has(x.ownerUid)) { skipped.tester += 1; continue; }
  const camp = await campaignOf((x.campaignIds ?? [])[0]);
  if (!camp) { skipped.noCampaign += 1; continue; }
  const pb = camp.proving ?? null;
  if (!pb || !pb.startedAt) { skipped.notStarted += 1; continue; }
  clones.push({
    id: d.id, ownerUid: x.ownerUid, name: x.name, level: x.level ?? 1, className: x.className ?? null, raceName: x.raceName ?? null,
    payload: x.payload, stamp: x.cachedStats, portraitUrl: x.portraitUrl ?? null, usedHomebrewPacks: x.usedHomebrewPacks ?? null,
    sourceCharId: x.sourceCharId ?? d.id, createdMs, campaignId: (x.campaignIds ?? [])[0],
    run: { mode: pb.mode, tier: pb.tier, level: pb.level, state: pb.state, startedAt: toMs(pb.startedAt), result: pb.result?.roomsCleared ?? null },
  });
}
// One sheet per character: the newest clone stands for it; the runs it was seated in are counted beside it.
const bySource = new Map();
for (const c of clones.sort((a, b) => b.createdMs - a.createdMs)) {
  const cur = bySource.get(c.sourceCharId);
  if (!cur) bySource.set(c.sourceCharId, { ...c, runs: 1, runStates: [c.run.state] });
  else { cur.runs += 1; cur.runStates.push(c.run.state); }
}
let sheets = [...bySource.values()];
if (LIMIT) sheets = sheets.slice(0, LIMIT);
console.error(`[seated] ${cloneSnap.size} clones on file → ${clones.length} seated in a started run in the window (${skipped.old} older, ${skipped.tester} tester, ${skipped.noCampaign} without a run doc, ${skipped.notStarted} never started) → ${bySource.size} distinct characters${LIMIT ? `, first ${sheets.length}` : ''}`);

// ── 2. Compile each sheet the way Start does ─────────────────────────────
const results = [];
let n = 0;
for (const s of sheets) {
  n += 1;
  const seat = { id: `seat-${s.id}`, characterId: s.id, ownerUid: s.ownerUid, pos: { x: 0, y: 0, elev: 0 }, controller: 'host' };
  const t0 = Date.now();
  try {
    const [details, sources] = await Promise.all([
      fetchPowerDetails(s.payload, s.stamp?.grantedPowers),
      loadHeroSources(s.payload, s.level),
    ]);
    const built = buildHeroSetup({ name: s.name, level: s.level, className: s.className, payload: s.payload, portraitUrl: s.portraitUrl }, s.stamp, details, seat, sources);
    const cls = (built.setup.className ?? s.className ?? 'unknown').toLowerCase();
    results.push({
      id: s.id, sourceCharId: s.sourceCharId, name: s.name, level: s.level, className: cls, race: s.raceName, runs: s.runs, run: s.run,
      homebrew: !!(s.usedHomebrewPacks && s.usedHomebrewPacks.length),
      tally: built.tally, warnings: built.warnings,
      lines: built.lines.map(l => ({ source: l.source, kind: l.kind, verdict: l.verdict, via: l.via, family: l.family ?? null, rule: l.rule ?? null, text: l.text, note: l.note ?? null })),
      powers: built.setup.powers.length, ms: Date.now() - t0,
    });
    console.error(`[seated] ${String(n).padStart(3)}/${sheets.length} ${cls.padEnd(12)} L${String(s.level).padEnd(2)} ${s.name.slice(0, 24).padEnd(24)} ${built.tally.automated}/${built.tally.manual}/${built.tally.noPlayEffect}/${built.tally.noted}${built.warnings.length ? ` · ${built.warnings.length} warning(s)` : ''} (${Date.now() - t0} ms)`);
    if (VERBOSE) for (const w of built.warnings) console.error(`         warning: ${w.slice(0, 160)}`);
  } catch (e) {
    results.push({ id: s.id, sourceCharId: s.sourceCharId, name: s.name, level: s.level, className: (s.className ?? 'unknown').toLowerCase(), race: s.raceName, runs: s.runs, run: s.run, error: String(e?.message ?? e).slice(0, 300), tally: null, lines: [] });
    console.error(`[seated] ${String(n).padStart(3)}/${sheets.length} ${(s.className ?? '?').toLowerCase().padEnd(12)} ${s.name.slice(0, 24).padEnd(24)} FAILED: ${String(e?.message ?? e).slice(0, 200)}`);
  }
}

// ── 3. The tallies and the ranking ───────────────────────────────────────
const zero = () => ({ sheets: 0, runs: 0, lines: 0, automated: 0, manual: 0, noPlayEffect: 0, noted: 0 });
const add = (acc, r) => { acc.sheets += 1; acc.runs += r.runs; for (const k of ['automated', 'manual', 'noPlayEffect', 'noted']) acc[k] += r.tally[k]; acc.lines += r.lines.length; };
const pct = (a, b) => Math.round(1000 * a / Math.max(1, b)) / 10;
const finish = (acc) => ({ ...acc, automatedPct: pct(acc.automated + acc.manual, acc.lines), accountedPct: pct(acc.automated + acc.manual + acc.noPlayEffect, acc.lines) });
const ok = results.filter(r => r.tally);
const everything = zero();
const byClass = new Map();
const byLevel = new Map();
const lineKey = (l) => `${l.family ?? '—'} · ${l.source}: ${(l.note ?? l.text).replace(/\s+/g, ' ').trim().slice(0, 220)}`;
const notedLines = new Map();   // key → { family, source, kind, text, sheets:Set, classes:Set, verdict }
const notedFamilies = new Map(); // family → { sheets:Set, lines:0 }
const classNoted = new Map();   // class → Map(key → sheets count)
for (const r of ok) {
  add(everything, r);
  const c = byClass.get(r.className) ?? zero(); add(c, r); byClass.set(r.className, c);
  const band = r.level <= 10 ? 'heroic' : r.level <= 20 ? 'paragon' : 'epic';
  const lv = byLevel.get(band) ?? zero(); add(lv, r); byLevel.set(band, lv);
  const seenHere = new Set();
  for (const l of r.lines) {
    if (l.verdict !== 'noted') continue;
    const key = lineKey(l);
    const e = notedLines.get(key) ?? { key, family: l.family ?? 'unclassified', rule: RESIDUAL_RULE[l.family] ?? null, source: l.source, kind: l.kind, text: (l.note ?? l.text).slice(0, 220), sheets: new Set(), classes: new Set() };
    e.sheets.add(r.id); e.classes.add(r.className); notedLines.set(key, e);
    const f = notedFamilies.get(e.family) ?? { sheets: new Set(), lines: 0 }; f.sheets.add(r.id); f.lines += 1; notedFamilies.set(e.family, f);
    const cm = classNoted.get(r.className) ?? new Map(); if (!seenHere.has(key)) { cm.set(key, (cm.get(key) ?? 0) + 1); seenHere.add(key); } classNoted.set(r.className, cm);
  }
}
const ranking = [...notedLines.values()].map(e => ({ ...e, sheets: e.sheets.size, classes: [...e.classes].sort(), label: FAMILY_BY_KEY[e.family]?.label ?? e.family })).sort((a, b) => b.sheets - a.sheets || a.key.localeCompare(b.key));
const familyRanking = [...notedFamilies.entries()].map(([family, f]) => ({ family, label: FAMILY_BY_KEY[family]?.label ?? family, sheets: f.sheets.size, lines: f.lines })).sort((a, b) => b.sheets - a.sheets || b.lines - a.lines);
const classes = [...byClass.entries()].map(([cls, acc]) => ({ className: cls, ...finish(acc), topNoted: [...(classNoted.get(cls) ?? new Map()).entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, s]) => ({ key: k, sheets: s })) })).sort((a, b) => b.sheets - a.sheets || a.className.localeCompare(b.className));
const summary = finish(everything);
const failed = results.filter(r => !r.tally);

const generatedAt = new Date().toISOString();
const json = {
  generatedAt, days: DAYS, since: new Date(since).toISOString(), command: `node scripts/audit-coverage.mjs --seated${LIMIT ? ` --limit ${LIMIT}` : ''}`,
  clonesOnFile: cloneSnap.size, skipped, seatedClones: clones.length, characters: bySource.size, compiled: ok.length, failed: failed.length,
  summary, byLevel: Object.fromEntries([...byLevel.entries()].map(([k, v]) => [k, finish(v)])),
  classes, ranking, familyRanking,
  sheets: results.map(r => ({ id: r.id, name: r.name, level: r.level, className: r.className, race: r.race, runs: r.runs, run: r.run, homebrew: r.homebrew ?? false, tally: r.tally, warnings: r.warnings ?? [], error: r.error ?? null, noted: r.lines.filter(l => l.verdict === 'noted').map(lineKey) })),
};
writeFileSync(resolve(ROOT, `${OUT}.json`), JSON.stringify(json));

const md = [];
md.push(`# Proving Grounds — the seated-sheet audit, ${generatedAt.slice(0, 16).replace('T', ' ')} UTC`);
md.push('');
md.push(`Every character seated in a proving run that started in the last ${DAYS} days (run clones on file: ${cloneSnap.size}; in the window and started: ${clones.length}; distinct characters: ${bySource.size}; tester accounts excluded: ${skipped.tester}), compiled through heroSetup — the delve's own Start path. ${failed.length ? `**${failed.length} sheet(s) failed to compile** (listed at the end). ` : ''}Run clones expire fourteen days after their run, so the window holds at most about two weeks of sheets.`);
md.push('');
md.push(`**Everything: ${summary.sheets} sheets, ${summary.lines} lines — ${summary.automated} automated · ${summary.manual} manual · ${summary.noPlayEffect} no play effect · ${summary.noted} noted → automated ${summary.automatedPct}%, accounted ${summary.accountedPct}%.**`);
md.push('');
md.push('| band | sheets | lines | automated | manual | no play effect | noted | automated % | accounted % |');
md.push('|---|---|---|---|---|---|---|---|---|');
for (const [band, s] of Object.entries(json.byLevel)) md.push(`| ${band} | ${s.sheets} | ${s.lines} | ${s.automated} | ${s.manual} | ${s.noPlayEffect} | ${s.noted} | ${s.automatedPct}% | ${s.accountedPct}% |`);
md.push('');
md.push('## Per class');
md.push('');
md.push('| class | sheets | runs | lines | automated | manual | no play effect | noted | automated % | accounted % | most-carried noted lines (sheets) |');
md.push('|---|---|---|---|---|---|---|---|---|---|---|');
for (const c of classes) md.push(`| ${c.className} | ${c.sheets} | ${c.runs} | ${c.lines} | ${c.automated} | ${c.manual} | ${c.noPlayEffect} | ${c.noted} | ${c.automatedPct}% | ${c.accountedPct}% | ${c.topNoted.slice(0, 4).map(t => `${t.key.replace(/\|/g, '/').slice(0, 90)} (${t.sheets})`).join('; ')} |`);
md.push('');
md.push('## Noted families, ranked by the sheets that carry them');
md.push('');
md.push('| family | sheets | lines |');
md.push('|---|---|---|');
for (const f of familyRanking) md.push(`| \`${f.family}\` ${f.label} | ${f.sheets} | ${f.lines} |`);
md.push('');
md.push('## Every noted line, ranked by how many sheets carry it (the next coverage sessions\' order)');
md.push('');
md.push('| sheets | classes | family | element | line |');
md.push('|---|---|---|---|---|');
for (const e of ranking) md.push(`| ${e.sheets} | ${e.classes.join(', ')} | \`${e.family}\` | ${e.source.replace(/\|/g, '/')} | ${e.text.replace(/\|/g, '/')} |`);
if (failed.length) {
  md.push('');
  md.push('## Sheets that failed to compile');
  md.push('');
  for (const r of failed) md.push(`- ${r.name} (${r.className}, L${r.level}, ${r.id}): ${r.error}`);
}
writeFileSync(resolve(ROOT, `${OUT}.md`), md.join('\n') + '\n');

// ── 4. Print ─────────────────────────────────────────────────────────────
console.log(`\nseated sheets by class (sheets · automated / manual / no play effect / noted · automated %):`);
for (const c of classes) console.log(`  ${c.className.padEnd(14)} ${String(c.sheets).padStart(3)} · ${String(c.automated).padStart(4)} / ${String(c.manual).padStart(3)} / ${String(c.noPlayEffect).padStart(3)} / ${String(c.noted).padStart(3)} · ${String(c.automatedPct).padStart(5)}%`);
console.log(`\nnoted lines ranked by sheets (top 40 of ${ranking.length}):`);
for (const e of ranking.slice(0, 40)) console.log(`  ${String(e.sheets).padStart(3)}  ${e.family.padEnd(28)} ${e.source.slice(0, 30).padEnd(30)} ${e.text.slice(0, 100)}`);
const fs = globalThis.__h4eFetchStats ?? { requests: 0, cached: 0 };
console.log(`\n[seated] wrote ${OUT}.json and ${OUT}.md (${fs.requests} API requests, ${fs.cached} served from the run's cache)`);
console.log(`[seated] SHEETS: ${summary.sheets} characters (${summary.runs} runs, ${classes.length} classes, ${DAYS} days${failed.length ? `, ${failed.length} failed to compile` : ''}); lines ${summary.automated} automated / ${summary.manual} manual / ${summary.noPlayEffect} no play effect / ${summary.noted} noted`);
console.log(`[seated] GATE NUMBER: automated lines ${summary.automatedPct}% (accounted ${summary.accountedPct}%) over ${summary.lines} lines on ${summary.sheets} seated sheets`);

const gatePath = GATE_FILE;
if (existsSync(gatePath)) {
  const gate = JSON.parse(readFileSync(gatePath, 'utf8'));
  if (gate.seated?.automatedPct != null) {
    const drop = gate.seated.automatedPct - summary.automatedPct;
    console.log(`[seated] vs the pin (${gate.seated.pinnedBy ?? '?'}): ${gate.seated.automatedPct}% pinned → ${summary.automatedPct}% now — ${drop > 0.5 ? 'BELOW THE PIN by more than half a point' : 'holds'}`);
  }
  if (PIN && !LIMIT) {
    gate.seated = { pinnedBy: `S13a — the seated-sheet audit (${generatedAt.slice(0, 10)})`, command: 'node scripts/audit-coverage.mjs --seated', automatedPct: summary.automatedPct, accountedPct: summary.accountedPct, sheets: summary.sheets, lines: summary.lines, days: DAYS, generatedAt };
    writeFileSync(gatePath, JSON.stringify(gate, null, 2) + '\n');
    console.log(`[seated] pinned ${summary.automatedPct}% / ${summary.accountedPct}% (${summary.sheets} sheets) in ${GATE_FILE_LABEL}`);
  }
}
process.exit(failed.length && failed.length === results.length ? 1 : 0);
