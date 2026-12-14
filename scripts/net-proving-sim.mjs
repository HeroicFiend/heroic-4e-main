/**
 * Proving Grounds sim battery v2 — whole fights and whole delves through
 * the real 4e Encounter Engine (ENCOUNTER-ENGINE-PLAN §3.19).
 *
 * Three parts:
 *   A. ARENA — hero archetype bots vs quick MM3 kits across levels × party
 *      sizes × seeds. Invariants: LEGALITY (zero rejected brain commands),
 *      TERMINATION (no stalemates), DETERMINISM (same seed → same digest),
 *      SANITY (finite HP, no unalerted turn cost), BOTH SIDES WIN somewhere,
 *      and the playbooks measurably behave (artillery farther than brutes,
 *      charges/double moves/minor attacks/leader heals/bloodied recharges
 *      fire, heroes second-wind, drink potions and designate quarry).
 *   B. DELVES — synthetic three-room delves budgeted by budget.ts and run
 *      with the delve policy (rests, potions, milestone). Prints the clear
 *      rate matrix tier × party size × level (solo per archetype) against
 *      the §3.18 envelopes; hard-asserts invariants, warns on envelopes
 *      unless PROVING_ENFORCE=1 (the balance sweep flips it once tuned).
 *   C. FORGE — real generator delves (buildDelve headless, quick-monster
 *      population) converted through mapToEncounter and played end to end.
 *   D. PARAGON AND EPIC (S12) — the arena, a synthetic delve and a Forge
 *      delve at levels 15 and 25: the same legality, termination and
 *      determinism invariants, the clear rates printed (the envelopes of
 *      §3.18 were tuned on heroic bots and are not asserted here).
 *
 * Run: npx tsx scripts/net-proving-sim.mjs                 (fast profile)
 *      PROVING_SEEDS=12 npx tsx scripts/net-proving-sim.mjs (deeper)
 *      PROVING_SWEEP=1 npx tsx scripts/net-proving-sim.mjs  (the balance sweep: full matrix, many seeds)
 * No database, no browser, no network.
 */
import './lib/ensure-tsx.mjs';

const sim = await import('../packages/shared/src/proving/sim.ts');
const { quickMonsterSetup } = await import('../packages/shared/src/proving/monsterKits.ts');
const heroesMod = await import('../packages/shared/src/proving/heroFixtures.ts');
const { TARGET_CLEAR_RATES, tierConfig } = await import('../packages/shared/src/proving/budget.ts');
const { seedFrom } = await import('../packages/shared/src/proving/rng.ts');

const SWEEP = process.env.PROVING_SWEEP === '1';
const ENFORCE = process.env.PROVING_ENFORCE === '1';
const SEEDS = Math.max(1, parseInt(process.env.PROVING_SEEDS ?? (SWEEP ? '24' : '3'), 10));
const LEVELS = SWEEP ? [1, 3, 5, 7, 10] : [1, 5];
const PARTY_SIZES = SWEEP ? [1, 2, 4, 5] : [1, 4];
const TIERS = ['adventurer', 'veteran', 'legend'];
const ROLES = ['brute', 'soldier', 'skirmisher', 'artillery', 'lurker', 'controller'];
const ARCHETYPES = ['striker', 'defender', 'leader', 'controller'];

let failures = 0;
const fail = (msg) => { failures++; console.error(`  ❌ ${msg}`); };
const warn = (msg) => console.warn(`  ⚠️  ${msg}`);
const ok = (msg) => console.log(`  ✅ ${msg}`);
const t0 = Date.now();

function count(events, type, pred = () => true) {
  let n = 0;
  for (const e of events) if (e.body.type === type && pred(e.body)) n++;
  return n;
}

// ── Part A: arena ─────────────────────────────────────────────────────────

console.log(`net-proving-sim v2 — ${SWEEP ? 'SWEEP' : 'fast'} profile: ${SEEDS} seeds × levels ${LEVELS.join('/')} × party ${PARTY_SIZES.join('/')}\n`);
console.log('A. arena battery');

const tele = { engage: new Map(ROLES.map(r => [r, []])), moves: new Map(ROLES.map(r => [r, []])), charges: 0, doubles: 0, minorAttacks: 0, heals: 0, bloodiedRecharges: 0, secondWinds: 0, potions: 0, quarry: 0, oas: 0, marks: 0 };
let fights = 0, pcWins = 0, enemyWins = 0, stalemates = 0, totalRounds = 0;

function arenaScenario(level, partySize, s) {
  const positions = [];
  for (let i = 0; i < partySize; i++) positions.push({ x: 3, y: 4 + i * 2, elev: 0 });
  const party = heroesMod.heroParty(level, heroesMod.defaultParty(partySize), positions, { idPrefix: 'hero' });
  const mix = [ROLES[s % ROLES.length], ROLES[(s + 2) % ROLES.length]];
  if (partySize >= 4) mix.push(ROLES[(s + 4) % ROLES.length]);
  const monsters = mix.map((role, i) => quickMonsterSetup(level, role, 'standard', { id: `mob-${i}`, pos: { x: 19, y: 3 + i * 2, elev: 0 } }, s % 3 === 1 && i === 0 ? { leaderHeal: true } : {}));
  if (partySize >= 4) for (let i = 0; i < 3; i++) monsters.push(quickMonsterSetup(level, 'skirmisher', 'minion', { id: `min-${i}`, pos: { x: 16, y: 4 + i * 2, elev: 0 } }));
  if (s % 3 === 2) monsters.push(quickMonsterSetup(level, 'brute', partySize >= 4 ? 'elite' : 'standard', { id: 'mob-nuke', pos: { x: 17, y: 9, elev: 0 } }, { bloodiedNuke: true, minorJab: true }));
  const bf = sim.arenaBattlefield(24, 18, { difficult: ['12,13', '13,13', '12,14'], hazard: ['15,12'] });
  return { setup: sim.arenaSetup(seedFrom('arena', level, partySize, s), party, monsters, bf), monsters };
}

for (const level of LEVELS) {
  for (const partySize of PARTY_SIZES) {
    for (let s = 0; s < SEEDS; s++) {
      const tag = `L${level} p${partySize} s${s}`;
      const a = arenaScenario(level, partySize, s);
      const seed = seedFrom('arena-run', level, partySize, s);
      const r1 = sim.runEncounter(a.setup, { seed, keepEvents: true });
      const r2 = sim.runEncounter(arenaScenario(level, partySize, s).setup, { seed });
      fights++;
      if (r1.digest !== r2.digest) fail(`determinism broke: ${tag}`);
      if (r1.rejected > 0) fail(`legality: ${tag} — ${r1.rejected} rejected: ${r1.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
      if (r1.unalertedTurns > 0) fail(`${tag}: ${r1.unalertedTurns} turns for unalerted combatants`);
      if (r1.outcome === 'victory') pcWins++;
      else if (r1.outcome === 'wipe') enemyWins++;
      else { stalemates++; fail(`stalemate: ${tag} after ${r1.rounds} rounds (${r1.notes.join('; ')})`); }
      totalRounds += r1.rounds;
      for (const c of Object.values(r1.state.combatants)) if (!Number.isFinite(c.hp)) fail(`${tag}: ${c.name} hp ${c.hp}`);
      // Telemetry from events + commands.
      const ev = r1.events;
      tele.charges += count(ev, 'Charged');
      tele.heals += count(ev, 'Healed', b => b.sourceId && r1.state.combatants[b.sourceId]?.side === 'enemy');
      tele.bloodiedRecharges += count(ev, 'PowerRecharged', b => b.reason === 'bloodied');
      tele.secondWinds += count(ev, 'SecondWind');
      tele.potions += count(ev, 'PotionUsed');
      tele.quarry += count(ev, 'DesignationDice');
      tele.oas += count(ev, 'OATaken');
      tele.marks += count(ev, 'MarkApplied');
      tele.minorAttacks += count(ev, 'PowerUsed', b => { const c = r1.state.combatants[b.combatantId]; const p = c?.powers.find(p => p.def.id === b.powerId); return c?.side === 'enemy' && p?.def.action === 'minor' && p.def.kind === 'attack'; });
      const speedOf = new Map(a.monsters.map(m => [m.id, m.speed]));
      for (const c of r1.commands) {
        if (c.type === 'Move' && speedOf.has(c.actorId)) {
          const len = c.signature.split('>').length;
          if (len > speedOf.get(c.actorId)) tele.doubles++;
        }
      }
      // Engagement distance per role: at each monster AttackDeclared, distance to the nearest hero.
      const posAt = new Map();
      for (const e of ev) {
        if (e.body.type === 'MoveStep') posAt.set(e.body.combatantId, e.body.to);
        if (e.body.type === 'AttackDeclared') {
          const m = a.monsters.find(x => x.id === e.body.attackerId);
          if (!m) continue;
          const at = posAt.get(m.id) ?? m.pos;
          let best = 99;
          for (const h of Object.values(r1.state.combatants)) if (h.side === 'party') best = Math.min(best, Math.max(Math.abs(at.x - h.pos.x), Math.abs(at.y - h.pos.y)));
          tele.engage.get(m.role)?.push(best);
        }
      }
      for (const m of a.monsters) {
        const moved = r1.commands.filter(c => c.actorId === m.id && (c.type === 'Move' || c.type === 'Charge')).reduce((s2, c) => s2 + c.signature.split('>').length, 0);
        const turns = r1.commands.filter(c => c.actorId === m.id && c.type === 'EndTurn').length || 1;
        tele.moves.get(m.role)?.push(moved / turns);
      }
    }
  }
}

const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0);
console.log(`  ${fights} fights, avg ${(totalRounds / fights).toFixed(1)} rounds — heroes ${pcWins}, monsters ${enemyWins}, stalemates ${stalemates}`);
const artDist = avg(tele.engage.get('artillery')), bruteDist = avg(tele.engage.get('brute'));
if (artDist > bruteDist + 1) ok(`artillery engages from farther (${artDist.toFixed(1)}) than brutes (${bruteDist.toFixed(1)})`);
else fail(`artillery engagement distance ${artDist.toFixed(1)} not > brute ${bruteDist.toFixed(1)} + 1`);
const skirMove = avg(tele.moves.get('skirmisher')), soldMove = avg(tele.moves.get('soldier'));
if (skirMove > soldMove) ok(`skirmishers move more (${skirMove.toFixed(1)}/turn) than soldiers (${soldMove.toFixed(1)})`);
else fail(`skirmisher movement ${skirMove.toFixed(1)} not > soldier ${soldMove.toFixed(1)}`);
const must = [['charges', tele.charges], ['minor-action attacks', tele.minorAttacks], ['leader heals', tele.heals], ['bloodied recharges', tele.bloodiedRecharges], ['hero second winds', tele.secondWinds], ['quarry dice', tele.quarry], ['opportunity attacks', tele.oas], ['marks', tele.marks]];
for (const [name, n] of must) { if (n > 0) ok(`${name} happen (${n})`); else fail(`no ${name} ever fired`); }
if (tele.potions > 0) ok(`potions get drunk (${tele.potions})`); else warn('no potion was drunk in the arena');
if (tele.doubles > 0) ok(`double moves happen (${tele.doubles})`); else warn('no double move in the arena (charges usually close the gap; brain.test covers the capability)');
if (pcWins === 0) fail('heroes never won a single fight');
if (enemyWins === 0) fail('monsters never won a single fight');

// ── Part B: synthetic delves — the envelope matrix ────────────────────────

console.log('\nB. synthetic delves (clear rate · avg rounds · wipes / stalemates)');
const cells = new Map();
function cellKey(tier, size, level, arche) { return `${tier}|p${size}|L${level}|${arche ?? 'party'}`; }
function record(key, r) {
  const c = cells.get(key) ?? { runs: 0, clears: 0, wipes: 0, stale: 0, rounds: 0, surges: 0, kos: 0, rooms: 0 };
  c.runs++; c.rounds += r.rounds; c.surges += r.surgesSpent; c.kos += r.knockouts; c.rooms += r.roomsCleared;
  if (r.outcome === 'victory') c.clears++; else if (r.outcome === 'wipe') c.wipes++; else c.stale++;
  cells.set(key, c);
}

let delves = 0;
for (const tier of TIERS) {
  for (const partySize of PARTY_SIZES) {
    for (const level of LEVELS) {
      const arches = partySize === 1 ? ARCHETYPES : [null];
      for (const arche of arches) {
        for (let s = 0; s < SEEDS; s++) {
          const tag = `${tier} p${partySize} L${level} ${arche ?? ''} s${s}`;
          const list = arche ? [arche] : heroesMod.defaultParty(partySize);
          const build = () => sim.buildSyntheticDelve({
            seed: seedFrom('delve', tier, partySize, level, arche ?? 'party', s), level, partySize, tier,
            party: (spawn) => heroesMod.heroParty(level, list, spawn, { idPrefix: 'hero' }),
          });
          const seed = seedFrom('delve-run', tier, partySize, level, arche ?? 'party', s);
          const r = sim.runDelve(build(), { seed });
          delves++;
          if (r.rejected > 0) fail(`legality: ${tag} — ${r.rejected} rejected: ${r.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
          if (r.unalertedTurns > 0) fail(`${tag}: ${r.unalertedTurns} unalerted turns`);
          if (r.outcome === 'stalemate') fail(`stalemate: ${tag} (${r.notes.join('; ')})`);
          if (s === 0) { const r2 = sim.runDelve(build(), { seed }); if (r2.digest !== r.digest) fail(`determinism broke: ${tag}`); }
          record(cellKey(tier, partySize, level, arche), r);
        }
      }
    }
  }
}

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : '—');
for (const tier of TIERS) {
  const env = TARGET_CLEAR_RATES[tier];
  console.log(`  ${tier} (target ${Math.round(env.min * 100)}–${Math.round(env.max * 100)}% solo${tier === 'adventurer' ? '' : ' / party'}) rests ${tierConfig(tier).shortRests}`);
  for (const partySize of PARTY_SIZES) {
    const arches = partySize === 1 ? ARCHETYPES : [null];
    for (const arche of arches) {
      const row = LEVELS.map(level => {
        const c = cells.get(cellKey(tier, partySize, level, arche));
        return c ? `L${level} ${pct(c.clears, c.runs).padStart(4)} ${(c.rounds / c.runs).toFixed(0).padStart(2)}r ${c.wipes}w${c.stale ? `/${c.stale}s` : ''}` : `L${level} —`;
      });
      console.log(`    p${partySize} ${(arche ?? 'party').padEnd(10)} ${row.join('   ')}`);
    }
  }
  // Envelope check on the aggregate of solo (all archetypes) and party-4 cells.
  const agg = (size) => { let runs = 0, clears = 0; for (const [k, c] of cells) if (k.startsWith(`${tier}|p${size}|`)) { runs += c.runs; clears += c.clears; } return runs ? clears / runs : null; };
  const solo = agg(1);
  if (solo != null) {
    const inside = solo >= env.min - 0.05 && solo <= env.max + 0.05;
    const msg = `${tier} solo clear rate ${Math.round(solo * 100)}% vs envelope ${Math.round(env.min * 100)}–${Math.round(env.max * 100)}%`;
    if (inside) ok(msg); else if (ENFORCE) fail(msg); else warn(msg);
  }
}
console.log(`  ${delves} delves run`);
// Coarse regression guards that always hold (a broken bot or budget shows up here first).
{
  let runs = 0, clears = 0;
  for (const [k, c] of cells) if (k.startsWith('adventurer|p1|')) { runs += c.runs; clears += c.clears; }
  if (runs && clears / runs < 0.3) fail(`adventurer solo clear rate collapsed to ${pct(clears, runs)}`);
  runs = 0; clears = 0;
  for (const [k, c] of cells) if (k.startsWith('legend|p4|') || k.startsWith('legend|p5|')) { runs += c.runs; clears += c.clears; }
  if (runs && clears / runs > 0.95) fail(`legend parties clear ${pct(clears, runs)} — the finale has no teeth`);
}

// ── Part C: real Forge delves through the converter ───────────────────────

console.log('\nC. Forge delves (generator → mapToEncounter → engine)');
try {
  const { buildDelve } = await import('../packages/client/src/proving/delve.ts');
  const { mapToEncounter, wardRoomDoors } = await import('../packages/shared/src/proving/mapToEncounter.ts');
  const stub = { async randomMonster() { return null; }, async randomItem() { return null; } };
  const forgeCells = [{ tier: 'adventurer', partySize: 1, level: 1 }, { tier: 'veteran', partySize: 4, level: 3 }];
  let forgeRuns = 0, forgeClears = 0, forgeWipes = 0;
  const forgeSeeds = SWEEP ? Math.min(SEEDS, 8) : 2;
  for (const cellDef of forgeCells) {
    for (let s = 0; s < forgeSeeds; s++) {
      const tag = `forge ${cellDef.tier} p${cellDef.partySize} L${cellDef.level} s${s}`;
      const seed = seedFrom('forge', cellDef.tier, cellDef.partySize, cellDef.level, s);
      const delve = await buildDelve({ seed, level: cellDef.level, partySize: cellDef.partySize, tier: cellDef.tier, hostUid: 'net', name: tag, fetchers: stub });
      const md = delve.mapData;
      const map = {
        width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
        tiles: md.tiles, walls: md.walls, doors: md.doors, terrainMarkers: md.terrainMarkers, traps: md.traps ?? [], tokens: md.tokens,
        rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })), elevations: md.elevations ?? {},
      };
      const conv = mapToEncounter(map, { alerted: false });
      const bad = conv.warnings.filter(w => /monster/i.test(w));
      if (bad.length) fail(`${tag}: converter warnings: ${bad.slice(0, 3).join(' | ')}`);
      const spawn = delve.spawnCells.slice(0, cellDef.partySize).map(c => ({ x: c.x, y: c.y, elev: 0 }));
      const party = heroesMod.heroParty(cellDef.level, heroesMod.defaultParty(cellDef.partySize), spawn, { idPrefix: 'hero' });
      const setup = { seed, battlefield: conv.battlefield, combatants: [...party, ...conv.monsters], objects: conv.objects, options: sim.DELVE_DEFAULT_OPTIONS };
      const cfg = tierConfig(cellDef.tier);
      const rooms = delve.rooms.map(r => conv.roomIds[String(r.roomId)]).filter(Boolean);
      if (rooms.length !== 3) fail(`${tag}: room id mapping found ${rooms.length}/3 combat rooms`);
      // S10 (D1): the finale's doors are warded the way the live Start wards them — the sim must clear rooms 1
      // and 2 first and still finish (a warded door is a wall to its explore path until the ward lifts).
      const ward = wardRoomDoors(conv.battlefield, rooms[2], rooms, { x: spawn[0].x, y: spawn[0].y });
      if (!ward.warded.length) fail(`${tag}: the finale could not be warded — ${ward.reason}`);
      const r = sim.runEncounter(setup, { seed, keepEvents: true, delve: { tier: cellDef.tier, rooms, restsRemaining: cfg.shortRests, potionRooms: [...cfg.potionRooms] } });
      forgeRuns++;
      if (r.rejected > 0) fail(`legality: ${tag} — ${r.rejected} rejected: ${r.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
      if (r.unalertedTurns > 0) fail(`${tag}: ${r.unalertedTurns} unalerted turns`);
      if (r.explorationTicks === 0) fail(`${tag}: the party never explored`);
      if (r.outcome === 'stalemate') fail(`${tag}: stalemate — ${r.notes.join('; ')}`);
      if (r.outcome === 'victory') forgeClears++; else if (r.outcome === 'wipe') forgeWipes++;
      const lifted = r.events.some(e => e.body.type === 'DoorWardLifted');
      if (r.outcome === 'victory' && !lifted) fail(`${tag}: a victory with the finale's ward never lifted`);
      console.log(`    ${tag}: ${r.outcome} after ${r.rounds} rounds, ${r.roomsCleared}/3 rooms, ${r.explorationTicks} ticks, ${r.surgesSpent} surges${lifted ? ', ward lifted' : ''}`);
    }
  }
  ok(`${forgeRuns} Forge delves played — ${forgeClears} cleared, ${forgeWipes} wiped`);
} catch (e) {
  fail(`Forge delve part threw: ${e?.stack ?? e}`);
}

// ── Part D: paragon and epic (S12) ────────────────────────────────────────

console.log('\nD. paragon and epic (arena · synthetic delve · Forge delve at L15 and L25)');
try {
  const { buildDelve } = await import('../packages/client/src/proving/delve.ts');
  const { mapToEncounter, wardRoomDoors } = await import('../packages/shared/src/proving/mapToEncounter.ts');
  const stub = { async randomMonster() { return null; }, async randomItem() { return null; } };
  const bandSeeds = SWEEP ? Math.min(SEEDS, 6) : 2;
  for (const level of [15, 25]) {
    let arenaWins = 0, arenaLosses = 0;
    for (const partySize of [1, 4]) {
      for (let s = 0; s < bandSeeds; s++) {
        const tag = `L${level} p${partySize} s${s}`;
        const a = arenaScenario(level, partySize, s);
        const seed = seedFrom('arena-run', level, partySize, s);
        const r1 = sim.runEncounter(a.setup, { seed, keepEvents: true });
        const r2 = sim.runEncounter(arenaScenario(level, partySize, s).setup, { seed });
        if (r1.digest !== r2.digest) fail(`determinism broke: arena ${tag}`);
        if (r1.rejected > 0) fail(`legality: arena ${tag} — ${r1.rejected} rejected: ${r1.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
        if (r1.unalertedTurns > 0) fail(`arena ${tag}: ${r1.unalertedTurns} unalerted turns`);
        if (r1.outcome === 'victory') arenaWins++; else if (r1.outcome === 'wipe') arenaLosses++; else fail(`stalemate: arena ${tag} after ${r1.rounds} rounds (${r1.notes.join('; ')})`);
        for (const c of Object.values(r1.state.combatants)) if (!Number.isFinite(c.hp)) fail(`arena ${tag}: ${c.name} hp ${c.hp}`);
        // The tier's powers fire: a paragon hero uses a power of level 11+ somewhere in a fight it wins or loses
        // slowly; the epic fighter's at-wills roll 2[W] (a doubled weapon die shows in the damage events).
        const used = new Set(r1.events.filter(e => e.body.type === 'PowerUsed').map(e => e.body.powerId));
        const tierPowers = Object.values(r1.state.combatants).filter(c => c.side === 'party').flatMap(c => c.powers.filter(p => (p.def.level ?? 0) >= 11).map(p => p.def.id));
        if (tierPowers.length === 0) fail(`arena ${tag}: no hero carries a level-11+ power`);
        if (s === 0 && !tierPowers.some(id => used.has(id))) warn(`arena ${tag}: no level-11+ power was used`);
      }
    }
    console.log(`  arena L${level}: heroes ${arenaWins}, monsters ${arenaLosses}`);
    // Synthetic delves: solo striker and a party of four, every tier.
    for (const tier of TIERS) {
      for (const partySize of [1, 4]) {
        let clears = 0, wipes = 0, rounds = 0, runs = 0;
        for (let s = 0; s < bandSeeds; s++) {
          const tag = `synthetic ${tier} p${partySize} L${level} s${s}`;
          const list = heroesMod.defaultParty(partySize);
          const build = () => sim.buildSyntheticDelve({
            seed: seedFrom('delve', tier, partySize, level, 'party', s), level, partySize, tier,
            party: (spawn) => heroesMod.heroParty(level, list, spawn, { idPrefix: 'hero' }),
          });
          const seed = seedFrom('delve-run', tier, partySize, level, 'party', s);
          const r = sim.runDelve(build(), { seed });
          runs++; rounds += r.rounds;
          if (r.rejected > 0) fail(`legality: ${tag} — ${r.rejected} rejected: ${r.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
          if (r.unalertedTurns > 0) fail(`${tag}: ${r.unalertedTurns} unalerted turns`);
          if (r.outcome === 'stalemate') fail(`stalemate: ${tag} (${r.notes.join('; ')})`);
          if (s === 0) { const r2 = sim.runDelve(build(), { seed }); if (r2.digest !== r.digest) fail(`determinism broke: ${tag}`); }
          if (r.outcome === 'victory') clears++; else if (r.outcome === 'wipe') wipes++;
        }
        console.log(`    ${tier.padEnd(10)} p${partySize} L${level}: ${pct(clears, runs)} cleared, ${(rounds / runs).toFixed(0)} rounds, ${wipes} wipes`);
      }
    }
    // A Forge delve per level: the generator's own map at the band, warded, walked and fought.
    for (const cellDef of [{ tier: 'veteran', partySize: 4 }]) {
      const tag = `forge ${cellDef.tier} p${cellDef.partySize} L${level}`;
      const seed = seedFrom('forge', cellDef.tier, cellDef.partySize, level, 0);
      const delve = await buildDelve({ seed, level, partySize: cellDef.partySize, tier: cellDef.tier, hostUid: 'net', name: tag, fetchers: stub });
      const md = delve.mapData;
      const map = {
        width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
        tiles: md.tiles, walls: md.walls, doors: md.doors, terrainMarkers: md.terrainMarkers, traps: md.traps ?? [], tokens: md.tokens,
        rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })), elevations: md.elevations ?? {},
      };
      const conv = mapToEncounter(map, { alerted: false });
      const bad = conv.warnings.filter(w => /monster/i.test(w));
      if (bad.length) fail(`${tag}: converter warnings: ${bad.slice(0, 3).join(' | ')}`);
      // Every garrison the Forge fielded is the band's (the quick-monster fallback follows the slot's level).
      for (const m of conv.monsters) if (m.level < level - 1 || m.level > level + 1) fail(`${tag}: ${m.name} is level ${m.level} in a level-${level} delve`);
      const spawn = delve.spawnCells.slice(0, cellDef.partySize).map(c => ({ x: c.x, y: c.y, elev: 0 }));
      const party = heroesMod.heroParty(level, heroesMod.defaultParty(cellDef.partySize), spawn, { idPrefix: 'hero' });
      const setup = { seed, battlefield: conv.battlefield, combatants: [...party, ...conv.monsters], objects: conv.objects, options: sim.DELVE_DEFAULT_OPTIONS };
      const cfg = tierConfig(cellDef.tier);
      const rooms = delve.rooms.map(r => conv.roomIds[String(r.roomId)]).filter(Boolean);
      if (rooms.length !== 3) fail(`${tag}: room id mapping found ${rooms.length}/3 combat rooms`);
      const ward = wardRoomDoors(conv.battlefield, rooms[2], rooms, { x: spawn[0].x, y: spawn[0].y });
      if (!ward.warded.length) fail(`${tag}: the finale could not be warded — ${ward.reason}`);
      const r = sim.runEncounter(setup, { seed, keepEvents: true, delve: { tier: cellDef.tier, rooms, restsRemaining: cfg.shortRests, potionRooms: [...cfg.potionRooms] } });
      if (r.rejected > 0) fail(`legality: ${tag} — ${r.rejected} rejected: ${r.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
      if (r.unalertedTurns > 0) fail(`${tag}: ${r.unalertedTurns} unalerted turns`);
      if (r.explorationTicks === 0) fail(`${tag}: the party never explored`);
      if (r.outcome === 'stalemate') fail(`${tag}: stalemate — ${r.notes.join('; ')}`);
      const lifted = r.events.some(e => e.body.type === 'DoorWardLifted');
      if (r.outcome === 'victory' && !lifted) fail(`${tag}: a victory with the finale's ward never lifted`);
      console.log(`    ${tag}: ${r.outcome} after ${r.rounds} rounds, ${r.roomsCleared}/3 rooms, ${r.explorationTicks} ticks, ${r.surgesSpent} surges${lifted ? ', ward lifted' : ''}`);
    }
  }
  ok('paragon and epic fights and delves ran legal, terminating and deterministic');
} catch (e) {
  fail(`paragon and epic part threw: ${e?.stack ?? e}`);
}

// ── Part E: fliers (0.8.351, O-FLIGHT) ─────────────────────────────────────
// The quick kits walk; nothing above ever put a creature in the air, so the 0.8.348 / 0.8.351 flight brain (rise out of
// reach, dive, fly-and-climb into reach, rise from melee, hover-and-breathe, Flyby Attack) was never played by this
// battery. Here the same kits get a fly speed — an artillery flier, a soldier flier with a breath weapon (a recharge close
// blast 3), and a skirmisher with a Flyby Attack card shaped as the prod stat blocks compile — under open sky and under a
// 4-square room ceiling. Same invariants as Part A; the flight telemetry is printed and the habits must show up.
console.log('\nE. fliers (0.8.351) — arena fights with flying monsters');
try {
  const flyTele = { rises: 0, flightsWithHeight: 0, flybys: 0, flybyMid: 0, climbOAs: 0, breaths: 0, airBreaths: 0, falls: 0, maxAlt: 0 };
  let flyFights = 0, flyHeroes = 0, flyMonsters = 0;
  const withFlight = (m, opts = {}) => {
    const melee = m.powers.find(p => p.kind === 'attack' && p.area?.kind === 'melee');
    const out = { ...m, speeds: { ...(m.speeds ?? {}), fly: 6 } };
    if (opts.breath) out.powers = [...m.powers, { ...melee, id: 'p-breath', name: 'Breath Weapon', area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' }, usage: { kind: 'recharge', value: 5 }, basic: undefined }];
    if (opts.flyby && melee) out.powers = [...m.powers, { id: 'p-flyby', name: 'Flyby Attack', action: 'standard', usage: { kind: 'atWill' }, keywords: [], kind: 'utility', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' }, hit: [], miss: [], effect: [{ kind: 'usePower', power: melee.name }, { kind: 'move', squares: 6, mode: 'fly', noProvoke: 'target', who: 'self' }] }];
    return out;
  };
  for (const level of LEVELS) {
    for (const partySize of PARTY_SIZES) {
      for (const ceiling of [null, 4]) {
        for (let s = 0; s < SEEDS; s++) {
          const tag = `fliers L${level} p${partySize} ${ceiling == null ? 'sky' : `ceiling ${ceiling}`} s${s}`;
          const build = () => {
            const positions = [];
            for (let i = 0; i < partySize; i++) positions.push({ x: 3, y: 4 + i * 2, elev: 0 });
            const party = heroesMod.heroParty(level, heroesMod.defaultParty(partySize), positions, { idPrefix: 'hero' });
            const monsters = [
              withFlight(quickMonsterSetup(level, 'artillery', 'standard', { id: 'fly-art', pos: { x: 19, y: 4, elev: 0 } })),
              withFlight(quickMonsterSetup(level, 'soldier', 'standard', { id: 'fly-drake', pos: { x: 18, y: 8, elev: 0 } }), { breath: true }),
              withFlight(quickMonsterSetup(level, 'skirmisher', 'standard', { id: 'fly-hawk', pos: { x: 17, y: 12, elev: 0 } }), { flyby: true }),
            ];
            const bf = sim.arenaBattlefield(24, 18, { difficult: ['12,13', '13,13'] });
            if (ceiling != null) bf.ceiling = ceiling;
            return sim.arenaSetup(seedFrom('fliers', level, partySize, s, ceiling ?? 0), party, monsters, bf);
          };
          const seed = seedFrom('fliers-run', level, partySize, s, ceiling ?? 0);
          const r1 = sim.runEncounter(build(), { seed, keepEvents: true });
          const r2 = sim.runEncounter(build(), { seed });
          flyFights++;
          if (r1.digest !== r2.digest) fail(`determinism broke: ${tag}`);
          if (r1.rejected > 0) fail(`legality: ${tag} — ${r1.rejected} rejected: ${r1.commands.filter(c => !c.legal).slice(0, 3).map(c => `${c.actorId} ${c.signature}`).join(' | ')}`);
          if (r1.outcome === 'victory') flyHeroes++;
          else if (r1.outcome === 'wipe') flyMonsters++;
          else fail(`stalemate: ${tag} after ${r1.rounds} rounds (${r1.notes.join('; ')})`);
          for (const c of Object.values(r1.state.combatants)) if (!Number.isFinite(c.hp)) fail(`${tag}: ${c.name} hp ${c.hp}`);
          const flierIds = new Set(['fly-art', 'fly-drake', 'fly-hawk']);
          for (const c of r1.commands) {
            if (!flierIds.has(c.actorId)) continue;
            if (c.type === 'ChangeAltitude') flyTele.rises++;
            if (c.type === 'UsePower' && /p-flyby/.test(c.signature ?? '')) flyTele.flybys++;
          }
          // Heights from the events: a flight's `Moved.altitude`, a fall's `Fell`, and the climb's own log line ("X rises to
          // 2 squares up", "X drops to 1 square up", "X lands") — `ChangeAltitude` and an aimed flyby flight emit no event of
          // their own.
          const alt = new Map();
          const byName = new Map(Object.values(r1.state.combatants).map(c => [c.name, c.id]));
          for (const e of r1.events) {
            const b = e.body;
            if (b.type === 'Moved' && b.altitude != null) { alt.set(b.combatantId, b.altitude); if (flierIds.has(b.combatantId)) flyTele.flightsWithHeight++; }
            if (b.type === 'Fell') { flyTele.falls++; if (b.squares > 0) alt.set(b.combatantId, Math.max(0, (alt.get(b.combatantId) ?? 0) - b.squares)); }
            if (b.type === 'Note') {
              const m = /^(.+?) (?:rises|drops) to (\d+) squares? up\b/.exec(b.text) ?? /^(.+?) (lands)\b/.exec(b.text);
              const id = m ? byName.get(m[1]) : null;
              if (id) alt.set(id, m[2] === 'lands' ? 0 : Number(m[2]));
            }
            if (b.type === 'AttackDeclared' && b.attackerId === 'fly-drake' && b.powerId === 'p-breath') { flyTele.breaths++; if ((alt.get('fly-drake') ?? 0) > 0) flyTele.airBreaths++; }
          }
          // 0.8.351 (O-FLIGHT-B): a flyby whose attack came mid-flight (a hawk leg before its attack and one after, in one
          // command), and opportunity attacks provoked by a flier inside its own flyby.
          const byCmd = new Map();
          for (const e of r1.events) { const k = e.cmd; if (!byCmd.has(k)) byCmd.set(k, []); byCmd.get(k).push(e.body); }
          for (const list of byCmd.values()) {
            const seq = list.filter(b => (b.type === 'Moved' && b.combatantId === 'fly-hawk') || (b.type === 'AttackDeclared' && b.attackerId === 'fly-hawk')).map(b => b.type);
            const a = seq.indexOf('AttackDeclared');
            if (a > 0 && seq.lastIndexOf('Moved') > a) flyTele.flybyMid++;
            if (list.some(b => b.type === 'PowerUsed' && b.powerId === 'p-flyby')) flyTele.climbOAs += list.filter(b => b.type === 'OAProvoked' && b.moverId === 'fly-hawk').length;
          }
          for (const id of flierIds) flyTele.maxAlt = Math.max(flyTele.maxAlt, r1.state.combatants[id]?.altitude ?? 0);
        }
      }
    }
  }
  console.log(`  ${flyFights} fights — heroes ${flyHeroes}, monsters ${flyMonsters}; rises ${flyTele.rises}, flights with a height ${flyTele.flightsWithHeight}, flybys ${flyTele.flybys} (${flyTele.flybyMid} attacking mid-flight, ${flyTele.climbOAs} opportunity attacks provoked inside them), breaths ${flyTele.breaths} (${flyTele.airBreaths} from the air), falls ${flyTele.falls}`);
  if (flyTele.rises + flyTele.flightsWithHeight > 0) ok('fliers take to the air'); else fail('no flier ever rose');
  if (flyTele.flybys > 0) ok(`Flyby Attack is used (${flyTele.flybys})`); else warn('no Flyby Attack was used');
  ok('flier fights ran legal, terminating and deterministic');
} catch (e) {
  fail(`fliers part threw: ${e?.stack ?? e}`);
}

console.log(`\n${Math.round((Date.now() - t0) / 1000)}s`);
if (failures > 0) {
  console.error(`\nnet-proving-sim: ${failures} FAILURE(S)`);
  process.exit(1);
}
console.log('\nnet-proving-sim: ALL GREEN');
