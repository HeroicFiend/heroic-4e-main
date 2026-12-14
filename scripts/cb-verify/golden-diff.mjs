/**
 * 0.8.351 (lane E-EXPORT2) — the golden-save diff, part two of the 0.8.316 method: after roundtrip.mjs has imported a
 * Character Builder save into our builder and exported it again (.local/cb-verify/RT_<name>.dnd4e), compare the
 * two files the way the builder reads them, without opening the builder (no windows on the maintainer's machine):
 *
 *   - well-formed XML (the builder refuses a file it cannot parse);
 *   - every internal-id we wrote that the builder's own merged rules do not define (one is enough to get the whole
 *     file refused — README "Things that cost an hour"), read from %APPDATA%\CBLoader\Cache\combined.dnd40.merged.xml
 *     when it is there;
 *   - the <Level> layout: per level, the children's `type: name` lines (nested, placeholders included) — the builder
 *     fills slots BY POSITION, so a line in the wrong place is a lost pick;
 *   - the RulesElementTally (type + id) both ways;
 *   - the StatBlock numbers (HP, defenses, abilities, skills);
 *   - PowerStats: which item blocks each power lists, and the AttackBonus / Damage in each block both carry.
 *
 *   node scripts/cb-verify/golden-diff.mjs [--pin <pin.json> | --check <pin.json>] <original.dnd4e> [...]
 *     (reads .local/cb-verify/RT_<name>.dnd4e for each; prints one table row per file plus the details,
 *      writes .local/cb-verify/golden-diff.json)
 *
 *   --dir <folder>  reads RT_<name>.dnd4e from that folder instead (0.8.353: a "before" run kept aside);
 *   0.8.353 (E-EXPORT3): also counts, per Weapon block both files carry, the block's Conditions lines (same set),
 *           CritDamage, CritRange, and the block's element list (base + magic item), and the builder's "Unknown" blocks;
 *   --pin   writes each save's counts to the pin file (tests/data/cb/golden-layout-pin-1105.json is the 0.8.351 one);
 *   --check exits 1 when a save is worse than its pin: not well-formed, more ids the builder lacks, fewer levels laid
 *           out as the builder lays them, more stat differences, fewer power lists or block numbers the same.
 */
import { DOMParser } from '@xmldom/xmldom';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

let OUT = resolve('.local/cb-verify');
const MERGED = join(process.env.APPDATA ?? '', 'CBLoader', 'Cache', 'combined.dnd40.merged.xml');

/** The ids the builder's merged rules define (null when the cache is not on this machine). */
function builderIds() {
  if (!existsSync(MERGED)) return null;
  const ids = new Set();
  const text = readFileSync(MERGED, 'utf8');
  for (const m of text.matchAll(/<RulesElement[^>]*?\sinternal-id="([^"]+)"/g)) ids.add(m[1].replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
  return ids;
}

const el = (n) => n && n.nodeType === 1;
const kids = (n, tag) => { const out = []; for (let c = n.firstChild; c; c = c.nextSibling) if (el(c) && (!tag || c.nodeName === tag)) out.push(c); return out; };
const at = (n, a) => n.getAttribute(a) ?? '';

function parse(xml) {
  const errors = [];
  const doc = new DOMParser({ onError: (level, msg) => { if (level !== 'warning') errors.push(String(msg).slice(0, 160)); } }).parseFromString(xml, 'text/xml');
  return { doc, errors };
}

/** `type: name` lines of one element's subtree, two spaces a level, placeholders as "(placeholder)". */
function lines(node, depth = 0, out = []) {
  for (const c of kids(node, 'RulesElement')) {
    const t = at(c, 'type'); const n = at(c, 'name');
    out.push('  '.repeat(depth) + (t || n ? `${t}: ${n}` : '(placeholder)'));
    lines(c, depth + 1, out);
  }
  return out;
}

function levels(doc) {
  const root = doc.documentElement;
  const out = new Map();
  for (const lv of kids(root, 'Level')) {
    const top = kids(lv, 'RulesElement')[0];
    if (!top) continue;
    out.set(Number(at(top, 'name')), lines(top));
  }
  return out;
}

function tally(doc) {
  const t = doc.getElementsByTagName('RulesElementTally')[0];
  return new Set(t ? kids(t, 'RulesElement').map(e => `${at(e, 'type')}|${at(e, 'internal-id') || at(e, 'name')}`) : []);
}

function stats(doc) {
  const out = {};
  const sb = doc.getElementsByTagName('StatBlock')[0];
  if (!sb) return out;
  for (const s of kids(sb, 'Stat')) {
    const names = kids(s, 'alias').map(a => at(a, 'name'));
    if (at(s, 'name')) names.unshift(at(s, 'name'));
    for (const n of names) out[n] = at(s, 'value');
  }
  return out;
}
const STATS = ['Hit Points', 'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense', 'Initiative', 'Speed', 'Healing Surges',
  'Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma', 'Acrobatics', 'Arcana', 'Athletics', 'Bluff',
  'Diplomacy', 'Dungeoneering', 'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature', 'Perception', 'Religion',
  'Stealth', 'Streetwise', 'Thievery'];

function powerBlocks(doc) {
  const ps = doc.getElementsByTagName('PowerStats')[0];
  const out = new Map();
  if (!ps) return out;
  const txt = (n, tag) => (kids(n, tag)[0]?.textContent ?? '').trim();
  for (const p of kids(ps, 'Power')) {
    if (!out.has(at(p, 'name'))) out.set(at(p, 'name'), kids(p, 'Weapon').map(w => ({ weapon: at(w, 'name'), attack: txt(w, 'AttackBonus'), damage: txt(w, 'Damage'),
      hit: txt(w, 'HitComponents').split(/\r?\n/).map(s => s.trim()).filter(Boolean),
      // 0.8.353 (E-EXPORT3): the rest of the block.
      has: (tag) => kids(w, tag).length > 0,
      conditions: txt(w, 'Conditions').split(/\r?\n/).map(s => s.trim()).filter(Boolean).sort(),
      critDamage: txt(w, 'CritDamage'), critRange: txt(w, 'CritRange'), attackStat: txt(w, 'AttackStat'), defense: txt(w, 'Defense'),
      els: kids(w, 'RulesElement').map(e => at(e, 'name')).join('+') })));
  }
  return out;
}

const argv = process.argv.slice(2);
const flag = (f) => { const i = argv.indexOf(f); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const PIN = flag('--pin');
const CHECK = flag('--check');
const DIR = flag('--dir');
if (DIR) OUT = resolve(DIR);
const merged = builderIds();
const results = [];
for (const file of argv) {
  const name = basename(file).replace(/\.dnd4e$/i, '');
  const ours = join(OUT, `RT_${name}.dnd4e`);
  if (!existsSync(ours)) { results.push({ name, missing: true }); continue; }
  const a = parse(readFileSync(file, 'utf8'));
  const b = parse(readFileSync(ours, 'utf8'));
  const r = { name, wellFormed: b.errors.length === 0, parseErrors: b.errors.slice(0, 3) };
  // Ids the builder does not define.
  if (merged) {
    const ids = [...new Set([...readFileSync(ours, "utf8").matchAll(/internal-id="([^"]+)"/g)].map(m => m[1].replace(/&apos;/g, "'").replace(/&amp;/g, "&")))];
    r.unknownIds = ids.filter(id => !merged.has(id));
  }
  // The <Level> layout.
  const la = levels(a.doc); const lb = levels(b.doc);
  r.levels = { cb: la.size, ours: lb.size, same: 0, differ: [] };
  for (const [n, ln] of la) {
    const mine = lb.get(n) ?? [];
    if (ln.join('\n') === mine.join('\n')) r.levels.same++;
    else {
      const cbOnly = ln.filter(x => !mine.includes(x)); const oursOnly = mine.filter(x => !ln.includes(x));
      r.levels.differ.push({ level: n, cbLines: ln.length, ourLines: mine.length, cbOnly: cbOnly.slice(0, 12), oursOnly: oursOnly.slice(0, 12) });
    }
  }
  // The tally.
  const ta = tally(a.doc); const tb = tally(b.doc);
  r.tally = { cb: ta.size, ours: tb.size, cbOnly: [...ta].filter(x => !tb.has(x)), oursOnly: [...tb].filter(x => !ta.has(x)) };
  // Numbers.
  const sa = stats(a.doc); const sbx = stats(b.doc);
  r.stats = STATS.filter(k => sa[k] != null && sa[k] !== sbx[k]).map(k => `${k}: CB ${sa[k]} / ours ${sbx[k] ?? '—'}`);
  // Power blocks.
  const pa = powerBlocks(a.doc); const pb = powerBlocks(b.doc);
  const pw = { powersBoth: 0, listsSame: 0, listsDiffer: [], numbersBoth: 0, numbersSame: 0, numbersDiffer: [], wordingSame: 0, wordingDiffer: [],
    // 0.8.353 (E-EXPORT3): per block both files carry (matched by the block's name).
    blocksBoth: 0, condCb: 0, condSame: 0, condDiffer: [], critCb: 0, critSame: 0, critDiffer: [], rangeCb: 0, rangeSame: 0, elsSame: 0, elsDiffer: [],
    unknownCb: 0, unknownSame: 0 };
  const norm = (s) => s.replace(/\s+/g, '').replace(/[’']/g, "'");
  for (const [pname, blocks] of pa) {
    const mine = pb.get(pname);
    if (!mine) continue;
    pw.powersBoth++;
    const wa = blocks.map(x => x.weapon).join('|'); const wb = mine.map(x => x.weapon).join('|');
    if (wa === wb) pw.listsSame++; else pw.listsDiffer.push(`${pname}: CB ${wa || '—'} / ours ${wb || '—'}`);
    for (const blk of blocks) {
      const m = mine.find(x => x.weapon === blk.weapon);
      const unknown = (b) => /unknown/i.test(`${b.attackStat} ${b.defense}`);
      if (unknown(blk)) { pw.unknownCb++; if (m && unknown(m)) pw.unknownSame++; }
      if (m) {
        pw.blocksBoth++;
        if (blk.els === m.els) pw.elsSame++; else pw.elsDiffer.push(`${pname} / ${blk.weapon}: CB [${blk.els}] / ours [${m.els}]`);
        if (blk.has('Conditions')) { pw.condCb++; if (blk.conditions.join('|') === m.conditions.join('|')) pw.condSame++; else pw.condDiffer.push(`${pname} / ${blk.weapon}: CB [${blk.conditions.join('; ')}] / ours [${m.conditions.join('; ')}]`); }
        if (blk.has('CritDamage')) { pw.critCb++; if (norm(blk.critDamage) === norm(m.critDamage)) pw.critSame++; else pw.critDiffer.push(`${pname} / ${blk.weapon}: CB ${blk.critDamage} / ours ${m.critDamage || '—'}`); }
        if (blk.has('CritRange')) { pw.rangeCb++; if (blk.critRange === m.critRange) pw.rangeSame++; }
      }
      if (!m || !blk.attack || !m.attack) continue;
      pw.numbersBoth++;
      if (blk.attack === m.attack && norm(blk.damage) === norm(m.damage)) pw.numbersSame++;
      else pw.numbersDiffer.push(`${pname} / ${blk.weapon}: CB +${blk.attack} ${blk.damage || '—'} / ours +${m.attack} ${m.damage || '—'}`);
      if (blk.hit.join('|') === m.hit.join('|')) pw.wordingSame++;
      else pw.wordingDiffer.push(`${pname} / ${blk.weapon}: CB [${blk.hit.join('; ')}] / ours [${m.hit.join('; ')}]`);
    }
  }
  pw.cbBlocks = [...pa.entries()].filter(([n]) => pb.has(n)).reduce((k, [, b]) => k + b.length, 0);
  r.powers = pw;
  results.push(r);
}

writeFileSync(join(OUT, 'golden-diff.json'), JSON.stringify(results, null, 1));
console.log('| save | well-formed | ids the builder lacks | levels same | tally CB-only / ours-only | stat diffs | power lists same | block numbers same | hit wording same | blocks named alike | elements same | Conditions same | CritDamage same | CritRange same | Unknown blocks |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of results) {
  if (r.missing) { console.log(`| ${r.name} | (no RT file) |||||||`); continue; }
  const p = r.powers; const cbBlocks = p.cbBlocks ?? 0;
  console.log(`| ${r.name} | ${r.wellFormed ? 'yes' : 'NO'} | ${r.unknownIds ? r.unknownIds.length : 'n/a'} | ${r.levels.same}/${r.levels.cb} | ${r.tally.cbOnly.length} / ${r.tally.oursOnly.length} | ${r.stats.length} | ${p.listsSame}/${p.powersBoth} | ${p.numbersSame}/${p.numbersBoth} | ${p.wordingSame}/${p.numbersBoth} | ${p.blocksBoth}/${cbBlocks} | ${p.elsSame}/${p.blocksBoth} | ${p.condSame}/${p.condCb} | ${p.critSame}/${p.critCb} | ${p.rangeSame}/${p.rangeCb} | ${p.unknownSame}/${p.unknownCb} |`);
}

/** The counts a pin holds for one save. */
const summary = (r) => r.missing ? { missing: true } : {
  wellFormed: r.wellFormed, unknownIds: r.unknownIds ? r.unknownIds.length : null, levelsSame: r.levels.same, levels: r.levels.cb,
  tallyCbOnly: r.tally.cbOnly.length, tallyOursOnly: r.tally.oursOnly.length, statDiffs: r.stats.length,
  listsSame: r.powers.listsSame, powersBoth: r.powers.powersBoth, numbersSame: r.powers.numbersSame, numbersBoth: r.powers.numbersBoth,
  wordingSame: r.powers.wordingSame,
  // 0.8.353 (E-EXPORT3)
  blocksBoth: r.powers.blocksBoth, elsSame: r.powers.elsSame, condSame: r.powers.condSame, condCb: r.powers.condCb,
  critSame: r.powers.critSame, critCb: r.powers.critCb, rangeSame: r.powers.rangeSame, unknownSame: r.powers.unknownSame,
};
if (PIN) {
  writeFileSync(PIN, JSON.stringify(Object.fromEntries(results.map(r => [r.name, summary(r)])), null, 1) + '\n');
  console.log(`pinned ${results.length} saves to ${PIN}`);
}
if (CHECK) {
  const pin = JSON.parse(readFileSync(CHECK, 'utf8'));
  const worse = [];
  for (const r of results) {
    const was = pin[r.name]; const now = summary(r);
    if (!was || now.missing) continue;
    if (was.wellFormed && !now.wellFormed) worse.push(`${r.name}: no longer well-formed`);
    if (now.unknownIds != null && was.unknownIds != null && now.unknownIds > was.unknownIds) worse.push(`${r.name}: ids the builder lacks ${was.unknownIds} → ${now.unknownIds}`);
    for (const k of ['levelsSame', 'listsSame', 'numbersSame', 'wordingSame', 'blocksBoth', 'elsSame', 'condSame', 'critSame', 'rangeSame', 'unknownSame']) {
      if (was[k] != null && now[k] < was[k]) worse.push(`${r.name}: ${k} ${was[k]} → ${now[k]}`);
    }
    if (now.statDiffs > was.statDiffs) worse.push(`${r.name}: stat differences ${was.statDiffs} → ${now.statDiffs}`);
  }
  console.log(worse.length ? `WORSE than the pin:\n  ${worse.join('\n  ')}` : 'no save is worse than its pin');
  if (worse.length) process.exitCode = 1;
}
