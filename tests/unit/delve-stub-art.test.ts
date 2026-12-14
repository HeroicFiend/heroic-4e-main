/**
 * The delve builder on the plain stub art lists — the lists a public copy of the source builds from.
 *
 * The byte-for-byte delve pins (delve-gen-v11/v12/v13, o-gen2/o-gen3-1106) skip without the licensed art pack, so this
 * file keeps the builder under test on such a copy: structure, not bytes. Where the pack IS installed it still runs on
 * the stubs, in a child process whose `@site-art/*` alias points at site-art-stub/ only (tests/unit/stub-art.tsconfig.json).
 *
 * Pinned: every built delve (each setting, a few seeds) has its rooms joined up from the spawn, has doors, names the
 * stub art (ART_PACK_INSTALLED false) and carries no image file name at all — nothing for the table to fetch.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const CHILD_FLAG = 'HEROIC_STUB_ART_CHILD';

interface DelveReport {
  setting: string; seed: number; rooms: number; doors: number; unreachable: string[]; imageNames: string[];
}
interface ChildReport { artPackInstalled: boolean; delves: DelveReport[] }

/** Child side: build the delves and print one JSON line. */
async function childMain(): Promise<void> {
  const { ART_PACK_INSTALLED } = await import('../../packages/client/src/data/assetManifest.ts');
  const { delveSettingFor } = await import('../../packages/shared/src/proving/delveLayout.ts');
  const { mapToBattlefield, unreachableRooms } = await import('../../packages/shared/src/proving/mapToEncounter.ts');
  const { buildDelve } = await import('../../packages/client/src/proving/delve.ts');
  const fetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
  const delves: DelveReport[] = [];
  for (const setting of ['cave', 'building', 'manor']) {
    const seeds: number[] = [];
    for (let s = 1; seeds.length < 2 && s < 5000; s++) if (delveSettingFor(s) === setting) seeds.push(s);
    for (const seed of seeds) {
      const d = await buildDelve({ seed, level: 3, partySize: 2, tier: 'veteran', hostUid: 'unit', name: `stub-${seed}`, fetchers });
      const bf = mapToBattlefield({
        width: d.mapData.grid.width, height: d.mapData.grid.height, cellSize: d.mapData.grid.cellSize,
        tiles: d.mapData.tiles, walls: d.mapData.walls, doors: d.mapData.doors,
        terrainMarkers: d.mapData.terrainMarkers, traps: [], tokens: [],
        rooms: d.roomCells.map(r => ({ id: r.id, cells: r.cells, kind: r.kind })),
      }).battlefield;
      const spawn = { x: d.spawnCells[0].x, y: d.spawnCells[0].y };
      const secret = d.secret ? `room-${d.secret.roomId}` : null;
      const imageNames = [...new Set(JSON.stringify(d).match(/[\w./-]+\.(?:webp|png|jpe?g|gif|svg)\b/gi) ?? [])];
      delves.push({
        setting, seed, rooms: bf.rooms.length, doors: bf.doors.length,
        unreachable: unreachableRooms(bf, spawn).filter(id => id !== secret), imageNames,
      });
    }
  }
  const report: ChildReport = { artPackInstalled: ART_PACK_INSTALLED, delves };
  process.stdout.write(`\n@@REPORT@@${JSON.stringify(report)}\n`);
}

if (process.env[CHILD_FLAG] === '1') {
  childMain().catch((e) => { console.error(e); process.exitCode = 1; });
} else {
  test('delves built from the stub art lists are sound: rooms joined up, doors laid, no art file named', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url)], {
      cwd: join(HERE, '..', '..'),
      env: { ...process.env, [CHILD_FLAG]: '1', TSX_TSCONFIG_PATH: join(HERE, 'stub-art.tsconfig.json') },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    assert.equal(run.status, 0, `child failed:\n${run.stderr}`);
    const line = run.stdout.split('\n').find(l => l.startsWith('@@REPORT@@'));
    assert.ok(line, `child printed no report:\n${run.stdout}\n${run.stderr}`);
    const report = JSON.parse(line.slice('@@REPORT@@'.length)) as ChildReport;
    assert.equal(report.artPackInstalled, false, 'the child built from the stub lists');
    assert.equal(report.delves.length, 6);
    for (const d of report.delves) {
      const at = `${d.setting} seed ${d.seed}`;
      assert.ok(d.rooms >= 3, `${at}: ${d.rooms} rooms`);
      assert.ok(d.doors > 0, `${at}: doors laid`);
      assert.deepEqual(d.unreachable, [], `${at}: every room reachable from the spawn`);
      assert.deepEqual(d.imageNames, [], `${at}: no image file named`);
    }
  });
}
