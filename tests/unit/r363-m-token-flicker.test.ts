/**
 * 0.8.363 (lane M) — NehLY8Ak: "every token on the screen flickers when I move my token".
 *
 * The token layer destroyed every token's sprite on any change to any token, then awaited every token's art before
 * drawing any of them back. Now a sprite is kept while what it draws is unchanged (`tokenDrawKey`), changed ones are
 * built off-screen and swapped in one step, and token art is decoded once per picture.
 *
 * Run: node --import tsx --test tests/unit/r363-m-token-flicker.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  planTokenRebuild, shortHash, tokenDrawKey, tokenVisualKey,
} from '../../packages/client/src/engine/tokenDrawKey.ts';

const base = (i: number) => ({
  id: `t${i}`, name: `Goblin ${i}`, x: i, y: 2, size: 'medium', color: 0xcc4444, initials: 'G', currentHp: 20, maxHp: 20,
  statusEffects: [], elevation: 0, hidden: false, ownerId: 'dm', visionRange: 0, isPlayerControlled: false,
  imageUrl: i % 2 ? `https://example.test/art/${i}.png` : undefined,
  monsterData: JSON.stringify({ name: 'Goblin', powers: new Array(40).fill('x'.repeat(50)) }),
});
const ctx = JSON.stringify([64, false, 'uid', {}, {}]);
const keyOf = (t: ReturnType<typeof base>, flags: Record<string, boolean> = {}) => tokenDrawKey(ctx, flags, t);

test('one move of one of 12 tokens rebuilds nothing: every sprite is kept and only the mover is moved', () => {
  const tokens = Array.from({ length: 12 }, (_, i) => base(i));
  const current = new Map(tokens.map(t => [t.id, keyOf(t)]));
  const moved = tokens.map(t => (t.id === 't5' ? { ...t, x: 9, y: 7 } : t));
  const plan = planTokenRebuild(moved.map(t => ({ id: t.id, key: keyOf(t) })), current);
  assert.deepEqual(plan.build, [], 'a move changes no sprite\'s picture');
  assert.equal(plan.keep.length, 12);
  assert.deepEqual(plan.drop, []);
});

test('a hit on one token rebuilds that one sprite only; a removed token is dropped; a new one is built', () => {
  const tokens = Array.from({ length: 12 }, (_, i) => base(i));
  const current = new Map(tokens.map(t => [t.id, keyOf(t)]));
  const next = tokens.filter(t => t.id !== 't11').map(t => (t.id === 't3' ? { ...t, currentHp: 9 } : t));
  next.push(base(12));
  const plan = planTokenRebuild(next.map(t => ({ id: t.id, key: keyOf(t) })), current);
  assert.deepEqual(plan.build, ['t3', 't12']);
  assert.deepEqual(plan.drop, ['t11']);
  assert.equal(plan.keep.length, 10);
});

test('what a sprite draws: its picture, hit points, conditions, name, size and the viewer\'s view; not its square or its stat block', () => {
  const t = base(1);
  assert.equal(tokenVisualKey(t), tokenVisualKey({ ...t, x: 30, y: 40, floor: 0 }));
  assert.equal(tokenVisualKey(t), tokenVisualKey({ ...t, monsterData: '{}', gmNotes: 'ambush', usedPowers: { Spear: true } }));
  for (const change of [{ currentHp: 3 }, { tempHp: 5 }, { name: 'Boss' }, { size: 'large' }, { imageUrl: 'https://example.test/b.png' },
    { activeConditions: [{ conditionId: 'dazed', duration: { type: 'saveEnds' }, source: '' }] }, { hidden: true }, { markedBy: 'Kael' }]) {
    assert.notEqual(tokenVisualKey(t), tokenVisualKey({ ...t, ...change }), JSON.stringify(change));
  }
  // The viewer's state on the table and the viewer's settings both reach the key.
  assert.notEqual(keyOf(t), keyOf(t, { selected: true }));
  assert.notEqual(keyOf(t), keyOf(t, { flanked: true }));
  assert.notEqual(tokenDrawKey(ctx, {}, t), tokenDrawKey(JSON.stringify([64, true, 'uid', {}, {}]), {}, t));
  assert.equal(keyOf(t, { selected: false }), keyOf(t), 'a false flag is no flag');
});

test('a token\'s data: art is keyed by a short hash, not carried whole', () => {
  const art = `data:image/png;base64,${'A'.repeat(200_000)}`;
  const key = tokenVisualKey({ ...base(0), imageUrl: art });
  assert.ok(key.length < 2_000, `key is ${key.length} chars`);
  assert.notEqual(shortHash(art), shortHash(`${art.slice(0, -1)}B`));
});

// ── Wiring (source pins) ─────────────────────────────────────────────────────────────────────────────────────────────

const eng = readFileSync(new URL('../../packages/client/src/engine/MapEditorEngine.ts', import.meta.url), 'utf8');
const rebuild = eng.slice(eng.indexOf('async rebuildTokens('), eng.indexOf('private stackSlotById'));

test('source: the rebuild keeps unchanged sprites and swaps only after the builds are in', () => {
  // No sprite is destroyed before the await: the removal sweep comes after the builds and the stale-run check.
  const awaitAt = rebuild.indexOf('await Promise.all(toBuild.map(');
  const staleAt = rebuild.indexOf('if (gen !== this.tokenRebuildGen');
  const sweepAt = rebuild.indexOf('for (const child of [...this.tokenLayer.children])');
  assert.ok(awaitAt > 0 && staleAt > awaitAt && sweepAt > staleAt, 'build, then the stale check, then the sweep');
  assert.doesNotMatch(rebuild.slice(0, awaitAt), /\.destroy\(/, 'nothing is destroyed before the builds are in');
  assert.match(rebuild, /const kept = new Set\(planTokenRebuild\(keyed, this\.tokenDrawKeys\)\.keep\);/);
  // A superseded run destroys only what it built, never a kept sprite.
  assert.match(rebuild, /for \(const c of built\) c\.destroy\(\{ children: true \}\); return;/);
});

test('source: token art is decoded once per picture and a failed load is forgotten', () => {
  assert.match(eng, /private tokenTextures = new Map<string, Promise<Texture>>\(\);/);
  assert.match(eng, /const texture = await this\.tokenTexture\(token\.imageUrl\);/);
  assert.match(eng, /load\.catch\(\(\) => \{ if \(this\.tokenTextures\.get\(url\) === load\) this\.tokenTextures\.delete\(url\); \}\);/);
});
