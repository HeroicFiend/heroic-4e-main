/**
 * Balance sweep — turns the doctrine knobs (budget.ts DOCTRINE) and prints
 * the clear-rate matrix each variant produces, so the envelopes in
 * TARGET_CLEAR_RATES are met by numbers rather than by feel
 * (ENCOUNTER-ENGINE-PLAN §3.18 "sim-tuned before release").
 *
 * Synthetic delves, hero archetype bots, quick MM3 kits. Party sizes 1
 * (per archetype) and 4; levels 1/3/5/7/10 (SWEEP_LEVELS to narrow).
 *
 *   npx tsx scripts/balance-sweep.mjs                    # the variants below, 4 seeds per cell
 *   SWEEP_SEEDS=10 SWEEP_LEVELS=1,5 npx tsx scripts/balance-sweep.mjs
 *   SWEEP_VARIANT=name … to run one variant
 */
import './lib/ensure-tsx.mjs';

const sim = await import('../packages/shared/src/proving/sim.ts');
const heroesMod = await import('../packages/shared/src/proving/heroFixtures.ts');
const { TARGET_CLEAR_RATES, DOCTRINE } = await import('../packages/shared/src/proving/budget.ts');
const { seedFrom } = await import('../packages/shared/src/proving/rng.ts');

const SEEDS = Math.max(1, parseInt(process.env.SWEEP_SEEDS ?? '4', 10));
const LEVELS = (process.env.SWEEP_LEVELS ?? '1,3,5,7,10').split(',').map(Number);
const ONLY = process.env.SWEEP_VARIANT ?? null;
const TIERS = (process.env.SWEEP_TIERS ?? 'adventurer,veteran,legend').split(',');
const ARCHETYPES = ['striker', 'defender', 'leader', 'controller'];

/** Candidate knob sets. Multipliers are room budgets ÷ one standard per player. */
const VARIANTS = {
  current: {},
  'fit-1.5': { standardFit: 1.5 },
  'fit-1.0': { standardFit: 1.0 },
  'solo-softer': { standardFit: 1.25, smallMultipliers: { adventurer: [0.5, 0.5, 0.75], veteran: [0.5, 0.75, 1.0], legend: [0.75, 1.0, 1.25] } },
  'solo-softer-fit1.5': { standardFit: 1.5, smallMultipliers: { adventurer: [0.5, 0.5, 0.75], veteran: [0.5, 0.75, 1.0], legend: [0.75, 1.0, 1.25] } },
  'solo-mid': { standardFit: 1.5, smallMultipliers: { adventurer: [0.5, 0.75, 0.75], veteran: [0.75, 0.75, 1.0], legend: [0.75, 1.0, 1.25] } },
  'legend-a': { smallMultipliers: { adventurer: [0.5, 0.75, 0.75], veteran: [0.5, 0.75, 1.0], legend: [0.75, 0.75, 1.0] } },
  'legend-b': { smallMultipliers: { adventurer: [0.5, 0.75, 0.75], veteran: [0.5, 0.75, 1.0], legend: [0.75, 1.0, 1.0] } },
};

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%`.padStart(4) : '   —');

function runCell(tier, partySize, level, arche, knobs) {
  let runs = 0, clears = 0, rounds = 0;
  const list = arche ? [arche] : heroesMod.defaultParty(partySize);
  for (let s = 0; s < SEEDS; s++) {
    const delve = sim.buildSyntheticDelve({
      seed: seedFrom('sweep', tier, partySize, level, arche ?? 'party', s), level, partySize, tier, knobs,
      party: (spawn) => heroesMod.heroParty(level, list, spawn, { idPrefix: 'hero' }),
    });
    const r = sim.runDelve(delve, { seed: seedFrom('sweep-run', tier, partySize, level, arche ?? 'party', s) });
    runs++; rounds += r.rounds;
    if (r.outcome === 'victory') clears++;
    if (r.rejected > 0) console.error(`  ❌ rejected commands in ${tier} p${partySize} L${level} ${arche ?? ''} s${s}`);
  }
  return { runs, clears, rounds };
}

for (const [name, knobs] of Object.entries(VARIANTS)) {
  if (ONLY && ONLY !== name) continue;
  const t0 = Date.now();
  console.log(`\n=== variant ${name} ${JSON.stringify({ ...DOCTRINE, ...knobs }).replace(/"/g, '')}`);
  for (const tier of TIERS) {
    const env = TARGET_CLEAR_RATES[tier];
    let soloRuns = 0, soloClears = 0, partyRuns = 0, partyClears = 0;
    const lines = [];
    for (const arche of ARCHETYPES) {
      const cells = LEVELS.map(level => { const c = runCell(tier, 1, level, arche, knobs); soloRuns += c.runs; soloClears += c.clears; return `L${level} ${pct(c.clears, c.runs)}`; });
      lines.push(`    p1 ${arche.padEnd(10)} ${cells.join('  ')}`);
    }
    const p4 = LEVELS.map(level => { const c = runCell(tier, 4, level, null, knobs); partyRuns += c.runs; partyClears += c.clears; return `L${level} ${pct(c.clears, c.runs)}`; });
    lines.push(`    p4 party      ${p4.join('  ')}`);
    const solo = soloClears / soloRuns, party = partyClears / partyRuns;
    const mark = (v) => (v >= env.min - 0.05 && v <= env.max + 0.05 ? '✅' : v < env.min ? '🔻' : '🔺');
    console.log(`  ${tier.padEnd(10)} solo ${pct(soloClears, soloRuns)} ${mark(solo)}  party4 ${pct(partyClears, partyRuns)} ${mark(party)}  (target ${Math.round(env.min * 100)}–${Math.round(env.max * 100)}%)`);
    for (const l of lines) console.log(l);
  }
  console.log(`  ${Math.round((Date.now() - t0) / 1000)}s`);
}
