/**
 * Masterplan import (roadmap B2): NRBF parsing + trap/challenge mapping
 * against two REAL library files committed as fixtures. The faithfulness
 * rule is pinned hard: printed attack bonuses and hit text survive
 * verbatim (never re-derived from level).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNrbf } from '../../packages/client/src/utils/nrbf.js';
import { parseMasterplanFile } from '../../packages/client/src/utils/masterplanImport.js';
import { needsFiles } from './helpers/needs-files.ts';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'masterplan');
const read = (f: string) => new Uint8Array(fs.readFileSync(path.join(dir, f)));

test('NRBF: parses a real Masterplan library into a typed object graph', needsFiles('tests/data/masterplan/Arcane Power.library'), () => {
  const { root } = parseNrbf(read('Arcane Power.library'));
  const r = root as Record<string, unknown>;
  assert.equal(r.$type, 'Masterplan.Data.Library');
  assert.equal(r.fName, 'Arcane Power');
});

test("DMG library: 32 traps mapped, printed numbers verbatim (Altar of Zealotry)", needsFiles("tests/data/masterplan/Dungeon Master's Guide.library"), () => {
  const res = parseMasterplanFile(read("Dungeon Master's Guide.library"));
  assert.equal(res.kind, 'library');
  assert.equal(res.name, "Dungeon Master's Guide");
  assert.equal(res.traps.length, 32);
  assert.equal(res.skipped.creatures, 8, 'creatures counted, not silently dropped');

  const altar = res.traps.find(t => t.name === 'Altar of Zealotry');
  assert.ok(altar, 'Altar of Zealotry present');
  assert.equal(altar!.level, 15);
  assert.equal(altar!.type, 'trap');
  const a = altar!.attacks[0];
  assert.equal(a.vs, 'Will');
  assert.equal(a.bonusOverride, 19, 'printed +19 kept — NOT re-derived (level 15 formula would say +18)');
  assert.match(a.hitText ?? '', /dominated \(save ends\)/);
  assert.match(altar!.countermeasures, /Religion: DC 27/, 'skill DCs land in countermeasures');
  // Every trap payload restores into the designer: required fields present.
  for (const t of res.traps) {
    assert.ok(t.name && t.level >= 1 && t.level <= 30, `${t.name}: sane level`);
    assert.ok(['trap', 'hazard'].includes(t.type));
  }
});

test('non-Masterplan NRBF and junk both fail loudly (any throw beats silent misparse)', () => {
  assert.throws(() => parseMasterplanFile(new Uint8Array([1, 2, 3, 4])));
  assert.throws(() => parseMasterplanFile(new Uint8Array(64)));
});

// Full-corpus sweep — runs only where the preserved corpus exists (this
// dev machine), so CI/other checkouts skip it rather than fail.
const CORPUS = 'C:/Users/15026/Documents/CoworkWorkspace/masterplan-src/Libraries';
test('corpus sweep: every preserved library parses and maps without throwing', { skip: !fs.existsSync(CORPUS) }, () => {
  let files = 0, traps = 0, challenges = 0;
  for (const f of fs.readdirSync(CORPUS)) {
    if (!f.endsWith('.library')) continue;
    const res = parseMasterplanFile(new Uint8Array(fs.readFileSync(path.join(CORPUS, f))));
    files++;
    traps += res.traps.length;
    challenges += res.challenges.length;
  }
  assert.ok(files >= 70, `swept the corpus (${files} files)`);
  assert.ok(traps > 200, `real trap volume mapped (${traps})`);
  console.log(`    corpus: ${files} libraries, ${traps} traps, ${challenges} skill challenges`);
});
