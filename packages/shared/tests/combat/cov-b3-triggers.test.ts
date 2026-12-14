/**
 * Coverage batch 3 (trigger.enemyAction + trigger.allyEvent + trigger.selfAttack) — trigger heads the grammar still
 * could not read after 0.8.318's monster-head and power-facts work.
 *
 * Step 0 (the misreadings batch 2 logged): a body that waits for "your next turn" (Steps on the Purple Stair), a bonus
 * to "necrotic damage rolls" read as every damage roll (Soul of the Void), and bodies applied at once behind a head no
 * reader could take (Outpouring of Grief's surge, Emotional Wellspring's temporary hit points — given to the TARGET —,
 * Zealous Sanction's surge, Thundering Steel's extra damage). Card text: the production API, 2026-09-24.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/cov-b3-triggers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Command, Effect, PowerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

interface Card { name: string; level: number; usage?: string; action?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; trigger?: string; keywords?: string[]; className?: string | null }
function compile(c: Card): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Daily', usageRaw: c.usage ?? 'Daily',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Ranged 10', rangeLine: c.range ?? 'Ranged 10', keywords: c.keywords ?? ['Arcane', 'Implement'],
    className: c.className ?? null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Intelligence vs. Reflex' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, triggerLine: c.trigger ?? null, computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'Reflex',
  } as never, { level: c.level, abilities: { str: 18, con: 16, dex: 14, int: 18, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
const orcStats = { maxHp: 200, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
const has = (r: ReturnType<typeof runner>, id: string, kind: string): boolean => r.at(id).conditions.some(c => c.kind === kind);
const kinds = (list: Effect[]): string[] => list.map(e => e.kind);

const STAIR: Card = { name: 'Steps on the Purple Stair', level: 12, usage: 'Encounter', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane'],
  effect: 'You gain invisibility and a fly speed equal to your speed until the start of your next turn. On your next turn you take ongoing 3 psychic damage (save ends).' };
const VOID: Card = { name: 'Soul of the Void', level: 16, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane', 'Healing', 'Shadow'],
  effect: 'Until the end of the encounter or until you drop to 0 hit points or fewer, you gain a +5 power bonus to necrotic damage rolls, and you cannot regain hit points. In addition, the next time during this encounter that you start your turn at 0 hit points or fewer, you can spend a healing surge.' };
const GRIEF: Card = { name: 'Outpouring of Grief', level: 25, attack: 'Charisma vs. Fortitude', range: 'Melee weapon', keywords: ['Healing', 'Psionic', 'Weapon'],
  hit: '5[W] + Charisma modifier damage.',
  effect: 'Until the target drops to 0 hit points, when an ally becomes bloodied by an attack while you are within 5 squares of the target, another ally adjacent to you or the target can spend a healing surge.' };
const WELLSPRING: Card = { name: 'Emotional Wellspring', level: 9, attack: 'Charisma vs. Will', range: 'Melee weapon', keywords: ['Psionic', 'Psychic', 'Weapon'],
  hit: '2[W] + Charisma modifier damage.', miss: 'Half damage.',
  effect: 'The target takes ongoing 5 psychic damage (save ends). In addition, each ally who hits the target can choose to gain temporary hit points equal to your Charisma modifier or make a saving throw with a +4 power bonus. This effect lasts until the end of your next turn, or until the target is no longer taking ongoing damage from this power, whichever is later.' };
const ZEALOUS: Card = { name: 'Zealous Sanction', level: 7, usage: 'Encounter', attack: 'Wisdom vs. Will', keywords: ['Divine', 'Healing', 'Implement', 'Radiant'],
  hit: '2d8 + Wisdom modifier radiant damage. The first time any ally hits the target before the end of your next turn, that ally can spend a healing surge.' };

describe('coverage batch 3 (step 0) — the misreadings batch 2 logged', () => {
  it('Steps on the Purple Stair: "On your next turn you take ongoing 3 psychic damage" waits for that turn (a start-of-next-turn marker)', () => {
    const { def, notes } = compile(STAIR);
    assert.deepEqual(notes, []);
    const marker = def.effect.find(e => e.kind === 'condition' && e.condition === 'custom') as Extract<Effect, { kind: 'condition' }> | undefined;
    assert.ok(marker, 'a marker');
    assert.equal(marker!.duration, 'sont');
    assert.deepEqual((marker as { aftereffect?: Effect[] }).aftereffect, [{ kind: 'ongoing', amount: 3, type: 'psychic', who: 'self' }]);
    assert.ok(!def.effect.some(e => e.kind === 'ongoing'), 'no ongoing damage now');
  });

  it('Steps on the Purple Stair (engine): no ongoing damage while the invisibility lasts; it is on the user from the start of its next turn', () => {
    const stair = { ...compile(STAIR).def, id: 'pw-stair' };
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [stair] }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: 'pw-stair' } as Command);
    assert.ok(has(r, 'wiz', 'invisible'), 'invisible');
    assert.ok(!has(r, 'wiz', 'ongoing'), 'no ongoing damage on the turn it was used (a save at this turn\'s end could have ended it unticked)');
    r.endTurn();                                          // the orc's turn
    assert.ok(!has(r, 'wiz', 'ongoing'), 'nor on the orc\'s turn');
    r.endTurn();                                          // the wizard's next turn
    assert.ok(has(r, 'wiz', 'ongoing'), 'the ongoing damage is on the wizard from the start of its next turn');
    assert.ok(!has(r, 'wiz', 'invisible'), 'the invisibility ended at that start');
  });

  it('Soul of the Void: "+5 power bonus to necrotic damage rolls" is scoped to a power with the necrotic keyword', () => {
    const { def } = compile(VOID);
    const bonus = def.effect.find(e => e.kind === 'modifier') as Extract<Effect, { kind: 'modifier' }> | undefined;
    assert.deepEqual(bonus?.modifier.predicate, { kind: 'keyword', any: ['necrotic'] });
    assert.ok(!def.effect.some(e => e.kind === 'heal'), 'the next-time surge (unread) is not spent at once');
  });

  it('Soul of the Void (engine): the +5 lands on a necrotic power\'s damage and not on another power\'s', () => {
    const soul = { ...compile(VOID).def, id: 'pw-void' };
    const grasp = power({ id: 'pw-grasp', name: 'Necrotic Grasp', keywords: ['Arcane', 'Implement', 'Necrotic'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'fort', bonus: 40, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '10', type: ['necrotic'] } } as Effect] });
    const bolt = power({ id: 'pw-bolt', name: 'Force Bolt', keywords: ['Arcane', 'Implement', 'Force'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 40, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '10', type: ['force'] } } as Effect] });
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 16, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [soul, grasp, bolt] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: 'pw-void' } as Command);
    r.d20(15);
    const necro = r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-grasp', targetIds: ['orc'] } as Command);
    assert.equal(evs(necro, 'DamageApplied').find(d => d.targetId === 'orc')?.amount, 15, 'necrotic: 10 + 5');
    r.endTurn(); r.endTurn();
    r.d20(15);
    const force = r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-bolt', targetIds: ['orc'] } as Command);
    assert.equal(evs(force, 'DamageApplied').find(d => d.targetId === 'orc')?.amount, 10, 'force: no bonus');
  });

  it('a body behind a head no reader takes is not applied at once — the head stays reported', () => {
    const grief = compile(GRIEF);
    assert.deepEqual(kinds(grief.def.effect), [], 'Outpouring of Grief: no surge spent when the power is used');
    assert.deepEqual(grief.notes, ['when an ally becomes bloodied by an attack while you are within 5 squares of the target']);
    // (Zealous Sanction's head reads since sub-step 2 — see below; its surge waits for the ally's hit.)
    const zeal = compile(ZEALOUS);
    assert.ok(!zeal.def.hit.some(e => e.kind === 'heal'), 'Zealous Sanction: no surge spent on the hit');
  });

  it('Emotional Wellspring: "each ally who hits the target can choose to gain temporary hit points …" gives the TARGET nothing at once', () => {
    const { def, notes } = compile(WELLSPRING);
    // 0.8.331 review (fix-grammar-1003 #2): the alternative body now reads as ONE branch the hitting ally picks, so the head
    // is read too (it had been refused because the body would have applied both halves). Still nothing for the TARGET.
    assert.deepEqual(kinds(def.effect), ['ongoing', 'grantTrigger'], 'the ongoing damage, and the allies\' trigger; no temporary hit points or save for the target');
    const grant = def.effect[1] as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(grant.trigger.when, 'allyHits');
    const pick = grant.trigger.then.effects[0] as Extract<Effect, { kind: 'choose' }>;
    assert.deepEqual(pick.options?.map(o => o.then.map(e => [e.kind, e.who])), [[['heal', 'triggeringAlly']], [['save', 'triggeringAlly']], []]);
    assert.ok(!notes.includes('In addition, each ally who hits the target'), notes.join(' | '));
  });
});

// ── Sub-step 1: the user's own attack heads read their victim and what the attack is made with ──────────────────────

const GOUGING: Card = { name: 'Gouging Blade', level: 6, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Arcane'],
  effect: 'Until the end of the encounter, when you hit a creature adjacent to you with a melee attack, that creature takes 1d6 extra damage.' };
const SKIRMISHER: Card = { name: "Skirmisher's Command", level: 25, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Martial', 'Stance'],
  effect: 'Until the stance ends, any enemy you hit with a ranged attack gains vulnerable 10 to all damage until the end of your next turn.' };
const FAVOR: Card = { name: 'Signs of Favor', level: 12, usage: 'Daily', action: 'Minor Action', attack: null, range: 'Personal', target: '', keywords: ['Divine', 'Healing', 'Stance'],
  effect: 'Until the stance ends, whenever you hit your oath of enmity target, you regain hit points equal to your Wisdom modifier, but whenever you miss that target, you take 5 damage.' };
const grantsOf = (list: Effect[]): Array<Extract<Effect, { kind: 'grantTrigger' }>> => list.filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');

describe('coverage batch 3 (sub-step 1) — the user\'s own attack heads are read whole', () => {
  it('the victim is read (the known gap): adjacent, bloodied / unbloodied, a creature type, nonminion, not yet acted, marked, the quarry', () => {
    assert.deepEqual(parseTriggerText('when you hit a creature adjacent to you with a melee attack', 'you'), { when: 'hit', who: 'self', filter: { adjacent: true, attackKind: ['melee'] } });
    assert.deepEqual(parseTriggerText('When you hit an unbloodied target', 'you'), { when: 'hit', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.isBloodied' } } } });
    // 0.8.330 (lane pn-wrong-auto-3): "this weapon" is the item's own (`weaponName` '$this', bound by the item compiler).
    assert.deepEqual(parseTriggerText('when you hit an undead creature with this weapon', 'you'), { when: 'hit', who: 'self', filter: { otherIs: { kind: 'target.creatureType', any: ['undead'] }, weaponOnly: true, weaponName: ['$this'] } });
    assert.deepEqual(parseTriggerText('When you reduce a nonminion enemy to 0 hit points', 'you'), { when: 'selfKills', who: 'self', filter: { otherIs: { kind: 'not', p: { kind: 'target.isMinion' } } } });
    assert.deepEqual(parseTriggerText('when you hit a creature that has not yet acted', 'you'), { when: 'hit', who: 'self', filter: { otherIs: { kind: 'target.hasNotActed' } } });
    // 0.8.331 (lane items-owed-1003): "delivered by this symbol" is the item's own implement — the marker its compiler binds.
    assert.deepEqual(parseTriggerText('when you hit a target currently marked by you with an attack delivered by this symbol', 'you'), { when: 'hit', who: 'self', filter: { onlyIfMarkedByMe: true, weaponName: ['$this'] } });
    assert.deepEqual(parseTriggerText('when you reduce a target within 10 squares of you to 0 or fewer hit points', 'you'), { when: 'selfKills', who: 'self', filter: { range: 10 } });
  });

  it('what the attack is made with is read: a weapon attack, a basic attack of either kind, a keyword list, a one-handed wield', () => {
    assert.deepEqual(parseTriggerText('You hit an enemy within 5 squares of you with a basic attack using a weapon', 'you'), { when: 'hit', who: 'self', filter: { range: 5, basic: 'any', weaponOnly: true } });
    assert.deepEqual(parseTriggerText('You hit an enemy with a cold, fire, lightning, or thunder attack', 'you'), { when: 'hit', who: 'self', filter: { keyword: ['cold', 'fire', 'lightning', 'thunder'] } });
    assert.deepEqual(parseTriggerText('During your turn, you hit an enemy with a melee basic attack using a one-handed weapon while your other hand holds no weapon or shield', 'you'),
      { when: 'hit', who: 'self', filter: { basic: 'melee', weaponOnly: true, ownerIs: { kind: 'self.wielding', what: 'handFree' }, ownTurn: true } });
    assert.deepEqual(parseTriggerText('You do not hit with a paladin encounter attack power', 'you'), { when: 'missedAll', who: 'self', filter: { powerClass: ['paladin'], usage: ['encounter'] } });
  });

  it('a word no filter checks refuses the head (it had fired on every hit)', () => {
    for (const h of ['You hit a creature with a charge attack', 'You hit an enemy and don\'t reduce it to 0 hit points',
      'You succeed on an Intimidate check or hit with an attack', 'You hit an enemy that has resistance to your attack\'s damage type']) {
      assert.equal(parseTriggerText(h, 'you'), null, h);
    }
  });
  // Update 2 (Track G, G-a): "with an opportunity attack" is a word a filter checks — every event of a swing has said
  // whether it is an opportunity attack since 0.8.342 (`filter.opportunity`); the head had still been refused. And "while
  // using a shield" is the user's own wield, judged at the hit (`ownerIs`, the predicate "while your other hand holds no
  // weapon or shield" already used).
  it('"with an opportunity attack" is the hit\'s own fact; "while using a shield" the user\'s wield', () => {
    assert.deepEqual(parseTriggerText('You hit an enemy with an opportunity attack', 'you'), { when: 'hit', who: 'self', filter: { opportunity: true } });
    assert.deepEqual(parseTriggerText('whenever you hit an enemy while using a shield', 'you'), { when: 'hit', who: 'self', filter: { ownerIs: { kind: 'self.wielding', what: 'shield' } } });
  });

  it('Gouging Blade, Skirmisher\'s Command: the clocked heads compile to the triggers they print', () => {
    const g = compile(GOUGING);
    assert.deepEqual(g.notes, []);
    const gt = grantsOf(g.def.effect)[0];
    assert.equal(gt?.trigger.when, 'hit');
    assert.deepEqual(gt?.trigger.filter, { adjacent: true, attackKind: ['melee'] });
    const s = compile(SKIRMISHER);
    assert.deepEqual(s.notes, []);
    const st = grantsOf(s.def.effect)[0];
    assert.deepEqual(st?.trigger.filter, { attackKind: ['ranged'] });
    assert.deepEqual(st?.trigger.then.effects, [{ kind: 'vulnerable', value: 10, type: 'all', duration: 'eont', who: 'target' }]);
  });

  it('Signs of Favor: "…, but whenever you miss that target, …" is a trigger of its own (it had answered every hit with the 5 damage)', () => {
    const { def, notes } = compile(FAVOR);
    assert.deepEqual(notes, []);
    const byWhen = Object.fromEntries(grantsOf(def.effect).map(g => [g.trigger.when, g.trigger]));
    assert.deepEqual(byWhen.hit?.filter, { designated: 'oath' });
    assert.deepEqual(byWhen.hit?.then.effects?.map(e => e.kind), ['heal']);
    assert.deepEqual(byWhen.missed?.filter, { designated: 'oath' });
    assert.deepEqual(byWhen.missed?.then.effects?.map(e => e.kind), ['damage']);
  });

  it('Gouging Blade (engine): an adjacent creature hit in melee takes the extra 1d6; one hit by a reach-2 melee attack does not', () => {
    const gouge = { ...compile(GOUGING).def, id: 'pw-gouge' };
    const reach = power({ id: 'pw-reach', name: 'Reach Swipe', area: { kind: 'melee', reach: 2, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 40, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '5', type: [] } } as Effect] });
    const r = runner(encounter({ combatants: [
      pc('ftr', { level: 6, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [gouge, mba(40, '5', { id: 'pw-mba' }), reach] }),
      monster('near', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats }),
      monster('far', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'ftr', powerId: 'pw-gouge' } as Command);
    r.d20(15);
    const near = r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-mba', targetIds: ['near'] } as Command);
    assert.equal(evs(near, 'TriggerFired').filter(e => e.label === 'Gouging Blade').length, 1, 'the adjacent creature: the rider answered');
    r.endTurn(); r.endTurn(); r.endTurn();
    r.d20(15);
    const far = r.do({ type: 'Attack', actorId: 'ftr', powerId: 'pw-reach', targetIds: ['far'] } as Command);
    assert.equal(evs(far, 'AttackResolved').some(a => a.targetId === 'far' && a.outcome !== 'miss'), true, 'the reach swing hit');
    assert.equal(evs(far, 'TriggerFired').filter(e => e.label === 'Gouging Blade').length, 0, 'two squares away: no extra damage');
  });

  it('Bleak Disciple\'s head (engine): "when you hit an unbloodied target" judges the target as it stood before the hit\'s damage', () => {
    const head = parseTriggerText('When you hit an unbloodied target', 'you')!;
    const rider = { when: head.when, who: head.who, filter: head.filter, actionCost: 'none' as const, auto: true, label: 'Bleak Disciple', then: { effects: [{ kind: 'heal', tempHp: 3, who: 'self' } as Effect] } };
    const r = runner(encounter({ combatants: [
      pc('asn', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(40, '60', { id: 'pw-big' }), mba(40, '1', { id: 'pw-small' })], triggers: [rider] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    ] }));
    r.start();
    r.d20(15);
    const first = r.do({ type: 'Attack', actorId: 'asn', powerId: 'pw-big', targetIds: ['orc'] } as Command);
    assert.ok(r.at('orc').hp <= r.at('orc').bloodiedValue, 'the 60 bloodied it');
    assert.equal(evs(first, 'TriggerFired').filter(e => e.label === 'Bleak Disciple').length, 1, 'unbloodied when hit: the rider answered');
    r.endTurn(); r.endTurn();
    r.d20(15);
    const second = r.do({ type: 'Attack', actorId: 'asn', powerId: 'pw-small', targetIds: ['orc'] } as Command);
    assert.equal(evs(second, 'TriggerFired').filter(e => e.label === 'Bleak Disciple').length, 0, 'bloodied now: no answer');
  });

  it('Signs of Favor (engine): a hit on the oath target heals, a miss on it costs 5, a hit on another enemy does neither', () => {
    const favor = { ...compile(FAVOR).def, id: 'pw-favor' };
    const r = runner(encounter({ combatants: [
      pc('av', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [favor, mba(40, '1', { id: 'pw-hit' }), mba(-60, '1', { id: 'pw-miss' })] }),
      monster('oath', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats }),
      monster('other', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'av', powerId: 'pw-favor' } as Command);
    r.at('oath').designations.oathOf = 'av';
    r.at('av').hp = 50;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'av', powerId: 'pw-hit', targetIds: ['oath'] } as Command);
    assert.ok(r.at('av').hp > 50, 'the hit on the oath target healed');
    const healed = r.at('av').hp;
    r.endTurn(); r.endTurn(); r.endTurn();
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'av', powerId: 'pw-miss', targetIds: ['oath'] } as Command);
    assert.equal(r.at('av').hp, healed - 5, 'the miss on it cost 5');
    r.endTurn(); r.endTurn(); r.endTurn();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'av', powerId: 'pw-hit', targetIds: ['other'] } as Command);
    assert.equal(r.at('av').hp, healed - 5, 'another enemy: nothing');
  });
});

// ── Sub-step 2: an ally's (or the user's) attack on the power's target ─────────────────────────────────────────────

const THUNDERING: Card = { name: 'Thundering Steel', level: 1, usage: 'At-Will', attack: 'Wisdom vs. AC', range: 'Melee weapon', keywords: ['Divine', 'Thunder', 'Weapon'],
  hit: '2[W] + Wisdom modifier thunder damage.',
  effect: 'The next time you or an ally hits the target before the start of your next turn, the target takes 3 extra thunder damage.' };
const WAR_SONG: Card = { name: 'War Song Strike', level: 1, usage: 'At-Will', attack: 'Charisma vs. AC', range: 'Melee weapon', keywords: ['Arcane', 'Weapon'],
  hit: '1[W] + Charisma modifier damage, and any ally who hits the target before the end of your next turn gains temporary hit points equal to your Constitution modifier. Level 21: 2[W] + Charisma modifier damage.' };
const RINGING: Card = { name: 'Ringing Blow', level: 1, usage: 'At-Will', attack: 'Wisdom vs. AC', range: 'Melee weapon', keywords: ['Divine', 'Thunder', 'Weapon'],
  hit: '1[W] + Wisdom modifier thunder damage.',
  effect: 'Each ally who hits or misses the target before the end of your next turn gains a +2 power bonus to all defenses until the end of his or her next turn.' };
const WAR_CRY: Card = { name: 'Resounding War Cry', level: 17, usage: 'Encounter', attack: 'Charisma vs. Fortitude', keywords: ['Arcane', 'Implement', 'Thunder'],
  hit: '2d6 + Charisma modifier thunder damage. If an ally hits the target with an attack before the end of your next turn, the target is dazed until the end of your next turn.' };

describe('coverage batch 3 (sub-step 2) — an ally\'s attack on the power\'s target', () => {
  it('the ally heads read their victim and instrument; "you or an ally" and "hits or misses" are paired events', () => {
    assert.deepEqual(parseTriggerText('The first time any ally hits the target', 'you', undefined, { powerTarget: true }), { when: 'allyHits', who: 'ally', filter: { onlyOther: 'target' } });
    assert.deepEqual(parseTriggerText('When any ally misses the target with a melee attack', 'you', undefined, { powerTarget: true }), { when: 'allyMisses', who: 'ally', filter: { onlyOther: 'target', attackKind: ['melee'] } });
    assert.deepEqual(parseTriggerText('whenever an ally within 5 squares of you hits with a melee attack', 'you'), { when: 'allyHits', who: 'ally', filter: { range: 5, attackKind: ['melee'] } });
    assert.deepEqual(parseTriggerText('The next time you or an ally hits the target', 'you', undefined, { powerTarget: true }),
      { when: 'allyHits', who: 'ally', filter: { onlyOther: 'target' }, also: [{ when: 'hit', who: 'self', filter: { onlyOther: 'target' } }] });
    assert.equal(parseTriggerText('The next time you or an ally hits the target', 'you'), null, 'two events need a power line to grant them together');
    assert.equal(parseTriggerText('whenever an ally attacks an enemy within 3 squares of the eye and hits', 'you'), null);
  });

  it('Thundering Steel, War Song Strike, Ringing Blow, Resounding War Cry, Zealous Sanction compile to the triggers they print', () => {
    const t = compile(THUNDERING);
    assert.deepEqual(t.notes, []);
    const tg = grantsOf(t.def.effect);
    assert.deepEqual(tg.map(g => g.trigger.when), ['allyHits', 'hit']);
    assert.ok(tg.every(g => g.duration === 'sont' && g.trigger.filter?.oncePerGrant && g.trigger.filter?.onlyOther === 'target' && g.trigger.feature === 'thunderingSteel'), 'one budget, the start of the user\'s next turn');
    const w = compile(WAR_SONG);
    assert.deepEqual(w.notes, []);
    assert.deepEqual(grantsOf(w.def.hit)[0]?.trigger.then.effects, [{ kind: 'heal', tempHp: 3, who: 'triggeringAlly' }]);
    const rb = compile(RINGING);
    assert.deepEqual(grantsOf(rb.def.effect).map(g => g.trigger.when), ['allyHits', 'allyMisses']);
    const wc = compile(WAR_CRY);
    assert.deepEqual(wc.notes, []);
    assert.equal(grantsOf(wc.def.hit)[0]?.trigger.when, 'allyHits', '"If an ally hits the target … before the end of your next turn" is the ally\'s later hit');
    const z = compile(ZEALOUS);
    assert.deepEqual(z.notes, []);
    assert.deepEqual(grantsOf(z.def.hit)[0]?.trigger.then.effects, [{ kind: 'heal', surge: true, who: 'triggeringAlly' }]);
  });

  it('Thundering Steel (engine): the ally\'s hit on the target takes the 3 thunder once; a hit on another enemy never does', () => {
    const steel = { ...compile(THUNDERING).def, id: 'pw-steel' };
    const r = runner(encounter({ combatants: [
      pc('clr', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [steel, mba(40, '1', { id: 'pw-hit' })] }),
      pc('ally', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [mba(40, '1', { id: 'pw-ally' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats }),
      monster('gob', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'clr', powerId: 'pw-steel', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the ally
    r.d20(15);
    const other = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['gob'] } as Command);
    assert.equal(evs(other, 'TriggerFired').filter(e => e.label === 'Thundering Steel').length, 0, 'another enemy: nothing');
    r.at('ally').actions.standard = 1;
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['orc'] } as Command);
    assert.equal(evs(hit, 'TriggerFired').filter(e => e.label === 'Thundering Steel').length, 1, 'the ally\'s hit on the target: the 3 thunder');
    r.at('ally').actions.standard = 1;
    r.d20(15);
    const again = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['orc'] } as Command);
    assert.equal(evs(again, 'TriggerFired').filter(e => e.label === 'Thundering Steel').length, 0, 'the next time only');
  });

  it('War Song Strike (engine): the ally that hits the target gains the temporary hit points; one that hits another enemy does not', () => {
    const song = { ...compile(WAR_SONG).def, id: 'pw-song' };
    const r = runner(encounter({ combatants: [
      pc('bard', { level: 1, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [song] }),
      pc('ally', { level: 1, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, powers: [mba(40, '1', { id: 'pw-ally' })] }),
      pc('other', { level: 1, pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 8, powers: [mba(40, '1', { id: 'pw-other' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, ...orcStats }),
      monster('gob', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'pw-song', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the ally
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['orc'] } as Command);
    assert.equal(r.at('ally').tempHp, 3, 'Constitution modifier 3 (the probe\'s 16)');
    r.endTurn();                                          // the other ally
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'other', powerId: 'pw-other', targetIds: ['gob'] } as Command);
    assert.equal(r.at('other').tempHp ?? 0, 0, 'another enemy: nothing');
  });
});
