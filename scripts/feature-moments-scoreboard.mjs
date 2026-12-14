/**
 * 0.8.365 (lane K): the scoreboard of the campaign table's Features group (packages/client/src/utils/tableFeatures.ts).
 * Every class feature in the compendium is compiled the way the table compiles a held feature (shared compileFeature,
 * then tableFeaturesFrom with the powers it names taken as already on the power bar) and counted as:
 *   group      — shown in the Features group;
 *   lays       — laid when used: a mark, a condition, a designation, dice, or a line the shared reader
 *                (utils/riderEffect readLineEffects) counts, on the creatures it names;
 *   acts       — acts at its moment (second wind, an action point, the turn's start or end, bloodied, a hit / miss /
 *                crit, an ally's act, a rest) with something the table counts (numbers, a condition, a saving throw);
 *   note       — lays a named note with its words and clock on the creature it names (at its moment, or when used);
 *   textOnly   — offered at its moment with its words only (before 0.8.365: the turn prompt or the log at that moment);
 *   logOnly    — a button that only writes a log line;
 *   onBar      — a power already on the bar (not repeated in the group);
 *   passive    — not in the group: always-on (the sheet counts it), a build-time choice, or no action at all.
 * Prints the numbers for the Player's Handbooks 1-3 and for every class feature, and writes each "log only" and
 * "text only" feature with its printed text to <out>/log-only-*.txt and <out>/text-only-*.txt.
 *
 * Run: node --import tsx scripts/feature-moments-scoreboard.mjs [outDir]   (local compendium: npm run db:start)
 */
import pg from 'pg';
import { mkdirSync, writeFileSync } from 'node:fs';

const { compileFeature } = await import('../packages/shared/src/combat/compileFeature.ts');
const tf = await import('../packages/client/src/utils/tableFeatures.ts');
const { tableFeaturesFrom, powersNamedBy } = tf;
const classify = tf.featureCoverageOf ?? null;
const { readRiderEffect } = await import('../packages/client/src/utils/riderEffect.ts');

const OUT = process.argv[2] ?? null;
const DB = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
const client = new pg.Client({ connectionString: DB });
await client.connect();
const { rows } = await client.query(`SELECT internal_id, name, description, source_book, class_name, rules_text FROM entries
  WHERE category = 'class-feature' AND is_homebrew = false ORDER BY name`);
await client.end();

const ABIL = { str: 16, con: 16, dex: 14, int: 14, wis: 16, cha: 14 };
const ABIL_LONG = { Strength: 16, Constitution: 16, Dexterity: 14, Intelligence: 14, Wisdom: 16, Charisma: 14 };
const PHB = (b) => String(b ?? '').split(',').some(s => /^Player's Handbook(?: 2| 3)?$/.test(s.trim()));

/** The old (0.8.363) reading, for a feature that has no `coverage` of its own. */
function oldClass(f) {
  if (f.effects?.length || f.dice) return 'lays';
  const ms = f.moments ?? [];
  if (ms.some(m => m.save || ((m.moment === 'secondWind' || m.moment === 'actionPoint') && (() => { const e = readRiderEffect(m.body, ABIL_LONG); return !!(e && (e.bonuses || e.resist)); })()))) return 'acts';
  if (ms.length) return 'textOnly';
  return 'logOnly';
}

function tally(list) {
  const t = { total: 0, group: 0, lays: 0, acts: 0, note: 0, textOnly: 0, logOnly: 0, onBar: 0, passive: 0 };
  const lists = { logOnly: [], textOnly: [], read: [] };
  for (const r of list) {
    t.total++;
    const text = r.description ?? '';
    const source = { id: r.internal_id, name: r.name, kind: 'classFeature', text };
    let c;
    try {
      c = compileFeature({ id: r.internal_id, name: r.name, kind: 'classFeature', text, hasBuilderRules: !!r.rules_text },
        { level: 11, abilities: ABIL, className: (r.class_name ?? '').toLowerCase() || null, featureNames: [r.name.toLowerCase()], featNames: [] });
    } catch { c = { powers: [], triggers: [] }; }
    const named = powersNamedBy(text);
    const got = tableFeaturesFrom([{ source, c }], named);
    if (!got.length) {
      const alone = tableFeaturesFrom([{ source, c }], []);
      if (alone.length && named.length) t.onBar++; else t.passive++;
      continue;
    }
    t.group++;
    for (const f of got.slice(0, 1)) {
      const k = classify ? classify(f, ABIL_LONG) : oldClass(f);
      t[k]++;
      if (k === 'logOnly' || k === 'textOnly') lists[k].push(`## ${r.name} (${r.source_book ?? '?'})\n${text.replace(/\r\n?/g, '\n').trim()}\n`);
      else if (tf.readFeatureLine) {
        // What the reader lays, for review: each moment's and the use's effects.
        const bits = [...(f.moments ?? []).map(m => [m.moment, m.save ? 'save' : m.body]), ...(f.use ? [['use', f.use]] : [])].map(([w, b]) => {
          if (b === 'save') return `  ${w}: saving throw`;
          const rd = tf.readFeatureLine(b, ABIL_LONG); const sa = tf.featureSelfActsOf ? tf.featureSelfActsOf(b, ABIL_LONG, 11) : {};
          return `  ${w}: ${b}${Object.keys(sa).length ? `\n    => self ${JSON.stringify(sa)}` : ''}\n` + rd.effects.map(e => `    -> ${e.who} ${e.duration}${e.counted ? ' COUNTED' : ''} ${JSON.stringify({ c: e.conditions, b: e.bonuses, r: e.resist, o: e.ongoing, n: e.nextAttack, g: e.regeneration })}`).join('\n');
        });
        lists.read.push(`## ${r.name} [${k}]${f.effects?.length ? ' effects ' + JSON.stringify(f.effects) : ''}\n${bits.join('\n')}\n`);
      }
    }
  }
  return { t, lists };
}

const phb = tally(rows.filter(r => PHB(r.source_book)));
const all = tally(rows);
const line = (label, t) => `${label.padEnd(10)} total ${t.total}  group ${t.group}: lays ${t.lays}, acts ${t.acts}, note ${t.note}, text only ${t.textOnly}, log only ${t.logOnly}  | on the bar ${t.onBar}, not in the group ${t.passive}`;
console.log(line('PHB 1-3', phb.t));
console.log(line('all', all.t));
if (OUT) {
  mkdirSync(OUT, { recursive: true });
  for (const [tag, r] of [['phb', phb], ['all', all]]) {
    writeFileSync(`${OUT}/log-only-${tag}.txt`, r.lists.logOnly.join('\n'));
    writeFileSync(`${OUT}/text-only-${tag}.txt`, r.lists.textOnly.join('\n'));
    writeFileSync(`${OUT}/read-${tag}.txt`, r.lists.read.join('\n'));
  }
  console.log(`lists written to ${OUT}`);
}
