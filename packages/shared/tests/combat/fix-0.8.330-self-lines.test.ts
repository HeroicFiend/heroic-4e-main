/**
 * 0.8.330 — the most-hit "needs a hand" lines about the USER, resources and movement (real-play telemetry since
 * 0.8.321: 28 delve runs; each line below printed as not automated when a hero used the card). Card text as the
 * compendium prints it; each rule reads a sentence SHAPE, and the corpus count for the shape is in the comment
 * beside the rule.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { encounter, evs, monster, pc, runner } from './harness.js';

const ctx = { level: 5, abilities: { str: 18, con: 14, dex: 16, int: 16, wis: 16, cha: 14 }, weaponDieExpr: '1d8' };

function compile(input: Partial<PcPowerInput> & { name: string }, change: Partial<typeof ctx> = {}) {
  return compilePcPower({
    id: input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: [], className: null,
    target: 'One creature', attackLine: null, hitLine: null, missLine: null, effectLine: null,
    specialLine: null, computedAttackBonus: 7, computedDamageExpression: null, targetDefense: 'AC',
    ...input,
  }, { ...ctx, ...change });
}

// ── 1. Great Cleave: "+ 1 damage for each enemy adjacent to you" ─────────────────────────────────────────────

const GREAT_CLEAVE = {
  name: 'Great Cleave', className: 'Barbarian', keywords: ['Primal', 'Weapon'], attackType: 'Close burst 1', rangeLine: 'Close burst 1',
  target: 'Each enemy in burst you can see', attackLine: 'Strength vs. AC',
  hitLine: '1[W] + Strength modifier damage + 1 damage for each enemy adjacent to you.',
};

test('Great Cleave: the trailing "+ 1 damage for each enemy adjacent to you" is an extra term counted per adjacent enemy', () => {
  const c = compile({ ...GREAT_CLEAVE, computedDamageExpression: '1d8+4' });
  assert.deepEqual(c.notAutomated, []);
  const extra = c.def.hit.find(e => e.kind === 'damage' && e.damage.extra);
  assert.ok(extra && extra.kind === 'damage');
  assert.equal(extra.damage.flat, 1);
  assert.deepEqual(extra.damage.per, { of: 'enemyAdjacentToSelf' });
});

test('the same leading-plus term with a type and no count (Storm Throw) is typed extra damage beside its rider', () => {
  const c = compile({
    name: 'Storm Throw', className: 'Warden', keywords: ['Lightning', 'Primal', 'Weapon'], attackType: 'Ranged 5', rangeLine: 'Ranged 5',
    attackLine: 'Strength vs. Fortitude', computedDamageExpression: '1d8+4',
    hitLine: '1[W] + Strength modifier damage + 1d8 lightning damage, and you gain resist 10 lightning until the end of your next turn.',
  });
  assert.deepEqual(c.notAutomated, []);
  const extra = c.def.hit.find(e => e.kind === 'damage' && e.damage.extra);
  assert.ok(extra && extra.kind === 'damage');
  assert.equal(extra.damage.dice, '1d8');
  assert.deepEqual(extra.damage.type, ['lightning']);
  assert.ok(c.def.hit.some(e => e.kind === 'resist' && e.value === 10));
});

test('Great Cleave in play: two enemies adjacent → each target takes the weapon roll + 4 + 2', () => {
  const cleave = compile({ ...GREAT_CLEAVE, computedDamageExpression: '1d8+4' }).def;
  const r = runner(encounter({
    combatants: [
      pc('barb', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [cleave] }),
      monster('a', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 60 }),
      monster('b', { pos: { x: 3, y: 4, elev: 0 }, maxHp: 60 }),
      monster('far', { pos: { x: 8, y: 8, elev: 0 }, maxHp: 60 }),
    ],
  }));
  r.start();
  r.d20(15, 15).die(8, 3, 3, 3, 3);
  const events = r.do({ type: 'UsePower', actorId: 'barb', powerId: cleave.id, targetIds: ['a', 'b'] });
  const dealt = evs(events, 'DamageApplied').filter(d => d.targetId === 'a' || d.targetId === 'b');
  assert.equal(dealt.length, 2, JSON.stringify(dealt));
  for (const d of dealt) assert.equal(d.amount, 3 + 4 + 2, JSON.stringify(d));
});

// ── 2. Healing Infusion: "you expend an infusion crafted with your Healing Infusion class feature" ────────────

const INFUSION_SPECIAL = 'You can use two Healing Infusion powers per encounter, but only one per round. At 16th level, you can use three Healing Infusion powers per encounter, but only one per round.';
const infusion = (name: string, effectLine: string) => ({
  name, className: 'Artificer', keywords: ['Arcane', 'Healing'], usage: 'Encounter (Special)', actionType: 'Minor Action',
  attackType: 'Close burst 5 (10 at 11th level, 15 at 21st level)', rangeLine: 'Close burst 5 (10 at 11th level, 15 at 21st level)',
  target: 'You or one ally in burst', computedAttackBonus: null, targetDefense: null, effectLine, specialLine: INFUSION_SPECIAL,
});
const CURATIVE = infusion('Healing Infusion: Curative Admixture', 'The target regains hit points equal to its healing surge value + your Wisdom modifier, and you expend an infusion crafted with your Healing Infusion class feature.');
const RESISTIVE = infusion('Healing Infusion: Resistive Formula', 'The target gains a +1 power bonus to AC until the end of the encounter, and you expend an infusion crafted with your Healing Infusion class feature. The target can end the bonus as a free action to gain temporary hit points equal to its healing surge value + your Constitution modifier.');
const SHIELDING = infusion('Healing Infusion: Shielding Elixir', 'The target gains resist 5 to one of the following damage types until the end of the encounter: cold, fire, force, lightning, necrotic, poison, radiant, or thunder.');

test('Healing Infusion cards share one budget named by their Special line; the expend clause is that draw', () => {
  for (const card of [CURATIVE, RESISTIVE, SHIELDING]) {
    const c = compile(card);
    assert.deepEqual(c.def.usage, { kind: 'encounter', uses: 2, pool: 'healing infusion' }, card.name);
    assert.ok(!c.notAutomated.some(n => /expend an infusion/i.test(n)), c.notAutomated.join(' | '));
  }
  assert.deepEqual(compile(CURATIVE, { level: 16 }).def.usage, { kind: 'encounter', uses: 3, pool: 'healing infusion' });
});

test('"you expend …" with no pool of that name stays noted (Force Spheres Attack)', () => {
  const c = compile({ name: 'Force Spheres Attack', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged 10', rangeLine: 'Ranged 10', attackLine: 'Intelligence vs. Reflex', hitLine: '1d8 + Intelligence modifier force damage.', effectLine: 'You expend one force sphere.' });
  assert.ok(c.notAutomated.some(n => /expend one force sphere/i.test(n)), c.notAutomated.join(' | '));
});

test('Resistive Formula: the +1 AC applies; the "end the bonus to gain temporary hit points" trade is reported, not paid at once', () => {
  const c = compile(RESISTIVE);
  assert.ok(c.def.effect.some(e => e.kind === 'defenseBonus' && e.value === 1));
  assert.ok(!c.def.effect.some(e => e.kind === 'heal'), JSON.stringify(c.def.effect));
  assert.ok(c.notAutomated.some(n => /can end the bonus as a free action to gain temporary hit points/i.test(n)), c.notAutomated.join(' | '));
});

test('in play: two infusions per encounter across the three cards, and only one of them per round', () => {
  const cur = compile(CURATIVE).def, res = compile(RESISTIVE).def, shi = compile(SHIELDING).def;
  const r = runner(encounter({
    combatants: [
      pc('art', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, surgeValue: 10, abilities: { str: 10, con: 14, dex: 12, int: 18, wis: 16, cha: 10 }, powers: [cur, res, shi] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 60 }),
    ],
  }));
  r.start();
  assert.equal(r.at('art').usage.pools?.['healing infusion'], 2);
  r.do({ type: 'UsePower', actorId: 'art', powerId: cur.id, targetIds: ['art'] });
  assert.equal(r.at('art').usage.pools?.['healing infusion'], 1);
  const again = r.check({ type: 'UsePower', actorId: 'art', powerId: res.id, targetIds: ['art'] });
  assert.equal(again.legal, false);
  assert.ok(again.reasons.some(x => /only one healing infusion power per round/.test(x)), again.reasons.join('; '));
  r.untilTurn('orc'); r.untilTurn('art');
  r.do({ type: 'UsePower', actorId: 'art', powerId: res.id, targetIds: ['art'] });
  assert.equal(r.at('art').usage.pools?.['healing infusion'], 0);
  r.untilTurn('orc'); r.untilTurn('art');
  const third = r.check({ type: 'UsePower', actorId: 'art', powerId: shi.id, targetIds: ['art'] });
  assert.equal(third.legal, false);
  assert.ok(third.reasons.some(x => /no healing infusion uses left/.test(x)), third.reasons.join('; '));
});

// ── 3. Unfettered Hunger: "you cannot spend healing surges to regain hit points" ─────────────────────────────

const UNFETTERED_HUNGER = {
  name: 'Unfettered Hunger', className: 'Vampire', keywords: ['Implement', 'Shadow'], usage: 'Daily', actionType: 'Standard Action',
  attackType: 'Close burst 1', rangeLine: 'Close burst 1', target: 'Each creature in the burst', attackLine: 'Dexterity vs. Reflex',
  hitLine: '2d10 + Dexterity modifier damage.', missLine: 'Half damage.',
  effectLine: 'Until the end of the encounter, you gain a +2 power bonus to attack rolls and a +4 power bonus to damage rolls, you can shift up to your speed as a move action, and you cannot spend healing surges to regain hit points.',
};

test('Unfettered Hunger compiles the surge ban as a restriction on the user for the encounter; "If the target cannot spend a healing surge" forbids nothing', () => {
  const c = compile(UNFETTERED_HUNGER);
  assert.ok(!c.notAutomated.some(n => /healing surges/i.test(n)), c.notAutomated.join(' | '));
  const r = c.def.effect.find(e => e.kind === 'restrict');
  assert.ok(r && r.kind === 'restrict');
  assert.deepEqual(r.forbids, ['spendSurges']);
  assert.equal(r.duration, 'encounter');
  assert.equal(r.who, 'self');
  const elixir = compile({ name: "Hero's Elixir", usage: 'Daily', actionType: 'Minor Action', attackType: 'Melee touch', rangeLine: 'Melee touch', target: 'You or one ally', computedAttackBonus: null, targetDefense: null,
    effectLine: 'The target spends one healing surge and is restored to the maximum number of hit points possible. If the target cannot spend a healing surge, the target instead regains hit points equal to his or her bloodied value.' });
  assert.ok(!elixir.def.effect.some(e => e.kind === 'restrict'), JSON.stringify(elixir.def.effect));
});

test('in play: under Unfettered Hunger a surge heal and second wind are refused; healing that spends no surge still lands', () => {
  const hunger = compile(UNFETTERED_HUNGER).def;
  const r = runner(encounter({
    combatants: [
      pc('vamp', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, surges: 2, surgeValue: 10, powers: [hunger] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'vamp', powerId: hunger.id, targetIds: ['orc'] });
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'vamp', effect: { kind: 'damage', damage: { flat: 20, type: [] } } });
  assert.equal(r.at('vamp').hp, 20);
  const sw = r.check({ type: 'SecondWind', actorId: 'vamp' });
  assert.equal(sw.legal, false);
  assert.ok(sw.reasons.some(x => /cannot spend healing surges/.test(x)), sw.reasons.join('; '));
  const word = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'vamp', effect: { kind: 'heal', surge: true, dice: '1d6' } });
  assert.equal(r.at('vamp').hp, 20, 'no surge, no heal');
  assert.equal(r.at('vamp').surges, 2, 'the surge stays on the sheet');
  assert.equal(evs(word, 'RestrictionRefused')[0]?.what, 'spendSurges');
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'vamp', effect: { kind: 'heal', amount: 5 } });
  assert.equal(r.at('vamp').hp, 25, 'a heal that spends no surge still lands');
});

// ── 4. Movement Techniques: "your speed + 2" and whom the move does not provoke ──────────────────────────────

const technique = (name: string, effectLine: string) => ({
  name: `${name} [Movement Technique]`, keywords: ['Full Discipline', 'Psionic'], usage: 'Encounter', actionType: 'Move Action',
  attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null, effectLine,
});
const OPEN_GATE = technique('Open the Gate of Battle', "You move your speed + 2. During this movement, you don't provoke opportunity attacks from the first enemy you move away from.");
const TWIN_THUNDERS = technique('Twin Thunders', "Choose one enemy adjacent to you and move your speed + 2. During this movement, you don't provoke opportunity attacks from that enemy.");
const AVALANCHE = technique('Strike the Avalanche', "You move your speed + 2. During this movement, you don't provoke opportunity attacks from prone enemies.");
const FEIGNED = technique('Feigned Opening', 'You move your speed + 2. You do not provoke opportunity attacks when moving away from enemies adjacent to you at the start of this movement.');

test('the techniques compile: speed + 2, and the exemption each names', () => {
  const eff = (card: ReturnType<typeof technique>) => { const c = compile(card); assert.deepEqual(c.notAutomated, [], card.name); return c.def.effect; };
  assert.deepEqual(eff(OPEN_GATE), [{ kind: 'move', squares: 'speed', plus: 2, who: 'self', noProvokeAmong: { first: true } }]);
  assert.deepEqual(eff(AVALANCHE), [{ kind: 'move', squares: 'speed', plus: 2, who: 'self', noProvokeAmong: { condition: 'prone' } }]);
  assert.deepEqual(eff(FEIGNED), [{ kind: 'move', squares: 'speed', plus: 2, who: 'self', noProvokeAmong: { adjacentAtStart: true } }]);
  // The enemy is the monk's pick, not the mover (it had walked the ENEMY).
  assert.deepEqual(eff(TWIN_THUNDERS), [{ kind: 'choose', who: 'oneAdjacentEnemy', then: [{ kind: 'move', squares: 'speed', plus: 2, who: 'self', noProvoke: 'target' }] }]);
});

test('"shift your speed + 4" (Another Day) carries its squares; a teleport "speed + 2" is reported', () => {
  const shift = compile({ name: 'Another Day', usage: 'Daily', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null, effectLine: 'You shift your speed + 4.' });
  assert.deepEqual(shift.def.effect, [{ kind: 'shift', squares: 'speed', plus: 4, who: 'self' }]);
  const port = compile({ name: 'Test Port', usage: 'Encounter', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null, effectLine: 'You teleport your speed + 2.' });
  assert.ok(port.notAutomated.some(n => /teleport your speed \+ 2/i.test(n)), port.notAutomated.join(' | '));
});

const pos = (r: ReturnType<typeof runner>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
const attackersOf = (events: ReturnType<ReturnType<typeof runner>['do']>) => evs(events, 'AttackDeclared').map(e => e.attackerId);

/** The monk at (5,5) between orcA (west) and orcB (east); a walk to (7,7) leaves orcA with its first step and orcB
 *  with its second. */
function monkWalk(card: ReturnType<typeof technique>, dest = { x: 7, y: 7 }, over: { proneB?: boolean; pickB?: boolean } = {}) {
  const def = compile(card).def;
  const r = runner(encounter({
    combatants: [
      pc('monk', { pos: { x: 5, y: 5, elev: 0 }, speed: 6, initiativeBonus: 30, maxHp: 60, controller: 'player:u', powers: [def] }),
      monster('orcA', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
      monster('orcB', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
    ],
    options: { autoPlayerReactions: false, reactionWindowMs: 0 },
  }));
  r.start();
  if (over.proneB) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orcB', effect: { kind: 'knockProne' } });
  r.do({ type: 'UsePower', actorId: 'monk', powerId: def.id });
  const pick = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget' && x.forId === 'monk');
  if (pick) r.do({ type: 'ChooseTarget', actorId: 'monk', decisionId: pick.id, targetId: over.pickB ? 'orcB' : 'orcA' });
  const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination' && x.forId === 'monk');
  assert.ok(d && d.kind === 'moveDestination', `the destination window opened: ${r.state.pendingDecisions.map(x => x.kind).join(',')}`);
  assert.equal(d.squares, 8, 'speed 6 + 2');
  r.d20(1, 1);
  const events = r.do({ type: 'ChooseMoveDestination', actorId: 'monk', decisionId: d.id, cell: dest });
  return { r, events };
}

test('Open the Gate of Battle: the first enemy moved away from is not provoked, the next one is', () => {
  const { r, events } = monkWalk(OPEN_GATE);
  assert.deepEqual(pos(r, 'monk'), { x: 7, y: 7 });
  assert.deepEqual(attackersOf(events), ['orcB']);
});

test('Strike the Avalanche: a prone enemy is not provoked, a standing one is', () => {
  const { events } = monkWalk(AVALANCHE, { x: 7, y: 7 }, { proneB: true });
  assert.deepEqual(attackersOf(events), ['orcA']);
});

test('Feigned Opening: enemies adjacent at the start are not provoked', () => {
  const { r, events } = monkWalk(FEIGNED);
  assert.deepEqual(pos(r, 'monk'), { x: 7, y: 7 });
  assert.deepEqual(attackersOf(events), []);
});

test('Twin Thunders: the monk walks (not the enemy) and the enemy it picked is not provoked', () => {
  const { r, events } = monkWalk(TWIN_THUNDERS, { x: 7, y: 7 }, { pickB: true });
  assert.deepEqual(pos(r, 'monk'), { x: 7, y: 7 });
  assert.deepEqual(pos(r, 'orcB'), { x: 6, y: 5 }, 'the picked enemy stays put');
  assert.deepEqual(attackersOf(events), ['orcA']);
});

// ── 5. "… and make the following attack at any point during the move" ────────────────────────────────────────

const TUMBLING_STRIKE = {
  name: 'Tumbling Strike', className: 'Rogue', keywords: ['Martial', 'Weapon'], actionType: 'Minor Action', attackType: 'Melee 1', rangeLine: 'Melee 1',
  attackLine: 'Dexterity vs. AC', hitLine: '3[W] + Dexterity modifier damage.', computedDamageExpression: '3d4+4',
  effectLine: 'You shift your speed and make the following attack at any point during the shift. During this shift, you can shift through squares occupied by enemies and you ignore difficult terrain.',
};
const RUNNING_SLASH = {
  name: 'Running Slash', className: 'Guttersnipe', keywords: ['Martial', 'Weapon'], attackType: 'Melee 1', rangeLine: 'Melee 1',
  attackLine: 'Primary ability vs. Reflex', hitLine: '1[W] + Strength modifier damage, and the target is slowed until the end of your next turn.', computedDamageExpression: '1d8+4',
  effectLine: 'You move up to your speed and make the following attack at any point during your move. This movement does not provoke an opportunity attack from the target.',
};

test('the move comes before the attack (made where it ends), and the rest of the "any point" is said', () => {
  for (const card of [TUMBLING_STRIKE, RUNNING_SLASH]) {
    const c = compile(card);
    assert.ok(!c.notAutomated.some(n => /any point/i.test(n)), `${card.name}: ${c.notAutomated.join(' | ')}`);
    // 0.8.351 (O-ITEMS): the rest of the move after the attack is the card's Effect line (`remainder`), not a note.
    assert.ok(!c.notAutomated.some(n => /moving on after the attack/.test(n)) && c.def.effect.some(e => (e.kind === 'shift' || e.kind === 'move') && e.remainder), card.name);
    const mv = c.def.before?.[0];
    assert.ok(mv && (mv.kind === 'shift' || mv.kind === 'move') && mv.squares === 'speed' && mv.timing === 'before', `${card.name}: ${JSON.stringify(c.def.before)}`);
  }
  assert.equal((compile(RUNNING_SLASH).def.before?.[0] as { noProvoke?: unknown }).noProvoke, 'target');
  // "…the following attack three times, each time against a different target" is several attacks: left alone.
  const sky = compile({ name: 'Celestial Skirmish', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', attackLine: 'Wisdom vs. AC', hitLine: '1[W] + Wisdom modifier damage.',
    effectLine: 'You fly your speed + 2. During this movement, you gain a +6 bonus to AC against opportunity attacks. At any point during the movement, you can make the following attack three times, each time against a different target.' });
  assert.equal(sky.def.before, undefined);
});

test('Tumbling Strike in play: the rogue shifts to the orc and strikes it, with no opportunity attack', () => {
  const ts = compile(TUMBLING_STRIKE).def;
  const r = runner(encounter({
    combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, speed: 6, initiativeBonus: 20, powers: [ts] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, maxHp: 60 }),
      monster('guard', { pos: { x: 2, y: 3, elev: 0 }, maxHp: 60 }),
    ],
  }));
  r.start();
  r.d20(15);
  const events = r.do({ type: 'UsePower', actorId: 'rogue', powerId: ts.id, targetIds: ['orc'] });
  const at = r.at('rogue').pos;
  assert.ok(Math.max(Math.abs(at.x - 6), Math.abs(at.y - 2)) === 1, `the rogue ends beside the orc: ${JSON.stringify(at)}`);
  assert.deepEqual(evs(events, 'AttackDeclared').map(e => e.attackerId), ['rogue'], 'a shift provokes nothing');
  assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'));
});

// ── 6. Adept's Insight: "You add 1 to the triggering roll" ───────────────────────────────────────────────────

const ADEPTS_INSIGHT = {
  name: "Adept's Insight", className: 'Noble Adept', keywords: ['Psionic'], actionType: 'Free Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5',
  target: null, computedAttackBonus: null, targetDefense: null, triggerLine: 'You or an ally in the burst makes an attack roll, saving throw, or skill check.',
  effectLine: 'You add 1 to the triggering roll.',
};
const MEMORY = {
  name: 'Memory of a Thousand Lifetimes', className: 'Deva Racial', keywords: [], actionType: 'No Action', attackType: 'Personal', rangeLine: 'Personal',
  target: null, computedAttackBonus: null, targetDefense: null, triggerLine: 'You make an attack roll, a saving throw, a skill check, or an ability check and dislike the result',
  effectLine: 'You add 1d6 to the triggering roll.',
};

test("the triggering-roll bonus is read on an attack-roll trigger: a number, dice, and the ally's roll within the burst", () => {
  const ai = compile(ADEPTS_INSIGHT);
  assert.equal(ai.def.trigger?.then.addToRoll, 1);
  assert.deepEqual(ai.def.trigger?.filter, { rollBy: 'selfOrAlly', range: 5 });
  assert.ok(!ai.notAutomated.some(n => /^You add 1 to the triggering roll/.test(n)), ai.notAutomated.join(' | '));
  assert.ok(ai.notAutomated.some(n => /saving throw or skill check is not automated/.test(n)), 'the other halves stay loud');
  const mem = compile(MEMORY);
  assert.equal(mem.def.trigger?.then.addToRollDice, '1d6');
  // A skill-check trigger is never read as an attack roll's (Ancestral Guidance).
  const ag = compile({ ...MEMORY, name: 'Ancestral Guidance', triggerLine: 'You make a skill check and dislike the result', effectLine: 'You gain a +3 power bonus to the triggering roll.' });
  assert.equal(ag.def.trigger?.then.addToRoll, undefined);
});

function rollFight(card: typeof ADEPTS_INSIGHT | typeof MEMORY, attacker: 'adept' | 'ally') {
  const def = compile(card).def;
  const r = runner(encounter({
    combatants: [
      pc('adept', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: attacker === 'adept' ? 30 : 1, powers: [mbaOf('adept'), def] }),
      pc('ally', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: attacker === 'ally' ? 30 : 2, powers: [mbaOf('ally')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 80, defenses: { ac: 17, fort: 15, ref: 13, will: 12 } }),
    ],
  }));
  r.start();
  return { r, def };
}
const mbaOf = (id: string) => ({ ...pc(id).powers[0], id: `mba-${id}` });

test("Adept's Insight in play: the adept's own attack that misses by 1 is re-judged with +1 and hits; the card is spent", () => {
  const { r, def } = rollFight(ADEPTS_INSIGHT, 'adept');
  r.d20(8); // 8 + 8 = 16 vs AC 17
  const events = r.do({ type: 'UsePower', actorId: 'adept', powerId: 'mba-adept', targetIds: ['orc'] });
  assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'), JSON.stringify(evs(events, 'RollMade').map(x => x.label)));
  assert.equal(r.at('adept').powers.find(p => p.def.id === def.id)?.expended, true);
});

test("Adept's Insight in play: an ally's attack in the burst that misses by 1 hits", () => {
  const { r } = rollFight(ADEPTS_INSIGHT, 'ally');
  r.d20(8);
  const events = r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-ally', targetIds: ['orc'] });
  assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'), JSON.stringify(evs(events, 'RollMade').map(x => x.label)));
});

test('Memory of a Thousand Lifetimes in play: 1d6 is rolled and added to the missed roll', () => {
  const { r } = rollFight(MEMORY, 'adept');
  r.d20(5).die(6, 4); // 5 + 8 = 13, + 4 = 17
  const events = r.do({ type: 'UsePower', actorId: 'adept', powerId: 'mba-adept', targetIds: ['orc'] });
  assert.ok(evs(events, 'DamageApplied').some(d => d.targetId === 'orc'), JSON.stringify(evs(events, 'RollMade').map(x => `${x.label}:${x.value}`)));
});

test("Adept's Insight: an ally outside the burst gets nothing; the adept's own roll counts at any range", () => {
  const def = compile(ADEPTS_INSIGHT).def;
  const r = runner(encounter({
    combatants: [
      pc('adept', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 1, powers: [mbaOf('adept'), def] }),
      pc('ally', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 30, powers: [mbaOf('ally')] }),
      monster('orc', { pos: { x: 10, y: 9, elev: 0 }, initiativeBonus: 10, maxHp: 80, defenses: { ac: 17, fort: 15, ref: 13, will: 12 } }),
    ],
  }));
  r.start();
  r.d20(8);
  const events = r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-ally', targetIds: ['orc'] });
  assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'orc').length, 0);
  assert.equal(evs(events, 'TriggerFired').length, 0);
});

// ── 7. Cloud of Daggers: "The power's area becomes a zone … or until you end it as a minor action" ───────────

const CLOUD = {
  name: 'Cloud of Daggers', className: 'Wizard', keywords: ['Arcane', 'Evocation', 'Force', 'Implement', 'Zone'], usage: 'At-Will',
  attackType: 'Area 1 square within 10 squares', rangeLine: 'Area 1 square within 10 squares', target: 'Each creature in square',
  attackLine: 'Intelligence vs. Reflex', targetDefense: 'Reflex', hitLine: '1d6 + Intelligence modifier force damage.', computedDamageExpression: '1d6+3',
  effectLine: "The power's area becomes a zone that lasts until the end of your next turn or until you end it as a minor action. Any creature that enters the zone or starts its turn there takes force damage equal to your Wisdom modifier (minimum 1). A creature can take this damage only once per turn.",
};

test('Cloud of Daggers: one square, a zone the wizard can end as a minor action, its damage once per creature per turn', () => {
  const c = compile(CLOUD);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.area, { kind: 'areaBurst', size: 0, within: 10 });
  const z = c.def.effect.find(e => e.kind === 'zone');
  assert.ok(z && z.kind === 'zone');
  assert.deepEqual(z.shape, { kind: 'areaBurst', size: 0, within: 10 });
  assert.equal(z.endAs, 'minor');
  assert.equal(z.effects.oncePerTurn, true);
  assert.equal(c.def.oncePerTurn, undefined, 'the zone\'s rule is not the card\'s usage');
});

test('Cloud of Daggers in play: the attack takes the one square; a creature that starts there and steps back in is hurt once', () => {
  const cloud = compile(CLOUD).def;
  const r = runner(encounter({
    combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, abilities: { str: 10, con: 12, dex: 12, int: 18, wis: 16, cha: 10 }, powers: [cloud] }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 80 }),
      monster('gob', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 80 }),
    ],
  }));
  r.start();
  r.d20(15, 15);
  const events = r.do({ type: 'UsePower', actorId: 'wiz', powerId: cloud.id, origin: { x: 6, y: 6 } });
  assert.deepEqual(evs(events, 'AttackDeclared').map(a => a.targetId ?? null).filter(Boolean).length <= 1, true);
  assert.ok(!evs(events, 'DamageApplied').some(d => d.targetId === 'gob'), 'the goblin beside the square is not in it');
  r.untilTurn('orc');
  const hpAfterStart = r.at('orc').hp;
  const ticks = evs(r.log, 'ZoneTicked').filter(t => t.combatantId === 'orc');
  assert.equal(ticks.length, 1, 'the orc starting its turn in the cloud is hurt');
  r.do({ type: 'Move', actorId: 'orc', path: [{ x: 5, y: 6 }], mode: 'walk' });
  const back = r.do({ type: 'Move', actorId: 'orc', path: [{ x: 6, y: 6 }], mode: 'walk' });
  assert.ok(evs(back, 'ZoneEntered').some(z => z.combatantId === 'orc'), 'the orc did step back into the cloud');
  assert.equal(r.at('orc').hp, hpAfterStart, 'stepping back in the same turn hurts no more');
});

// ── 8. Acid Arrow: "ongoing 2 acid damage to primary target (save ends)" ─────────────────────────────────────

const ACID_ARROW = {
  name: 'Acid Arrow', className: 'Wizard', keywords: ['Acid', 'Arcane', 'Evocation', 'Implement'], usage: 'Daily', attackType: 'Ranged 20', rangeLine: 'Ranged 20',
  target: 'One creature', attackLine: 'Intelligence vs. Reflex', targetDefense: 'Reflex', computedDamageExpression: '2d8+4',
  hitLine: '2d8 + Intelligence modifier acid damage, and ongoing 5 acid damage (save ends).',
  missLine: 'Half damage, and ongoing 2 acid damage to primary target (save ends).',
};

test('Acid Arrow: the miss puts ongoing 2 acid on the primary target, with nothing left over', () => {
  const c = compile(ACID_ARROW);
  assert.ok(!c.notAutomated.some(n => /primary target/i.test(n)), c.notAutomated.join(' | '));
  assert.deepEqual(c.def.miss, [{ kind: 'ongoing', amount: 2, type: 'acid', who: 'target' }]);
  const r = runner(encounter({
    combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [c.def] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  r.d20(2);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: c.def.id, targetIds: ['orc'] });
  assert.ok(r.at('orc').conditions.some(x => x.kind === 'ongoing' && x.data?.amount === 2), JSON.stringify(r.at('orc').conditions.map(x => [x.kind, x.data])));
});

// ── 10. Masterful Spiral: "Until the stance ends, your reach with melee touch attacks increases by 1" ─────────

const SPIRAL = {
  name: 'Masterful Spiral', className: 'Monk', keywords: ['Force', 'Implement', 'Psionic', 'Stance'], usage: 'Daily', attackType: 'Close burst 2', rangeLine: 'Close burst 2',
  target: 'Each enemy in burst', attackLine: 'Dexterity vs. Reflex', targetDefense: 'Reflex', hitLine: '3d8 + Dexterity modifier force damage.', missLine: 'Half damage.',
  effectLine: 'You assume the spiral stance. Until the stance ends, your reach with melee touch attacks increases by 1.',
};

test('Masterful Spiral compiles the stance and a reach modifier for melee attacks without the Weapon keyword', () => {
  const c = compile(SPIRAL);
  assert.deepEqual(c.notAutomated, []);
  const m = c.def.effect.find(e => e.kind === 'modifier');
  assert.ok(m && m.kind === 'modifier');
  assert.equal(m.modifier.applies, 'reach');
  assert.equal(m.modifier.value, 1);
  assert.equal(m.duration, 'stance');
});

test('in the spiral stance a melee touch attack reaches 2 squares; a weapon attack still reaches 1', async () => {
  const { power: mkPower } = await import('./harness.js');
  const spiral = compile(SPIRAL).def;
  const touch = mkPower({ id: 'touch', name: 'Crane Touch', keywords: ['implement', 'psionic'], area: { kind: 'melee', reach: 1 }, attack: { vs: 'ref', bonus: 8, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }] });
  const blade = mkPower({ id: 'blade', name: 'Blade Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }] });
  const r = runner(encounter({
    combatants: [
      pc('monk', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [spiral, touch, blade] }),
      monster('near', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 80 }),
      monster('far', { pos: { x: 4, y: 4, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  assert.equal(r.check({ type: 'UsePower', actorId: 'monk', powerId: 'touch', targetIds: ['far'] }).legal, false, 'out of reach before the stance');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'monk', powerId: spiral.id, targetIds: ['near'] });
  r.endTurn(); r.untilTurn('monk');
  const t = r.check({ type: 'UsePower', actorId: 'monk', powerId: 'touch', targetIds: ['far'] });
  assert.equal(t.legal, true, t.reasons.join('; '));
  assert.equal(r.check({ type: 'UsePower', actorId: 'monk', powerId: 'blade', targetIds: ['far'] }).legal, false, 'a weapon attack is not a touch attack');
});

// ── 11. Open the Gate of Battle: "… 1d10 extra damage if it was at full hit points when you hit it" ─────────

const OPEN_GATE_ATTACK = {
  name: 'Open the Gate of Battle', className: 'Monk', keywords: ['Full Discipline', 'Implement', 'Psionic'], attackType: 'Melee touch', rangeLine: 'Melee touch',
  attackLine: 'Dexterity vs. Reflex', targetDefense: 'Reflex', computedDamageExpression: '2d10+4',
  hitLine: '2d10 + Dexterity modifier damage. The target takes 1d10 extra damage if it was at full hit points when you hit it with this attack.',
};

test('Open the Gate of Battle: the 1d10 rides a full-hit-points test instead of rolling on every hit', () => {
  const c = compile(OPEN_GATE_ATTACK);
  assert.deepEqual(c.notAutomated, []);
  const gate = c.def.hit.find(e => e.kind === 'when');
  assert.ok(gate && gate.kind === 'when');
  assert.deepEqual(gate.predicate, { kind: 'target.atFullHp' });
});

function gateFight(orcHp: number) {
  const def = compile(OPEN_GATE_ATTACK).def;
  const r = runner(encounter({
    combatants: [
      pc('monk', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  if (orcHp < 80) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 80 - orcHp, type: [] } } });
  r.d20(15).die(10, 5, 5, 7);
  r.do({ type: 'UsePower', actorId: 'monk', powerId: def.id, targetIds: ['orc'] });
  return r.at('orc').hp;
}

test('in play: an unhurt target takes the 1d10 (judged before the hit landed); a hurt one does not', () => {
  assert.equal(gateFight(80), 80 - (5 + 5 + 4) - 7);
  assert.equal(gateFight(70), 70 - (5 + 5 + 4));
});

// ── 12. Anvil of Battle / Iron Redoubt: "resist 5 to all damage against the target's attacks" ────────────────

const ANVIL = {
  name: 'Anvil of Battle', className: 'Runepriest', keywords: ['Divine', 'Runic', 'Weapon'], attackLine: 'Strength vs. Fortitude', targetDefense: 'Fortitude', computedDamageExpression: '1d8+4',
  hitLine: "1[W] + Strength modifier damage. Until the start of your next turn, you have resist 5 to all damage against the target's attacks.",
};

test("Anvil of Battle: the resistance is scoped to the target's attacks (it had answered every attacker)", () => {
  const c = compile(ANVIL);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.hit.find(e => e.kind === 'resist'), { kind: 'resist', value: 5, type: 'all', duration: 'sont', against: 'target', who: 'self' });
});

test("in play: the target's attack is resisted, another enemy's is not", () => {
  const anvil = compile(ANVIL).def;
  const { monsterAttack } = { monsterAttack: (name: string) => ({ id: `m-${name}`, name, action: 'standard' as const, usage: { kind: 'atWill' as const }, keywords: [], kind: 'attack' as const, area: { kind: 'melee' as const, reach: 1 }, targets: { count: 'one' as const, filter: 'enemy' as const }, attack: { vs: 'ac' as const, bonus: 30, kind: 'melee' as const }, hit: [{ kind: 'damage' as const, damage: { flat: 10, type: [] } }], miss: [], effect: [] }) };
  const r = runner(encounter({
    combatants: [
      pc('rune', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 60, powers: [anvil] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 80, powers: [monsterAttack('Orc Slam')] }),
      monster('gob', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 80, powers: [monsterAttack('Gob Slam')] }),
    ],
  }));
  r.start();
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'rune', powerId: anvil.id, targetIds: ['orc'] });
  r.endTurn();
  r.d20(15);
  const byOrc = r.do({ type: 'UsePower', actorId: 'orc', powerId: 'm-Orc Slam', targetIds: ['rune'] });
  assert.equal(evs(byOrc, 'DamageApplied').find(d => d.targetId === 'rune')?.amount, 5, 'the orc was the target: 10 − 5');
  r.endTurn();
  r.d20(15);
  const byGob = r.do({ type: 'UsePower', actorId: 'gob', powerId: 'm-Gob Slam', targetIds: ['rune'] });
  assert.equal(evs(byGob, 'DamageApplied').find(d => d.targetId === 'rune')?.amount, 10, 'the goblin was not');
});

// ── 13. One-Two Punch: "If you hit both targets, you can deal your Sneak Attack damage to each target" ─────────

const ONE_TWO = {
  name: 'One-Two Punch', className: 'Rogue', keywords: ['Martial', 'Rattling', 'Weapon'], target: 'One or two creatures', attackLine: 'Dexterity vs. AC',
  computedDamageExpression: '1d4', requirementLine: 'You must be wielding a light blade.',
  hitLine: '1[W] damage. If you hit both targets, you can deal your Sneak Attack damage to each target instead of just one.',
};

test('One-Two Punch compiles the lifted once-per-turn for Sneak Attack and says nothing more', () => {
  const c = compile(ONE_TWO);
  assert.deepEqual(c.def.eachTargetIfAllHit, ['sneakAttack']);
  assert.ok(!c.notAutomated.some(n => /Sneak Attack/.test(n)), c.notAutomated.join(' | '));
});

function punch(def: ReturnType<typeof compile>['def'], d20s: number[]) {
  const sneak = { when: 'hit' as const, who: 'self' as const, actionCost: 'none' as const, auto: true, label: 'Sneak Attack', feature: 'sneakAttack',
    filter: { requiresCA: true, weaponOnly: true, weaponGroups: ['light blade'], oncePerTurn: true }, then: { extraDamage: { dice: '2d6' } } };
  const dagger = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['light thrown', 'off-hand'], reach: 1, ranged: { normal: 5, long: 10 }, enhancement: 0 };
  const r = runner(encounter({
    combatants: [
      pc('rogue', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, className: 'rogue', triggers: [sneak], weapon: dagger as never, powers: [def] }),
      monster('a', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 80 }),
      monster('b', { pos: { x: 3, y: 4, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  for (const id of ['a', 'b']) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
  r.d20(...d20s);
  const events = r.do({ type: 'UsePower', actorId: 'rogue', powerId: def.id, targetIds: ['a', 'b'] });
  return evs(events, 'TriggerFired').filter(t => t.label === 'Sneak Attack').length;
}

test('in play: both targets hit with combat advantage → Sneak Attack on each; a plain two-target card → once', () => {
  const c = compile(ONE_TWO).def;
  assert.equal(punch(c, [15, 15]), 2);
  const { eachTargetIfAllHit: _drop, ...plain } = c;
  void _drop;
  assert.equal(punch(plain as typeof c, [15, 15]), 1);
  assert.equal(punch(c, [15, 1]), 1, 'the second swing missed: one Sneak Attack');
});

// ── 14. Defender Aura: "Marked enemies are not subject to this aura" ───────────────────────────────────────────

const DEFENDER_AURA = {
  name: 'Defender Aura', className: 'Fighter / Paladin', keywords: ['Aura'], usage: 'At-Will', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal',
  target: null, computedAttackBonus: null, targetDefense: null,
  effectLine: 'You activate an aura 1 that lasts until you end it as a minor action or until you fall unconscious. While in the aura, any enemy takes a -2 penalty to attack rolls when it makes an attack that does not include among its targets either you or an ally of yours who has this aura active. Marked enemies are not subject to this aura.',
};

test("Defender Aura's card carries both of its exemptions (the attack that includes the knight; a marked enemy)", () => {
  const c = compile(DEFENDER_AURA);
  assert.deepEqual(c.notAutomated, []);
  const a = c.def.effect.find(e => e.kind === 'aura');
  assert.ok(a && a.kind === 'aura');
  assert.equal(a.effects.unlessTargets, 'auraOwner');
  assert.equal(a.effects.exemptIfMarked, true);
});

test('in play: -2 on an attack at the ally; none on an attack at the knight; none for a marked enemy', () => {
  const aura = compile(DEFENDER_AURA).def;
  const slam = { id: 'm-slam', name: 'Slam', action: 'standard' as const, usage: { kind: 'atWill' as const }, keywords: [], kind: 'attack' as const, area: { kind: 'melee' as const, reach: 1 }, targets: { count: 'one' as const, filter: 'enemy' as const }, attack: { vs: 'ac' as const, bonus: 5, kind: 'melee' as const }, hit: [], miss: [], effect: [] };
  const total = (events: ReturnType<ReturnType<typeof runner>['do']>) => evs(events, 'RollMade').filter(x => x.kind === 'd20').at(-1)?.value;
  const fight = () => {
    const r = runner(encounter({
      combatants: [
        pc('knight', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 60, powers: [aura] }),
        pc('ally', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 10, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'knight', powerId: aura.id });
    r.untilTurn('orc');
    return r;
  };
  let r = fight();
  r.d20(10);
  assert.equal(total(r.do({ type: 'UsePower', actorId: 'orc', powerId: 'm-slam', targetIds: ['ally'] })), 13, 'the ally is not the knight: 10 + 5 − 2');
  r = fight();
  r.d20(10);
  assert.equal(total(r.do({ type: 'UsePower', actorId: 'orc', powerId: 'm-slam', targetIds: ['knight'] })), 15, 'the attack includes the knight');
  r = fight();
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'ally', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter' } });
  assert.ok(r.at('orc').marks.markedBy, 'the orc is marked');
  r.d20(10);
  assert.equal(total(r.do({ type: 'UsePower', actorId: 'orc', powerId: 'm-slam', targetIds: ['ally'] })), 15, 'a marked enemy is not subject to the aura');
});
