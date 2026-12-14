/**
 * 0.8.365 (lane R — EWw0opTa): the scoreboard of what a power's line leaves on a creature at the campaign
 * table. Runs the table's one reader (packages/client/src/utils/riderEffect.ts `readLineEffects`) over every power's
 * Hit / Miss / Effect / Aftereffect / Sustain lines in the compendium and prints, per line kind, how many sentences that
 * leave something on a creature are
 *   counted — laid with something the table counts (a number, a condition, ongoing damage, a next-attack rider);
 *   note    — laid on the token as a named note with its words, clock and source;
 *   unseen  — not laid at all (no creature the table can find, or a clock it cannot keep).
 * The "before" columns are what the table laid before 0.8.365: the Hit-line pipeline alone (shared parseHitEffects —
 * conditions, ongoing damage, a defense penalty, the next ally's heal) on Hit / Miss / Effect lines, nothing else.
 * Then the 20 most common unseen sentence shapes.
 *
 * 0.8.365 (lane R2): the second column — the same counted sentences read by the DELVE engine's grammar (shared
 * `parseEffectText`, after the PC compiler's `substituteAbilityCounts`, as compilePcPower feeds it). For each sentence the
 * table counts, every fact the table lays (on whom: the target / the user / the allies / both; what: a number by key and
 * sign, a resistance, a condition, ongoing damage, regeneration, a next-attack rider) must be one the engine lays too.
 * Printed: agree / disagree, the facts the engine misses most, and the commonest disagreeing sentence shapes. The engine
 * reading more than the table is not a disagreement here.
 *
 * Run: node --import tsx scripts/line-effects-scoreboard.mjs   (needs the local compendium: npm run db:start;
 *      DATABASE_URL as for npm run dev).  ENGINE_ONLY=1 skips the first table; SHOW=<fact> lists sentences missing it.
 */
import pg from 'pg';

const { readLineEffects, LINE_SENTENCE } = await import('../packages/client/src/utils/riderEffect.ts');
const { parseHitEffects } = await import('../packages/shared/src/rules/hitEffects.ts');
const { applyLevelScaling, parseEffectText } = await import('../packages/shared/src/combat/effectText.ts');
const { substituteAbilityCounts } = await import('../packages/shared/src/combat/compilePcPower.ts');

const DB = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
const client = new pg.Client({ connectionString: DB });
await client.connect();
const { rows } = await client.query(`SELECT name, fields FROM entries WHERE category = 'power' AND is_homebrew = false`);
await client.end();

const KIND = (k) => (/aftereffect/i.test(k) ? 'aftereffect' : /^\s*sustain/i.test(k) ? 'sustain' : /\bmiss\b/i.test(k) ? 'miss'
  : /\bhit\b/i.test(k) ? 'hit' : /^\s*effect\b/i.test(k) ? 'effect' : null);
const ABIL = { Strength: 16, Constitution: 14, Dexterity: 14, Intelligence: 14, Wisdom: 16, Charisma: 14 };
const ENGINE_ABIL = { str: 16, con: 14, dex: 14, int: 14, wis: 16, cha: 14 };
const shape = (s) => s.toLowerCase().replace(/\d+/g, 'N')
  .replace(/\b(strength|constitution|dexterity|intelligence|wisdom|charisma)\b/g, 'ABIL')
  .replace(/\b(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\b/g, 'TYPE')
  .replace(/\b(dazed|stunned|slowed|immobilized|weakened|blinded|deafened|restrained|dominated|prone|marked|grabbed|helpless|petrified|unconscious)\b/g, 'COND')
  .slice(0, 100);

// ── The engine's reading, as facts ──────────────────────────────────────────────────────────────────────────────────
const TABLE_CONDITION = {
  blinded: 'blinded', dazed: 'dazed', deafened: 'deafened', dominated: 'dominated', grabbed: 'grabbed', helpless: 'helpless',
  immobilized: 'immobilized', marked: 'marked', petrified: 'petrified', restrained: 'restrained', slowed: 'slowed',
  stunned: 'stunned', surprised: 'surprised', unconscious: 'unconscious', weakened: 'weakened', insubstantial: 'insubstantial',
  invisible: 'invisible', removedFromPlay: 'removedFromPlay', grantingAdvantage: 'grantingAdvantage',
  concealed: 'partialConcealment', totallyConcealed: 'totalConcealment', noOpportunityActions: 'noOpportunityAttacks',
};
const DEF = { ac: 'ac', fort: 'fortitude', ref: 'reflex', will: 'will' };
function whoClass(w) {
  if (w == null) return '*';
  if (w === 'self') return 'self';
  if (/OrSelf|AndSelf/.test(w)) return 'selfAndAllies';
  if (/Ally|^ally$|Allies/.test(w) && !/^targetAllies/.test(w)) return 'allies';
  return 'target';
}
const sign = (v) => (v < 0 ? '-' : '+');
function engineFacts(effects, out = []) {
  for (const e of effects ?? []) {
    const w = whoClass(e.who);
    const add = (k) => out.push({ who: w, key: k });
    switch (e.kind) {
      case 'defenseBonus':
        if (e.oneUse && e.value < 0) { out.push({ who: 'target', key: 'next.attack' }); break; }
        if (e.which === 'all' || e.which === 'attacked') add(`bonus.all${sign(e.value)}`);
        else for (const d of e.which ?? []) add(`bonus.${DEF[d]}${sign(e.value)}`);
        break;
      case 'attackBonus': add(`bonus.attack${sign(e.value)}`); break;
      case 'attackPenalty': add(`bonus.attack-`); break;
      case 'modifier': {
        const m = e.modifier ?? {};
        const v = (m.value ?? 0) || (e.ability ? 1 : 0);
        if (e.oneUse && m.applies === 'attack' && (m.against?.vsCreature === 'target' || m.against?.from === 'target')) { out.push({ who: 'target', key: 'next.attack' }); break; }
        if (m.applies === 'defense') { if (m.defenses?.length) for (const d of m.defenses) add(`bonus.${DEF[d]}${sign(v)}`); else add(`bonus.all${sign(v)}`); }
        else if (['attack', 'damage', 'save', 'speed'].includes(m.applies)) add(`bonus.${m.applies}${sign(v)}`);
        break;
      }
      case 'resist': add(e.value > 0 || e.ability ? 'resist' : 'vuln'); break;
      case 'vulnerable': add('vuln'); break;
      case 'condition': if (TABLE_CONDITION[e.condition]) add(`cond.${TABLE_CONDITION[e.condition]}`); break;
      case 'grantCA': add('cond.grantingAdvantage'); break;
      case 'mark': add('cond.marked'); break;
      case 'saveGroup':
        for (const c of e.conditions ?? []) if (TABLE_CONDITION[c]) add(`cond.${TABLE_CONDITION[c]}`);
        if (e.ongoing) add('ongoing');
        engineFacts(e.effects, out);
        break;
      case 'ongoing': add('ongoing'); break;
      case 'regeneration': add('regen'); break;
      case 'grantTrigger': {
        const t = e.trigger ?? {};
        if (t.when === 'allyHits' || t.when === 'hit') {
          for (const x of t.then?.effects ?? []) {
            if (x.kind === 'damage') out.push({ who: 'target', key: 'next.damage' });
            else if (x.kind === 'heal' && x.asTempHp) out.push({ who: 'target', key: 'next.thp' });
            else if (x.kind === 'heal' && (x.tempHp || x.temporary)) out.push({ who: 'target', key: 'next.thp' });
          }
        }
        break;
      }
      case 'when': case 'choose': break;
      default: break;
    }
  }
  return out;
}
function tableFacts(g) {
  const out = [];
  const add = (k) => out.push({ who: g.who, key: k });
  for (const [k, v] of Object.entries(g.bonuses ?? {})) add(`bonus.${k}${sign(v)}`);
  for (const v of Object.values(g.resist ?? {})) add(v > 0 ? 'resist' : 'vuln');
  for (const c of g.conditions ?? []) add(`cond.${c}`);
  if (g.ongoing) add('ongoing');
  if (g.regeneration) add('regen');
  if (g.nextAttack) {
    if (g.nextAttack.extraDamage || g.nextAttack.extraDice) out.push({ who: 'target', key: 'next.damage' });
    if (g.nextAttack.attack) out.push({ who: 'target', key: 'next.attack' });
    if (g.nextAttack.tempHp) out.push({ who: 'target', key: 'next.thp' });
  }
  return out;
}
const whoFits = (t, e) => e === '*' || t === e || ((t === 'allies' || t === 'self') && e === 'selfAndAllies');
/** A table fact the engine lays too: on the same creatures, or (for "you and your allies") on the user and the allies apart. */
const covered = (t, ef) => ef.some(x => x.key === t.key && whoFits(t.who, x.who))
  || (t.who === 'selfAndAllies' && ef.some(x => x.key === t.key && x.who === 'self') && ef.some(x => x.key === t.key && x.who === 'allies'));
const ENGINE_WHO = { hit: 'hit', miss: 'miss', effect: 'effect', aftereffect: 'hit', sustain: 'effect' };

const kinds = ['hit', 'miss', 'effect', 'aftereffect', 'sustain'];
const now = Object.fromEntries(kinds.map(k => [k, { counted: 0, note: 0, unseen: 0, off: 0, agree: 0, disagree: 0 }]));
const before = Object.fromEntries(kinds.map(k => [k, { counted: 0, unseen: 0 }]));
const unseenShapes = new Map();
const missing = new Map();
const disagreeShapes = new Map();
const show = process.env.SHOW;

for (const r of rows) {
  const f = typeof r.fields === 'string' ? JSON.parse(r.fields) : (r.fields ?? {});
  for (const [k, v] of Object.entries(f)) {
    const kind = KIND(k);
    if (!kind || typeof v !== 'string' || !v.trim()) continue;
    const text = applyLevelScaling(v, 11);
    const reading = readLineEffects(text, { line: kind, abilities: ABIL });
    now[kind].off += reading.offCreature.length;
    now[kind].unseen += reading.unseen.length;
    for (const s of reading.unseen) unseenShapes.set(shape(s), (unseenShapes.get(shape(s)) ?? 0) + 1);
    // One tally per sentence: counted when any of its effects counts.
    const bySentence = new Map();
    for (const e of reading.effects) bySentence.set(e.text, (bySentence.get(e.text) ?? false) || e.counted);
    for (const counted of bySentence.values()) now[kind][counted ? 'counted' : 'note'] += 1;
    // The engine's reading of each counted sentence.
    const facts = new Map();
    for (const e of reading.effects) {
      if (!e.counted || e.byHitPipeline) continue;
      const s = LINE_SENTENCE.get(e);
      if (!s) continue;
      const list = facts.get(s) ?? [];
      list.push(...tableFacts(e));
      facts.set(s, list);
    }
    for (const [s, tf] of facts) {
      if (!tf.length) continue;
      let parsed = null;
      // As compilePcPower feeds a Hit line: the leading damage clause cut (its `stripDamageClause`).
      let es = s;
      const head = kind === 'hit' ? /^[^.;]*?\bdamage\b[,;.]?\s*(?:and\s+)?/i.exec(es) : null;
      if (head && /\d+\s*\[\s*[WB]\s*\]|\d+d\d+|\bmodifier\b|^\s*\d+\s+/i.test(head[0])) es = es.slice(head[0].length).trim();
      try { parsed = parseEffectText(substituteAbilityCounts(es, ENGINE_ABIL, 11), { who: ENGINE_WHO[kind], abilities: ENGINE_ABIL, sourceLabel: r.name }); } catch { parsed = null; }
      const ef = engineFacts(parsed?.effects ?? []);
      const miss = tf.filter(t => !covered(t, ef));
      if (!miss.length) { now[kind].agree += 1; continue; }
      now[kind].disagree += 1;
      for (const m of new Set(miss.map(t => `${t.who}:${t.key}`))) {
        missing.set(m, (missing.get(m) ?? 0) + 1);
        if (show && m === show) console.log(`  [${r.name} ${kind}] ${s}\n      engine: ${JSON.stringify(parsed?.effects ?? []).slice(0, 300)}${parsed?.notAutomated?.length ? `\n      notAutomated: ${parsed.notAutomated.join(' | ').slice(0, 200)}` : ''}`);
      }
      disagreeShapes.set(shape(s), (disagreeShapes.get(shape(s)) ?? 0) + 1);
    }
    // Before: the same sentences, read by the Hit-line pipeline alone.
    const total = bySentence.size + reading.unseen.length;
    let old = 0;
    if (kind === 'hit' || kind === 'miss' || kind === 'effect') {
      for (const s of [...new Set(reading.effects.map(e => e.text)), ...reading.unseen]) {
        if (parseHitEffects(s).some(x => x.kind !== 'forcedMovement' && !(x.kind === 'condition' && x.conditionId === 'prone'))) old += 1;
      }
    }
    before[kind].counted += old;
    before[kind].unseen += total - old;
  }
}

const pad = (s, n) => String(s).padStart(n);
const sum = { bc: 0, bu: 0, c: 0, n: 0, u: 0, o: 0, a: 0, d: 0 };
if (!process.env.ENGINE_ONLY) {
  console.log('Sentences that leave something on a creature, per line kind (compendium powers, level 11 text):\n');
  console.log('kind          before: counted  unseen   |  now: counted   note  unseen   (zone/aura, not a creature)');
}
for (const k of kinds) {
  const b = before[k]; const a = now[k];
  sum.bc += b.counted; sum.bu += b.unseen; sum.c += a.counted; sum.n += a.note; sum.u += a.unseen; sum.o += a.off; sum.a += a.agree; sum.d += a.disagree;
  if (!process.env.ENGINE_ONLY) console.log(`${k.padEnd(12)}  ${pad(b.counted, 14)} ${pad(b.unseen, 7)}   |  ${pad(a.counted, 12)} ${pad(a.note, 6)} ${pad(a.unseen, 7)}   (${a.off})`);
}
if (!process.env.ENGINE_ONLY) {
  console.log(`${'all'.padEnd(12)}  ${pad(sum.bc, 14)} ${pad(sum.bu, 7)}   |  ${pad(sum.c, 12)} ${pad(sum.n, 6)} ${pad(sum.u, 7)}   (${sum.o})`);
  console.log('\nThe 20 most common unseen sentence shapes:');
  for (const [s, n] of [...unseenShapes].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`${pad(n, 5)}  ${s}`);
}
console.log('\nThe engine column — counted sentences (the table\'s own facts, Hit-line pipeline ones aside), does the delve grammar lay the same?');
console.log('kind          engine agrees  disagrees');
for (const k of kinds) console.log(`${k.padEnd(12)}  ${pad(now[k].agree, 13)} ${pad(now[k].disagree, 10)}`);
console.log(`${'all'.padEnd(12)}  ${pad(sum.a, 13)} ${pad(sum.d, 10)}`);
console.log('\nFacts the engine misses most (who:fact — sentences):');
for (const [m, n] of [...missing].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`${pad(n, 5)}  ${m}`);
console.log('\nThe 15 most common disagreeing sentence shapes:');
for (const [s, n] of [...disagreeShapes].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`${pad(n, 5)}  ${s}`);
