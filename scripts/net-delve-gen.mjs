/**
 * Delve generation net — the invariants that keep DM-less delves honest
 * (SOLO-PLAY-SPEC SIT-7/8, CHR-1; ENCOUNTER-ENGINE-PLAN §3.18 party-honest
 * budgets). Runs buildDelve headless with stub fetchers (population falls
 * back to seeded quick monsters) across seeds × tiers × levels × PARTY
 * SIZES 1–5, and asserts:
 *
 *   1. STRUCTURE   — 3 rooms, each with bodies (the doctrine's floor, or a
 *                    solo boss where one is allowed).
 *   2. NO SOFTLOCK — at most ONE locked door (the side chamber's);
 *                    no 'secret'-type doors survive on the map; the
 *                    held-out secret door is genuinely absent.
 *   3. SKILL FOOD  — every delve carries ≥2 skill surfaces
 *                    (trap / locked side door / hidden door).
 *   4. CLEAN FLOOR — traps, features, hazards sit on real floor tiles;
 *                    hazards never spawn under a monster; doorway-
 *                    adjacent cells stay feature-free (interior rule).
 *   5. DETERMINISM — same seed twice → byte-identical map + records.
 *   6. BUDGETS     — per room: non-minion cap, minion cap, body floor,
 *                    no solo monster for parties of 1–2, XP inside the
 *                    doctrine's band; side chamber scales with the party.
 *   8. DOORS (S10, D3) — every combat room has a door across a corridor END
 *                    (the corridor cell before it has no corridor continuing
 *                    past on both sides — a user's door in the side wall
 *                    beside the corridor) or one that is LOAD-BEARING: seal
 *                    it, open the rest, and the room drops out of reach.
 *   9. BOUNDS (S10, D4, j0yHpEN0) — every token, trap, marker and room
 *                    cell lies inside the grid; a LARGE Forge map too.
 *  10. WARDABLE (S10, D1) — sealing the finale keeps rooms 1 and 2
 *                    reachable, so its doors can be warded until they clear.
 *  12. SEALING (hotfix 2026-09-12) — every door is a CUT: sealed, with every
 *                    other door open, its two flank cells cannot reach each
 *                    other inside its neighbourhood; and with every door shut
 *                    the party is still in the entrance room.
 *  13. SETTINGS (0.8.317, generator v11) — a cave, a small building or a manor:
 *                    a double door only where two squares of one wall join the
 *                    same room and a passage; a manor's entrances are all double,
 *                    a building's all single; a cave's are single or double and
 *                    never an open mouth (row 12's "every door shut" holds for it).
 *
 * The grid runs on BOTH live generators (0.8.317): v10 lays the week-39 Gauntlet
 * and every lobby opened before the deploy, the newest lays everything else.
 *
 * Run: npx tsx scripts/net-delve-gen.mjs        (PROVING_GEN_SEEDS=N for more;
 *      PROVING_GEN_VERSIONS=10,11 picks the generators)
 */
import './lib/ensure-tsx.mjs';

const { buildDelve, DELVE_GEN_VERSION } = await import('../packages/client/src/proving/delve.ts');
const { roomShape, monsterXp, levelBand, encounterBudget, MONSTER_XP_BY_LEVEL } = await import('../packages/shared/src/proving/budget.ts');
const { mapToBattlefield, unreachableRooms, doorFlanks, doorEdgesOf, wardRoomDoors, reachableFrom } = await import('../packages/shared/src/proving/mapToEncounter.ts');
const { generateDungeon } = await import('../packages/shared/src/proving/dungeonGen.ts');
const { doorEdges } = await import('../packages/shared/src/combat/geometry.ts');
const { composeDungeon, populateDungeon } = await import('../packages/client/src/engine/dungeonComposer.ts');

const SEEDS = Math.max(1, parseInt(process.env.PROVING_GEN_SEEDS ?? '3', 10));
const GEN_VERSIONS = (process.env.PROVING_GEN_VERSIONS ?? `10,${DELVE_GEN_VERSION}`).split(',').map(v => parseInt(v, 10)).filter((v, i, a) => v > 0 && a.indexOf(v) === i);
// S12 (Phase 12): the paragon and epic bands run the same net — the DMG budget for the level, the doctrine's
// caps and floors, the doors, the bounds, the ward — at 15 and 25 (one level per band above 10).
const LEVELS = [1, 3, 5, 7, 15, 25];
const TIERS = ['adventurer', 'veteran', 'legend'];
const PARTY_SIZES = [1, 2, 3, 4, 5];

let failures = 0;
const fail = (msg) => { failures++; console.error(`  ❌ ${msg}`); };
const ok = (msg) => console.log(`  ✅ ${msg}`);

const stubFetchers = {
  async randomMonster() { return null; },   // → seeded quick-monster fallback
  async randomItem() { return null; },
};

let built = 0, sides = 0, secrets = 0, traps = 0, hazards = 0, warded = 0, sideWallDoors = 0;
let unsealedDoors = 0, droppedDoors = 0;
const settingStats = new Map(); // setting → { delves, single, double }
const shapes = new Map(); // `${tier}/p${size}` → { rooms, bodies, xpRatio[] }
const bands = new Map();  // S12: band → { delves, rooms, bodies, ratio[], levels: Set }

// 11. BUDGET TABLE (S12): the room budget above level 10 is the DMG's — a standard monster of the party's level
// per player, the tier's difficulty percentage on top — read straight from the p.57 table.
for (const level of [11, 15, 20, 21, 25, 30]) {
  for (const partySize of [1, 3, 5]) {
    const std = MONSTER_XP_BY_LEVEL[level];
    const b = encounterBudget(partySize, level);
    if (b.standard !== std * partySize) fail(`budget L${level} p${partySize}: standard ${b.standard} is not ${std} × ${partySize}`);
    if (b.easy !== Math.round(std * partySize * 0.75) || b.hard !== Math.round(std * partySize * 1.25)) fail(`budget L${level} p${partySize}: easy/hard are not 75%/125% of standard`);
    if (partySize >= 3) {
      const s3 = roomShape({ level, partySize, tier: 'veteran', room: 3 });
      if (s3.budget !== b.hard) fail(`veteran finale L${level} p${partySize}: budget ${s3.budget} is not the hard budget ${b.hard}`);
      if (s3.band !== levelBand(level)) fail(`L${level}: roomShape names band ${s3.band}`);
    }
  }
}
ok('DMG budget table holds at 11, 15, 20, 21, 25 and 30 for parties of 1, 3 and 5');

function parseMonster(tok) {
  try { return JSON.parse(tok?.monsterData ?? '{}'); } catch { return {}; }
}

for (const genVersion of GEN_VERSIONS) {
for (const tier of TIERS) {
  for (const partySize of PARTY_SIZES) {
    for (const level of LEVELS) {
      for (let s = 0; s < SEEDS; s++) {
        const seed = (0x9e3779b9 ^ (level * 2654435761) ^ (s * 40503) ^ (partySize * 7919)) >>> 0;
        const opts = { seed, level, partySize, tier, hostUid: 'net', name: `net-${tier}-p${partySize}-L${level}-${s}`, genVersion };
        let delve;
        try {
          delve = await buildDelve({ ...opts, fetchers: stubFetchers });
        } catch (e) {
          fail(`build threw: v${genVersion} ${tier} p${partySize} L${level} seed ${s} — ${e?.message ?? e}`);
          continue;
        }
        built++;
        const tag = `v${genVersion} ${tier} p${partySize} L${level} s${s}`;
        const md = delve.mapData;
        const tokenById = new Map(md.tokens.map(t => [t.id, t]));
        // 13. SETTINGS (v11): the doors' shapes, per setting.
        {
          const st = settingStats.get(delve.setting ?? `v${genVersion}`) ?? { delves: 0, single: 0, double: 0 };
          st.delves++;
          const wallById13 = new Map(md.walls.map(w => [w.id, w]));
          for (const d of md.doors) {
            if ((d.span ?? 1) > 1) st.double++; else st.single++;
            const w = wallById13.get(d.wallId);
            if (!w) continue;
            if ((d.span ?? 1) > 1) {
              // Both leaves: one side a passage square, the other a square of ONE room, on one straight wall.
              const leaves = doorEdgesOf(w, d.position, md.grid.cellSize, d.span);
              const owners = leaves.map(e => {
                const ra = delve.roomCells.find(r => r.cells.includes(`${e.a.x},${e.a.y}`))?.id;
                const rb = delve.roomCells.find(r => r.cells.includes(`${e.b.x},${e.b.y}`))?.id;
                return { ra, rb, floorA: !!md.tiles[`${e.a.x},${e.a.y}`], floorB: !!md.tiles[`${e.b.x},${e.b.y}`] };
              });
              const room = owners[0].ra ?? owners[0].rb;
              const fits = leaves.length === 2 && owners.every(o => o.floorA && o.floorB && ((o.ra === room) !== (o.rb === room)) && (o.ra === room || o.rb === room));
              if (!fits) fail(`${tag}: double door ${d.id} does not join one room and a passage across two squares of one wall`);
            }
          }
          if (delve.setting === 'manor' && md.doors.some(d => (d.span ?? 1) === 1 && d.id !== delve.secret?.doorId)) fail(`${tag}: a manor with a single door`);
          // v11: a small building's doors are all single. v12 (0.8.348, G-GEN): a door is as wide as its passage, so a
          // building's two-wide halls (between two large rooms) get double doors; delve-gen-v12.test.ts pins that rule.
          if (genVersion === 11 && delve.setting === 'building' && md.doors.some(d => (d.span ?? 1) > 1)) fail(`${tag}: a small building with a double door`);
          if (!delve.setting && md.doors.some(d => (d.span ?? 1) > 1)) fail(`${tag}: a double door on a generator before v11`);
          settingStats.set(delve.setting ?? `v${genVersion}`, st);
        }

        // 1 + 6. Structure and budgets per room.
        if (delve.rooms.length !== 3) fail(`${tag}: ${delve.rooms.length} rooms`);
        delve.rooms.forEach((r, i) => {
          const shape = roomShape({ level, partySize, tier, room: (i + 1) });
          const mons = r.tokenIds.map(id => parseMonster(tokenById.get(id)));
          const groupRoles = mons.map(m => String(m.groupRole ?? 'standard').toLowerCase());
          const solo = groupRoles.some(g => g === 'solo');
          const nonMinions = groupRoles.filter(g => g !== 'minion').length;
          const minions = groupRoles.filter(g => g === 'minion').length;
          const bodies = mons.length;
          const xp = mons.reduce((sum, m) => sum + monsterXp(m.level ?? level, String(m.groupRole ?? 'standard').toLowerCase()), 0);
          if (solo && !shape.allowSoloMonster) fail(`${tag}: room ${i + 1} fields a solo monster (not allowed for this party)`);
          if (!solo && bodies < shape.bodyFloor) fail(`${tag}: room ${i + 1} fields ${bodies} bodies (floor ${shape.bodyFloor})`);
          if (!solo && nonMinions > shape.nonMinionCap) fail(`${tag}: room ${i + 1} has ${nonMinions} non-minions (cap ${shape.nonMinionCap})`);
          if (minions > shape.minionCap) fail(`${tag}: room ${i + 1} has ${minions} minions (cap ${shape.minionCap})`);
          const eliteFits = monsterXp(level, 'elite') <= Math.round(shape.budget * 1.25);
          if (i === 2 && shape.finale === 'elite' && eliteFits && !solo && !groupRoles.includes('elite')) fail(`${tag}: finale has no elite centrepiece`);
          if (i === 2 && shape.finale === 'elite' && !eliteFits && groupRoles.includes('elite')) fail(`${tag}: finale fields an elite the budget cannot carry`);
          // XP band: the body floor and level+1 picks overshoot on purpose.
          const slack = 3 * monsterXp(level + 1, 'minion') + (shape.finale === 'elite' ? monsterXp(level + 1, 'elite') - monsterXp(level, 'elite') : 0);
          const ceiling = solo ? monsterXp(level + 1, 'solo') : shape.budget * 1.3 + slack;
          if (xp > ceiling) fail(`${tag}: room ${i + 1} is ${xp} XP (budget ${shape.budget}, ceiling ${Math.round(ceiling)})`);
          // A small generated room can hold fewer bodies than its budget
          // (populateDungeon drops what does not fit — Session C's
          // population-at-Start spills into the doorway instead). Warn in
          // the thin band, fail only when the room is genuinely hollow.
          if (xp < shape.budget * 0.4) fail(`${tag}: room ${i + 1} is only ${xp} XP (budget ${shape.budget})`);
          else if (xp < shape.budget * 0.6) console.warn(`  ⚠️  ${tag}: room ${i + 1} is thin at ${xp} XP (budget ${shape.budget}) — the room ran out of floor`);
          const key = `${tier}/p${partySize}`;
          const b = shapes.get(key) ?? { rooms: 0, bodies: 0, ratio: [] };
          b.rooms++; b.bodies += bodies; b.ratio.push(xp / shape.budget);
          shapes.set(key, b);
          const bandKey = levelBand(level);
          const bb = bands.get(bandKey) ?? { delves: 0, rooms: 0, bodies: 0, ratio: [], levels: new Set() };
          if (i === 0) bb.delves++;
          bb.rooms++; bb.bodies += bodies; bb.ratio.push(xp / shape.budget); bb.levels.add(level);
          bands.set(bandKey, bb);
          // S12: every monster the room fields sits inside its band's reach (level − 1 … level + 1 of the party;
          // the pool asks for nothing wider), so a paragon delve never draws a heroic garrison and vice versa.
          for (const m of mons) {
            const ml = m.level ?? level;
            if (ml < level - 1 || ml > level + 1) fail(`${tag}: room ${i + 1} fields a level-${ml} monster in a level-${level} delve`);
          }
        });
        if (delve.side) {
          const want = partySize === 1 ? 2 : 3;
          if (delve.side.tokenIds.length > want) fail(`${tag}: side chamber fields ${delve.side.tokenIds.length} bodies (max ${want} for p${partySize})`);
        }

        // 2. No softlock
        const lockedDoors = md.doors.filter(d => d.isLocked);
        if (lockedDoors.length > 1) fail(`${tag}: ${lockedDoors.length} locked doors (max 1, the side chamber's)`);
        if (md.doors.some(d => d.type === 'secret')) fail(`${tag}: a 'secret'-type door leaked onto the map`);
        if (delve.secret && md.doors.some(d => d.id === delve.secret.doorId)) fail(`${tag}: held-out secret door is present on the map`);
        if (delve.secret && (!delve.secret.cells.length || !delve.secret.door)) fail(`${tag}: secret record incomplete`);

        // 3. Skill food
        const surfaces = Math.min(2, md.traps.length) + (delve.secret ? 1 : 0) + (lockedDoors.length > 0 ? 1 : 0);
        if (surfaces < 2) fail(`${tag}: only ${surfaces} skill surfaces (need ≥2: traps/lock/hidden door)`);

        // 4. Clean floor
        const floor = (x, y) => !!md.tiles[`${x},${y}`] && !md.tiles[`${x},${y}`].startsWith('wall:');
        const tokenCells = new Set(md.tokens.map(t => `${t.x},${t.y}`));
        for (const trap of md.traps) {
          if (!floor(trap.x, trap.y)) fail(`${tag}: trap ${trap.name} off-floor at ${trap.x},${trap.y}`);
          if (!trap.proving) fail(`${tag}: delve trap ${trap.name} lacks proving automation`);
        }
        for (const m of md.terrainMarkers ?? []) {
          const [mx, my] = m.cell.split(',').map(Number);
          if ((m.type === 'difficult' || m.type === 'cover' || m.type === 'hindering') && !floor(mx, my)) fail(`${tag}: ${m.type} marker off-floor at ${m.cell}`);
          if (m.type === 'hindering' && tokenCells.has(m.cell)) fail(`${tag}: hazard under a monster at ${m.cell}`);
        }
        if (!delve.roomCells?.length) fail(`${tag}: roomCells missing (the engine needs room floors)`);

        // 7. WALKABLE — every combat room (and the side chamber) is reachable
        // from the spawn under the engine's own geometry with doors open;
        // only the held-out secret room may be cut off.
        {
          const { battlefield } = mapToBattlefield({
            width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
            tiles: md.tiles, walls: md.walls, doors: md.doors, terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
            rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
          });
          const spawn = delve.spawnCells[0];
          const cut = unreachableRooms(battlefield, { x: spawn.x, y: spawn.y });
          const allowed = new Set(delve.secret ? [`room-${delve.secret.roomId}`] : []);
          const bad = cut.filter(id => !allowed.has(id));
          const combat = new Set(delve.rooms.map(r => `room-${r.roomId}`));
          if (bad.some(id => combat.has(id))) fail(`${tag}: combat room(s) unreachable from the spawn: ${bad.filter(id => combat.has(id)).join(', ')}`);
          else if (delve.side && bad.includes(`room-${delve.side.roomId}`)) fail(`${tag}: side chamber unreachable from the spawn`);
          else if (bad.length) console.warn(`  ⚠️  ${tag}: spare room(s) unreachable: ${bad.join(', ')}`);
        }

        // 8. DOORS across corridor ends (S10, D3, a user's door beside the corridor): every combat room has at
        // least one END-ON door — the corridor cell before it continues straight away from the room, or turns
        // (one along-wall neighbour is corridor, the other rock) — or, failing that, one that is the WAY IN
        // (below). A door whose corridor runs past it on both sides is a junction door, counted and printed.
        {
          const roomCells = new Set(delve.roomCells.flatMap(r => r.cells));
          const isCorridor = (x, y) => floor(x, y) && !roomCells.has(`${x},${y}`);
          const wallById = new Map(md.walls.map(w => [w.id, w]));
          const endOnByRoom = new Map();
          for (const d of md.doors) {
            const w = wallById.get(d.wallId);
            if (!w) continue;
            const f = doorFlanks(w, d.position, md.grid.cellSize);
            const aRoom = roomCells.has(`${f.a.x},${f.a.y}`), bRoom = roomCells.has(`${f.b.x},${f.b.y}`);
            if (aRoom === bRoom) continue; // room↔room or corridor↔corridor: not the shape this row is about
            const corr = aRoom ? f.b : f.a, room = aRoom ? f.a : f.b;
            const dir = { x: corr.x - room.x, y: corr.y - room.y };
            const beyond = { x: corr.x + dir.x, y: corr.y + dir.y };
            const along = dir.x === 0 ? [{ x: corr.x - 1, y: corr.y }, { x: corr.x + 1, y: corr.y }] : [{ x: corr.x, y: corr.y - 1 }, { x: corr.x, y: corr.y + 1 }];
            const alongCount = along.filter(c => isCorridor(c.x, c.y)).length;
            // End-on: the corridor continues straight away from the room, turns at the door (one side), or
            // dead-ends into it (a cavern blob's concave edge: neither side is corridor). Only a corridor
            // running past on BOTH sides with nothing beyond is a side-wall door.
            const endOn = isCorridor(beyond.x, beyond.y) || alongCount <= 1;
            if (!endOn && alongCount === 2) sideWallDoors++;
            const owner = delve.roomCells.find(r => r.cells.includes(`${room.x},${room.y}`));
            if (owner && endOn) endOnByRoom.set(owner.id, (endOnByRoom.get(owner.id) ?? 0) + 1);
          }
          // …or LOAD-BEARING (hotfix 2026-09-12): a corridor that runs past a room's wall and lets you in
          // through a door in it is an honest dungeon; a user's complaint was a ROW of decorative doors into
          // a room's side while the real way in was sealed. So a door also counts when sealing it — with every
          // other door open — takes the room out of the entrance's reach. A decorative door is neither.
          {
            const { battlefield: bf8 } = mapToBattlefield({
              width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
              tiles: md.tiles, walls: md.walls, doors: md.doors, terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
              rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
            });
            const spawn8 = delve.spawnCells[0];
            for (const r of delve.rooms) {
              if (endOnByRoom.get(r.roomId)) continue;
              const id = `room-${r.roomId}`;
              const loadBearing = bf8.doors.some(d => {
                const scan = { ...bf8, doors: bf8.doors.map(x => ({ ...x, state: x.id === d.id ? 'locked' : 'open' })) };
                return unreachableRooms(scan, { x: spawn8.x, y: spawn8.y }, { doorsOpen: false }).includes(id);
              });
              if (!loadBearing) fail(`${tag}: combat ${id} has no door across a corridor end and none that is the way in (every door into it sits in a corridor's side wall beside another way through)`);
            }
          }
        }

        // 9. BOUNDS (S10, D4): nothing outside the grid.
        {
          const inside = (x, y) => x >= 0 && y >= 0 && x < md.grid.width && y < md.grid.height;
          for (const t of md.tokens) if (!inside(t.x, t.y)) fail(`${tag}: token ${t.name} outside the grid at ${t.x},${t.y}`);
          for (const t of md.traps) if (!inside(t.x, t.y)) fail(`${tag}: trap ${t.name} outside the grid at ${t.x},${t.y}`);
          for (const m of md.terrainMarkers ?? []) { const [mx, my] = m.cell.split(',').map(Number); if (!inside(mx, my)) fail(`${tag}: marker outside the grid at ${m.cell}`); }
          for (const r of delve.roomCells) for (const c of r.cells) { const [cx, cy] = c.split(',').map(Number); if (!inside(cx, cy)) { fail(`${tag}: room ${r.id} cell outside the grid at ${c}`); break; } }
        }

        // 10. WARDABLE (S10, D1): the finale's doors can be warded — sealing them keeps rooms 1 and 2 reachable.
        {
          const { battlefield } = mapToBattlefield({
            width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
            tiles: md.tiles, walls: md.walls, doors: md.doors, terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
            rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
          });
          const ids = delve.rooms.map(r => `room-${r.roomId}`);
          const spawn = delve.spawnCells[0];
          const ward = wardRoomDoors(battlefield, ids[2], ids, { x: spawn.x, y: spawn.y });
          if (!ward.warded.length) fail(`${tag}: the finale cannot be warded — ${ward.reason}`);
          else warded++;
        }

        // 12. SEALING (hotfix 2026-09-12): every door is a CUT. Seal one door, open
        //     every other, and its two flank cells must not reach each other inside the door's neighbourhood —
        //     a long way round the dungeon is honest topology, a way round the door frame is not. And with
        //     EVERY door shut the party is still in the entrance room: that is the live symptom, measured.
        {
          const { battlefield: bf } = mapToBattlefield({
            width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
            tiles: md.tiles, walls: md.walls, doors: md.doors, terrainMarkers: md.terrainMarkers, traps: [], tokens: [],
            rooms: delve.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
          });
          const RAD = 3;
          const isCut = (door) => {
            const leaves = doorEdges(door);
            if (!leaves.length) return true;
            const local = new Set();
            for (const c of leaves.flatMap(e => [e.a, e.b])) {
              for (let dy = -RAD; dy <= RAD; dy++) for (let dx = -RAD; dx <= RAD; dx++) {
                const x = c.x + dx, y = c.y + dy;
                if (x >= 0 && y >= 0 && x < bf.width && y < bf.height) local.add(`${x},${y}`);
              }
            }
            const blockedNow = new Set(bf.blocked);
            for (let y = 0; y < bf.height; y++) for (let x = 0; x < bf.width; x++) { const k = `${x},${y}`; if (!local.has(k)) blockedNow.add(k); }
            const aKeys = leaves.map(e => `${e.a.x},${e.a.y}`), bKeys = leaves.map(e => `${e.b.x},${e.b.y}`);
            if ([...aKeys, ...bKeys].some(k => blockedNow.has(k))) return true;
            const cropped = { ...bf, blocked: [...blockedNow], doors: bf.doors.map(d => ({ ...d, state: d.id === door.id ? 'locked' : 'open' })) };
            const seen = reachableFrom(cropped, leaves[0].a, { doorsOpen: false });
            return !bKeys.some(k => seen.has(k));
          };
          for (const d of bf.doors) {
            if (isCut(d)) continue;
            unsealedDoors++;
            fail(`${tag}: door ${d.id} at (${d.edge.a.x},${d.edge.a.y})-(${d.edge.b.x},${d.edge.b.y}) seals nothing — the party walks around it`);
          }
          const ent = delve.roomCells.find(r => r.kind === 'entrance') ?? delve.roomCells[0];
          const spawn0 = delve.spawnCells[0];
          const shut = reachableFrom(bf, { x: spawn0.x, y: spawn0.y }, { doorsOpen: false });
          for (const room of bf.rooms) {
            if (room.id === `room-${ent.id}`) continue;
            if (room.cells.some(k => shut.has(k))) fail(`${tag}: ${room.id} is reachable from the spawn with EVERY door closed`);
          }
          droppedDoors += delve.genNotes.length;
        }

        // 5. Determinism — generated ids normalized away.
        const STRIP = ['id', 'wallId', 'doorId', 'tokenIds', 'door', 'createdAt', 'updatedAt'];
        const normalize = (v) => JSON.stringify(v, (k, val) => {
          if (STRIP.includes(k)) return Array.isArray(val) ? val.length : '#';
          if (k === 'monsterData' && typeof val === 'string') {
            try { return JSON.stringify(JSON.parse(val), (k2, v2) => STRIP.includes(k2) ? '#' : v2); } catch { return val; }
          }
          return val;
        });
        const again = await buildDelve({ ...opts, fetchers: stubFetchers });
        if (normalize(again.mapData) !== normalize(md) || normalize(again.rooms) !== normalize(delve.rooms)
          || normalize(again.side) !== normalize(delve.side) || normalize(again.secret) !== normalize(delve.secret)) {
          fail(`${tag}: same seed produced a different delve`);
        }

        if (delve.side) sides++;
        if (delve.secret) secrets++;
        traps += md.traps.length;
        hazards += (md.terrainMarkers ?? []).filter(m => m.type === 'hindering').length;
      }
    }
  }
}
}

console.log(`\n${built} delves built — ${sides} side chambers, ${secrets} secret rooms, ${traps} traps, ${hazards} hazard patches, ${warded} finales wardable, ${sideWallDoors} junction doors (a corridor running past on both sides)`);
console.log(`doors: ${unsealedDoors} sealed nothing (the seal pass repairs them at composition), ${droppedDoors} dropped outright with a generation note`);
console.log(`generators ${GEN_VERSIONS.map(v => `v${v}`).join(' + ')} — layouts (delves · single doors · double doors):`);
for (const [setting, st] of settingStats) console.log(`  ${setting.padEnd(9)} ${st.delves} delves · ${st.single} single · ${st.double} double`);
// S12: the bands. Every band must have been built, and a band's rooms must land on the same doctrine ratio as
// the heroic band's (the budget scales with the table, the shape does not drift).
console.log('bands (delves · avg bodies per room · avg XP ÷ budget):');
for (const band of ['heroic', 'paragon', 'epic']) {
  const b = bands.get(band);
  if (!b) { fail(`no ${band} delve was built`); continue; }
  const avg = b.ratio.reduce((s, v) => s + v, 0) / b.ratio.length;
  console.log(`  ${band.padEnd(8)} ${b.delves} delves at L${[...b.levels].join('/')} · ${(b.bodies / b.rooms).toFixed(1)}b · ×${avg.toFixed(2)}`);
}
{
  const h = bands.get('heroic'), p = bands.get('paragon'), e = bands.get('epic');
  const avg = b => b.ratio.reduce((s, v) => s + v, 0) / b.ratio.length;
  if (h && p && Math.abs(avg(p) - avg(h)) > 0.15) fail(`paragon rooms spend ×${avg(p).toFixed(2)} of budget vs heroic ×${avg(h).toFixed(2)} — the shape drifted`);
  if (h && e && Math.abs(avg(e) - avg(h)) > 0.15) fail(`epic rooms spend ×${avg(e).toFixed(2)} of budget vs heroic ×${avg(h).toFixed(2)} — the shape drifted`);
}

// 9b. A LARGE Forge map (the Map Editor's, j0yHpEN0): rooms, tokens and traps inside the grid, and every
// non-entrance room populated or accounted for by the composer's five-room budget.
for (const style of ['built', 'cavern']) {
  for (let s = 0; s < 2; s++) {
    const seed = (0x1234567 ^ (s * 40503) ^ (style === 'cavern' ? 0x5555 : 0)) >>> 0;
    const plan = generateDungeon({ seed, size: 'large', style });
    const forgeOpts = { themeId: style === 'cavern' ? 'cave' : 'crypt', furnish: 'sparse', partyLevel: 5, partySize: 4, difficulty: 'standard', cellSize: 64 };
    const composed = composeDungeon(plan, forgeOpts);
    const populated = await populateDungeon(composed, forgeOpts, stubFetchers);
    const tag = `large ${style} s${s}`;
    const inside = (x, y) => x >= 0 && y >= 0 && x < composed.gridWidth && y < composed.gridHeight;
    if (composed.gridWidth !== plan.width || composed.gridHeight !== plan.height) fail(`${tag}: the composed grid ${composed.gridWidth}×${composed.gridHeight} is not the plan's ${plan.width}×${plan.height}`);
    for (const r of plan.rooms) for (const c of r.cells) { const [cx, cy] = c.split(',').map(Number); if (!inside(cx, cy)) { fail(`${tag}: room ${r.id} cell outside the grid at ${c}`); break; } }
    for (const t of populated.tokens) if (!inside(t.x, t.y)) fail(`${tag}: token ${t.name} outside the grid at ${t.x},${t.y}`);
    for (const t of composed.traps) if (!inside(t.x, t.y)) fail(`${tag}: trap outside the grid at ${t.x},${t.y}`);
    const roomsWithBodies = new Set(composed.encounterSlots.map(sl => sl.roomId)).size;
    if (plan.rooms.length >= 12 && roomsWithBodies < 4) fail(`${tag}: only ${roomsWithBodies} rooms carry a garrison on a ${plan.rooms.length}-room map`);
    console.log(`  large ${style} s${s}: ${plan.rooms.length} rooms, ${roomsWithBodies} with garrisons, ${populated.tokens.length} tokens, grid ${composed.gridWidth}×${composed.gridHeight}`);
  }
}
console.log('\nroom shapes (avg bodies per room · avg XP ÷ doctrine budget):');
for (const tier of TIERS) {
  const row = PARTY_SIZES.map(p => {
    const b = shapes.get(`${tier}/p${p}`);
    if (!b) return `p${p} —`;
    const avg = b.ratio.reduce((s, v) => s + v, 0) / b.ratio.length;
    return `p${p} ${(b.bodies / b.rooms).toFixed(1)}b ×${avg.toFixed(2)}`;
  });
  console.log(`  ${tier.padEnd(10)} ${row.join('  ')}`);
}
if (sides === 0) fail('no delve ever grew a side chamber');
if (secrets === 0) fail('no delve ever hid a secret room');
if (traps === 0) fail('no delve ever placed a trap');
if (hazards === 0) fail('no delve ever placed a hazard');
else ok('side chambers, secret rooms, traps and hazards all occur');

if (failures > 0) {
  console.error(`\nnet-delve-gen: ${failures} FAILURE(S)`);
  process.exit(1);
}
console.log('\nnet-delve-gen: ALL GREEN');
