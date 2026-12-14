/**
 * 0.8.351 (lane O-GEN) — the generator's own audit: the numbers the G-GEN report quoted by hand, measured the same
 * way every time, so a release note can print "before → after" from one command.
 *
 *  1. DOORS (delve layouts, `delvePlan(seed, v)` for seeds 1..N, N = AUDIT_SEEDS, default 400):
 *       per setting — doors, single, double, off-axis (`plan.doorsOffAxis` and an independent leaf check), and for a
 *       small building the single doors with a PARALLEL RUN beside them: the leaf has a passage square beside it along
 *       the wall whose own next square out is passage too (two halls that meet just outside the room share the mouth,
 *       and one leaf of door stands at the end of what is really a two-wide run). G-GEN's v12 figure: 148 of 3,410.
 *  2. FORGE XP (the Map Editor's Dungeon Forge, `fillEveryRoom`): seeds × built/cavern × size large, the composer's
 *       planned XP (one standard / minion / elite / solo at the slot's level per body — the composer's own accounting)
 *       against the budget it was given (the DMG table for the party, plus 0.6 of it per extra fight room on a large
 *       map). Reported: maps over budget, total XP over budget, and the share of it the fill added.
 *
 * Run: npx tsx scripts/audit-delve-gen.mjs     (AUDIT_SEEDS=N, AUDIT_GEN_VERSIONS=12,13, AUDIT_FORGE_SEEDS=N)
 * Read-only; prints a table and a JSON line (`AUDIT {...}`) for reports.
 */
import './lib/ensure-tsx.mjs';

const { delvePlan } = await import('../packages/shared/src/proving/delveLayout.ts');
const { DELVE_GEN_VERSION } = await import('../packages/client/src/proving/delve.ts');
const { generateDungeon } = await import('../packages/client/src/engine/dungeonGen.ts');
const { composeDungeon } = await import('../packages/client/src/engine/dungeonComposer.ts');
const { calculateEncounterBudget } = await import('../packages/client/src/data/encounterBudgets.ts');
const { calculateXP } = await import('../packages/client/src/engine/monsterMath.ts');

const SEEDS = Math.max(1, parseInt(process.env.AUDIT_SEEDS ?? '400', 10));
const FORGE_SEEDS = Math.max(1, parseInt(process.env.AUDIT_FORGE_SEEDS ?? '200', 10));
const VERSIONS = (process.env.AUDIT_GEN_VERSIONS ?? [...new Set([12, DELVE_GEN_VERSION])].join(','))
  .split(',').map(v => parseInt(v, 10)).filter(v => v >= 12);

/** Each leaf of a plan door: its passage square and the direction from the room out into the passage. */
function leaves(d) {
  const side = d.side ?? 1;
  const out = d.orient === 'h' ? { ox: 0, oy: -side } : { ox: -side, oy: 0 };
  const cells = d.span === 2 ? [{ x: d.x, y: d.y }, d.orient === 'h' ? { x: d.x + 1, y: d.y } : { x: d.x, y: d.y + 1 }] : [{ x: d.x, y: d.y }];
  return cells.map(c => ({ ...c, ...out }));
}

/** The test's definition (tests/unit/delve-gen-v12.test.ts): a single door with a parallel run beside its leaf. */
export function parallelRun(plan, d) {
  if (d.span === 2) return false;
  const cor = new Set(plan.corridorCells);
  const l = leaves(d)[0];
  const along = d.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  return [-1, 1].some(sgn => cor.has(`${l.x + along.x * sgn},${l.y + along.y * sgn}`) && cor.has(`${l.x + along.x * sgn + l.ox},${l.y + along.y * sgn + l.oy}`));
}

/** G-GEN's count (148 of 3,410 on v12): a single door with another passage square of the SAME ROOM's mouth beside its
 *  leaf (the parallel run above, or a hallway running along the room's wall to the door). */
export function sharedMouth(plan, d) {
  if (d.span === 2) return false;
  const cor = new Set(plan.corridorCells);
  const roomOf = new Map();
  for (const r of plan.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  const l = leaves(d)[0];
  const along = d.orient === 'h' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  return [-1, 1].some(sgn => {
    const nx = l.x + along.x * sgn, ny = l.y + along.y * sgn;
    return cor.has(`${nx},${ny}`) && roomOf.get(`${nx - l.ox},${ny - l.oy}`) === d.roomId;
  });
}

function offAxis(plan) {
  const cor = new Set(plan.corridorCells);
  const roomOf = new Map();
  for (const r of plan.rooms) for (const c of r.cells) roomOf.set(c, r.id);
  let bad = 0;
  for (const d of plan.doors) {
    if (leaves(d).some(l => roomOf.get(`${l.x - l.ox},${l.y - l.oy}`) !== d.roomId || !cor.has(`${l.x},${l.y}`) || !cor.has(`${l.x + l.ox},${l.y + l.oy}`))) bad++;
  }
  return bad;
}

const out = { seeds: SEEDS, doors: {}, forge: {} };
console.log(`\n── Doors: delvePlan(seed, v), seeds 1..${SEEDS} ──`);
for (const v of VERSIONS) {
  const by = {};
  for (let seed = 1; seed <= SEEDS; seed++) {
    const p = delvePlan(seed, v);
    const s = (by[p.setting] ??= { plans: 0, doors: 0, single: 0, double: 0, offAxis: 0, offAxisPlan: 0, parallelSingle: 0, sharedMouth: 0 });
    s.plans++;
    s.doors += p.doors.length;
    s.single += p.doors.filter(d => !d.span).length;
    s.double += p.doors.filter(d => d.span === 2).length;
    s.offAxis += offAxis(p);
    s.offAxisPlan += p.doorsOffAxis ?? 0;
    s.parallelSingle += p.doors.filter(d => parallelRun(p, d)).length;
    s.sharedMouth += p.doors.filter(d => sharedMouth(p, d)).length;
  }
  out.doors[`v${v}`] = by;
  for (const [setting, s] of Object.entries(by).sort()) {
    console.log(`  v${v} ${setting.padEnd(8)} plans ${String(s.plans).padStart(3)}  doors ${String(s.doors).padStart(5)}  single ${String(s.single).padStart(5)}  double ${String(s.double).padStart(4)}  off-axis ${s.offAxis} (plan ${s.offAxisPlan})  single sharing its mouth ${s.sharedMouth}/${s.doors}; a second straight run beside the leaf (the v12 test's count) ${s.parallelSingle}`);
  }
}

console.log(`\n── Forge XP: seeds 1..${FORGE_SEEDS} × built/cavern × size large, party 5 level 5 standard ──`);
const roleXp = (slot) => calculateXP(slot.levelMin, slot.groupRole) * slot.count;
for (const fill of [false, true]) {
  const tally = { maps: 0, over: 0, overXp: 0, fillXp: 0, fillOverXp: 0, budgetXp: 0, plannedXp: 0 };
  for (let seed = 1; seed <= FORGE_SEEDS; seed++) {
    for (const style of ['built', 'cavern']) {
      const plan = generateDungeon({ seed, size: 'large', style });
      const opts = { themeId: style === 'cavern' ? 'cave' : 'crypt', furnish: 'empty', partyLevel: 5, partySize: 5, difficulty: 'standard', cellSize: 64, fillEveryRoom: fill };
      const base = composeDungeon(plan, { ...opts, fillEveryRoom: false });
      const c = fill ? composeDungeon(plan, opts) : base;
      const budget = calculateEncounterBudget(5, 5).standard;
      const fightRooms = plan.rooms.filter(r => r.kind !== 'entrance' && r.kind !== 'treasury' && r.kind !== 'lair' && r.depth >= 1).length;
      const allowed = budget + (plan.rooms.length >= 12 && fightRooms > 3 ? Math.round(budget * 0.6) * (Math.min(5, fightRooms) - 3) : 0);
      const baseXp = base.encounterSlots.reduce((s, x) => s + roleXp(x), 0);
      const planned = c.encounterSlots.reduce((s, x) => s + roleXp(x), 0);
      tally.maps++;
      // The composer's own ledger (0.8.351): the fill never spends more than the main rooms left.
      if (c.fillBudget) {
        tally.ledgerFillXp = (tally.ledgerFillXp ?? 0) + c.fillBudget.fillXp;
        if (c.fillBudget.fillXp > c.fillBudget.leftBeforeFill) tally.ledgerOver = (tally.ledgerOver ?? 0) + 1;
      }
      tally.budgetXp += allowed;
      tally.plannedXp += planned;
      tally.fillXp += planned - baseXp;
      if (planned > allowed) {
        tally.over++;
        tally.overXp += planned - allowed;
        // The part of the overshoot the fill is to blame for: what it added beyond whatever budget the base left.
        tally.fillOverXp += Math.min(planned - baseXp, planned - Math.max(allowed, baseXp));
      }
    }
  }
  out.forge[fill ? 'fill' : 'noFill'] = tally;
  console.log(`  ${fill ? 'fillEveryRoom' : 'no fill      '}  maps ${tally.maps}  over budget ${tally.over}  XP over ${tally.overXp} (of it the fill's ${tally.fillOverXp})  fill added ${tally.fillXp} XP  planned ${tally.plannedXp} vs allowed ${tally.budgetXp}${fill ? `  ledger: fill spent ${tally.ledgerFillXp ?? 'n/a'}, maps where it outspent what was left ${tally.ledgerOver ?? 0}` : ''}`);
}
console.log(`\nAUDIT ${JSON.stringify(out)}`);
