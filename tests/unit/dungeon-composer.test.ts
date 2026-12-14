/**
 * Dungeon Forge composer — the plan→map translation must produce
 * playable content: budgeted encounters, doors on threshold walls,
 * clear doorways, tokens on real floor, chest + traps present.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateDungeon } from '../../packages/client/src/engine/dungeonGen.js';
import { composeDungeon, populateDungeon, type ForgeOptions } from '../../packages/client/src/engine/dungeonComposer.js';
import { calculateEncounterBudget } from '../../packages/client/src/data/encounterBudgets.js';
import { calculateXP } from '../../packages/client/src/engine/monsterMath.js';

const OPTS: ForgeOptions = {
  themeId: 'crypt', furnish: 'full',
  partyLevel: 5, partySize: 5, difficulty: 'standard',
};

// Offline fetchers — force the generateQuickMonster fallback path.
const OFFLINE = {
  randomMonster: async () => null,
  randomItem: async () => null,
};

test('crypt (built): tiles, walls, doors, labels, traps, chest all present', () => {
  const plan = generateDungeon({ seed: 11, size: 'medium', style: 'built' });
  const c = composeDungeon(plan, OPTS);

  assert.ok(Object.keys(c.tiles).length > 100, 'tiles painted');
  assert.ok(Object.values(c.tiles).some(t => t.startsWith('wall:')), 'wall band present');
  assert.ok(c.walls.length >= plan.rooms.length * 2, `walls traced (${c.walls.length})`);
  assert.ok(c.doors.length > 0, 'doors placed');
  // Every door references a wall that exists.
  const wallIds = new Set(c.walls.map(w => w.id));
  for (const d of c.doors) assert.ok(wallIds.has(d.wallId), 'door wall exists');
  assert.equal(c.labels.length, plan.rooms.length, 'one DM label per room');
  assert.ok(c.labels.every(l => l.dmOnly), 'labels are DM-only');
  assert.ok(c.traps.length >= 1, 'at least one trap');
  assert.equal(c.chests.length, 1, 'one treasure chest');
  assert.equal(c.smoothDiagonals, false, 'built style leaves diagonals off');
});

test('cavern turns on smooth diagonals and keeps some open mouths', () => {
  const plan = generateDungeon({ seed: 104, size: 'medium', style: 'cavern' });
  const c = composeDungeon(plan, { ...OPTS, themeId: 'cave' });
  assert.equal(c.smoothDiagonals, true);
  // Cavern: fewer doors than built thresholds — most mouths are open.
  const builtPlan = generateDungeon({ seed: 104, size: 'medium', style: 'built' });
  assert.ok(plan.doors.length < builtPlan.doors.length, 'cavern keeps fewer doors');
});

test('encounter slots respect the party XP budget (±35%)', () => {
  const budget = calculateEncounterBudget(OPTS.partySize, OPTS.partyLevel).standard;
  for (const seed of [3, 9, 21, 33]) {
    const plan = generateDungeon({ seed, size: 'medium', style: 'built' });
    const c = composeDungeon(plan, OPTS);
    const planned = c.encounterSlots.reduce(
      (sum, s) => sum + calculateXP(OPTS.partyLevel, s.groupRole) * s.count, 0);
    assert.ok(planned > budget * 0.4, `seed ${seed}: spends a real share (${planned}/${budget})`);
    assert.ok(planned < budget * 1.35, `seed ${seed}: doesn't blow the budget (${planned}/${budget})`);
    // Lair gets the anchor fight.
    const lair = plan.rooms.find(r => r.kind === 'lair')!;
    assert.ok(c.encounterSlots.some(s => s.roomId === lair.id), `seed ${seed}: lair populated`);
    // Entrance stays empty — walking in the front door isn't an ambush.
    const entrance = plan.rooms.find(r => r.kind === 'entrance')!;
    assert.ok(!c.encounterSlots.some(s => s.roomId === entrance.id), `seed ${seed}: entrance clear`);
  }
});

test('populate (offline fallback): tokens land on free room floor, hidden, with stat blocks', async () => {
  const plan = generateDungeon({ seed: 17, size: 'medium', style: 'built' });
  const c = composeDungeon(plan, OPTS);
  const p = await populateDungeon(c, OPTS, OFFLINE);

  assert.ok(p.tokens.length >= 3, `tokens spawned (${p.tokens.length})`);
  const roomCells = new Set(plan.rooms.flatMap(r => r.cells));
  for (const t of p.tokens) {
    assert.ok(roomCells.has(`${t.x},${t.y}`), `token on room floor: ${t.name}`);
    assert.ok(!c.occupied.has(`${t.x},${t.y}`), `token not inside furniture: ${t.name}`);
    assert.equal(t.hidden, true, 'spawns hidden (DM reveals)');
    assert.ok(t.monsterData, 'carries a stat block');
    const m = JSON.parse(t.monsterData!) as { hp: number; level: number };
    assert.ok(m.hp > 0 && m.level >= 4, 'fallback stat block is level-appropriate');
  }
  // No two tokens share a cell.
  const cells = p.tokens.map(t => `${t.x},${t.y}`);
  assert.equal(new Set(cells).size, cells.length, 'no stacked tokens');
  assert.ok(p.totalXp > 0, 'XP tally reported');

  // Chest items: fallback names + gold line.
  const items = [...p.chestItems.values()][0];
  assert.ok(items.length >= 2);
  assert.ok(items.some(i => /gp/.test(i.name)), 'gold in the chest');
});

test('doorway aprons stay clear of furniture', () => {
  for (const seed of [5, 15, 25]) {
    const plan = generateDungeon({ seed, size: 'medium', style: 'built' });
    const c = composeDungeon(plan, OPTS);
    const doorAprons = new Set<string>();
    for (const d of plan.doors) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) doorAprons.add(`${d.x + dx},${d.y + dy}`);
      }
    }
    for (const p of c.propPlans) {
      for (let dx = 0; dx < p.sizeCells; dx++) {
        for (let dy = 0; dy < p.sizeCells; dy++) {
          assert.ok(!doorAprons.has(`${p.cx + dx},${p.cy + dy}`),
            `seed ${seed}: prop ${p.assetPath} blocks a doorway at ${p.cx + dx},${p.cy + dy}`);
        }
      }
    }
  }
});

// 0.8.303 (e7pl58Smbs43C0b610X4): a Large ogre spawned with its 2×2 footprint over a wall and a
// closed door — only the anchor square was checked. Every square under a token must be the room's own floor.
test('populate: a Large monster\'s whole footprint sits on free room floor, and footprints never overlap', async () => {
  const { generateQuickMonster } = await import('../../packages/client/src/engine/monsterHelpers.js');
  let n = 0;
  const LARGE = {
    randomMonster: async (lo: number, _hi: number, role: 'standard' | 'minion' | 'elite' | 'solo') =>
      ({ ...generateQuickMonster(lo, 'brute', role, '', { makeId: () => `large-${n++}`, now: 0 }), size: 'large' }),
    randomItem: async () => null,
  };
  for (const seed of [17, 23, 31, 44]) {
    const plan = generateDungeon({ seed, size: 'medium', style: 'built' });
    const c = composeDungeon(plan, OPTS);
    const p = await populateDungeon(c, OPTS, LARGE as never);
    assert.ok(p.tokens.length >= 3, `seed ${seed}: tokens spawned`);
    const roomOf = new Map<string, string>();
    for (const r of plan.rooms) for (const cell of r.cells) roomOf.set(cell, r.id);
    const walkable = new Set<string>([...plan.rooms.flatMap(r => r.cells), ...(plan.corridorCells ?? [])]);
    const used = new Set<string>();
    for (const t of p.tokens) {
      // A slot whose Large bodies ran out of floor fields the rest as Medium ones (the next test).
      const wide = t.size === 'large' ? 2 : 1;
      const home = roomOf.get(`${t.x},${t.y}`);
      assert.ok(home, `seed ${seed}: ${t.name} anchored on room floor`);
      for (let dx = 0; dx < wide; dx++) for (let dy = 0; dy < wide; dy++) {
        const k = `${t.x + dx},${t.y + dy}`;
        assert.ok(walkable.has(k), `seed ${seed}: ${t.name}'s square ${k} is walkable floor`);
        assert.ok(!c.occupied.has(k), `seed ${seed}: ${t.name}'s square ${k} is not furniture`);
        assert.ok(!used.has(k), `seed ${seed}: ${t.name}'s square ${k} is under no other token`);
        used.add(k);
      }
    }
  }
});

test('populate: a slot whose Large bodies cannot all fit fields the rest as Medium bodies (body floor holds)', async () => {
  const { generateQuickMonster } = await import('../../packages/client/src/engine/monsterHelpers.js');
  let n = 0;
  const LARGE = {
    randomMonster: async (lo: number, _hi: number, role: 'standard' | 'minion' | 'elite' | 'solo') =>
      ({ ...generateQuickMonster(lo, 'brute', role, '', { makeId: () => `large-${n++}`, now: 0 }), size: 'large' }),
    randomItem: async () => null,
  };
  for (const seed of [17, 23, 31, 44, 58, 71]) {
    const plan = generateDungeon({ seed, size: 'medium', style: 'built' });
    const c = composeDungeon(plan, OPTS);
    const p = await populateDungeon(c, OPTS, LARGE as never);
    const want = c.encounterSlots.reduce((s, sl) => s + sl.count, 0);
    assert.equal(p.tokens.length, want, `seed ${seed}: every slotted body is placed (${p.tokens.length}/${want})`);
    for (const t of p.tokens) assert.ok(t.size === 'large' || t.size === 'medium');
  }
});
