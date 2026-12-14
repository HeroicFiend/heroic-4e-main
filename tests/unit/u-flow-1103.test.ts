/**
 * U-FLOW (everything release 1103) — the delve flow pass, the pure halves:
 *  - the Targets panel's primary button as a state machine (Choose targets → Roll vs N → busy), and the seat's
 *    last word before a Roll leaves (nxVdq4LT, zgAdnloJ, ibHSVUm4; a user's six "choose a target" refusals);
 *  - what a combat drag spends: the open move continues, a fresh move is quiet, the standard asks "Use anyway"
 *    (pYRec7PL, hr4UVreX);
 *  - the log panel's rows: one attack one row across split entries, riders under their swing, one rest (0.8.309,
 *    ZZyFbmlO, Session G);
 *  - one flash per attack; the docked banner rule (iVg9UzWNZlzKN0uEwGWS #4); the legend in play (NYbTJDuf);
 *  - the sheet's attack terms itemised in the Target panel (Session G owed); the creature model (NrlHWRwA);
 *  - the tablet tabs (Session G owed).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CombatLogEntry } from '@heroic4e/shared';
import {
  bannerDocks, creatureNowFromView, fireGate, itemiseAttackTerms, legendInPlay, MAP_LEGEND, mergeResultBeats,
  primaryButtonState, rollRefusal, type BannerBeat,
} from '../../packages/client/src/components/proving/engineUi.ts';
import { dragSpend } from '../../packages/client/src/components/proving/delveFlowUi.ts';
import { attackIdOfEntry, foldedTotal, groupLogRows, riderLine } from '../../packages/client/src/utils/delveLogRows.ts';
import { effectChipText, nowCount } from '../../packages/client/src/components/proving/creatureNow.ts';
import { tabFor, tabletTabsActive } from '../../packages/client/src/composables/useDelvePanelTabs.ts';

// ── 1. The primary button ──────────────────────────────────────────────────

const attack = { kind: 'attack' as const, usable: true, whyNot: null, targetFilter: 'enemy' };
const gateIn = { power: attack, inCombat: true, isTurn: true, targetCount: 0, maxTargets: 1, needsTemplate: false, illegalWhy: null };

test('nothing marked: the button reads Choose targets, off, with the tap hint as the reason', () => {
  const g = fireGate(gateIn);
  assert.deepEqual(g, { canRoll: false, whyNot: 'Tap a target on the map.', rollLabel: 'Choose targets' });
  const st = primaryButtonState(g, true, false);
  assert.equal(st.state, 'chooseTargets');
  assert.equal(st.enabled, false);
  assert.equal(st.why, 'Tap a target on the map.');
});

test('a target marked: Roll vs 1 target, on; two on a one-target card: blocked with the reason, label kept', () => {
  const one = fireGate({ ...gateIn, targetCount: 1 });
  assert.deepEqual(primaryButtonState(one, true, false), { state: 'ready', label: 'Roll vs 1 target', enabled: true, why: null });
  const two = primaryButtonState(fireGate({ ...gateIn, targetCount: 2 }), true, false);
  assert.equal(two.state, 'blocked');
  assert.equal(two.label, 'Roll vs 2 targets');
  assert.equal(two.why, 'This power takes 1 target.');
});

test('off-turn with nothing marked says whose turn it is, not "choose targets"', () => {
  const g = fireGate({ ...gateIn, isTurn: false });
  assert.equal(g.rollLabel, 'Roll vs 0 targets');
  assert.equal(primaryButtonState(g, true, false).state, 'blocked');
  assert.equal(g.whyNot, "It isn't your turn.");
});

test('a no-target card keeps Use; busy wins over everything; no power reads Roll', () => {
  const self = fireGate({ ...gateIn, power: { kind: 'utility' as never, usable: true, whyNot: null, selfTargets: true } });
  assert.equal(self.rollLabel, 'Use');
  assert.equal(primaryButtonState(self, true, false).state, 'ready');
  assert.equal(primaryButtonState(fireGate({ ...gateIn, targetCount: 1 }), true, true).state, 'busy');
  assert.equal(primaryButtonState(fireGate({ ...gateIn, power: null }), false, false).label, 'Roll');
});

test('the Roll the gate closed never leaves the seat', () => {
  assert.equal(rollRefusal({ canRoll: false, whyNot: 'Tap a target on the map.' }), 'Tap a target on the map.');
  assert.equal(rollRefusal({ canRoll: true, whyNot: null }), null);
  assert.equal(rollRefusal(null), 'Choose a power first.');
});

// ── 3. What a drag spends (the continue-move rule) ─────────────────────────

test('a drag inside the open move action continues it, and says what is left', () => {
  const r = dragSpend({ legal: true, action: 'none', squares: 2 }, { inCombat: true, doubleMoveAgreed: false, remainingAfter: 1 });
  assert.deepEqual(r, { kind: 'continue', note: '1 square left in this move.' });
});

test('a fresh move action is spent quietly; out of combat nothing is asked', () => {
  assert.equal(dragSpend({ legal: true, action: 'move', squares: 2 }, { inCombat: true, doubleMoveAgreed: false }).kind, 'move');
  assert.equal(dragSpend({ legal: true, action: 'standard', squares: 2 }, { inCombat: false, doubleMoveAgreed: false }).kind, 'other');
});

test('a drag the standard action pays for asks first — "Use anyway", Stay the default', () => {
  const r = dragSpend({ legal: true, action: 'standard', squares: 3 }, { inCombat: true, doubleMoveAgreed: false });
  assert.equal(r.kind, 'standard');
  if (r.kind !== 'standard') return;
  assert.match(r.prompt.title, /spend your standard action/);
  assert.deepEqual(r.prompt.options.map(o => o.label), ['Use anyway', 'Stay']);
  assert.equal(r.prompt.options.find(o => o.primary)?.key, 'no');
  // A double move the seat already agreed to is not asked twice; an illegal drag is not asked at all.
  assert.equal(dragSpend({ legal: true, action: 'standard', squares: 9 }, { inCombat: true, doubleMoveAgreed: true }).kind, 'other');
  assert.equal(dragSpend({ legal: false, action: 'standard', squares: 9 }, { inCombat: true, doubleMoveAgreed: false }).kind, 'other');
});

// ── 7, 8, 10. The log rows ─────────────────────────────────────────────────

const base = { createdBy: 'u', round: 2 } as const;
const swing = (id: string, ts: number, ref: string, outcome: 'hit' | 'miss', dmg: number | null): CombatLogEntry => ({
  ...base, id, ts, kind: 'power', actor: { name: 'Ash', side: 'pc' }, power: { name: 'Twin Strike' },
  targets: [{ name: 'Goblin', tokenId: 'g1', side: 'enemy', outcome, damage: dmg ? { total: dmg } : null, ref }],
});

test('two entries of one attack (split by a window) are one row, each target filed under its own entry', () => {
  const rows = groupLogRows([swing('e2', 2000, 'atk7#1', 'hit', 9), swing('e1', 1000, 'atk7#0', 'miss', null)]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].entry.targets?.length, 2);
  assert.deepEqual(rows[0].sourceIds, ['e1', 'e2']);
  assert.equal(attackIdOfEntry(rows[0].entry), 'atk7');
  // Another attack by the same card stays its own row.
  assert.equal(groupLogRows([swing('e1', 1000, 'atk7#0', 'hit', 5), swing('e3', 3000, 'atk8#0', 'hit', 6)]).length, 2);
});

test('a rider written right after its swing sits under it, with the folded total', () => {
  const rider: CombatLogEntry = { ...base, id: 'r1', ts: 1001, kind: 'damage', actor: { name: 'Ash', side: 'pc' }, power: { name: 'Flurry of Blows' },
    targets: [{ name: 'Goblin', tokenId: 'g1', side: 'enemy', outcome: 'effect', damage: { total: 6 } }] };
  const rows = groupLogRows([swing('e1', 1000, 'atk7#0', 'hit', 11), rider]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].riders.length, 1);
  assert.equal(foldedTotal(rows[0]), 17);
  assert.equal(riderLine(rows[0].riders[0], t => t.name), 'Flurry of Blows — 6 damage to Goblin');
  // A damage line from a later batch (a zone tick a second on) is not a rider.
  assert.equal(groupLogRows([swing('e1', 1000, 'atk7#0', 'hit', 11), { ...rider, ts: 2500 }]).length, 2);
});

test("a partner's rest logged twice is one row", () => {
  const rest = (id: string, ts: number): CombatLogEntry => ({ ...base, id, ts, kind: 'rest', actor: { name: 'The dungeon' }, note: 'The party takes a short rest.' });
  assert.equal(groupLogRows([rest('a', 1000), rest('b', 1400)]).length, 1);
  assert.equal(groupLogRows([rest('a', 1000), rest('b', 1000 + 10 * 60_000)]).length, 2, 'a second rest later is its own');
});

test('one attack, one flash: a second result for the same attack joins the first', () => {
  const r = (rolls: number, tone: 'miss' | 'good'): BannerBeat => ({ kind: 'result', id: 'res-atk7', title: 'Ash — Twin Strike', sub: null, tone, holdMs: 2800,
    rolls: Array.from({ length: rolls }, () => ({ target: 'Goblin', natural: 12, total: 19, vs: 'AC', outcome: 'hit' })) as never });
  const m = mergeResultBeats(r(1, 'miss'), r(1, 'good'));
  assert.ok(m && m.kind === 'result');
  if (!m || m.kind !== 'result') return;
  assert.equal(m.rolls?.length, 2);
  assert.equal(m.tone, 'good');
  assert.equal(mergeResultBeats(r(1, 'miss'), { ...r(1, 'good'), id: 'res-atk8' } as BannerBeat), null);
});

// ── 5. The docked banner ────────────────────────────────────────────────────

test('a map pick or a long list docks beside the map; a two-button confirm and a flash stay put', () => {
  const decision = (kind: string): BannerBeat => ({ kind: 'decision', id: 'd', decision: { kind } as never, title: 't', sub: null, options: [], deadlineAt: null, deadlineMs: null, held: false, canHold: false });
  assert.equal(bannerDocks(decision('moveDestination'), false), true, 'Shadow Step: a teleport square is tapped on the map');
  assert.equal(bannerDocks(decision('forcedMoveDestination'), false), true);
  assert.equal(bannerDocks(decision('savePrompt'), false), false);
  assert.equal(bannerDocks(decision('savePrompt'), true), true, 'a long option list docks');
  assert.equal(bannerDocks({ kind: 'confirm', id: 'c', title: 'Double move?', sub: null, options: [] } as never, false), false);
  assert.equal(bannerDocks({ kind: 'result', id: 'r', title: 'x', sub: null, tone: 'good', holdMs: 1 }, true), false);
});

// ── 6. The legend in play ───────────────────────────────────────────────────

test('the legend leads with the markings on this map; the door tag and the target ring are always there', () => {
  const l = legendInPlay(['difficult', 'Difficult', 'cover']);
  assert.deepEqual(l.inPlay.map(x => x.label), ['Difficult', 'Cover', 'Door tag / OPEN pill', 'Ring on a token']);
  assert.equal(l.inPlay.length + l.elsewhere.length, MAP_LEGEND.length);
});

// ── 11. The attack terms itemised ───────────────────────────────────────────

test("the sheet's bonus opens into its parts when they add up to the engine's base", () => {
  const terms = [{ label: 'Cleave +8', value: 8, type: 'base' }, { label: 'combat advantage (flanking)', value: 2, type: 'situational' }];
  const out = itemiseAttackTerms(terms, [
    { label: 'Str modifier', value: 4 }, { label: 'half level', value: 1 }, { label: 'proficiency', value: 3 },
    { label: 'Weapon Expertise', value: 1, runtime: true },
  ]);
  assert.deepEqual(out.map(t => `${t.label} ${t.value}`), ['Str modifier 4', 'half level 1', 'proficiency 3', 'combat advantage (flanking) 2']);
});

test('parts that disagree with the roll never replace it — the base stays one term, its number said once', () => {
  const out = itemiseAttackTerms([{ label: 'Cleave +8', value: 8, type: 'base' }], [{ label: 'Str modifier', value: 4 }]);
  assert.deepEqual(out, [{ label: 'Cleave (sheet bonus)', value: 8, type: 'base' }]);
  assert.deepEqual(itemiseAttackTerms([{ label: 'Claw +6', value: 6, type: 'base' }], undefined), [{ label: 'Claw (sheet bonus)', value: 6, type: 'base' }]);
});

// ── 12. One target surface: the creature model ─────────────────────────────

test('what is on the creature now: clocks, sources, the mark, temp HP — enemy hit points withheld', () => {
  const names: Record<string, string> = { hero: 'Borin', orc: 'Orc Savage' };
  const now = creatureNowFromView({
    id: 'orc', name: 'Orc Savage', side: 'enemy', wound: 'bloodied', hp: 12, maxHp: 30, tempHp: 0,
    marks: { markedBy: 'hero' }, designations: { quarryOf: null, cursedBy: ['hero'] },
    conditions: [{ id: 'e1', kind: 'slowed', label: 'Slowed', sourceId: 'hero', durationLabel: 'save ends' }],
  } as never, id => (id ? names[id] ?? null : null));
  assert.equal(now.hp, undefined, 'an enemy keeps its numbers');
  assert.equal(now.markedBy, 'Borin');
  assert.deepEqual(now.designations, ['Cursed by Borin']);
  assert.deepEqual(now.effects, [{ label: 'Slowed', clock: 'save ends', source: 'Borin' }]);
  assert.equal(effectChipText(now.effects[0]), 'Slowed · save ends');
  assert.equal(effectChipText({ label: 'Dazed (save ends)', clock: 'save ends', source: null }), 'Dazed (save ends)');
  assert.equal(nowCount(now), 3);
});

// ── 9. Tablet tabs ──────────────────────────────────────────────────────────

test('768–899 px collapse the panels to tabs; the moment picks the tab', () => {
  assert.equal(tabletTabsActive(767), false);
  assert.equal(tabletTabsActive(820), true);
  assert.equal(tabletTabsActive(900), false);
  assert.equal(tabFor({ targetsOpen: false, myTurn: true }, { targetsOpen: true, myTurn: true }, 'hero'), 'targets');
  assert.equal(tabFor({ targetsOpen: true, myTurn: true }, { targetsOpen: false, myTurn: true }, 'targets'), 'hero');
  assert.equal(tabFor({ targetsOpen: false, myTurn: false }, { targetsOpen: false, myTurn: true }, 'room'), 'hero');
  assert.equal(tabFor({ targetsOpen: false, myTurn: true }, { targetsOpen: false, myTurn: true }, 'room'), null, 'the reader’s pick stands');
});
