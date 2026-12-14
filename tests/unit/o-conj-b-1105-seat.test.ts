/**
 * Lane O-CONJ-B (0.8.351 — a user's psion; owed from F-CONJ and O-CONJ-A): the seat's half.
 *
 *  - Shaped Consciousness's fragment sees for its owner's seat: `fogViewerIds` names its token beside the hero's, and the
 *    delve's own token for it carries vision;
 *  - an enemy's attackable conjuration is a target the Targets panel takes (its token), the roll is `AttackConjuration`;
 *  - a keybearer of mine that can be expended is a chip with an "Expend" control (`ExpendConjuration`);
 *  - an augmentable placed card (Void Shard) offers its tiers in the place pane, and the tier rides the placing;
 *  - a card with no sheet number for its attack (Static Mote's child, Void Shard's Augment 1) borrows a sibling's.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONJURATION_TOKEN_PREFIX, conjurationTokenId, fogViewerIds } from '../../packages/client/src/utils/seatVisibility.ts';
import { attackableConjurationTargets, conjurationAttackCommand, conjurationExpendChips, conjurationTargetCard } from '../../packages/client/src/components/proving/conjurationTargets.ts';
import { placeCommandOf } from '../../packages/client/src/components/proving/placePick.ts';
import { siblingAttackBonus } from '../../packages/client/src/proving/siblingAttackBonus.ts';

const live = { dead: false } as never;
const view = {
  combatants: [
    { id: 'psion', side: 'party', status: live },
    { id: 'fighter', side: 'party', status: live },
    { id: 'shaman', side: 'enemy', status: live },
  ],
  conjurations: [
    { id: 'cj-1', label: 'Shaped Consciousness', cells: ['9,5'], ownerId: 'psion', attackable: true, seesFrom: true },
    { id: 'cj-2', label: 'spirit companion', cells: ['12,5'], ownerId: 'shaman', attackable: true, companion: 'spirit' },
    { id: 'cj-3', label: 'Call Forth the Seven Keys 1', cells: ['4,4'], ownerId: 'psion', canExpend: true },
  ],
} as never;

test('the fragment sees for its owner\'s seat: its token is among the fog\'s viewers (a table seat)', () => {
  const ids = fogViewerIds({ view, mine: new Set(['psion']), seesAll: false }, { perSeat: true })!;
  assert.ok(ids.has('psion'));
  assert.ok(ids.has(conjurationTokenId('cj-1')), [...ids].join(', '));
  assert.equal(conjurationTokenId('cj-1'), `${CONJURATION_TOKEN_PREFIX}cj-1`);
  const fighterSeat = fogViewerIds({ view, mine: new Set(['fighter']), seesAll: false }, { perSeat: true })!;
  assert.equal(fighterSeat.has(conjurationTokenId('cj-1')), false, 'another seat does not see from my fragment');
  assert.equal(fogViewerIds({ view, mine: new Set(['psion']), seesAll: false }, { perSeat: false }), null, 'a delve keeps its party rule (the token carries vision)');
});

test('an enemy\'s attackable conjuration is a target; my own is not; the roll is AttackConjuration', () => {
  const ts = attackableConjurationTargets(view, 'psion');
  assert.deepEqual(ts.map(t => t.conjurationId), ['cj-2']);
  assert.equal(ts[0].tokenId, conjurationTokenId('cj-2'));
  assert.deepEqual(conjurationAttackCommand('psion', 'mind-thrust', ts[0]), { type: 'AttackConjuration', actorId: 'psion', powerId: 'mind-thrust', conjurationId: 'cj-2' });
  const card = conjurationTargetCard(ts[0], { legal: false, reasons: ['no line of effect to spirit companion'] });
  assert.equal(card.legal, false);
  assert.equal(card.whyNot, 'no line of effect to spirit companion');
  assert.deepEqual(attackableConjurationTargets(view, 'shaman').map(t => t.conjurationId), ['cj-1'], 'the shaman may attack the fragment');
});

test('a keybearer I can expend is a chip whose control says Expend', () => {
  const chips = conjurationExpendChips(view, 'psion');
  assert.equal(chips.length, 1);
  assert.equal(chips[0].id, 'expend:cj-3');
  assert.equal(chips[0].endLabel, 'Expend');
  assert.equal(chips[0].canEnd, 'free');
  assert.equal(conjurationExpendChips(view, 'fighter').length, 0);
});

test('the augment tier picked in the place pane rides the placing', () => {
  const pick = { powerId: 'vs', actorId: 'psion', name: 'Void Shard', range: 10, squares: [], picked: [{ x: 10, y: 6 }] } as never;
  assert.deepEqual(placeCommandOf(pick, 'Attack', { augment: 1 }), { type: 'Attack', actorId: 'psion', powerId: 'vs', targetIds: [], origin: { x: 10, y: 6 }, cells: [{ x: 10, y: 6 }], options: { augment: 1 } });
  assert.deepEqual(placeCommandOf(pick, 'Attack'), { type: 'Attack', actorId: 'psion', powerId: 'vs', targetIds: [], origin: { x: 10, y: 6 }, cells: [{ x: 10, y: 6 }] });
});

test('a card with no sheet number borrows a sibling\'s: same ability, same implement keyword, inline bonus and restored riders taken out', () => {
  const mind = { id: 'mt', name: 'Mind Thrust', keywords: ['Implement', 'Psionic'], attackLine: 'Intelligence vs. Will', computedAttackBonus: 7, bakedAttackRiders: [{ riderIndex: 0, source: 'x', value: 1, runtimeRestored: true }] };
  const kin = { id: 'k', name: 'Kinetic Trawl', keywords: ['Implement', 'Psionic'], attackLine: 'Intelligence vs. Fortitude', computedAttackBonus: 6 };
  const plus2 = { id: 'p', name: 'Forceful Push', keywords: ['Implement'], attackLine: 'Intelligence + 2 vs. Reflex', computedAttackBonus: 8 };
  const weapon = { id: 'w', name: 'Club', keywords: ['Weapon'], attackLine: 'Intelligence vs. AC', computedAttackBonus: 3 };
  const powers = [mind, kin, plus2, weapon] as never;
  assert.equal(siblingAttackBonus(powers, 'Intelligence vs. Reflex', ['Augmentable', 'Implement', 'Psionic']), 6);
  assert.equal(siblingAttackBonus(powers, 'Intelligence + 1 vs. Reflex', ['Implement']), 7);
  assert.equal(siblingAttackBonus(powers, 'Charisma vs. Reflex', ['Implement']), null, 'no Charisma sibling');
  assert.equal(siblingAttackBonus(powers, 'Intelligence vs. Reflex', []), null, 'neither implement nor weapon');
});

test('VttPage: the Targets panel and the roll take an enemy\'s conjuration; the End control expends a keybearer; the place pane offers augments; the fragment\'s token sees', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /const cjTargets = attackableConjurationTargets\(v, me\.id\);/);
  assert.match(src, /\? await provingSend\(conjurationAttackCommand\(me\.id, vp\.id, cjTarget\)\)/);
  assert.match(src, /effectId\.startsWith\('expend:'\)\s*\n\s*\? await provingSend\(\{ type: 'ExpendConjuration'/);
  assert.match(src, /:augment="provingPlaceAugmentModel"/);
  // 0.8.353 (O-CONJ-D): any party member's seeing fragment (`eye`) — mine included — carries vision.
  assert.match(src, /visionRange: eye \? provingConjVision\(\) : 0,/);
  assert.match(src, /\.\.\.conjurationExpendChips\(v, me\.id\)/);
  // The arm-free rule (delve-feed tests eval the case arms): the conjuration target card is a helper, not inline.
  assert.match(src, /function provingConjurationTargetCard\(/);
});
