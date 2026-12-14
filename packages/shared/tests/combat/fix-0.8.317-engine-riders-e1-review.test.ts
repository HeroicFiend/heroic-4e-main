/**
 * 0.8.317 round 2, lane E1 — the review round. A reviewer read 9bd600b4..31be66bf (the lane's two commits) and
 * found the problems each block below pins, numbered as the review numbered them. Where a card cannot be read
 * correctly the answer is to leave it to the table (noted), never to fire a wrong effect.
 *
 * Card text is quoted from prod (https://heroic4e.com/api/entries/<id>, fields verbatim) on 2026-09-23.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-engine-riders-e1-review.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, longsword, mba, minion, monster, monsterAttack, pathTo, pc, power, runner, type Effect } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { scriptedRng } from '../../src/combat/rng.js';
import { areaPlacementOptions, planTargets } from '../../src/combat/engine/attack.js';
import { eventActorId, fireTriggers } from '../../src/combat/engine/triggers.js';
import { manifestationDamageTypes, exportAttackRiders } from '../../src/rules/attackRiders.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, Decision, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { beastCompanionFrom, buildHeroSetup, keepBakedDamage, legacyBeastNameOf, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import type { CompanionSourceFields, SelectedCompanionProvider } from '../../../client/src/utils/companionProviders.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 16, dex: 14, int: 16, wis: 16, cha: 18 };

/** One prod card, fields verbatim, through the compiler the seat uses at Start. */
function compile(name: string, fields: Record<string, string>, level: number, className: string, abilities = AB): PowerDef & { notAutomated?: string[] } {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? fields.Targets ?? fields['Primary Target'] ?? null,
    attackLine: fields.Attack ?? fields['Primary Attack'] ?? null, hitLine: fields.Hit ?? null, missLine: fields.Miss ?? null,
    effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    secondaryAttackLine: fields[' Secondary Attack'] ?? null, secondaryTargetLine: fields[' Secondary Target'] ?? null,
    secondaryHitLine: fields[' Hit'] ?? null, secondaryMissLine: fields[' Miss'] ?? null, secondaryEffectLine: fields[' Effect'] ?? null,
    computedAttackBonus: (fields.Attack ?? fields['Primary Attack']) ? 6 : null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  const out = compilePcPower(input, { level, abilities, className } as never) as { def: PowerDef; notAutomated?: string[] };
  return { ...out.def, notAutomated: out.notAutomated ?? out.def.notAutomated ?? [] };
}

const grants = (list: readonly Effect[]): Array<Extract<Effect, { kind: 'grantTrigger' }>> =>
  list.filter((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger');

// ── 1. the beast's own numbers ──────────────────────────────────────────────

/** Prod: Blade and Fang (Ranger Attack 17), ID_FMP_POWER_4432. */
const BLADE_AND_FANG = {
  'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon (beast 1)', Keywords: 'Beast, Martial, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', 'Primary Attack': 'Strength vs. AC', Hit: '2[W] + Strength modifier damage.',
  Effect: 'Your beast companion makes a secondary attack against the target.',
  ' Secondary Attack': 'Beast\'s attack bonus vs. AC', ' Hit': '1[B] + beast\'s Strength modifier damage.',
};
/** Prod: the Wolf companion row, ID_FMP_COMPANION_8 (Martial Power), the fields the seat reads. */
const WOLF_ROW: Record<string, string> = {
  Size: 'Medium', Tier: 'Heroic Tier', Speed: '7', Attack: 'Bite', Damage: '1d8',
  Strength: '14', Constitution: '14', Dexterity: '14', Intelligence: '6', Wisdom: '14', Charisma: '6',
  'Armor Class': '14', 'Fortitude Defense': '12', 'Reflex Defense': '12', 'Will Defense': '13',
  'Attack Bonus': '4', 'Ability Score': 'Strength', 'Hit Points at 1st Level': '14', 'Hit Points per Level Gained': '8',
};
/** The legacy "Companion: Wolf" power card (the compendium's Beast Basic Attack card), fields verbatim. */
const WOLF_CARD: Record<string, string> = {
  Hit: '1[B] + beast\'s ability modifier damage.', Attack: 'Beast\'s attack bonus vs. AC', Target: 'One creature',
  Wisdom: '14', Display: 'Beast Basic Attack', Charisma: '6', Defenses: 'AC 15; Fortitude 13, Reflex 13, Will 14',
  Keywords: 'Martial, Implement', Strength: '14', Companion: 'Wolf 1st Level', Dexterity: '14', 'Hit Points': '22',
  Statistics: 'Medium (natural beast), Low-light vision, Speed: 7', 'Action Type': 'Standard action', 'Attack Type': 'Melee',
  'Power Usage': 'At-Will', Constitution: '14', Intelligence: '6', 'Trained Skills': 'Endurance, Perception',
  'Healing Surge Value': '5 (2 Surges per day)',
};
const RANGER_STAMP: HeroStamp = {
  maxHp: 120, surgesPerDay: 9, surgeValue: 30, speed: 6,
  abilities: { Str: 18, Con: 14, Dex: 20, Int: 10, Wis: 16, Cha: 8 }, defenses: { ac: 31, fortitude: 28, reflex: 30, will: 27 },
  attackRiders: [], proficiencies: [],
};
const SEAT = { id: 'ranger', characterId: 'c-ranger', ownerUid: 'u', pos: { x: 4, y: 4, elev: 0 }, controller: 'host' as const };

describe('E1 review 1 — a beast\'s secondary attack rolls the beast\'s own attack bonus and [B] die', () => {
  it('the seat builds the wolf the way heroSetup really builds it (the selected companion) and the stage rolls its +21 and its 1d8', () => {
    const provider: SelectedCompanionProvider = { selectionKey: 'Companion:ID_FMP_CLASS_FEATURE_1030', companionId: 'ID_FMP_COMPANION_8', providerFeatureId: 'ID_FMP_CLASS_FEATURE_1030', family: 'ranger-beast' };
    const source: CompanionSourceFields = { internalId: 'ID_FMP_COMPANION_8', name: 'Wolf', fields: WOLF_ROW };
    const built = buildHeroSetup({ name: 'Rana', level: 17, className: 'Ranger', payload: { version: 3, level: 17, selectedEquipment: [] } },
      RANGER_STAMP, new Map(), SEAT, { features: [], items: [], companionProviders: [{ provider, source }] });
    const wolf = built.setup.companions?.[0];
    assert.ok(wolf, 'the wolf is seated');
    // The wolf's row: Attack Bonus 4 + level 17; Bite 1d8 + Strength (14, +1 at 11th → 15, +2).
    const bite = wolf!.powers[0];
    assert.equal(bite.attack?.bonus, 21);
    const def = compile('Blade and Fang', BLADE_AND_FANG, 17, 'Ranger');
    def.attack!.bonus = 30;
    const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
      { ...built.setup, weapon: longsword, powers: [...built.setup.powers, def], companions: [{ ...wolf!, pos: { x: 6, y: 4, elev: 0 } }], initiativeBonus: 30 },
      monster('boar', { level: 17, pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 300, defenses: { ac: 31, fort: 29, ref: 28, will: 28 } }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'ranger');
    r.d20(15, 19);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    const swing = evs(events, 'AttackResolved').find(s => s.attackerId === wolf!.id);
    assert.ok(swing, 'the wolf makes the secondary attack');
    assert.equal(swing!.terms[0].value, 21, 'the wolf\'s own attack bonus — it rolled +0 before');
    const dice = evs(events, 'RollMade').filter(m => m.kind === 'damage' && m.combatantId === wolf!.id).map(m => m.expr);
    assert.ok(dice.some(x => /^1d8\+2$/.test(x)), `the wolf's 1d8 and its +2 Strength: ${dice.join(', ')}`);
  });

  it('the legacy "Companion: Wolf" card: with its row the wolf gets the same basic attack; without it, none — and says the beast\'s stages are the table\'s', () => {
    assert.equal(legacyBeastNameOf(WOLF_CARD, 'Companion: Wolf'), 'Wolf');
    const withRow = beastCompanionFrom(WOLF_CARD, 'Companion: Wolf', SEAT, 17, WOLF_ROW)!;
    const bite = withRow.setup.powers[0];
    assert.equal(bite?.basic, 'melee');
    assert.equal(bite?.attack?.bonus, 21, 'Attack Bonus 4 + your level 17');
    assert.deepEqual((bite?.hit[0] as Extract<Effect, { kind: 'damage' }>).damage, { dice: '1d8', flat: 2, type: [] });
    assert.equal(beastCompanionFrom(WOLF_CARD, 'Companion: Wolf', SEAT, 17, WOLF_ROW, 1)!.setup.powers[0]?.attack?.bonus, 20, 'a hybrid ranger\'s beast rolls one lower');
    const without = beastCompanionFrom(WOLF_CARD, 'Companion: Wolf', SEAT, 17)!;
    assert.deepEqual(without.setup.powers, []);
    assert.ok(without.notes.some(n => /left to the table/.test(n)), without.notes.join(' | '));
  });

  it('a beast seated with no attack of its own (powers: []) makes no secondary attack at +0 with a guessed d8 — the stage is noted', () => {
    const def = compile('Blade and Fang', BLADE_AND_FANG, 17, 'Ranger');
    def.attack!.bonus = 30;
    const beast = beastCompanionFrom(WOLF_CARD, 'Companion: Wolf', SEAT, 17)!.setup;
    const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
      pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 17, maxHp: 120, weapon: longsword, powers: [def], companions: [{ ...beast, pos: { x: 6, y: 4, elev: 0 } }] }),
      monster('boar', { level: 17, pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    assert.equal(evs(events, 'AttackResolved').filter(s => s.attackerId === beast.id).length, 0, 'no swing at +0');
    assert.equal(evs(events, 'RollMade').filter(m => m.combatantId === beast.id).length, 0, 'no d8 guessed');
    assert.ok(evs(events, 'NotAutomated').some(n => /make the secondary attack by hand/.test(n.text)));
  });
});

// ── 2. Pursuit of the Hunter ─────────────────────────────────────────────────

/** Prod: Pursuit of the Hunter (Wilden Racial Power), fields verbatim. */
const PURSUIT = {
  'Power Usage': 'Encounter', 'Action Type': 'Immediate Reaction', 'Attack Type': 'Personal',
  Trigger: 'An enemy within 2 squares of you moves on its turn',
  Effect: 'You shift 3 squares. Until the end of your next turn, you deal 1d6 extra damage to the triggering enemy when you hit it, and you don\'t take the –2 penalty to attack rolls for attacking it when it has cover or concealment.',
};

describe('E1 review 2 — Pursuit of the Hunter: the 1d6 is on a LATER hit and the cover waiver is against the enemy', () => {
  it('compiles to the shift and two timed riders scoped to the triggering enemy — no damage now, no cover for the user', () => {
    const def = compile('Pursuit of the Hunter', PURSUIT, 1, 'Wilden');
    assert.deepEqual(def.notAutomated, []);
    const body = def.trigger?.then.effects ?? [];
    assert.equal(body[0]?.kind, 'shift');
    assert.equal(body.filter(e => e.kind === 'damage').length, 0, 'the 1d6 was dealt at once, with no attack');
    assert.equal(body.filter(e => e.kind === 'condition').length, 0, 'the user was given cover');
    const mods = body.filter((e): e is Extract<Effect, { kind: 'modifier' }> => e.kind === 'modifier');
    assert.deepEqual(mods.map(m => [m.modifier.applies, m.modifier.dice ?? m.modifier.value, m.modifier.against?.vsCreature, m.duration]), [
      ['damage', '1d6', 'triggering', 'eont'], ['ignoreCover', 1, 'triggering', 'eont'], ['ignoreConcealment', 1, 'triggering', 'eont'],
    ]);
  });

  it('in the delve: the orc moving on its turn costs it nothing now; the wilden\'s next hit on it deals the 1d6, and its cover costs nothing', () => {
    const def = compile('Pursuit of the Hunter', PURSUIT, 1, 'Wilden');
    const strike = mba(20, '1d8', { id: 'wild-strike', name: 'Strike' });
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('wilden', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, level: 1, abilities: AB, maxHp: 60, powers: [def, strike] }),
      monster('orc', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 80 }),
      monster('goblin', { pos: { x: 12, y: 9, elev: 0 }, initiativeBonus: 2, maxHp: 80 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'orc');
    const hp = r.at('orc').hp;
    const moved = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 4), cell(6, 4)), mode: 'walk' });
    assert.ok(evs(moved, 'TriggerFired').some(t => t.label === 'Pursuit of the Hunter'), 'the reaction answered the orc\'s own move');
    assert.equal(r.at('orc').hp, hp, 'no damage without an attack');
    assert.ok(!r.at('wilden').conditions.some(c => c.kind === 'cover'), 'the wilden has no cover from its own card');
    // The wilden's turn: it hits the orc — the 1d6 rides the hit, and the orc's cover costs the wilden nothing.
    r.untilTurn('wilden');
    const w = r.at('wilden');
    r.state.combatants.orc.pos = { x: w.pos.x + 1, y: w.pos.y, elev: 0 };
    r.state.combatants.goblin.pos = { x: w.pos.x, y: w.pos.y + 1, elev: 0 };
    for (const id of ['orc', 'goblin']) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'condition', condition: 'cover', duration: 'encounter', who: 'target' } });
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'wilden', powerId: 'wild-strike', targetIds: ['orc'] });
    const rolls = evs(hit, 'RollMade').filter(m => m.kind === 'damage' && m.combatantId === 'wilden').map(m => `${m.label}:${m.expr}`);
    assert.ok(rolls.some(x => /Pursuit of the Hunter:1d6/.test(x)), `the 1d6 extra rolls on the hit: ${rolls.join(', ')}`);
    assert.ok(!evs(hit, 'AttackResolved')[0].terms.some(t => t.label === 'cover'), 'no –2 for the orc\'s cover');
    // Another creature is not the triggering enemy: its cover counts, and no 1d6 rides the hit.
    r.state.combatants.wilden.actions.standard = 1;
    r.d20(15);
    const other = r.do({ type: 'Attack', actorId: 'wilden', powerId: 'wild-strike', targetIds: ['goblin'] });
    assert.ok(evs(other, 'AttackResolved')[0].terms.some(t => t.label === 'cover'), 'the goblin\'s cover still counts');
    assert.ok(!evs(other, 'RollMade').some(m => /Pursuit of the Hunter/.test(m.label ?? '')), 'no extra damage against the goblin');
  });
});

// ── 3. "… on its turn" is the ACTOR's turn ───────────────────────────────────

describe('E1 review 3 — "on its turn" checks the creature that acted, never the counterpart', () => {
  it('the actor of each event: the mover (not when forced or moved by another), the attacker from either side', () => {
    const mv = { when: 'moved' as const, subjectId: 'orc', otherId: null, phase: 'reaction' as const };
    assert.equal(eventActorId(mv), 'orc');
    assert.equal(eventActorId({ ...mv, otherId: 'fighter', forced: true } as never), null, 'a push on the fighter\'s turn is not the orc moving');
    assert.equal(eventActorId({ ...mv, movedBy: 'wizard' }), null, 'a teleport another creature\'s power made');
    assert.equal(eventActorId({ ...mv, movedBy: 'orc' }), 'orc');
    assert.equal(eventActorId({ when: 'attacked', subjectId: 'rogue', otherId: 'orc', phase: 'interrupt' }), 'orc', 'the attacked event\'s subject is the TARGET');
    assert.equal(eventActorId({ when: 'hit', subjectId: 'orc', otherId: 'rogue', phase: 'reaction' }), 'orc');
    assert.equal(eventActorId({ when: 'allyAttacked', subjectId: 'rogue', otherId: 'orc', phase: 'reaction' }), 'orc');
    assert.equal(eventActorId({ when: 'forcedMoved', subjectId: 'orc', otherId: 'fighter', phase: 'reaction' }), null);
  });

  it('a push of the enemy on the pusher\'s turn (the payload every forced move carries once it fires `moved`) sets off nothing; its own move does', () => {
    const def = compile('Pursuit of the Hunter', PURSUIT, 1, 'Wilden');
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('fighter', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 60 }),
      pc('wilden', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, level: 1, abilities: AB, maxHp: 60, powers: [def, mba(4)] }),
      monster('orc', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 50 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'fighter');
    const ctx = new Ctx(r.state, scriptedRng(3), 9001);
    const pushed = fireTriggers(ctx, { when: 'moved', subjectId: 'orc', otherId: 'fighter', fromPos: { x: 7, y: 4 }, moveMode: null, phase: 'reaction', movedBy: 'fighter', forced: true } as never);
    assert.equal(pushed.length, 0, 'the fighter\'s push is not the orc moving on its turn');
    const early = fireTriggers(ctx, { when: 'moved', subjectId: 'orc', otherId: null, fromPos: { x: 7, y: 4 }, moveMode: 'walk', phase: 'reaction' });
    assert.equal(early.length, 0, 'nor is a move on the fighter\'s turn at all');
  });
});

// ── 4. "each creature that attacks you" answers the attack once it is made ──

/** Prod: Warlock's Wrath (the power the feat grants), ID_FMP_POWER_10240. */
const WARLOCKS_WRATH = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Personal', Keywords: 'Arcane, Fire',
  Effect: 'You fill your space and the squares around it with whirling fire. Until the end of your next turn, you gain a bonus to all defenses equal to your Charisma modifier, and each enemy that attacks you takes fire damage equal to half your level + your Intelligence modifier.',
};

describe('E1 review 4 — "each enemy that attacks you takes …" waits for the attack roll', () => {
  it('a minion that attacks rolls its attack first, then takes the fire', () => {
    const ww = compile('Warlock\'s Wrath', WARLOCKS_WRATH, 10, 'Warlock');
    const [g] = grants(ww.effect);
    assert.equal(g?.trigger.when, 'afterAttack');
    assert.equal(g?.trigger.who, 'enemy');
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
      pc('lock', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 10, abilities: AB, maxHp: 200, powers: [ww, mba(4)] }),
      minion('mook', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'lock', powerId: ww.id });
    r.untilTurn('mook');
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'mook', powerId: r.at('mook').powers[0].def.id, targetIds: ['lock'] });
    const order = events.map(e => e.body.type === 'AttackResolved' ? 'roll' : e.body.type === 'DamageApplied' && (e.body as { targetId: string }).targetId === 'mook' ? 'burn' : null).filter(Boolean);
    assert.deepEqual(order, ['roll', 'burn'], 'the attack is made, then the attacker burns');
  });
});

// ── 5. the seat's placement of an area response ─────────────────────────────

describe('E1 review 5 — an answered area response: offered placements catch the aimed creature, and a use that cannot be made costs nothing', () => {
  const riposteBase: PowerDef = {
    id: 'riposte', name: 'Thunder Riposte', action: 'immediateReaction', usage: { kind: 'encounter' }, keywords: ['arcane', 'thunder'], kind: 'attack',
    area: { kind: 'closeBlast', size: 2 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'fort', bonus: 30, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '10', type: ['thunder'] } }], miss: [], effect: [],
  };
  const riposte: PowerDef = { ...riposteBase, trigger: { when: 'hit', who: 'enemy', actionCost: 'immediateReaction', auto: false, label: 'Thunder Riposte', feature: 'riposte', then: { power: riposteBase } } };
  function table(): ReturnType<typeof runner> {
    const r = runner(encounter({ battlefield: arena(14, 12), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
      pc('sword', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 1, level: 23, abilities: AB, maxHp: 200, powers: [riposte, mba(10)] }),
      monster('brute', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 90, powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
      monster('north', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 2, maxHp: 90 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['sword'] });
    const w = r.state.pendingDecisions.find(d => d.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }>;
    r.d20(15, 15);
    r.do({ type: 'React', actorId: w.forId, decisionId: w.id, powerId: w.options[0].powerId });
    return r;
  }
  const anchorOf = (r: ReturnType<typeof runner>): Extract<Decision, { kind: 'areaAnchor' }> =>
    r.state.pendingDecisions.find(d => d.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }>;

  it('a one-target blast aimed at the brute offers only placements that catch the brute', () => {
    const r = table();
    const a = anchorOf(r);
    assert.ok(a, 'the seat is asked where the blast falls');
    const ctx = new Ctx(r.state, scriptedRng(5), 9002);
    for (const o of a.options) {
      const plan = planTargets(ctx, r.at('sword'), riposteBase, { free: true, origin: o.cell, cells: [o.cell], targetIds: ['brute'] });
      assert.ok(plan.candidates.some(c => c.id === 'brute'), `option ${JSON.stringify(o.cell)} catches the brute`);
    }
    const pick = a.options[a.options.length - 1];
    const ev = r.do({ type: 'ChooseAreaAnchor', actorId: a.forId, decisionId: a.id, cell: pick.cell });
    assert.ok(evs(ev, 'DamageApplied').some(d => d.sourceId === 'sword' && d.targetId === 'brute'), 'the riposte lands');
  });

  it('a placement the use can no longer make (the brute has left the area) hands back the card, the immediate action and the trigger', () => {
    const r = table();
    const a = anchorOf(r);
    r.state.combatants.brute.pos = { x: 12, y: 10, elev: 0 };
    const ev = r.do({ type: 'ChooseAreaAnchor', actorId: a.forId, decisionId: a.id, cell: a.options[0].cell });
    const sword = r.at('sword');
    assert.equal(sword.powers.find(p => p.def.id === 'riposte')?.expended, false, 'the encounter power is not spent');
    assert.notEqual(sword.actions.immediateUsedRound, r.state.round, 'the immediate action is handed back');
    assert.ok(!sword.history.triggersFiredThisEncounter.includes('riposte'), 'the trigger may fire again');
    assert.ok(evs(ev, 'Note').some(n => /not used/.test(n.text)), 'the seat is told why');
  });

  it('an area burst aimed at a creature out of range: the ENGINE\'s answer (a timeout) is refused and refunded as it always was; a square the seat names lands', () => {
    const burstBase: PowerDef = {
      id: 'burst', name: 'Spiteful Burst', action: 'immediateReaction', usage: { kind: 'encounter' }, keywords: ['arcane'], kind: 'attack',
      area: { kind: 'areaBurst', size: 1, within: 5 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 30, kind: 'area' }, hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }], miss: [], effect: [],
    };
    const burst: PowerDef = { ...burstBase, trigger: { when: 'hit', who: 'enemy', actionCost: 'immediateReaction', auto: false, label: 'Spiteful Burst', feature: 'spiteful', then: { power: burstBase } } };
    const run = (answer: 'default' | 'seat'): ReturnType<typeof runner> => {
      const r = runner(encounter({ battlefield: arena(18, 12), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
        pc('mage', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 1, level: 20, abilities: AB, maxHp: 200, powers: [burst, mba(10)] }),
        monster('archer', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 30, maxHp: 90, powers: [monsterAttack('Arrow', 30, 'ac', '1d4', { basic: 'ranged', area: { kind: 'ranged', range: 20, long: 20 } })] }),
        monster('near', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 2, maxHp: 90 }),
      ] }));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'archer', powerId: r.at('archer').powers[0].def.id, targetIds: ['mage'] });
      const w = r.state.pendingDecisions.find(d => d.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }>;
      r.d20(15);
      r.do({ type: 'React', actorId: w.forId, decisionId: w.id, powerId: w.options[0].powerId });
      const a = r.state.pendingDecisions.find(d => d.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }> | undefined;
      assert.ok(a, 'the seat is asked where to centre the burst');
      if (answer === 'default') r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: a!.id, choice: 'default' });
      else r.do({ type: 'ChooseAreaAnchor', actorId: a!.forId, decisionId: a!.id, cell: { x: 5, y: 5 } });
      return r;
    };
    const lapsed = run('default');
    assert.equal(lapsed.at('mage').powers.find(p => p.def.id === 'burst')?.expended, false, 'the engine centres it on the archer, out of range: refused, refunded');
    assert.equal(lapsed.at('near').hp, 90);
    const placed = run('seat');
    assert.ok(placed.at('near').hp < 90, 'the seat\'s own square is where it lands');
  });
});

// ── 6. every later swing is re-measured after a move between swings ────────

/** Prod: Cruel Cage of Steel (Ranger Attack 19), ID_FMP_POWER_285. */
const CRUEL_CAGE = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', 'Power Type': 'Attack',
  Targets: 'One, two, or three creatures', Attack: 'Strength + 2 vs. AC, three attacks',
  Hit: '2[W] + Strength modifier damage (first attack; main), 2[W] + Strength modifier damage (second attack; off-hand), and 1[W] + Strength modifier (third attack; main). A target hit once is dazed until the end of your next turn. A target hit twice is stunned until the end of your next turn. A target hit three times is weakened and stunned until the end of your next turn.',
  Miss: 'Half damage per attack, and the target is not dazed, stunned, or weakened.',
  Effect: 'After the first attack and after the second attack, you can shift 1 square.',
};

describe('E1 review 6 — a seat that shifts away between swings loses the swings it can no longer reach, the same target\'s included', () => {
  it('Cruel Cage of Steel, one ogre: shifted out of reach after the first attack, the second is lost in words and no third is made', () => {
    const cage = compile('Cruel Cage of Steel', CRUEL_CAGE, 19, 'Ranger');
    cage.attack!.bonus = 30;
    const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
      pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 19, maxHp: 150, weapon: longsword, powers: [cage] }),
      monster('ogre', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(15, 15, 15);
    const all = [...r.do({ type: 'Attack', actorId: 'ranger', powerId: cage.id, targetIds: ['ogre'] })];
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(d, 'the seat is asked where to shift');
    const away = d.candidates.find(c => c.x === 3)!;
    all.push(...r.do({ type: 'ChooseMoveDestination', actorId: 'ranger', decisionId: d.id, cell: away }));
    assert.equal(evs(all, 'AttackResolved').filter(s => s.attackerId === 'ranger').length, 1);
    const lost = evs(all, 'AttackLost');
    assert.equal(lost.length, 1);
    assert.match(lost[0].reason, /out of reach/);
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('a window the move BETWEEN swings raises (a seat\'s reaction to its own teleport) waits with the swing: the next swing resolves only after it is answered', () => {
    const hop = power({ name: 'Blink Strikes', keywords: ['weapon'], attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
      targets: { count: 'two', filter: 'creature' }, hit: [{ kind: 'damage', damage: { dice: '2', type: [] } }],
      betweenAttacks: [{ kind: 'teleport', squares: 3, who: 'self' }] });
    const ward: TriggerDef = { when: 'moved', filter: { moveMode: ['teleport'] }, actionCost: 'free', auto: false, label: 'Blink Ward', feature: 'blinkWard',
      then: { effects: [{ kind: 'heal', tempHp: 5, who: 'self' } as Effect] } };
    const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
      pc('blink', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 80, powers: [hop], triggers: [ward] }),
      monster('near', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 90 }),
      monster('far', { pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 90 }),
    ] }));
    r.start();
    r.d20(15, 15);
    const all = [...r.do({ type: 'Attack', actorId: 'blink', powerId: hop.id, targetIds: ['near', 'far'] })];
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(d, 'the seat aims the teleport between the swings');
    const beside = d.candidates.find(c => c.x === 6 && c.y === 4) ?? d.candidates.find(c => Math.max(Math.abs(c.x - 7), Math.abs(c.y - 4)) === 1)!;
    all.push(...r.do({ type: 'ChooseMoveDestination', actorId: 'blink', decisionId: d.id, cell: beside }));
    const w = r.state.pendingDecisions.find(x => x.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }> | undefined;
    assert.ok(w, 'the teleport raised the seat\'s reaction window');
    assert.equal(evs(all, 'AttackResolved').length, 1, 'the second swing waits for that answer');
    assert.equal(r.state.suspended?.kind, 'attack');
    all.push(...r.do({ type: 'React', actorId: 'blink', decisionId: w!.id, powerId: w!.options[0].powerId }));
    assert.equal(evs(all, 'AttackResolved').length, 2, 'answered, the swing goes on');
    assert.ok(r.at('blink').tempHp >= 5, 'and the reaction landed first');
  });

  it('a seat that shifts but stays in reach makes all three', () => {
    const cage = compile('Cruel Cage of Steel', CRUEL_CAGE, 19, 'Ranger');
    cage.attack!.bonus = 30;
    const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
      pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 19, maxHp: 150, weapon: longsword, powers: [cage] }),
      monster('ogre', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(15, 15, 15);
    const all = [...r.do({ type: 'Attack', actorId: 'ranger', powerId: cage.id, targetIds: ['ogre'] })];
    for (let g = 0; g < 3; g++) {
      const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
      if (!d) break;
      const beside = d.candidates.find(c => Math.max(Math.abs(c.x - 5), Math.abs(c.y - 4)) === 1)!;
      all.push(...r.do({ type: 'ChooseMoveDestination', actorId: 'ranger', decisionId: d.id, cell: beside }));
    }
    assert.equal(evs(all, 'AttackResolved').filter(s => s.attackerId === 'ranger').length, 3);
    assert.equal(evs(all, 'AttackLost').length, 0);
  });
});

// ── 7. one catch rule for the use, the default and the options ─────────────

describe('E1 review 7 — the placement options, the engine\'s best anchor and the use share one catch rule', () => {
  it('each offered placement names exactly the enemies the use would catch there (a target restriction included)', () => {
    const blast: PowerDef = {
      id: 'b', name: 'Picky Blast', action: 'standard', usage: { kind: 'atWill' }, keywords: [], kind: 'attack',
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy', predicate: { kind: 'not', p: { kind: 'target.isBloodied' } } },
      attack: { vs: 'ref', bonus: 10, kind: 'close' }, hit: [], miss: [], effect: [],
    };
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      pc('caster', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, powers: [blast] }),
      monster('a', { pos: { x: 7, y: 6, elev: 0 }, maxHp: 40 }),
      monster('b', { pos: { x: 8, y: 7, elev: 0 }, maxHp: 40 }),
      monster('c', { pos: { x: 4, y: 5, elev: 0 }, maxHp: 40 }),
    ] }));
    r.start();
    r.state.combatants.b.hp = 10; // bloodied: the card's restriction leaves it out
    const ctx = new Ctx(r.state, scriptedRng(7), 9003);
    const options = areaPlacementOptions(ctx, r.at('caster'), blast, null);
    assert.ok(options.length > 1);
    for (const o of options) {
      const plan = planTargets(ctx, r.at('caster'), blast, { free: true, origin: o.cell, cells: [o.cell] });
      assert.equal(plan.candidates.filter(c => c.side !== 'party').length, o.enemies, `${JSON.stringify(o.cell)}`);
      assert.ok(!plan.candidates.some(c => c.id === 'b'));
    }
    // The engine's own default (no placement named) is one of those placements, catching the most.
    const best = planTargets(ctx, r.at('caster'), blast, { free: true });
    assert.equal(best.candidates.length, Math.max(...options.map(o => o.enemies)));
  });
});

// ── 8. the off-hand term and a baked rider ──────────────────────────────────

describe('E1 review 8 — the off-hand weapon\'s proficiency counts only when the build is proficient; a baked rider survives its line', () => {
  const stamp = (proficiencies: string[] | undefined): HeroStamp => ({
    maxHp: 60, surgesPerDay: 8, surgeValue: 15, speed: 6, abilities: { Str: 16, Con: 12, Dex: 18, Int: 10, Wis: 14, Cha: 8 },
    defenses: { ac: 20, fortitude: 16, reflex: 18, will: 15 }, attackRiders: [], ...(proficiencies ? { proficiencies } : {}),
  });
  const build = (proficiencies: string[] | undefined) => buildHeroSetup(
    { name: 'Tess', level: 5, className: 'Ranger', payload: { version: 3, level: 5, selectedEquipment: [
      { id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' },
      { id: 'eq-2', name: 'Scimitar', equippedSlot: 'offHand', weaponGroup: 'Heavy Blade' },
    ] } },
    stamp(proficiencies), new Map(), { ...SEAT, id: 'tess' },
    { features: [], items: [
      { id: 'eq-1', name: 'Longsword', slot: 'mainHand', enhancement: 0, category: 'weapon', hasBuilderRules: false, fields: { Group: 'Heavy Blade', Damage: '1d8', 'Proficiency Bonus': '3', 'Weapon Category': 'Military Melee', Properties: 'Versatile' } },
      { id: 'eq-2', name: 'Scimitar', slot: 'offHand', enhancement: 0, category: 'weapon', hasBuilderRules: false, fields: { Group: 'Heavy Blade', Damage: '1d8', 'Proficiency Bonus': '2', 'Weapon Category': 'Military Melee', Properties: 'High crit' } },
    ] },
  );

  it('proficient with the scimitar: +2; not proficient: 0 — the sheet workup\'s own rule; a legacy save with no list keeps the printed number', () => {
    assert.equal(build(['Military Melee']).setup.offHand?.proficiency, 2);
    assert.equal(build(['Longsword']).setup.offHand?.proficiency, 0);
    assert.equal(build(['Longsword']).setup.weapon?.proficiency, 3, 'the main weapon keeps the number the seat\'s total already carries');
    assert.equal(build(undefined).setup.offHand?.proficiency, 2);
  });

  it('the swing made with an off-hand weapon the build is not proficient with pays the whole difference', () => {
    const setup = build(['Longsword']).setup;
    const twin = power({ name: 'Two Swings', keywords: ['weapon'], attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true, hand: 'offHand' },
      area: { kind: 'melee', reach: 1, weapon: true }, hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }] });
    const r = runner(encounter({ battlefield: arena(10, 8), combatants: [
      { ...setup, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, powers: [twin] },
      monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 90 }),
    ] }));
    r.start();
    r.d20(15);
    const swing = evs(r.do({ type: 'Attack', actorId: 'tess', powerId: twin.id, targetIds: ['orc'] }), 'AttackResolved')[0];
    const term = swing.terms.find(t => /off-hand/.test(t.label));
    assert.equal(term?.value, -3, `the longsword's +3 is not the scimitar's, which this build does not have: ${JSON.stringify(swing.terms)}`);
  });

  it('an off-hand attack line compiled from its own Hit line keeps the baked Hit-line rider (Tactician\'s Armor family) the runtime withholds from it', () => {
    const rider = { t: 'damage' as const, v: 2, type: 'item' as const, src: 'Probe Armor', w: 'any' as const, hitAbilities: ['strength'] };
    const built = buildHeroSetup(
      { name: 'Tess', level: 5, className: 'Ranger', payload: { version: 3, level: 5,
        selectedPowers: { 'enc-1': { id: 'p-twin-cut', name: 'Twin Cut' } },
        selectedEquipment: [
          { id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' },
          { id: 'eq-2', name: 'Scimitar', equippedSlot: 'offHand', weaponGroup: 'Heavy Blade' },
        ] } },
      { ...stamp(['Military Melee']), attackRiders: [rider] },
      new Map([['p-twin-cut', { fields: {
        'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon',
        Target: 'One or two creatures', Attack: 'Strength vs. AC (main weapon and off-hand weapon), two attacks',
        Hit: '1[W] + Strength modifier damage per attack.',
      } }]]),
      { ...SEAT, id: 'tess' },
      { features: [], items: [
        { id: 'eq-1', name: 'Longsword', slot: 'mainHand', enhancement: 0, category: 'weapon', hasBuilderRules: false, fields: { Group: 'Heavy Blade', Damage: '1d8', 'Proficiency Bonus': '3', 'Weapon Category': 'Military Melee' } },
        { id: 'eq-2', name: 'Scimitar', slot: 'offHand', enhancement: 0, category: 'weapon', hasBuilderRules: false, fields: { Group: 'Heavy Blade', Damage: '1d8', 'Proficiency Bonus': '2', 'Weapon Category': 'Military Melee' } },
      ] },
    );
    const cut = built.setup.powers.find(p => p.name === 'Twin Cut')!;
    assert.ok(cut, built.lines.map(l => l.text).join(' | '));
    const primary = cut.hit.find((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && !e.damage.extra)!;
    assert.equal(primary.damage.flat, 2, `the baked +2 rides the card's own damage: ${JSON.stringify(cut.hit)}`);
    // …and the runtime modifier for the same rider still stays away from this card (it would be paid twice).
    const mod = (built.setup.modifiers ?? []).find(m => m.source === 'Probe Armor');
    assert.ok(mod && JSON.stringify(mod.predicate).includes('"Twin Cut"'), JSON.stringify(mod));
  });

  it('keepBakedDamage adds the rider the sheet baked (and the engine does not restore) to the damage the line compiles to', () => {
    const def = power({ name: 'Whirling Rend', hit: [{ kind: 'damage', damage: { weaponDice: 2, ability: 'str', type: [] } }, { kind: 'damage', damage: { dice: '1d6', type: [], extra: true } }] });
    keepBakedDamage(def, 2);
    const [primary, extra] = def.hit as Array<Extract<Effect, { kind: 'damage' }>>;
    assert.equal(primary.damage.flat, 2);
    assert.equal(extra.damage.flat, undefined, 'the extra dice are not the attack\'s damage roll');
  });
});

// ── 9. half damage on a miss keeps its typed part ────────────────────────────

describe('E1 review 9 — a halved miss keeps Shocking Flame\'s +2 fire typed', () => {
  it('against resist 5 fire, the missed swing\'s fire half is resisted and the untyped half lands', () => {
    const SHOCKING = new Map([['melee:damage', [{ value: 2, type: 'feat' as const, source: 'Shocking Flame (Feat)', conditional: 'when manifesting firesoul or stormsoul' }]]]);
    const text = 'When manifesting firesoul or stormsoul, your melee attacks deal an extra 2 fire damage or an extra 2 lightning damage, respectively.';
    const KI = { groups: [], name: 'ki focus', handsRequired: null, properties: [], implementTypes: ['ki focus'], isImplement: true, weaponCategory: null };
    const modifiers = ridersToModifiers(exportAttackRiders(SHOCKING, null, KI, undefined, { manifestations: ['firesoul'] }), { sourceText: () => text });
    const brand = power({ name: 'Burning Brand', keywords: ['implement'], area: { kind: 'melee', reach: 1 }, attack: { vs: 'ref', bonus: 0, kind: 'melee', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '10', type: [], halfOnMiss: true } }] });
    const r = runner(encounter({ battlefield: arena(10, 8), combatants: [
      pc('genasi', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, level: 11, abilities: AB, maxHp: 80, powers: [brand], modifiers }),
      monster('salamander', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 90, defenses: { ac: 40, fort: 40, ref: 40, will: 40 }, passives: { resist: [{ type: 'fire', value: 5 }] } } as never),
    ] }));
    r.start();
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'genasi', powerId: brand.id, targetIds: ['salamander'] });
    const dmg = evs(events, 'DamageApplied').find(d => d.targetId === 'salamander')!;
    // 10 untyped + 2 fire, resist 5 fire takes the 2 fire (not 5 off the whole), then halved: 10 / 2 = 5.
    assert.equal(dmg.amount, 5, JSON.stringify(dmg));
  });
});

// ── 10. once per any turn, and the three budgeted grants read correctly ─────

/** Prod: Vigorous Cadence (Bard Attack 5), Harmonious Thunder (Monk Attack 1), Many Doors Curse (Battlemind Attack 29). */
const VIGOROUS_CADENCE = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', Keywords: 'Arcane, Healing, Implement', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Charisma vs. Fortitude', Hit: '2d6 + Charisma modifier damage.', Miss: 'Half damage.',
  Effect: 'Until the end of the encounter, the first time the target makes an attack roll during each of its turns, your ally nearest to it regains hit points equal to your Charisma modifier.',
};
const HARMONIOUS_THUNDER = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee touch', Keywords: 'Implement, Psionic, Thunder', 'Power Type': 'Attack',
  Target: 'One or two creatures', Attack: 'Dexterity vs. Fortitude', Hit: '3d6 + Dexterity modifier thunder damage.', Miss: 'Half damage.',
  Effect: 'The first time either one of the targets takes damage during a turn, the other target takes thunder damage equal to your Strength modifier. This effect lasts until the end of the encounter or until one of the targets drops to 0 hit points.',
};
const MANY_DOORS_CURSE = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Psionic, Psychic, Teleportation, Weapon', 'Power Type': 'Attack',
  Target: 'One creature', Attack: 'Constitution vs. AC', Hit: '4[W] + Constitution modifier damage.', Miss: 'Half damage.',
  Effect: 'The target is subject to your many doors curse (save ends). While the target is affected by your many doors curse, the first time each turn that the target takes damage from an attack, you can teleport it to a square adjacent to you or an ally you can see as a free action. When you teleport the target this way, it takes 10 psychic damage.',
};

describe('E1 review 10 — "during a turn" is any turn; three budgeted grants that answered the user\'s own events are left to the table', () => {
  for (const [name, fields, cls] of [['Vigorous Cadence', VIGOROUS_CADENCE, 'Bard'], ['Many Doors Curse', MANY_DOORS_CURSE, 'Battlemind']] as const) {
    it(`${name}: no trigger on the user's own rolls or damage — the sentence is noted`, () => {
      const def = compile(name, fields, 10, cls);
      assert.equal(grants([...def.effect, ...def.hit, ...def.miss]).length, 0, JSON.stringify(def.effect));
      assert.ok((def.notAutomated ?? []).some(n => /the first time/i.test(n)), JSON.stringify(def.notAutomated));
    });
  }
  // 0.8.318 (owed round): Harmonious Thunder is read now — as the LINK between its two targets (either target's damage,
  // answered on the other), never as the user's own damage (fix-0.8.318-engine-owed.test.ts has the engine side).
  it('Harmonious Thunder: no trigger on the user\'s own rolls or damage — the grant is the targets\' link', () => {
    const def = compile('Harmonious Thunder', HARMONIOUS_THUNDER, 10, 'Monk');
    const g = grants([...def.effect, ...def.hit, ...def.miss]);
    assert.equal(g.length, 1, JSON.stringify(def.effect));
    assert.equal(g[0].trigger.when, 'takesDamage');
    assert.equal(g[0].trigger.filter?.onlySubject, 'eitherTarget', 'about the targets, never the user');
    assert.equal(g[0].trigger.bodyTarget, 'otherTarget');
    assert.ok(!(def.notAutomated ?? []).some(n => /the first time/i.test(n)), JSON.stringify(def.notAutomated));
  });

  it('Many Doors Curse deals no 10 psychic damage when it is used — that damage belongs to a teleport "this way"', () => {
    const def = compile('Many Doors Curse', MANY_DOORS_CURSE, 29, 'Battlemind');
    assert.equal([...def.effect, ...def.hit].filter(e => e.kind === 'damage' && (e as Extract<Effect, { kind: 'damage' }>).damage.dice === '10').length, 0);
    assert.ok((def.notAutomated ?? []).some(n => /this way/.test(n)));
  });

  it('a grant budgeted "the first time … during a turn" answers once in the owner\'s turn and again in the next creature\'s', () => {
    const r0 = parseEffectText('Until the end of the encounter, the first time an enemy hits you during a turn, you gain 5 temporary hit points.', { sourceLabel: 'Probe' });
    const [g] = grants(r0.effects);
    assert.equal(g?.trigger.filter?.oncePerAnyTurn, true, JSON.stringify(g));
    const probe = power({ name: 'Probe', usage: { kind: 'encounter' }, action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: r0.effects });
    const r = runner(encounter({ battlefield: arena(12, 10), combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 200, powers: [probe, mba(4)] }),
      monster('one', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 90, powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
      monster('two', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 90, powers: [monsterAttack('Slam', 30, 'ac', '1d4', { basic: 'melee' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: probe.id });
    const fired = (events: ReturnType<typeof r.do>): number => evs(events, 'TriggerFired').filter(t => t.label === 'Probe').length;
    r.untilTurn('one');
    r.d20(15, 15);
    const a1 = r.do({ type: 'Attack', actorId: 'one', powerId: r.at('one').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(fired(a1), 1);
    r.state.combatants.one.actions.standard = 1;
    const a2 = r.do({ type: 'Attack', actorId: 'one', powerId: r.at('one').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(fired(a2), 0, 'once in this turn');
    r.untilTurn('two');
    r.d20(15);
    const b1 = r.do({ type: 'Attack', actorId: 'two', powerId: r.at('two').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(fired(b1), 1, 'the next creature\'s turn is a new turn — it was once per the owner\'s round');
  });
});

// ── 11. the manifestation's damage type is the card's own words ─────────────

describe('E1 review 11 — Shocking Flame\'s types are read off the feat\'s text, not a table', () => {
  it('the benefit line pairs the manifestations with the types in order ("respectively")', () => {
    assert.deepEqual(manifestationDamageTypes('When manifesting firesoul or stormsoul, your melee attacks deal an extra 2 fire damage or an extra 2 lightning damage, respectively.'),
      { firesoul: ['fire'], stormsoul: ['lightning'] });
  });
  it('the summary line spells each pair out ("type is fire")', () => {
    assert.deepEqual(manifestationDamageTypes('+2 (+4 at epic) to melee damage when manifesting firesoul (type is fire) or stormsoul (type is lightning)'),
      { firesoul: ['fire'], stormsoul: ['lightning'] });
  });
  it('a card that types nothing leaves the bonus untyped', () => {
    assert.deepEqual(manifestationDamageTypes('When manifesting windsoul, you gain a +1 bonus to damage rolls.'), {});
  });
});

// ── 12. the readers take the sentence shape, not one card's sentence ────────

describe('E1 review 12 — the DC, passive and adjacency readers read their shapes', () => {
  const checkIn = (text: string): Extract<Effect, { kind: 'skillCheck' }> | undefined =>
    parseEffectText(text).effects.find(e => e.kind === 'skillCheck') as Extract<Effect, { kind: 'skillCheck' }> | undefined;

  it('"against a DC equal to 10 + one-half your level" (Goblin Oil) is the same DC in words', () => {
    assert.equal(checkIn('Any creature that enters the zone must succeed on an Acrobatics check against a DC equal to 10 + one-half your level or fall prone.')?.dcText, '10 + one-half your level');
  });

  it('a DC in words the engine cannot resolve ("the target\'s Will defense + 5") is carried as written — reported, never the moderate DC', () => {
    const c = checkIn('In place of the Intimidate check, make a Diplomacy check with a DC equal to the target\'s Will defense + 5.');
    assert.equal(c?.dcText, 'the target\'s Will defense + 5');
  });

  it('"against that enemy\'s passive Perception check" (Shadowdancer\'s Cloak) is an opposed passive check', () => {
    assert.deepEqual(checkIn('You make a Stealth check against that enemy\'s passive Perception check to remain hidden from it.')?.opposedBy, { skill: 'Perception', passive: true });
  });

  it('"but after the SHIFT, you must be adjacent to the target" constrains the shift itself (the Censure sentence\'s other order)', () => {
    // The build-rider sentence rides the card's lines the way Censure of Retribution's does (see the E1 test file).
    const def = compile('Probe Blade', {
      'Power Usage': 'Encounter', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', Keywords: 'Divine, Weapon', 'Power Type': 'Attack',
      Target: 'One creature', Attack: 'Wisdom vs. AC', Hit: '1[W] + Wisdom modifier damage, and you shift 2 squares.',
      Effect: 'The distance of the shift equals your Intelligence modifier, but after the shift, you must be adjacent to the target.',
    }, 1, 'Avenger');
    const shift = [...def.hit, ...def.effect].find(e => e.kind === 'shift') as Extract<Effect, { kind: 'shift' }> | undefined;
    assert.ok(shift, JSON.stringify(def.hit));
    assert.equal(shift!.destination, 'adjacentToTarget');
    assert.ok(!(def.notAutomated ?? []).some(n => /must be adjacent/.test(n)), JSON.stringify(def.notAutomated));
  });
});

// ── 13. item powers the same grammar reads ──────────────────────────────────

describe('E1 review 13 — item powers read by the retaliation reader', () => {
  const read = (text: string, name: string) => parseEffectText(text, { sourceLabel: name });

  it('Moonlight Lavaliere: the dazing is the attacker\'s, under the card\'s own clock — it used to daze its wearer', () => {
    const r = read('Power (Daily): Minor Action. Until the end of the encounter or until you make an attack, you gain a +2 bonus to all defenses, and any creature that hits you is dazed until the start of your next turn.', 'Moonlight Lavaliere +4');
    assert.equal(r.effects.filter(e => e.kind === 'condition' && (e as { who?: string }).who === 'self').length, 0);
    const [g] = grants(r.effects);
    assert.equal(g?.trigger.when, 'hit');
    assert.deepEqual(g?.duration, { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'encounter' });
    assert.deepEqual(g?.trigger.then.effects?.[0], { kind: 'condition', condition: 'dazed', duration: 'sont', who: 'target' });
  });

  it('Talon Amulet: "Up until the end of the encounter" is the clock', () => {
    const [g] = grants(read('Power (Daily): Minor Action. Up until the end of the encounter, any creature that hits you with a melee attack takes 1d6 damage.', 'Talon Amulet +1').effects);
    assert.equal(g?.duration, 'encounter');
    assert.deepEqual(g?.trigger.filter?.attackKind, ['melee']);
  });

  it('Slime Armor: the attacker takes the ongoing acid (save ends)', () => {
    const [g] = grants(read('Power (Daily • Acid): Minor Action. Until the end of your next turn, any creature that hits you with a melee attack takes ongoing 5 acid damage (save ends).', 'Slime Armor +2').effects);
    assert.deepEqual(g?.trigger.then.effects?.[0], { kind: 'ongoing', amount: 5, type: 'acid', who: 'target' });
  });
});

// ── 14. toggles only for scopes the grammar understood ──────────────────────

describe('E1 review 14 — a nested toggle is offered only for a state the grammar understood', () => {
  it('a genasi\'s two manifestations are toggles inside the melee scope; a scope the grammar could not read is not', async () => {
    const { manualPredicateLabel } = await import('../../../client/src/components/proving/engineUi.js');
    const SHOCKING = new Map([['melee:damage', [{ value: 2, type: 'feat' as const, source: 'Shocking Flame (Feat)', conditional: 'when manifesting firesoul or stormsoul' }]]]);
    const KI = { groups: [], name: 'ki focus', handsRequired: null, properties: [], implementTypes: ['ki focus'], isImplement: true, weaponCategory: null };
    const mods = ridersToModifiers(exportAttackRiders(SHOCKING, null, KI, undefined, { manifestations: ['firesoul', 'stormsoul'] }));
    assert.deepEqual(mods.map(m => manualPredicateLabel(m.predicate)).sort(), ['Manifesting firesoul', 'Manifesting stormsoul']);
    // A standing bonus whose scope the grammar reported ("while you are within your ally's aura") keeps it off, untoggled.
    assert.equal(manualPredicateLabel({ kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'manual', label: 'while you are within your ally\'s aura' }] }), null);
  });
});

// ── 15. Twin-Soul Strike, a lapsed offer ────────────────────────────────────

/** Prod: Twin-Soul Strike (Feral Spirit Attack 20), ID_FMP_POWER_4690. */
const TWIN_SOUL = {
  'Power Usage': 'Daily', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon (beast 1)', Keywords: 'Beast, Martial, Weapon', 'Power Type': 'Attack',
  'Primary Target': 'One creature', 'Primary Attack': 'Strength vs. AC', Hit: '3[W] + Strength modifier damage.', Miss: 'Half damage.',
  Effect: 'Your beast companion gains combat advantage against the primary target for the next attack the beast makes against it before the end of your next turn. Then the beast makes a secondary attack.',
  ' Secondary Attack': 'Beast\'s attack bonus vs. AC', ' Secondary Target': 'The primary target or another creature',
  ' Hit': '2[B] + beast\'s Strength modifier + beast\'s Dexterity modifier damage.',
  ' Effect': 'If the secondary target is different from the primary target, you gain combat advantage against the secondary target for the next attack you make against it before the end of your next turn.',
};

describe('E1 review 15 — Twin-Soul Strike\'s "primary target or another creature" is the seat\'s choice', () => {
  it('compiles to a stage that may take either', () => {
    const def = compile('Twin-Soul Strike', TWIN_SOUL, 20, 'Ranger');
    assert.equal(def.secondary?.targets.primaryOrOther, true);
    assert.equal(def.secondary?.targets.exclude, undefined);
  });

  it('the seat is offered the primary target first and another creature beside the wolf; the answer is where the wolf bites', () => {
    const def = compile('Twin-Soul Strike', TWIN_SOUL, 20, 'Ranger');
    def.attack!.bonus = 30;
    const wolf = monster('wolf', { name: 'Wolf', side: 'party', controller: 'host', pos: { x: 6, y: 4, elev: 0 }, maxHp: 80, abilities: { str: 16, con: 14, dex: 14, int: 2, wis: 12, cha: 6 },
      companion: { kind: 'beast', acts: 'ownersTurn', label: 'Wolf' } as never, powers: [mba(24, '1d8+3', { id: 'pw-bite', name: 'Bite' })] });
    const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
      pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 20, abilities: AB, maxHp: 120, weapon: longsword, powers: [def], companions: [wolf] } as never),
      monster('boar', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
      monster('goblin', { pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(15, 12);
    r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    const choice = r.state.pendingDecisions.find(d => d.kind === 'chooseTarget') as Extract<Decision, { kind: 'chooseTarget' }>;
    assert.ok(choice);
    assert.deepEqual(choice.candidates, ['boar', 'goblin'], 'the primary target first, the other creature after');
    const bite = evs(r.do({ type: 'ChooseTarget', actorId: 'wolf', decisionId: choice.id, targetId: 'boar' }), 'AttackResolved').find(s => s.attackerId === 'wolf');
    assert.equal(bite?.targetId, 'boar', 'the primary target again, as the card allows');
  });

  it('a lapsed offer takes the engine\'s placement and opens no second window', () => {
    const blastBase: PowerDef = {
      id: 'flurry-blast', name: 'Offered Blast', action: 'free', usage: { kind: 'atWill' }, keywords: [], kind: 'attack',
      area: { kind: 'closeBlast', size: 2 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 30, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '3', type: [] } }], miss: [], effect: [],
    };
    // The monk flurry's own shape (compilePcPower): an offered rider after the attack, used when its window lapses.
    const offered: TriggerDef = { when: 'afterAttack', filter: { onlyOnHit: true }, actionCost: 'free', auto: false, offer: true, offerDefault: 'use', label: 'Offered Blast', feature: 'offeredBlast', then: { power: blastBase } } as TriggerDef;
    const strike = mba(30, '1d4', { id: 'strike', name: 'Strike' });
    const table = (): ReturnType<typeof runner> => {
      const t = runner(encounter({ battlefield: arena(12, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
        pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 80, powers: [strike, { ...blastBase, trigger: offered }] }),
        monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 90 }),
        monster('b', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 90 }),
      ] }));
      t.start();
      t.d20(15);
      t.do({ type: 'Attack', actorId: 'monk', powerId: 'strike', targetIds: ['a'] });
      return t;
    };
    // Answered, the seat places its blast (the window the seat asked for) …
    const answered = table();
    const offer = answered.state.pendingDecisions.find(d => d.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }>;
    answered.do({ type: 'React', actorId: offer.forId, decisionId: offer.id, powerId: offer.options[0].powerId });
    assert.equal(answered.state.pendingDecisions.filter(d => d.kind === 'areaAnchor').length, 1, 'an answering seat places it');
    // … lapsed, it is used where the engine places it.
    const r = table();
    const w = r.state.pendingDecisions.find(d => d.kind === 'reaction' && (d as { timeoutUses?: string }).timeoutUses);
    assert.ok(w, `the offer opens a window that is used when it lapses: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
    r.d20(15, 15);
    const lapsed = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: w!.id, choice: 'default' });
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'areaAnchor').length, 0, 'nobody is there to answer a second window');
    assert.ok(evs(lapsed, 'DamageApplied').some(d => d.sourceId === 'monk'), 'the blast went off where the engine places it');
  });
});
