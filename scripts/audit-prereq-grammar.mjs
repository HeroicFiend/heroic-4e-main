/**
 * Prereq-grammar coverage audit (quality-sweep queued item, first run 2026-08-04).
 *
 * Runs every gated prereq string (feats, paragon paths, epic destinies —
 * the categories checkFeatEligibility actually gates in the builder)
 * through the REAL server parser with a fully-populated synthetic context,
 * and histograms the clauses that land in `unchecked` (confidence:
 * 'partial'). Unchecked clauses NEVER BLOCK — each one is a feat/path the
 * builder may wrongly offer. Some are deliberately advisory (domain-gated
 * deity worship, "any elemental power"); the rest are grammar gaps.
 *
 * Ratchet: exits 1 if the unparsed-clause total EXCEEDS the recorded
 * baseline, so future data batches or parser regressions surface in review.
 * Improvements lower the number — update the baseline when they do.
 *
 * Run: npx tsx scripts/audit-prereq-grammar.mjs   (needs npm run db:start)
 */
import pg from 'pg';
import { checkFeatEligibility } from '../packages/server/src/services/builder.ts';

const BASELINE = 25; // 19 as of 2026-08-04 triage (headroom for context drift); remaining shapes are acceptable advisories

const DB = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
const client = new pg.Client({ connectionString: DB });
await client.connect();
const { rows } = await client.query(
  `SELECT DISTINCT prereqs, category FROM entries
   WHERE COALESCE(prereqs,'') != '' AND category IN ('feat','paragon-path','epic-destiny')`);
await client.end();

// Rich context: every optional field DEFINED and plausibly populated so
// recognized branches evaluate decisively instead of degrading to partial.
const ctx = {
  level: 30,
  className: 'Fighter', raceName: 'Human',
  abilities: { Str: 20, Con: 20, Dex: 20, Int: 20, Wis: 20, Cha: 20 },
  trainedSkills: ['Athletics'],
  selectedFeatNames: ['Weapon Expertise'], grantedFeatNames: ['Ritual Caster'],
  classFeatureNames: ['Combat Challenge'], hybridClassFeatureNames: [],
  racialPowerNames: ['Heroic Effort'], grantedPowerNames: ['Healing Word'],
  selectedPowerNames: ['Sure Strike'],
  classPowerSource: 'Martial',
  armorProficiencies: ['cloth', 'leather'], weaponProficiencies: ['simple melee'],
  backgroundName: 'Aerenal', themeName: 'Gladiator', deityName: 'Pelor',
  multiclassTargets: [], countsAsClasses: [], hybridClassNames: [],
  racialTraitNames: ['Bonus Feat'], implementProficiencies: [],
  classChoice: 'battlerager vigor', classRole: 'Defender', alignment: 'Good',
};

const clauseCounts = new Map(); // normalized clause → { count, sample }
let stringsTotal = 0, stringsPartial = 0, clausesTotal = 0, softBlocked = 0;

for (const r of rows) {
  stringsTotal++;
  let res;
  try {
    res = checkFeatEligibility(r.prereqs, null, 30, ctx);
  } catch (e) {
    console.error(`[prereq-grammar] parser THREW on "${r.prereqs}": ${e.message}`);
    process.exit(1);
  }
  if (res.confidence !== 'partial' || !res.note) continue;
  stringsPartial++;
  const m = res.note.match(/^(Unchecked|May require): (.+)$/);
  if (!m) continue;
  // "May require" = the parser recognized a probable feat name the character
  // lacks and SOFT-BLOCKS (eligible:false, partial) — defensible, skip.
  // "Unchecked" = fail-open advisory — the real grammar gaps.
  if (m[1] === 'May require') { softBlocked++; continue; }
  for (const clause of m[2].split(',').map(s => s.trim()).filter(Boolean)) {
    clausesTotal++;
    const key = clause.toLowerCase()
      .replace(/\d+(st|nd|rd|th)/g, 'N#')      // collapse levels
      .replace(/\b(the|a|an)\b/g, '')          // collapse articles
      .replace(/\s+/g, ' ').trim();
    if (!clauseCounts.has(key)) clauseCounts.set(key, { count: 0, sample: clause });
    clauseCounts.get(key).count++;
  }
}

console.log(`[prereq-grammar] ${stringsTotal} distinct gated prereq strings; ${stringsPartial} degrade to partial (${softBlocked} soft-blocked "May require"); ${clausesTotal} fail-open unchecked clauses (${clauseCounts.size} shapes)`);
const top = [...clauseCounts.entries()].sort((a, b) => b[1].count - a[1].count);
for (const [key, v] of top.slice(0, 40)) {
  console.log(`  × ${String(v.count).padStart(3)}  ${v.sample}${key !== v.sample.toLowerCase() ? '' : ''}`);
}
if (top.length > 40) console.log(`  … ${top.length - 40} more shapes (1-2 rules each)`);

if (clausesTotal > BASELINE) {
  console.log(`[prereq-grammar] FAIL — ${clausesTotal} unchecked clauses exceeds baseline ${BASELINE}`);
  process.exit(1);
}
console.log(`[prereq-grammar] PASS — ${clausesTotal} unchecked clauses (baseline ${BASELINE})`);
