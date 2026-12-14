/**
 * 0.8.317 round 2 — delve generator v11: SETTINGS and DOUBLE DOORS.
 *
 * The maintainer: "For double doors and pathways I think the generation depends on some factors. A cave i would expect non
 * uniform pathways that may be 1 to 4 width in size and non uniform and maybe the rooms are nonsquare and it might
 * have a double door or might have single door entrances. While a building thats smaller might have single to 2
 * wide hallways with single doors but a bigger mansion type setting might have only double door entrances and 2 to
 * 4 wide hallways and much bigger rooms with more furniture."
 *
 * Pinned here:
 *   · the setting comes from the seed's theme, seeded and deterministic (cave → cave; keep → mostly manor; crypt →
 *     mostly small building; sewer → small building);
 *   · each setting's shape — passage widths inside its range (and varying along a cave passage), a manor's rooms
 *     much bigger, a manor's entrances all double doors, a building's all single, a cave's single or double and
 *     never an open mouth — and a double door only where two squares of one wall join the same room;
 *   · every room reachable, every door on a room↔passage crossing, every door a cut, and with every door shut the
 *     party still in the entrance room;
 *   · the v7–v10 layouts are byte-for-byte what they were (plan digests, and whole built delves plus their converted
 *     battlefields across four configurations including the teeming and hardened twists — pinned on 9bd600b4
 *     before any v11 code), and provenance still judges each record against its own version's floor;
 *   · the Gauntlet lays one version per week, and a run keeps the version it was made with.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { delvePlan, delveSettingFor, pickDelveTheme } from '../../packages/shared/src/proving/delveLayout.ts';
import { generateDungeon, SETTING_SPECS, type DungeonPlan, type DungeonSetting } from '../../packages/shared/src/proving/dungeonGen.ts';
import { mapToBattlefield, reachableFrom, unreachableRooms, doorEdgesOf, wardRoomDoors } from '../../packages/shared/src/proving/mapToEncounter.ts';
import { doorEdges } from '../../packages/shared/src/combat/geometry.ts';
import { populationProvenance } from '../../packages/shared/src/proving/provenance.ts';
import { gauntletGenVersionFor, GAUNTLET_GEN_VERSIONS } from '../../packages/shared/src/proving/runTypes.ts';
import { buildDelve, DELVE_GEN_VERSION, delveGenVersionForRun } from '../../packages/client/src/proving/delve.ts';
import type { Battlefield, DoorDef } from '../../packages/shared/src/combat/types.ts';
import { ART_PACK_INSTALLED } from '../../packages/client/src/data/assetManifest.ts';

// A built delve's bytes include its theme art (floor and band textures, props, chests) from the licensed pack; a
// public copy of the source builds from the plain stubs, so these pins only hold where the pack is installed.
const needsArt = { skip: ART_PACK_INSTALLED ? false : 'built-delve bytes include the art pack, absent on this copy' } as const;

const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const SETTINGS: DungeonSetting[] = ['cave', 'building', 'manor'];
/** Seeds per setting (the setting is the seed's own; these are the first of each in 1..200). */
const seedsFor = (setting: DungeonSetting, n: number): number[] => {
  const out: number[] = [];
  for (let s = 1; out.length < n && s < 5000; s++) if (delveSettingFor(s) === setting) out.push(s);
  return out;
};
const build = (seed: number, genVersion: number = 11) => buildDelve({
  seed, level: 3, partySize: 2, tier: 'veteran', hostUid: 'unit', name: `v11-${seed}`, fetchers: stubFetchers,
  ...(genVersion ? { genVersion } : {}),
});
type Delve = Awaited<ReturnType<typeof build>>;
const bfOf = (d: Delve): Battlefield => mapToBattlefield({
  width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
  tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
  terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
  rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
}).battlefield;

// ── The old generators are untouched ──────────────────────────────────────────

/** sha256 (first 16 hex) of JSON.stringify(delvePlan(seed, v)), taken on 9bd600b4 before any v11 code. v7 and v8
 *  lay the same floor as v9 (their doors differ in the composer, not the plan). */
const PLAN_PINS: Record<number, { theme: string; 9: string; 10: string }> = {
  1: { theme: 'crypt', 9: 'bac0512779888753', 10: '03e8599d5c46cd02' },
  2: { theme: 'crypt', 9: '41454ae22ce8dc9f', 10: 'f6e9ee237c0b1eac' },
  4: { theme: 'keep', 9: 'db8d2fd9123fe356', 10: '5587ea0413c4ce89' },
  5: { theme: 'sewer', 9: 'd3abab69ebcea41f', 10: '6465d73813e3bc34' },
  6: { theme: 'sewer', 9: '26061bea52686c36', 10: '7b019f5fb70f2b27' },
  7: { theme: 'cave', 9: 'eb38f23923ac3ef2', 10: '514c97348d7807a7' },
  9: { theme: 'keep', 9: '433d411ef31f1cbe', 10: '0f26f7aaa5739b08' },
  12: { theme: 'cave', 9: 'a0dc07262d54f270', 10: '58db91f6637ef113' },
  42: { theme: 'cave', 9: '6589bdee3a720d5e', 10: '458a50c2413b47b5' },
  99991: { theme: 'sewer', 9: 'd391e8932c702f12', 10: 'af7757d51ca684c1' },
  1197831994: { theme: 'cave', 9: '0e68cbea6de975b5', 10: '9498a9de8415e018' },
  3137880437: { theme: 'cave', 9: '384be1c6b4571ca8', 10: 'da865f1389a14f8e' },
};
/** Whole BUILT delves on 9bd600b4, before any v11 code (the lane-G review's digest probe, base-full.jsonl): per
 *  seed × generator version × config (level/party/tier/twist) — sha256 of the entire BuiltDelve with its clock
 *  fields zeroed, then of the battlefield `mapToBattlefield` converts its map to. v7, v8 and v9 lay one floor, and
 *  the composer is shared, so their battlefields agree; their records differ in the stamped version. */
const BUILT_PINS: Array<[number, number, string, string, string]> = [
  [1, 7, '3/2/veteran/-', '3aa4176e01002ef6', '6d99d76f5610301a'],
  [1, 7, '11/5/legend/teeming', 'ce9c9db4b630986e', '770dc8fd30cfcc37'],
  [1, 7, '21/1/adventurer/hardened', '9d6c3db62c9007f4', '2ab0410cab1f781f'],
  [1, 7, '7/4/veteran/-', '272fce39001a471f', '5766298ea9c5c736'],
  [1, 8, '3/2/veteran/-', '329b56a7098a1a3a', '6d99d76f5610301a'],
  [1, 8, '11/5/legend/teeming', '3a2653bba86796a4', '770dc8fd30cfcc37'],
  [1, 8, '21/1/adventurer/hardened', '10f70e25d9261595', '2ab0410cab1f781f'],
  [1, 8, '7/4/veteran/-', 'f04d9f711a5560bd', '5766298ea9c5c736'],
  [1, 9, '3/2/veteran/-', 'c36240002ca8d865', '6d99d76f5610301a'],
  [1, 9, '11/5/legend/teeming', '337736a38b55d4ed', '770dc8fd30cfcc37'],
  [1, 9, '21/1/adventurer/hardened', 'c7ca9e6a5767d019', '2ab0410cab1f781f'],
  [1, 9, '7/4/veteran/-', 'c2a805488722b0d1', '5766298ea9c5c736'],
  [1, 10, '3/2/veteran/-', 'ac4d5b26b9411d9c', 'b844281cbb6ddfc9'],
  [1, 10, '11/5/legend/teeming', '1abe0a33efb121d2', '7754c8eb6051d46a'],
  [1, 10, '21/1/adventurer/hardened', '1b1daaea247cb1aa', 'c52800f715a95a65'],
  [1, 10, '7/4/veteran/-', 'd6fed992139eec54', '4ffb2e63256441bc'],
  [4, 7, '3/2/veteran/-', 'dd6b84456f664b00', 'f7f0e9e6482616e8'],
  [4, 7, '11/5/legend/teeming', '99e1bfe794a818b4', '967f57e1553092af'],
  [4, 7, '21/1/adventurer/hardened', 'b72fbbfa24d3e1c3', '4a2fccf33f99746b'],
  [4, 7, '7/4/veteran/-', '671d2c63c5b06c60', '0039a467be3bbfbc'],
  [4, 8, '3/2/veteran/-', '874001756ae5f49f', 'f7f0e9e6482616e8'],
  [4, 8, '11/5/legend/teeming', '1a640d0a3aec212b', '967f57e1553092af'],
  [4, 8, '21/1/adventurer/hardened', '395f7261b1518518', '4a2fccf33f99746b'],
  [4, 8, '7/4/veteran/-', 'eb19bc8091fcf12c', '0039a467be3bbfbc'],
  [4, 9, '3/2/veteran/-', '7295b63c1651b0d9', 'f7f0e9e6482616e8'],
  [4, 9, '11/5/legend/teeming', '63fa64eb677daec8', '967f57e1553092af'],
  [4, 9, '21/1/adventurer/hardened', '9e67967c6dca33cd', '4a2fccf33f99746b'],
  [4, 9, '7/4/veteran/-', '6103b559b75811fd', '0039a467be3bbfbc'],
  [4, 10, '3/2/veteran/-', 'a421091cdec3302d', 'ff14b8c79bf09f92'],
  [4, 10, '11/5/legend/teeming', 'b2022b0579a2d230', 'f5ab9dbe169d399a'],
  [4, 10, '21/1/adventurer/hardened', 'f78f18459ab41fae', 'd789d6327fabd69b'],
  [4, 10, '7/4/veteran/-', '00144d8979362dae', '8db8711743006928'],
  [5, 7, '3/2/veteran/-', 'eafd95fa49fdb7bc', '50d090580c652017'],
  [5, 7, '11/5/legend/teeming', 'c8c89baa5e43b4f0', 'a6153a43145be6fe'],
  [5, 7, '21/1/adventurer/hardened', '52470d190672773d', '9f3580a19967ea83'],
  [5, 7, '7/4/veteran/-', '44302484eaef10a5', '910117e78e4dcb22'],
  [5, 8, '3/2/veteran/-', '9ed142be6d16c5d2', '50d090580c652017'],
  [5, 8, '11/5/legend/teeming', '7c4b6d41971e3ce6', 'a6153a43145be6fe'],
  [5, 8, '21/1/adventurer/hardened', '773693be764fa0c4', '9f3580a19967ea83'],
  [5, 8, '7/4/veteran/-', 'a6b97cddd4cf9371', '910117e78e4dcb22'],
  [5, 9, '3/2/veteran/-', '33f27edca26eb92c', '50d090580c652017'],
  [5, 9, '11/5/legend/teeming', '7b9fe8656ecf5735', 'a6153a43145be6fe'],
  [5, 9, '21/1/adventurer/hardened', '8430453cc34af94e', '9f3580a19967ea83'],
  [5, 9, '7/4/veteran/-', '0f16c03e62c0c221', '910117e78e4dcb22'],
  [5, 10, '3/2/veteran/-', '3eeb4a2b0de58251', '9a3a3f338e19e97b'],
  [5, 10, '11/5/legend/teeming', 'ab95998bcd33101c', 'a7f1d506e63bd6e7'],
  [5, 10, '21/1/adventurer/hardened', '3beb355b631ebbcc', '5376b28f2dea1137'],
  [5, 10, '7/4/veteran/-', '0760e5187b8f0248', '9a3c84e2179a51c8'],
  [7, 7, '3/2/veteran/-', 'c06fdcccc1f10732', '1b938c3b8dc33c5c'],
  [7, 7, '11/5/legend/teeming', '912f277d431f1e14', '12d22a4463ee6eb3'],
  [7, 7, '21/1/adventurer/hardened', '46ebaa5a2b26c9ea', '7badd85710891ca4'],
  [7, 7, '7/4/veteran/-', 'a7f9760b8a8750a7', '152fa4918a015b6f'],
  [7, 8, '3/2/veteran/-', '2dfd0b02b4bbdff1', '1b938c3b8dc33c5c'],
  [7, 8, '11/5/legend/teeming', '9e390be95ce99a6b', '12d22a4463ee6eb3'],
  [7, 8, '21/1/adventurer/hardened', '7fd7143355444b34', '7badd85710891ca4'],
  [7, 8, '7/4/veteran/-', 'f6e9322f494e371d', '152fa4918a015b6f'],
  [7, 9, '3/2/veteran/-', '0efffe3995a86924', '1b938c3b8dc33c5c'],
  [7, 9, '11/5/legend/teeming', 'a7f255ccf2caf269', '12d22a4463ee6eb3'],
  [7, 9, '21/1/adventurer/hardened', '857bd343370fece9', '7badd85710891ca4'],
  [7, 9, '7/4/veteran/-', '89a0bf44a2814285', '152fa4918a015b6f'],
  [7, 10, '3/2/veteran/-', 'd969bafeef540dac', 'f37993bc42e3aebf'],
  [7, 10, '11/5/legend/teeming', 'a6c623a8b64ca97f', '56f6507fe534326c'],
  [7, 10, '21/1/adventurer/hardened', '6292433d9bc585c6', '4bd032cedeadb9fb'],
  [7, 10, '7/4/veteran/-', '052444b0ef904d37', 'a3cf9b098cfb4ef3'],
  [42, 7, '3/2/veteran/-', 'ce5ec8464605149a', '2c726b15a1bb01f6'],
  [42, 7, '11/5/legend/teeming', '0ce206f6f233a320', '8ec42727e2dcbe97'],
  [42, 7, '21/1/adventurer/hardened', '07aa465a97217696', 'e8967a37c0b860ff'],
  [42, 7, '7/4/veteran/-', '82812e0dc3abc2f2', '365f9832aa52877d'],
  [42, 8, '3/2/veteran/-', '14051150db39a821', '2c726b15a1bb01f6'],
  [42, 8, '11/5/legend/teeming', 'bfcb8c2b3916c18c', '8ec42727e2dcbe97'],
  [42, 8, '21/1/adventurer/hardened', '319f66719b70f26f', 'e8967a37c0b860ff'],
  [42, 8, '7/4/veteran/-', '1c9d561abb5ca00b', '365f9832aa52877d'],
  [42, 9, '3/2/veteran/-', 'fc49015655be14c6', '2c726b15a1bb01f6'],
  [42, 9, '11/5/legend/teeming', 'e5d5962fd582e130', '8ec42727e2dcbe97'],
  [42, 9, '21/1/adventurer/hardened', '40a12100fc623b10', 'e8967a37c0b860ff'],
  [42, 9, '7/4/veteran/-', 'de5dda7eeb72488f', '365f9832aa52877d'],
  [42, 10, '3/2/veteran/-', '06f1fb5e1221762b', 'b6dac78f65e95da9'],
  [42, 10, '11/5/legend/teeming', 'faaffbea440bee06', '64f20bc965f29229'],
  [42, 10, '21/1/adventurer/hardened', 'c8608e0b9f65b0e0', '1af8291137d56129'],
  [42, 10, '7/4/veteran/-', '61de47aa00ba4779', '4189ff7a2880f55a'],
  [3137880437, 7, '3/2/veteran/-', 'd916a3de51625140', '86a0377e6ea16bf1'],
  [3137880437, 7, '11/5/legend/teeming', '240f90b068f88eb1', '9ae3af5de6cbbf33'],
  [3137880437, 7, '21/1/adventurer/hardened', 'b975467f429a9190', 'cd94766b134d6c8f'],
  [3137880437, 7, '7/4/veteran/-', 'ea384bd18ba89a98', '0719b21a6824e4ce'],
  [3137880437, 8, '3/2/veteran/-', '8cff3ce549e3c7ee', '86a0377e6ea16bf1'],
  [3137880437, 8, '11/5/legend/teeming', 'b4c946d3954c3a3f', '9ae3af5de6cbbf33'],
  [3137880437, 8, '21/1/adventurer/hardened', '90dc8b53c0cec9ec', 'cd94766b134d6c8f'],
  [3137880437, 8, '7/4/veteran/-', '20e74efeb5a4885a', '0719b21a6824e4ce'],
  [3137880437, 9, '3/2/veteran/-', '501d6285b00ecd63', '86a0377e6ea16bf1'],
  [3137880437, 9, '11/5/legend/teeming', '4dccfeee64c6e3ee', '9ae3af5de6cbbf33'],
  [3137880437, 9, '21/1/adventurer/hardened', '9aaa7cb8a313c069', 'cd94766b134d6c8f'],
  [3137880437, 9, '7/4/veteran/-', '4d35e23fa76a79f7', '0719b21a6824e4ce'],
  [3137880437, 10, '3/2/veteran/-', 'ef846d2644e993b2', '24fcb1e06b213adf'],
  [3137880437, 10, '11/5/legend/teeming', '89ef57a65299e9e8', 'f320284ad014b498'],
  [3137880437, 10, '21/1/adventurer/hardened', '0d69cdaec052b186', '8b792093b2a0cf87'],
  [3137880437, 10, '7/4/veteran/-', '3f642445609af0ad', 'd49a05c30d801884'],
];

test('v7–v10 plans are byte for byte what they were before v11', () => {
  for (const [seedKey, pin] of Object.entries(PLAN_PINS)) {
    const seed = Number(seedKey);
    assert.equal(pickDelveTheme(seed).themeId, pin.theme, `seed ${seed} theme`);
    for (const v of [7, 8, 9]) assert.equal(sha(delvePlan(seed, v)), pin[9], `seed ${seed} v${v}`);
    assert.equal(sha(delvePlan(seed, 10)), pin[10], `seed ${seed} v10`);
    assert.equal('setting' in delvePlan(seed, 10), false, 'no setting field on an older plan');
  }
});

test('v7–v10 BUILT delves and their converted battlefields are byte for byte what they were — twists included', needsArt, async () => {
  const strip = (v: unknown) => JSON.parse(JSON.stringify(v, (k, val) => (k === 'createdAt' || k === 'updatedAt') ? 0 : val));
  assert.equal(BUILT_PINS.length, 96);
  for (const [seed, v, cfg, full, bf] of BUILT_PINS) {
    const [level, partySize, tier, twist] = cfg.split('/');
    const d = await buildDelve({
      seed, level: Number(level), partySize: Number(partySize), tier: tier as 'adventurer' | 'veteran' | 'legend',
      ...(twist !== '-' ? { twist } : {}), hostUid: 'probe', name: 'probe', fetchers: stubFetchers, genVersion: v,
    });
    assert.equal(sha(strip(d)), full, `seed ${seed} v${v} ${cfg}: the built delve`);
    const md = d.mapData;
    const conv = mapToBattlefield({
      width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
      tiles: md.tiles, walls: md.walls, doors: md.doors,
      terrainMarkers: md.terrainMarkers, traps: md.traps ?? [], tokens: [],
      rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
    });
    // 0.8.317 round 2 (lane E2) gave every converted room and the corridors a ceiling — a field these pins predate.
    // The pin covers everything else; the ceilings are the generator's dungeon height, 4, everywhere.
    const noCeilings = JSON.parse(JSON.stringify(conv.battlefield, (k, val) => (k === 'ceiling' ? undefined : val)));
    assert.equal(sha(noCeilings), bf, `seed ${seed} v${v} ${cfg}: the converted battlefield`);
    assert.equal(conv.battlefield.ceiling, 4, 'corridors are 4 squares high');
    assert.ok(conv.battlefield.rooms.every(r => r.ceiling === 4), 'every room is 4 squares high');
    assert.equal(d.setting, undefined, 'an older delve has no setting');
    assert.ok(md.doors.every(x => x.span == null), 'and no double door');
  }
});

// ── The setting ───────────────────────────────────────────────────────────────

test('new delves are v11 or newer (v12 since 0.8.348), and the setting is read off the seed\'s theme, seeded and deterministic', () => {
  assert.ok(DELVE_GEN_VERSION >= 11);
  const count: Record<string, Record<string, number>> = {};
  for (let s = 1; s <= 400; s++) {
    const theme = pickDelveTheme(s).themeId;
    const setting = delveSettingFor(s);
    assert.equal(delveSettingFor(s), setting, 'the same seed names the same setting');
    assert.equal(delvePlan(s, 11).setting, setting);
    (count[theme] ??= {})[setting] = ((count[theme] ??= {})[setting] ?? 0) + 1;
  }
  assert.deepEqual(Object.keys(count.cave), ['cave'], 'a cave theme is always a cave');
  assert.deepEqual(Object.keys(count.sewer), ['building'], 'a sewer is a small building');
  assert.ok((count.keep.manor ?? 0) > (count.keep.building ?? 0), `a keep is mostly a manor: ${JSON.stringify(count.keep)}`);
  assert.ok((count.crypt.building ?? 0) > (count.crypt.manor ?? 0), `a crypt is mostly a small building: ${JSON.stringify(count.crypt)}`);
  assert.ok((count.keep.building ?? 0) > 0 && (count.crypt.manor ?? 0) > 0, 'and both sometimes the other');
});

test('determinism: one seed and version → one plan and one delve', async () => {
  for (const setting of SETTINGS) {
    for (const seed of seedsFor(setting, 2)) {
      assert.deepEqual(delvePlan(seed, 11), delvePlan(seed, 11), `${setting} seed ${seed} plan`);
      const strip = (v: unknown) => JSON.stringify(v, (k, val) => (k === 'createdAt' || k === 'updatedAt') ? 0 : val);
      const [a, b] = [await build(seed), await build(seed)];
      assert.equal(strip(a.mapData), strip(b.mapData), `${setting} seed ${seed} map`);
      assert.equal(a.delveGenVersion, 11);
      assert.equal(a.setting, setting);
    }
  }
});

// ── Shapes ───────────────────────────────────────────────────────────────────

/** Largest all-passage square anywhere on the plan (a hallway w wide has w × w squares, never more). */
function widestBlock(p: DungeonPlan): number {
  const cor = new Set(p.corridorCells);
  const dp = Array.from({ length: p.height }, () => new Array<number>(p.width).fill(0));
  let best = 0;
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
    if (!cor.has(`${x},${y}`)) continue;
    dp[y][x] = 1 + Math.min(y ? dp[y - 1][x] : 0, x ? dp[y][x - 1] : 0, y && x ? dp[y - 1][x - 1] : 0);
    best = Math.max(best, dp[y][x]);
  }
  return best;
}

test('passage widths stay inside each setting\'s range, and a cave passage\'s width wanders along it', () => {
  for (const setting of SETTINGS) {
    const [lo, hi] = SETTING_SPECS[setting].width;
    let varying = 0, passages = 0;
    const seen = new Set<number>();
    for (let s = 1; s <= 120; s++) {
      const p = generateDungeon({ seed: s * 7919 + 13, size: 'medium', setting });
      for (const pg of p.passages ?? []) {
        passages++;
        for (const w of pg.widths) { assert.ok(w >= lo && w <= hi, `${setting} seed ${s}: width ${w}`); seen.add(w); }
        if (new Set(pg.widths).size > 1) varying++;
      }
      assert.ok(widestBlock(p) <= hi, `${setting} seed ${s}: a block of passage ${widestBlock(p)} wide`);
    }
    for (let w = lo; w <= hi; w++) assert.ok(seen.has(w), `${setting}: some passage is ${w} wide`);
    if (setting === 'cave') assert.ok(varying > passages * 0.8, `cave passages whose width changes: ${varying} of ${passages}`);
    else assert.equal(varying, 0, `${setting} hallways keep one width`);
  }
});

test('a manor\'s rooms are much bigger than a building\'s, on a bigger grid, and there are still enough of them', () => {
  const avg = (setting: DungeonSetting) => {
    let area = 0, rooms = 0, fewest = 99;
    for (let s = 1; s <= 100; s++) {
      const p = generateDungeon({ seed: s * 104729, size: 'medium', setting });
      area += p.rooms.reduce((a, r) => a + r.cells.length, 0);
      rooms += p.rooms.length;
      fewest = Math.min(fewest, p.rooms.length);
    }
    return { area: area / rooms, rooms: rooms / 100, fewest };
  };
  const b = avg('building'), m = avg('manor'), c = avg('cave');
  assert.ok(m.area > b.area * 1.8, `manor ${m.area.toFixed(1)} vs building ${b.area.toFixed(1)} squares per room`);
  for (const [name, x] of [['building', b], ['manor', m], ['cave', c]] as const) {
    assert.ok(x.fewest >= 7, `${name}: the thinnest layout has ${x.fewest} rooms`);
    assert.ok(x.rooms >= 8.5, `${name}: ${x.rooms.toFixed(2)} rooms on average`);
  }
});

test('a cave chamber is not a rectangle', () => {
  let blobs = 0, rooms = 0;
  for (let s = 1; s <= 40; s++) {
    const p = generateDungeon({ seed: s * 31, size: 'medium', setting: 'cave' });
    for (const r of p.rooms) { rooms++; if (r.cells.length !== r.w * r.h || r.cells.some(k => { const [x, y] = k.split(',').map(Number); return x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h; })) blobs++; }
  }
  assert.ok(blobs > rooms * 0.9, `${blobs} of ${rooms} cave chambers are irregular`);
});

// ── Doors ────────────────────────────────────────────────────────────────────

/** Every plan door sits on room↔passage edges of its own room — a double door on two collinear ones. */
function planDoorProblems(p: DungeonPlan): string[] {
  const owner = new Map<string, number>();
  for (const r of p.rooms) for (const c of r.cells) owner.set(c, r.id);
  const cor = new Set(p.corridorCells);
  const out: string[] = [];
  /** The passage square (x, y), and the room square on the door's own side of it. */
  const edgeOk = (x: number, y: number, orient: 'h' | 'v', side: -1 | 1, roomId: number): boolean => {
    if (!cor.has(`${x},${y}`)) return false;
    const [ax, ay] = orient === 'h' ? [x, y + side] : [x + side, y];
    return owner.get(`${ax},${ay}`) === roomId;
  };
  for (const d of p.doors) {
    if (d.side !== -1 && d.side !== 1) { out.push(`door at ${d.x},${d.y} names no side`); continue; }
    if (!edgeOk(d.x, d.y, d.orient, d.side, d.roomId)) out.push(`door at ${d.x},${d.y} is not on a crossing into room ${d.roomId}`);
    if (d.span === 2) {
      // The second leaf: the next square along the SAME wall, opening onto the same room on the same side.
      const [x2, y2] = d.orient === 'h' ? [d.x + 1, d.y] : [d.x, d.y + 1];
      if (!edgeOk(x2, y2, d.orient, d.side, d.roomId)) out.push(`double door at ${d.x},${d.y}: its second square ${x2},${y2} does not join room ${d.roomId} on the same side`);
    }
  }
  return out;
}

test('every door is on a room↔passage crossing; a double door only where two squares of one wall fit it', () => {
  const tally = { cave: { single: 0, double: 0 }, building: { single: 0, double: 0 }, manor: { single: 0, double: 0 } };
  for (const setting of SETTINGS) {
    for (let s = 1; s <= 150; s++) {
      const p = generateDungeon({ seed: s * 7919 + 13, size: 'medium', setting });
      assert.deepEqual(planDoorProblems(p), [], `${setting} seed ${s}`);
      tally[setting].single += p.doors.filter(d => !d.span).length;
      tally[setting].double += p.doors.filter(d => d.span === 2).length;
    }
  }
  assert.equal(tally.building.double, 0, 'a small building has single doors only');
  assert.equal(tally.manor.single, 0, 'a manor\'s entrances are all double doors');
  assert.ok(tally.cave.single > 0 && tally.cave.double > 0, `a cave mixes single and double doors: ${JSON.stringify(tally.cave)}`);
  // 60/40, a double falling back to a single where two squares of wall do not fit one: more singles than doubles,
  // and a real share of doubles.
  const share = tally.cave.double / (tally.cave.single + tally.cave.double);
  assert.ok(share > 0.1 && share < 0.4, `cave double-door share ${share.toFixed(2)}`);
});

test('every entrance is a door: no room↔passage edge of a v11 map is open without one, caves included', async () => {
  for (const setting of SETTINGS) {
    for (const seed of seedsFor(setting, 3)) {
      const d = await build(seed);
      const bf = bfOf(d);
      const blocked = new Set(bf.blocked);
      const roomOf = new Map<string, number>();
      for (const r of d.roomCells) for (const c of r.cells) roomOf.set(c, r.id);
      const shut = new Set((bf.walls ?? []).flatMap(w => [`${w.a.x},${w.a.y}|${w.b.x},${w.b.y}`, `${w.b.x},${w.b.y}|${w.a.x},${w.a.y}`]));
      for (const x of bf.doors) for (const e of doorEdges(x)) { shut.add(`${e.a.x},${e.a.y}|${e.b.x},${e.b.y}`); shut.add(`${e.b.x},${e.b.y}|${e.a.x},${e.a.y}`); }
      const open: string[] = [];
      for (const [k, id] of roomOf) {
        const [x, y] = k.split(',').map(Number);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const n = `${x + dx},${y + dy}`;
          if (roomOf.get(n) === id || blocked.has(n)) continue;   // the same room, or rock
          if (!shut.has(`${k}|${n}`)) open.push(`${k}|${n}`);
        }
      }
      assert.deepEqual(open, [], `${setting} seed ${seed}: room edges open onto the passages without a door`);
    }
  }
});

test('built delves: every room reachable, every door a cut, every door shut keeps the party in, the finale wardable', async () => {
  const SEAL = 3;
  for (const setting of SETTINGS) {
    for (const seed of seedsFor(setting, 4)) {
      const d = await build(seed);
      const bf = bfOf(d);
      const spawn = { x: d.spawnCells[0].x, y: d.spawnCells[0].y };
      const secret = d.secret ? `room-${d.secret.roomId}` : null;
      assert.deepEqual(unreachableRooms(bf, spawn).filter(id => id !== secret), [], `${setting} seed ${seed}: every room reachable with the doors open`);
      for (const door of bf.doors) {
        const leaves = doorEdges(door);
        const local = new Set<string>();
        for (const c of leaves.flatMap(e => [e.a, e.b])) for (let dy = -SEAL; dy <= SEAL; dy++) for (let dx = -SEAL; dx <= SEAL; dx++) local.add(`${c.x + dx},${c.y + dy}`);
        const blocked = new Set(bf.blocked);
        for (let y = 0; y < bf.height; y++) for (let x = 0; x < bf.width; x++) if (!local.has(`${x},${y}`)) blocked.add(`${x},${y}`);
        const scan: Battlefield = { ...bf, blocked: [...blocked], doors: bf.doors.map(x => ({ ...x, state: x.id === door.id ? 'locked' as const : 'open' as const })) };
        const seen = reachableFrom(scan, leaves[0].a, { doorsOpen: false });
        assert.equal(leaves.some(e => seen.has(`${e.b.x},${e.b.y}`)), false, `${setting} seed ${seed}: door ${door.id} is walked around`);
      }
      // With EVERY door shut the party is still in the entrance room — caves included (no open mouths).
      const entrance = d.roomCells.find(r => r.kind === 'entrance') ?? d.roomCells[0];
      const shutIn = reachableFrom(bf, spawn, { doorsOpen: false });
      for (const r of bf.rooms) {
        if (r.id === `room-${entrance.id}`) continue;
        assert.equal(r.cells.some(k => shutIn.has(k)), false, `${setting} seed ${seed}: ${r.id} is reachable with every door shut`);
      }
      assert.deepEqual(d.genNotes, [], `${setting} seed ${seed}: no door had to be dropped`);
      const ids = d.rooms.map(r => `room-${r.roomId}`);
      const ward = wardRoomDoors(structuredClone(bf), ids[2], ids, spawn);
      assert.ok(ward.warded.length > 0, `${setting} seed ${seed}: the finale is wardable (${ward.reason})`);
      // Double doors on the map: one door, a two-square wall of its own, both squares open onto one room.
      const wallById = new Map(d.mapData.walls.map(w => [w.id, w]));
      for (const door of d.mapData.doors.filter(x => (x.span ?? 1) > 1)) {
        const w = wallById.get(door.wallId)!;
        assert.equal(Math.hypot(w.x2 - w.x1, w.y2 - w.y1), 2 * d.mapData.grid.cellSize, 'a double door owns a two-square wall');
        assert.equal(door.position, 0.5);
        assert.equal(doorEdgesOf(w, door.position, d.mapData.grid.cellSize, door.span).length, 2);
      }
      if (setting === 'manor') assert.ok(d.mapData.doors.every(x => x.span === 2), 'every manor door on the map is double');
      if (setting === 'building') assert.ok(d.mapData.doors.every(x => x.span == null), 'every building door on the map is single');
    }
  }
});

test('a manor furnishes its fight rooms: more cover than a small building\'s', async () => {
  const coverPerRoom = async (setting: DungeonSetting): Promise<number> => {
    let cover = 0, rooms = 0;
    for (const seed of seedsFor(setting, 6)) {
      const d = await build(seed);
      const combat = new Set(d.rooms.flatMap(r => d.roomCells.find(c => c.id === r.roomId)?.cells ?? []));
      cover += d.mapData.terrainMarkers.filter(m => m.type === 'cover' && combat.has(m.cell)).length;
      rooms += d.rooms.length;
    }
    return cover / rooms;
  };
  const manor = await coverPerRoom('manor'), building = await coverPerRoom('building');
  assert.ok(manor > building * 2, `cover squares per fight room: manor ${manor.toFixed(2)}, building ${building.toFixed(2)}`);
});

// ── Records and the Gauntlet ───────────────────────────────────────────────────

test('provenance judges a v11 record against the v11 floor, and a v10 record against its own', async () => {
  const seed = seedsFor('manor', 1)[0];
  for (const v of [10, 11]) {
    const d = await build(seed, v);
    const rooms = d.rooms.map(r => `room-${r.roomId}`);
    const setup = {
      seed, battlefield: { ...bfOf(d) }, combatants: [], objects: [], options: { mode: 'delve', exploration: true },
    } as never;
    const verdict = populationProvenance(setup, { seed, level: 3, partySize: 2, tier: 'veteran', delveGenVersion: v, rooms });
    assert.deepEqual(verdict.problems.filter(p => /floor is not the seed's|not a room of the seed's layout/.test(p)), [], `v${v}`);
    const other = populationProvenance(setup, { seed, level: 3, partySize: 2, tier: 'veteran', delveGenVersion: v === 11 ? 10 : 11, rooms });
    assert.ok(other.problems.some(p => /floor is not the seed's|not a room of the seed's layout/.test(p)), `a v${v} map is not the other version's floor`);
  }
});

test('the Gauntlet lays ONE generator version per week, from 2026-W39', () => {
  assert.equal(gauntletGenVersionFor('2026-W37'), null, 'W37 is history (it holds v6, v7 and v9 runs)');
  assert.equal(gauntletGenVersionFor('2026-W38'), null);
  assert.equal(gauntletGenVersionFor('2026-W39'), 10, 'W39: v10, the version its board holds');
  assert.equal(gauntletGenVersionFor('2026-W40'), 11);
  assert.equal(gauntletGenVersionFor('2026-W45'), 11);
  // 0.8.348: v12 joins at a week boundary (delve-gen-v12.test.ts pins its row).
  assert.ok((gauntletGenVersionFor('2027-W01') ?? 0) >= 11);
  // Rows in week order, and never above what this client can lay.
  for (let i = 1; i < GAUNTLET_GEN_VERSIONS.length; i++) assert.ok(GAUNTLET_GEN_VERSIONS[i].fromWeek > GAUNTLET_GEN_VERSIONS[i - 1].fromWeek);
  assert.ok(GAUNTLET_GEN_VERSIONS.every(r => r.genVersion <= DELVE_GEN_VERSION));
});

test('a run keeps its own generator version: the week\'s for the Gauntlet, the one it was made with otherwise', async () => {
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: '2026-W39', delveGenVersion: 0 }), 10, 'a W39 Gauntlet run is v10 even on a v11 client');
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: '2026-W39', delveGenVersion: 11 }), 10, 'the week wins over a stamp');
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: '2026-W40', delveGenVersion: 0 }), 11);
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 10 }), 10, 'a lobby made under v10 starts as v10');
  assert.equal(delveGenVersionForRun({ mode: 'practice', weekId: null, delveGenVersion: 0 }), DELVE_GEN_VERSION, 'a brand-new run takes the newest');
  assert.equal(delveGenVersionForRun({ mode: 'gauntlet', weekId: '2026-W38', delveGenVersion: 9 }), 9, 'an unpinned week keeps its stamp');
  await assert.rejects(build(1, DELVE_GEN_VERSION + 1), /newer version of the site/, 'a tab older than the run refuses to lay a dungeon it does not know');
});
