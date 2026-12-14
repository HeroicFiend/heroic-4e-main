import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PREVIEW_CACHE_LIMIT,
  previewSignature,
  previewSignatureForCommand,
  putPreview,
  redactLegalityForParty,
} from '../../packages/client/src/components/proving/partnerPreview.ts';
import type { Command, Legality, PerTargetPreview } from '../../packages/shared/src/combat/types.ts';

/**
 * The co-op seat's exact previews (Session F, PLAYER-EXPERIENCE §16).
 *
 * A seat writes a preview intent, the host runs `propose()` and stamps the
 * `Legality` back. Three things must be right and are unit-testable without
 * Firestore: the cache key (a preview is only true for one round and one
 * turn), what the party may see (§19: never an enemy's defense number), and
 * the cache's eviction.
 */

// ── Signatures ─────────────────────────────────────────────────────────

test('signature ignores target order but not the target set', () => {
  const a = previewSignature({ powerId: 'p1', targetIds: ['g2', 'g1'], round: 3, turnId: 'me' });
  const b = previewSignature({ powerId: 'p1', targetIds: ['g1', 'g2'], round: 3, turnId: 'me' });
  const c = previewSignature({ powerId: 'p1', targetIds: ['g1'], round: 3, turnId: 'me' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('signature separates round and turn — cover and CA move with both', () => {
  const base = { powerId: 'p1', targetIds: ['g1'], turnId: 'me' };
  assert.notEqual(
    previewSignature({ ...base, round: 3 }),
    previewSignature({ ...base, round: 4 }),
  );
  assert.notEqual(
    previewSignature({ powerId: 'p1', targetIds: ['g1'], round: 3, turnId: 'me' }),
    previewSignature({ powerId: 'p1', targetIds: ['g1'], round: 3, turnId: 'goblin' }),
  );
});

test('signature separates power and manual overrides, order-independently', () => {
  const round = 1, turnId = 'me';
  assert.notEqual(
    previewSignature({ powerId: 'p1', targetIds: ['g1'], round, turnId }),
    previewSignature({ powerId: 'p2', targetIds: ['g1'], round, turnId }),
  );
  const on = previewSignature({ powerId: 'p1', targetIds: ['g1'], manualOverrides: { m1: 'on' }, round, turnId });
  const off = previewSignature({ powerId: 'p1', targetIds: ['g1'], manualOverrides: { m1: 'off' }, round, turnId });
  const none = previewSignature({ powerId: 'p1', targetIds: ['g1'], round, turnId });
  assert.notEqual(on, off);
  assert.notEqual(on, none);
  // Key insertion order must not change the signature.
  assert.equal(
    previewSignature({ powerId: 'p1', manualOverrides: { b: 'on', a: 'off' }, round, turnId }),
    previewSignature({ powerId: 'p1', manualOverrides: { a: 'off', b: 'on' }, round, turnId }),
  );
});

test('an object target keys separately from a creature target', () => {
  assert.notEqual(
    previewSignature({ powerId: 'p1', objectId: 'ward', round: 1, turnId: 'me' }),
    previewSignature({ powerId: 'p1', targetIds: ['ward'], round: 1, turnId: 'me' }),
  );
});

test('only Attack and AttackObject get a signature', () => {
  const attack: Command = { type: 'Attack', actorId: 'me', powerId: 'p1', targetIds: ['g1'] };
  const object: Command = { type: 'AttackObject', actorId: 'me', powerId: 'p1', objectId: 'ward' };
  const move: Command = { type: 'EndTurn', actorId: 'me' };
  assert.equal(typeof previewSignatureForCommand(attack, 2, 'me'), 'string');
  assert.equal(typeof previewSignatureForCommand(object, 2, 'me'), 'string');
  assert.equal(previewSignatureForCommand(move, 2, 'me'), null);
});

test('an Attack command signs the same as its parts', () => {
  const cmd: Command = {
    type: 'Attack', actorId: 'me', powerId: 'p1', targetIds: ['g2', 'g1'],
    options: { manualOverrides: { m1: 'on' } },
  };
  assert.equal(
    previewSignatureForCommand(cmd, 5, 'me'),
    previewSignature({ powerId: 'p1', targetIds: ['g1', 'g2'], manualOverrides: { m1: 'on' }, round: 5, turnId: 'me' }),
  );
});

// ── Redaction (§19: no enemy defense number anywhere) ──────────────────

function perTarget(id: string): PerTargetPreview {
  return {
    targetId: id,
    attackBonus: 9,
    terms: [{ label: 'Strength', value: 4 }],
    conditionals: [{ id: 'm1', label: 'Weapon Focus', applies: 'manual', reason: 'you decide', value: 1 }],
    vs: 'ref',
    cover: 'none',
    concealment: 'none',
    ca: false,
    caReasons: [],
    defenseValue: 15,
    hitOn: 6,
  };
}

function legality(targets: string[]): Legality {
  return {
    legal: true,
    reasons: [],
    cost: { action: 'standard' },
    provokes: [],
    preview: { legalTargets: targets, perTarget: targets.map(perTarget) },
  };
}

test('enemy targets lose defenseValue and hitOn; own side keeps them', () => {
  const out = redactLegalityForParty(legality(['goblin', 'cleric']), id => id === 'cleric');
  const per = out.preview?.perTarget ?? [];
  const goblin = per.find(p => p.targetId === 'goblin');
  const cleric = per.find(p => p.targetId === 'cleric');
  assert.ok(goblin && cleric);
  assert.equal(goblin.defenseValue, undefined);
  assert.equal(goblin.hitOn, undefined);
  assert.equal(cleric.defenseValue, 15);
  assert.equal(cleric.hitOn, 6);
});

test('redaction keeps everything the party may see', () => {
  const out = redactLegalityForParty(legality(['goblin']), () => false);
  const p = out.preview?.perTarget?.[0];
  assert.ok(p);
  assert.equal(p.attackBonus, 9);
  assert.equal(p.vs, 'ref');
  assert.deepEqual(p.terms, [{ label: 'Strength', value: 4 }]);
  // The conditional's stable id is what `manualOverrides` is keyed by: it
  // must survive, or the seat's Auto/On/Off toggle reaches nothing.
  assert.equal(p.conditionals[0]?.id, 'm1');
  assert.deepEqual(out.preview?.legalTargets, ['goblin']);
  assert.equal(out.legal, true);
});

test('redaction does not mutate the host\'s own Legality', () => {
  const src = legality(['goblin']);
  redactLegalityForParty(src, () => false);
  assert.equal(src.preview?.perTarget?.[0]?.defenseValue, 15);
});

test('a Legality with nothing to redact is returned as-is', () => {
  const bare: Legality = { legal: false, reasons: ['out of range'], cost: { action: 'none' }, provokes: [] };
  assert.equal(redactLegalityForParty(bare, () => false), bare);
  const allOwn = legality(['cleric']);
  assert.equal(redactLegalityForParty(allOwn, () => true), allOwn);
});

test('a preview that never carried the numbers survives untouched', () => {
  const leg = legality(['goblin']);
  delete leg.preview!.perTarget![0].defenseValue;
  delete leg.preview!.perTarget![0].hitOn;
  assert.equal(redactLegalityForParty(leg, () => false), leg);
});

// ── Cache merge ────────────────────────────────────────────────────────

test('putPreview returns a new map and keeps the old one intact', () => {
  const a = new Map<string, Legality | null>();
  const b = putPreview(a, 'k1', legality(['g1']));
  assert.notEqual(a, b);
  assert.equal(a.size, 0);
  assert.equal(b.size, 1);
  assert.ok(b.get('k1'));
});

test('putPreview stores a null answer (a host that did not answer)', () => {
  const cache = putPreview(new Map(), 'k1', null);
  assert.equal(cache.has('k1'), true);
  assert.equal(cache.get('k1'), null);
});

test('putPreview evicts the oldest signature past the limit', () => {
  let cache = new Map<string, Legality | null>();
  for (let i = 0; i < PREVIEW_CACHE_LIMIT + 3; i += 1) cache = putPreview(cache, `k${i}`, null);
  assert.equal(cache.size, PREVIEW_CACHE_LIMIT);
  assert.equal(cache.has('k0'), false);
  assert.equal(cache.has('k2'), false);
  assert.equal(cache.has(`k${PREVIEW_CACHE_LIMIT + 2}`), true);
});

test('re-answering a signature refreshes it rather than aging it out', () => {
  let cache = putPreview(new Map(), 'keep', null, 3);
  cache = putPreview(cache, 'a', null, 3);
  cache = putPreview(cache, 'keep', legality(['g1']), 3);
  cache = putPreview(cache, 'b', null, 3);
  cache = putPreview(cache, 'c', null, 3);
  assert.equal(cache.size, 3);
  assert.equal(cache.has('keep'), true);
  assert.equal(cache.has('a'), false);
});
