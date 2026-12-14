/**
 * Lane O-CONJ-D (0.8.353 — the O-CONJ-A/-B leftovers): the seat's half.
 *
 *  - an enemy conjuration's Targets card carries the engine's roll preview (the attacker's bonus terms, combat advantage,
 *    cover, concealment) — no enemy defense, no "hits on", as a creature card — and a line saying what a blow does to it
 *    and about how much this hit deals (`PerTargetPreview.conjurationNote`); the panel renders that line;
 *  - in a delve another party member's seeing fragment lights the party's fog (`conjurationSeesForParty`), an enemy's
 *    does not; VttPage gives that token vision.
 *
 * Run: node --import tsx --test tests/unit/o-conj-d-1106-seat.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conjurationSeesForParty } from '../../packages/client/src/utils/seatVisibility.ts';
import { attackableConjurationTargets, conjurationTargetCard } from '../../packages/client/src/components/proving/conjurationTargets.ts';

const live = { dead: false } as never;
const view = {
  combatants: [
    { id: 'psion', side: 'party', status: live },
    { id: 'fighter', side: 'party', status: live },
    { id: 'shaman', side: 'enemy', status: live },
  ],
  conjurations: [
    { id: 'cj-1', label: 'Shaped Consciousness', cells: ['9,5'], ownerId: 'psion', attackable: true, seesFrom: true as const },
    { id: 'cj-2', label: 'Intellect Prism', cells: ['12,5'], ownerId: 'shaman', attackable: true, seesFrom: true as const },
  ],
} as never;

test('an enemy conjuration\'s card carries the roll preview and the damage line; its defense stays hidden', () => {
  const t = attackableConjurationTargets(view, 'fighter').find(x => x.conjurationId === 'cj-2')!;
  const card = conjurationTargetCard(t, {
    legal: true, reasons: [],
    preview: { perTarget: [{ targetId: 'cj-2', attackBonus: 7, terms: [{ label: 'Cleave +6', value: 6 }, { label: 'Bless', value: 1 }], conditionals: [], vs: 'ac', cover: 'none', concealment: 'partial', ca: false, caReasons: [], defenseValue: 18, hitOn: 11, conjurationNote: '30 hit points left · your hit: about 5–16 damage' }] },
  } as never);
  assert.equal(card.legal, true);
  assert.equal(card.preview?.attackBonus, 7);
  assert.equal(card.preview?.concealment, 'partial');
  assert.deepEqual(card.preview?.terms.map(x => x.label), ['Cleave +6', 'Bless']);
  assert.equal(card.preview?.defenseValue, undefined, 'an enemy\'s defense is not shown');
  assert.equal(card.preview?.hitOn, undefined);
  assert.equal(card.conjurationNote, '30 hit points left · your hit: about 5–16 damage');
});

test('a refused roll keeps the reason and shows no preview', () => {
  const t = attackableConjurationTargets(view, 'fighter').find(x => x.conjurationId === 'cj-2')!;
  const card = conjurationTargetCard(t, { legal: false, reasons: ['Intellect Prism is out of range'] });
  assert.equal(card.legal, false);
  assert.equal(card.whyNot, 'Intellect Prism is out of range');
  assert.equal(card.preview, null);
  assert.equal(card.conjurationNote, null);
});

test('the Targets panel renders the conjuration line', () => {
  const src = readFileSync('packages/client/src/components/proving/EngineTargetPanel.vue', 'utf8');
  assert.match(src, /v-if="t\.conjurationNote"[^>]*data-testid="target-conjuration-note">\{\{ t\.conjurationNote \}\}/);
});

test('delve fog: a party member\'s seeing fragment lights it whoever\'s seat it is; an enemy\'s does not; a dead owner\'s does not', () => {
  assert.equal(conjurationSeesForParty(view, (view as { conjurations: Array<{ ownerId: string; seesFrom?: true }> }).conjurations[0]), true);
  assert.equal(conjurationSeesForParty(view, (view as { conjurations: Array<{ ownerId: string; seesFrom?: true }> }).conjurations[1]), false, 'the enemy shaman\'s prism');
  assert.equal(conjurationSeesForParty(view, { ownerId: 'psion' }), false, 'a conjuration that does not see');
  const dead = { combatants: [{ id: 'psion', side: 'party', status: { dead: true } }] } as never;
  assert.equal(conjurationSeesForParty(dead, { ownerId: 'psion', seesFrom: true }), false);
});

test('VttPage gives a party member\'s seeing fragment vision and the PC flag the delve fog reads', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(src, /const eye = mine \? !!cj\.seesFrom : !!v && conjurationSeesForParty\(v, cj\);/);
  assert.match(src, /visionRange: eye \? provingConjVision\(\) : 0,\s*\n\s*isPlayerControlled: mine \|\| eye,/);
});
