/**
 * 0.8.331 — a user's rogue / warlord / druid / cleric party (lane rogue-warlord-1003).
 *
 * Tickets: 7IwHNUuRnRgiDftoLr7e (First Strike), mavtiEcJfwvCZE5RbUQH (Fight On), tkcI0L0puFQabJEx7g7t #7 (Harrowing Swarm
 * Captain / Unbalancing Attack), 5q7iSrscb83CUyYVhOXR #8 (Holy Symbol Expertise), #10 (Improved Tactics, Tactical
 * Assault), #11 (Sneak in the Attack), #12 (Fierce Thrasher Form / Polearm Momentum), #13 (Encouraging Boost); owed:
 * Chauntea's Comfort, the action point's purpose.
 *
 * PRINTED TEXT (prod compendium, 2026-10-03)
 *   First Strike (PHB rogue): "At the start of an encounter, you have combat advantage against any creatures that have
 *     not yet acted in that encounter." RC p.291 (Delay): "You must delay before taking any actions on your turn."
 *   Direct the Strike (Warlord Attack 1): "The target makes a basic attack as a free action against an enemy of your
 *     choice that you can see and is within 10 squares of you."
 *   Fight On (MP2): "You can use your inspiring word one additional time per encounter."
 *   Inspiring Word, Special: "You can use this power twice per encounter, but only once per round. At 16th level, you can
 *     use inspiring word three times per encounter."
 *   Harrowing Swarm Captain (MP2): "When you are attacking with a bow or a crossbow and you have proficiency with that
 *     weapon, you gain the following two benefits. … You can use a power associated with this feat as a ranged power
 *     instead of a melee power." Associated Powers: Warlord's Strike, War of Attrition, Denying Smite, Deadly
 *     Inspiration, Rabbits and Wolves, Incite Heroism.
 *   Unbalancing Attack (Rogue Attack 13), Hit: "3[W] + Dexterity modifier damage, and the target cannot shift until the
 *     end of your next turn. If the target provokes an opportunity attack from you before the start of your next turn,
 *     you gain a bonus to the attack roll and damage roll with the opportunity attack equal to your Strength modifier,
 *     and you knock the target prone on a hit."
 *   Holy Symbol Expertise (HoS): "… When you attack an enemy with an implement attack using a holy symbol, your enemies
 *     cannot gain combat advantage against you until the start of your next turn, unless you use a power or another
 *     ability that states that you grant combat advantage."
 *   Improved Tactics (MP): "Add 1 to the attack roll bonus granted by your Tactical Presence."
 *   Tactical Assault (PHB): "When an ally who can see you spends an action point to make an attack, the attack's damage
 *     roll gains a bonus equal to your Intelligence modifier."
 *   Sneak in the Attack (MP, Rogue Utility 2): "Until the start of your next turn, the next ally who hits the target and
 *     has combat advantage against it deals extra damage against it equal to your Sneak Attack damage."
 *   Fierce Thrasher Form (Dragon 382): "While you are in beast form and use a beast form power that pushes, pulls, or
 *     slides the target, increase the distance of the push, pull, or slide by 1 square."
 *   Savage Rend (PHB2), Hit: "1d8 + Wisdom modifier damage, and you slide the target 1 square."
 *   Polearm Momentum (MP): "Whenever you use a polearm or a spear attack to push or slide a target 2 or more squares, you
 *     can also knock that target prone at the end of the forced movement."
 *   Encouraging Boost (MP2, Warlord Utility 2): "The target can use its second wind and regain additional hit points
 *     equal to your Charisma modifier." RC p.258 (Second Wind): spend a healing surge, +2 to all defenses until the start
 *     of your next turn; once per encounter.
 *   Chauntea's Comfort (Dragon 412): "When you use a power that allows an ally to spend a healing surge to regain hit
 *     points, you can lose a healing surge on that ally's behalf, so the ally benefits from the healing but does not
 *     spend a healing surge."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-rogue-warlord.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef, TriggerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, dagger, evs, mba, monster, monsterAttack, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 18, int: 18, wis: 16, cha: 14 };

function card(over: Partial<PcPowerInput> & { name: string }, level = 1): PowerDef {
  return compilePcPower({
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Utility', level: 1, ...over,
  } as PcPowerInput, { level, abilities: AB } as never).def;
}

const feat = (name: string, text: string, level = 1, extra: Record<string, unknown> = {}) =>
  compileFeature({ id: name, name, kind: 'feat', text, level, ...extra } as never, { level, abilities: AB, className: 'warlord' } as never);

function setupOf(combatants: Array<PcSetup | MonsterSetup>, auto = true, seed = 3311): EncounterSetup {
  return {
    seed, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  } as EncounterSetup;
}

function board(combatants: Array<PcSetup | MonsterSetup>, auto = true): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(combatants, auto);
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

const caTerms = (events: EncounterEvent[]) => evs(events, 'AttackResolved').map(a => ({ ca: a.ca, terms: a.terms.map(t => t.label) }));

const directTheStrike = (): PowerDef => card({
  name: 'Direct the Strike', usage: 'At-Will', className: 'Warlord', keywords: ['Martial'], attackType: 'Ranged 5', rangeLine: 'Ranged 5', type: 'Attack',
  target: 'One ally', effectLine: 'The target makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of you.',
} as never);

// ── 1. First Strike ─────────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.331 #1 First Strike — combat advantage against a creature that has not acted, and a granted swing off-turn (7IwHNUuRnRgiDftoLr7e)', () => {
  const rogueFeatures = () => classFeaturesFor('rogue', 1, ['Sneak Attack', 'First Strike']);
  // The warlord acts first; the orc next; the rogue last. The rogue stands beside the orc.
  const field = () => board([
    pc('lord', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [directTheStrike(), mba(3, '1d8')] }),
    pc('rogue', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, className: 'rogue', weapon: dagger, powers: [mba(6, '1d4+4', { id: 'rogue-mba' })], triggers: rogueFeatures().triggers, features: rogueFeatures().features }),
    monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 90 }),
  ]);

  it('Direct the Strike before the orc\'s first turn: the rogue\'s free basic attack has First Strike\'s combat advantage and Sneak Attack rides it (replays)', () => {
    const b = field();
    assert.equal(b.r.turn(), 'lord');
    b.r.d20(12);
    const events = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    const swing = caTerms(events);
    assert.equal(swing.length, 1);
    assert.equal(swing[0].ca, true);
    assert.ok(swing[0].terms.some(t => /First Strike: target has not acted/.test(t)), swing[0].terms.join(' | '));
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Sneak Attack').length, 1, 'Sneak Attack on the off-turn hit');
    replayOk(b);
  });

  it('once the orc has taken its turn, the rogue has no First Strike combat advantage against it', () => {
    const b = field();
    b.r.untilTurn('rogue');
    assert.equal(b.r.at('orc').history.actedThisEncounter, true);
    b.r.d20(12);
    const events = b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'rogue-mba', targetIds: ['orc'] });
    assert.ok(!caTerms(events)[0].terms.some(t => /First Strike/.test(t)));
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Sneak Attack').length, 0);
  });

  it('an orc that DELAYS its first turn has not acted (RC p.291: a delay comes before any action) — First Strike holds until its delayed turn', () => {
    const b = field();
    b.r.untilTurn('orc');
    b.r.do({ type: 'Delay', actorId: 'orc' });
    assert.equal(b.r.turn(), 'rogue');
    assert.equal(b.r.at('orc').history.actedThisEncounter, false);
    b.r.d20(12);
    const events = b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'rogue-mba', targetIds: ['orc'] });
    assert.ok(caTerms(events)[0].terms.some(t => /First Strike/.test(t)), caTerms(events)[0].terms.join(' | '));
    replayOk(b);
  });
});

// ── 2. Harrowing Swarm Captain; Unbalancing Attack's prone ──────────────────────────────────────────────────────────
describe('0.8.331 #2 Harrowing Swarm Captain — its Associated Powers become ranged weapon powers with a bow or crossbow (tkcI…#7)', () => {
  const TEXT = 'When you are attacking with a bow or a crossbow and you have proficiency with that weapon, you gain the following two benefits.\rYou do not provoke an opportunity attack from the target of your attack.\rYou can use a power associated with this feat as a ranged power instead of a melee power.';
  it('the feat names its Associated Powers and the bow / crossbow scope; Unbalancing Attack is not one of them', () => {
    const c = feat('Harrowing Swarm Captain', TEXT, 13, { associatedPowers: ["Warlord's Strike", 'War of Attrition', 'Denying Smite', 'Deadly Inspiration', 'Rabbits and Wolves', 'Incite Heroism'] });
    assert.equal(c.rangedConversions?.length, 1);
    assert.deepEqual(c.rangedConversions![0].weaponGroups.sort(), ['bow', 'crossbow']);
    assert.ok(c.rangedConversions![0].powers.includes('Denying Smite'));
    assert.ok(!c.rangedConversions![0].powers.includes('Unbalancing Attack'));
  });
  it('without the Associated Powers list the sentence is a note, never a conversion', () => {
    const c = feat('Harrowing Swarm Captain', TEXT, 13);
    assert.equal(c.rangedConversions, undefined);
    assert.ok(c.lines.some(l => l.verdict === 'noted' && /no Associated Powers list/.test(l.note ?? '')));
  });
  it('Unbalancing Attack: "and you knock the target prone on a hit" belongs to the opportunity attack the If-sentence names — the card\'s own hit does not knock prone', () => {
    const def = card({
      name: 'Unbalancing Attack', className: 'Rogue', type: 'Attack', keywords: ['Martial', 'Weapon'], attackType: 'Melee', rangeLine: 'Melee weapon', target: 'One creature',
      attackLine: 'Dexterity vs. AC', computedAttackBonus: 18, computedDamageExpression: '3d4+8', requirementLine: 'You must be wielding a light blade.',
      hitLine: '3[W] + Dexterity modifier damage, and the target cannot shift until the end of your next turn. If the target provokes an opportunity attack from you before the start of your next turn, you gain a bonus to the attack roll and damage roll with the opportunity attack equal to your Strength modifier, and you knock the target prone on a hit.',
    } as never, 13);
    assert.ok(!def.hit.some(e => e.kind === 'knockProne'), JSON.stringify(def.hit));
    assert.ok(def.hit.some(e => e.kind === 'condition' && e.condition === 'cannotShift'));
    // 0.8.342: the sentence is automated now — the prone rides a granted trigger on the user's opportunity attack against the
    // target (fix-0.8.342-readings.test.ts #4), never the card's own hit.
    assert.ok(def.hit.some(e => e.kind === 'grantTrigger' && e.trigger.filter?.opportunity === true && e.trigger.then.effects?.some(x => x.kind === 'knockProne')), JSON.stringify(def.hit));
    assert.ok(!(def.notAutomated ?? []).some(n => /knock the target prone on a hit/.test(n)), JSON.stringify(def.notAutomated));
  });
  it('the same shape with another rider: "If …, you gain …, and you push the target 1 square on a hit" is reported whole, not a push now', () => {
    const r = parseEffectText('If the target attacks you before the start of your next turn, you gain a +2 bonus to the attack roll with the opportunity attack, and you push the target 1 square on a hit.', { who: 'hit' } as never);
    assert.ok(!r.effects.some(e => e.kind === 'forcedMove'), JSON.stringify(r.effects));
  });
});

// ── 3. Sneak in the Attack ──────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.331 #3 Sneak in the Attack — the next ally hit with combat advantage deals the rogue\'s Sneak Attack damage (5q7i…#11)', () => {
  const sita = () => card({
    name: 'Sneak in the Attack', className: 'Rogue', actionType: 'Minor Action', keywords: ['Martial'], attackType: 'Melee 1', rangeLine: 'Melee 1', target: 'One creature',
    effectLine: 'Until the start of your next turn, the next ally who hits the target and has combat advantage against it deals extra damage against it equal to your Sneak Attack damage.',
  } as never);
  it('compiles to a granted trigger on the target: an ally\'s hit with combat advantage, once, the rogue\'s feature dice', () => {
    const g = sita().effect.find(e => e.kind === 'grantTrigger') as Extract<PowerDef['effect'][number], { kind: 'grantTrigger' }>;
    assert.ok(g, JSON.stringify(sita().effect));
    assert.equal(g.duration, 'sont');
    assert.equal(g.trigger.when, 'allyHits');
    assert.deepEqual(g.trigger.filter, { onlyOther: 'target', oncePerEncounter: true, requiresCA: true });
    const dmg = g.trigger.then.effects![0] as Extract<PowerDef['effect'][number], { kind: 'damage' }>;
    assert.equal(dmg.damage.featureDice, 'sneakAttack');
  });

  // The rogue at (4,5) and the fighter at (6,5) flank the orc at (5,5); a lone fighter beside the kobold has no CA.
  const field = (flank = true) => {
    const rf = classFeaturesFor('rogue', 1, ['Sneak Attack']);
    return board([
      pc('rogue', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, className: 'rogue', weapon: dagger, powers: [sita(), mba(6, '1d4+4', { id: 'rogue-mba' })], triggers: rf.triggers, features: rf.features }),
      pc('fighter', { pos: flank ? { x: 6, y: 5, elev: 0 } : { x: 5, y: 7, elev: 0 }, initiativeBonus: 10, powers: [mba(8, '1d8+4', { id: 'fighter-mba' })] }),
      monster('orc', { pos: { x: 5, y: flank ? 5 : 6, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
    ]);
  };
  const extraFromRogue = (events: EncounterEvent[]) => evs(events, 'DamageApplied').filter(d => d.sourceId === 'rogue');

  it('the fighter\'s flanking hit deals 2d6 more (the rogue\'s Sneak Attack dice at 1st level), once (replays)', () => {
    const b = field(true);
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'sneak-in-the-attack', targetIds: ['orc'] });
    b.r.untilTurn('fighter');
    b.r.d20(15);
    const first = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.equal(caTerms(first)[0].ca, true);
    const extra = extraFromRogue(first);
    assert.equal(extra.length, 1, JSON.stringify(evs(first, 'DamageApplied')));
    const roll = evs(first, 'RollMade').find(x => x.combatantId === 'rogue' && x.kind === 'damage');
    assert.equal(roll?.expr, '2d6');
    assert.equal(extra[0].amount, roll?.value);
    // The rogue's own Sneak Attack this turn is untouched: a feature's dice are not a use of it.
    assert.equal(evs(first, 'TriggerFired').filter(t => t.label === 'Sneak Attack').length, 0);
    b.r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    b.r.d20(15);
    const second = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.equal(extraFromRogue(second).length, 0, 'the next ally hit only');
    replayOk(b);
  });

  it('without combat advantage the ally\'s hit deals nothing extra', () => {
    const b = field(false);
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'sneak-in-the-attack', targetIds: ['orc'] });
    b.r.untilTurn('fighter');
    b.r.d20(15);
    const events = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.equal(caTerms(events)[0].ca, false);
    assert.equal(extraFromRogue(events).length, 0);
  });
});

// ── 4. Improved Tactics, Tactical Assault ───────────────────────────────────────────────────────────────────────────
describe('0.8.331 #4 Improved Tactics + Tactical Assault — the ally\'s action-point attack gets ½ Int + 1 to hit and + Int damage (5q7i…#10)', () => {
  it('"Add N to the <bonus> granted by your <feature>" raises the feature\'s granted value (Improved Tactics; Improved Resources stays a note)', () => {
    const rw = triggerRewritesFrom([{ name: 'Improved Tactics', text: 'Add 1 to the attack roll bonus granted by your Tactical Presence.' }]);
    assert.deepEqual(rw, [{ target: 'tacticalPresence', addValue: { amount: 1, applies: ['attack'] }, source: 'Improved Tactics' }]);
    const tp = compileFeature({ id: 'tp', name: 'Tactical Presence', kind: 'classFeature', text: 'x' } as never, { level: 1, abilities: AB, className: 'warlord', triggerRewrites: rw } as never);
    const mod = (tp.triggers[0].then.effects![0] as Extract<PowerDef['effect'][number], { kind: 'modifier' }>).modifier;
    assert.equal(mod.value, 2 + 1, 'half of Int 18 (+4) is 2, plus Improved Tactics');
    // 0.8.348 (D-LEADERS): the damage half is read; the temporary hit points (no granted modifier to add to) ride as `unread`
    // and are said on the sheet line (d-leaders-1103-surges.test.ts).
    assert.deepEqual(triggerRewritesFrom([{ name: 'Improved Resources', text: 'Add 2 to the damage bonus and the temporary hit points granted by your Resourceful Presence.' }]),
      // 0.8.351 (O-LEADERS): Resourceful Presence grants its temporary hit points now, so the +2 lands there too.
      [{ target: 'resourcefulPresence', addValue: { amount: 2, applies: ['damage', 'tempHp'] }, source: 'Improved Resources' }]);
  });

  const warlordTriggers = (): TriggerDef[] => {
    const rw = triggerRewritesFrom([{ name: 'Improved Tactics', text: 'Add 1 to the attack roll bonus granted by your Tactical Presence.' }]);
    const tp = compileFeature({ id: 'tp', name: 'Tactical Presence', kind: 'classFeature', text: 'x' } as never, { level: 1, abilities: AB, className: 'warlord', triggerRewrites: rw } as never);
    const ta = feat('Tactical Assault', "When an ally who can see you spends an action point to make an attack, the attack's damage roll gains a bonus equal to your Intelligence modifier.");
    assert.equal(ta.verdict, 'automated', JSON.stringify(ta.lines));
    return [...tp.triggers, ...ta.triggers];
  };

  it('the fighter\'s first attack has neither; after the action point its attack has +3 Tactical Presence and +4 Tactical Assault damage (replays)', () => {
    const b = board([
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, className: 'warlord', abilities: AB, triggers: warlordTriggers() }),
      pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, powers: [mba(8, '1d8+4', { id: 'fighter-mba' })] }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ]);
    assert.equal(b.r.turn(), 'fighter');
    b.r.d20(15).die(8, 3);
    const first = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.ok(!caTerms(first)[0].terms.some(t => /Tactical/.test(t)));
    b.r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    b.r.d20(15).die(8, 3);
    const second = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    const attack = evs(second, 'RollMade').find(x => x.kind === 'd20');
    assert.equal(attack?.breakdown.find(t => t.label === 'Tactical Presence')?.value, 3);
    const bonus = evs(second, 'RollMade').find(x => x.kind === 'damageBonus' && x.combatantId === 'fighter');
    assert.equal(bonus?.breakdown.find(t => t.label === 'Tactical Assault')?.value, 4, `${JSON.stringify(bonus?.breakdown)} — Tactical Assault's Int 4`);
    assert.equal(evs(first, 'RollMade').filter(x => x.kind === 'damageBonus').length, 0, 'not on the attack before the point');
    replayOk(b);
  });
});

// ── 5. Encouraging Boost ────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.331 #5 Encouraging Boost — the ally uses ITS second wind, plus the warlord\'s Charisma (5q7i…#13)', () => {
  const boost = () => card({
    name: 'Encouraging Boost', className: 'Warlord', actionType: 'Minor Action', keywords: ['Healing', 'Martial'], attackType: 'Ranged 5', rangeLine: 'Ranged 5', target: 'One ally',
    effectLine: 'The target can use its second wind and regain additional hit points equal to your Charisma modifier.',
  } as never);
  it('compiles to the target\'s second wind with the Charisma bonus riding its heal', () => {
    // The sheet compiler substitutes the Charisma modifier it knows (Cha 14: +2).
    assert.deepEqual(boost().effect, [{ kind: 'secondWind', mode: 'use', bonus: { amount: 2 }, who: 'target' }]);
    assert.deepEqual(parseEffectText('The target can use its second wind and regain additional hit points equal to your Charisma modifier.', { who: 'effect' } as never).effects,
      [{ kind: 'secondWind', mode: 'use', bonus: { ability: 'cha' }, who: 'target' }]);
  });
  it('the fighter spends a surge and its second wind, heals its surge value + 2, and has +2 defenses until its next turn; the warlord keeps both (replays)', () => {
    const b = board([
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'warlord', abilities: AB, powers: [boost()] }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, surges: 5, surgeValue: 7, hp: 10 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ]);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'encouraging-boost', targetIds: ['fighter'] });
    const f = b.r.at('fighter');
    assert.equal(f.history.secondWindUsed, true);
    assert.equal(f.surges, 4);
    assert.equal(f.hp, 10 + 7 + 2);
    assert.ok(f.conditions.some(c => c.kind === 'secondWindDefense'));
    assert.equal(b.r.at('lord').history.secondWindUsed, false);
    replayOk(b);
  });
});

// ── 6. Fight On ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.331 #6 Fight On — "You can use your inspiring word one additional time per encounter" (mavtiEcJfwvCZE5RbUQH)', () => {
  it('reads as one more use of the inspiring word card (and the siblings that print it power-first)', () => {
    assert.deepEqual(triggerRewritesFrom([{ name: 'Fight On', text: 'You can use your inspiring word one additional time per encounter.' }]),
      [{ target: 'inspiringWord', extraUses: 1, source: 'Fight On' }]);
    assert.deepEqual(triggerRewritesFrom([{ name: 'Master of the Vistani Curse', text: 'You can use evil eye of the Vistani one additional time per encounter.' }]),
      [{ target: 'evilEyeOfTheVistani', extraUses: 1, source: 'Master of the Vistani Curse' }]);
    const line = feat('Fight On', 'You can use your inspiring word one additional time per encounter.', 15).lines[0];
    assert.equal(line.verdict, 'automated');
  });
  it('a 15th-level warlord seated with the extra use (uses 3, once per round): three rounds, three words; the fourth is refused', () => {
    const iw = card({
      name: 'Inspiring Word', className: 'Warlord', actionType: 'Minor Action', keywords: ['Healing', 'Martial'], attackType: 'Close', rangeLine: 'Close burst 10', target: 'You or one ally in burst',
      effectLine: 'The target can spend a healing surge and regain 3d6 additional hit points.', specialLine: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.',
    } as never, 15);
    assert.equal(iw.usage.kind === 'encounter' && iw.usage.uses, 2, 'twice below 16th');
    // As the seat stamps it (heroSetup: a rewrite that lands on no feature trigger raises the named card's budget).
    const seated = { ...iw, usage: { kind: 'encounter', uses: 3 } } as PowerDef;
    const b = board([
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, level: 15, className: 'warlord', abilities: AB, powers: [seated] }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200, surges: 9 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ]);
    const used: boolean[] = [];
    for (let round = 0; round < 4; round++) {
      b.r.at('fighter').hp = 50;
      used.push(b.r.tryDo({ type: 'Attack', actorId: 'lord', powerId: 'inspiring-word', targetIds: ['fighter'] }).legality.legal);
      if (round === 0) assert.equal(b.r.tryDo({ type: 'Attack', actorId: 'lord', powerId: 'inspiring-word', targetIds: ['fighter'] }).legality.legal, false, 'once per round');
      b.r.untilTurn('orc'); b.r.untilTurn('lord');
    }
    assert.deepEqual(used, [true, true, true, false]);
  });
});

// ── 7. Holy Symbol Expertise ────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.331 #7 Holy Symbol Expertise — the cleric grants NO combat advantage after a holy-symbol attack (5q7i…#8)', () => {
  const TEXT = 'You gain a +1 feat bonus to implement attack rolls that you make with a holy symbol. This bonus increases to +2 at 11th level and +3 at 21st level.\r\tWhen you attack an enemy with an implement attack using a holy symbol, your enemies cannot gain combat advantage against you until the start of your next turn, unless you use a power or another ability that states that you grant combat advantage.';
  it('compiles to the owner\'s own implement attack with a holy symbol → "enemies gain no combat advantage" on the owner (never a grant)', () => {
    const c = feat('Holy Symbol Expertise', TEXT);
    const t = c.triggers[0];
    assert.equal(t.when, 'usedPower');
    assert.equal(t.who, 'self');
    assert.deepEqual(t.filter, { fromAttack: true, keyword: ['implement'], implementType: ['holy symbol'] });
    assert.deepEqual(t.then.effects, [{ kind: 'restrict', forbids: ['grantCA'], text: 'your enemies cannot gain combat advantage against you', duration: 'sont', who: 'self' }]);
  });
  it('"When you attack an enemy …" is no longer read as an enemy attacking you', () => {
    assert.equal(parseTriggerText('When you attack an enemy you cannot see', 'you'), null);
    // Merged with lane items-owed-1003: "with the Wand" is the item's OWN implement (the own-item marker, bound to the card's wand by the item compiler), not any wand.
    assert.deepEqual(parseTriggerText('When you attack an enemy with the Wand', 'you')?.filter, { fromAttack: true, weaponName: ['$this'] });
    assert.deepEqual(parseTriggerText('Whenever you attack an enemy with a melee attack', 'you'), { when: 'usedPower', who: 'self', filter: { fromAttack: true, attackKind: ['melee'] } });
  });

  const HOLY: WeaponInfo = { name: 'Holy Symbol of Battle', dieExpr: '1d4', groups: ['holy symbol'], properties: [], enhancement: 1 } as WeaponInfo;
  const lance = () => power({ id: 'lance', name: 'Lance of Faith', keywords: ['divine', 'implement', 'radiant'], area: { kind: 'ranged', range: 5 }, attack: { vs: 'ref', bonus: 8, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: ['radiant'] } }] });
  const field = (symbol: boolean) => {
    const c = feat('Holy Symbol Expertise', TEXT);
    return board([
      pc('cleric', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, className: 'cleric', abilities: AB, powers: [lance()], triggers: c.triggers, implement: symbol ? HOLY : null } as never),
      // Two goblins flank the cleric.
      monster('g1', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5, powers: [monsterAttack('Stab', 6, 'ac', '1d6', { id: 'stab1', basic: 'melee' })] }),
      monster('g2', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 4, powers: [monsterAttack('Stab', 6, 'ac', '1d6', { id: 'stab2', basic: 'melee' })] }),
    ]);
  };
  it('after the cleric\'s holy-symbol attack, the flanking goblin attacks without combat advantage; the status names it as no CA (replays)', () => {
    const b = field(true);
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'cleric', powerId: 'lance', targetIds: ['g1'] });
    const deny = b.r.at('cleric').conditions.find(c => c.kind === 'restricted');
    assert.deepEqual(deny?.data?.forbids, ['grantCA']);
    b.r.untilTurn('g1');
    b.r.d20(10);
    const events = b.r.do({ type: 'Attack', actorId: 'g1', powerId: 'stab1', targetIds: ['cleric'] });
    assert.equal(caTerms(events)[0].ca, false, JSON.stringify(caTerms(events)));
    replayOk(b);
  });
  it('with no holy symbol in hand nothing is denied: the flanking goblin has combat advantage', () => {
    const b = field(false);
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'cleric', powerId: 'lance', targetIds: ['g1'] });
    assert.ok(!b.r.at('cleric').conditions.some(c => c.kind === 'restricted'));
    b.r.untilTurn('g1');
    b.r.d20(10);
    const events = b.r.do({ type: 'Attack', actorId: 'g1', powerId: 'stab1', targetIds: ['cleric'] });
    assert.equal(caTerms(events)[0].ca, true);
  });
  it('Wildrunners\' "Enemies do not gain combat advantage against you" reads the same restriction', () => {
    const r = parseEffectText('Enemies do not gain combat advantage against you until the end of your next turn.', { who: 'effect' } as never);
    assert.deepEqual(r.effects.map(e => e.kind === 'restrict' ? [e.forbids, e.who] : e.kind), [[['grantCA'], 'self']]);
  });
});

// ── 8. Fierce Thrasher Form; Polearm Momentum ───────────────────────────────────────────────────────────────────────
describe('0.8.331 #8 Fierce Thrasher Form — +1 square to a beast form power\'s forced move while in beast form (5q7i…#12)', () => {
  const TEXT = 'While you are in beast form and use a beast form power that pushes, pulls, or slides the target, increase the distance of the push, pull, or slide by 1 square.';
  it('compiles to a forced-distance modifier scoped to beast form powers in beast form; Tactical Adept reads the same family', () => {
    const c = feat('Fierce Thrasher Form', TEXT, 11);
    assert.equal(c.verdict, 'automated');
    const m = c.modifiers[0] as typeof c.modifiers[number] & { forcedMoves?: string[] };
    assert.equal(m.applies, 'forcedDistance');
    assert.equal(m.value, 1);
    assert.deepEqual(m.forcedMoves, ['push', 'pull', 'slide']);
    const adept = compileFeature({ id: 'ta', name: 'Tactical Adept', kind: 'classFeature', text: 'You increase the number of squares your ranged attacks push enemies by 2.' } as never, { level: 16, abilities: AB, className: null } as never);
    assert.deepEqual([adept.modifiers[0]?.applies, adept.modifiers[0]?.value, (adept.modifiers[0] as { forcedMoves?: string[] })?.forcedMoves], ['forcedDistance', 2, ['push']]);
  });
  it("Polearm Momentum is a standing rider on the owner's forced moves (0.8.332: forcedMoveProne; through a spear used as the implement it reaches Savage Rend — fix-0.8.332-tickets.test.ts)", () => {
    const c = feat('Polearm Momentum', 'Whenever you use a polearm or a spear attack to push or slide a target 2 or more squares, you can also knock that target prone at the end of the forced movement.');
    assert.equal(c.verdict, 'automated');
    assert.equal(c.triggers.length, 0);
    assert.deepEqual(c.forcedMoveProne, [{ source: 'Polearm Momentum', moves: ['push', 'slide'], minSquares: 2, predicate: { kind: 'weaponGroup', any: ['polearm', 'spear'] } }]);
  });

  const rend = () => power({ id: 'rend', name: 'Savage Rend', keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
    attack: { vs: 'ref', bonus: 9, kind: 'melee', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }, { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }] });
  const wild = () => power({ id: 'wild', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', beastForm: true }] });
  const field = (withFeat: boolean) => board([
    pc('druid', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, className: 'druid', abilities: AB, powers: [rend(), wild()], ...(withFeat ? { modifiers: feat('Fierce Thrasher Form', TEXT, 11).modifiers } : {}) }),
    monster('wolf', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ]);
  const slid = (events: EncounterEvent[]) => evs(events, 'ForcedMoved').filter(m => m.targetId === 'wolf').reduce((n, m) => n + m.squares, 0);
  const rendInBeastForm = (withFeat: boolean) => {
    const b = field(withFeat);
    b.r.do({ type: 'Attack', actorId: 'druid', powerId: 'wild', targetIds: ['druid'] });
    b.r.d20(15);
    return { b, events: b.r.do({ type: 'Attack', actorId: 'druid', powerId: 'rend', targetIds: ['wolf'] }) };
  };

  it('in beast form Savage Rend slides the wolf 2 squares with the feat, the printed 1 without it (replays)', () => {
    const plain = rendInBeastForm(false);
    assert.equal(slid(plain.events), 1, 'the printed slide');
    const thrasher = rendInBeastForm(true);
    assert.equal(slid(thrasher.events), 2, '1 + Fierce Thrasher Form');
    assert.ok(evs(thrasher.events, 'Note').some(n => /slide is 1 square longer \(Fierce Thrasher Form\)/.test(n.text)));
    replayOk(thrasher.b);
  });

  it('a power WITHOUT the Beast Form keyword gets no extra square, in beast form or not', () => {
    const thorn = power({ id: 'thorn', name: 'Thorn Shove', keywords: ['implement', 'primal'], area: { kind: 'melee', reach: 1 },
      attack: { vs: 'ref', bonus: 9, kind: 'melee', implement: true }, hit: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }] });
    const b = board([
      pc('druid', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, className: 'druid', abilities: AB, powers: [thorn], modifiers: feat('Fierce Thrasher Form', TEXT, 11).modifiers }),
      monster('wolf', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ]);
    b.r.d20(15);
    assert.equal(slid(b.r.do({ type: 'Attack', actorId: 'druid', powerId: 'thorn', targetIds: ['wolf'] })), 1);
  });
});

// ── 9. Chauntea's Comfort ───────────────────────────────────────────────────────────────────────────────────────────
describe("0.8.331 #9 Chauntea's Comfort — the leader loses the surge on the ally's behalf (owed)", () => {
  const TEXT = "When you use a power that allows an ally to spend a healing surge to regain hit points, you can lose a healing surge on that ally's behalf, so the ally benefits from the healing but does not spend a healing surge.";
  it('compiles to an offered answer to an ally\'s surge spent through the owner\'s own heal: the owner loses one, the ally gets its own back', () => {
    const t = feat("Chauntea's Comfort", TEXT).triggers[0];
    assert.equal(t.when, 'spentHealingSurge');
    assert.equal(t.who, 'ally');
    assert.deepEqual(t.filter, { causedByMe: true });
    assert.deepEqual(t.then.effects, [{ kind: 'loseSurge', who: 'self' }, { kind: 'gainSurge', count: 1, who: 'triggeringAlly' }]);
    assert.equal(t.offer, true);
    // Shared Healing ("… you or another willing ally … spends the healing surge instead") names a choice of payer: still a
    // noted element — 0.8.348 (D-LEADERS) seats the user's own payment and says the other-ally payer
    // (d-leaders-1103-surges.test.ts).
    const shared = feat('Shared Healing', 'When you use a power that allows an ally to spend a healing surge, you can instead have that ally regain hit points as if he or she had spent a healing surge, and you or another willing ally within 5 squares of you spends the healing surge instead.');
    // 0.8.351 (O-LEADERS): the willing-ally payer is picked and asked (o-leaders-1105-breach-healing.test.ts) — automated.
    assert.equal(shared.verdict, 'automated');
    assert.equal(shared.triggers.length, 1);
  });
  const word = () => power({ id: 'word', name: 'Inspiring Word', action: 'minor', kind: 'utility', usage: { kind: 'encounter', uses: 2 }, keywords: ['healing', 'martial'],
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' }, effect: [{ kind: 'heal', surge: true, dice: '1d6', who: 'target' }] });
  it('Inspiring Word on the fighter: the fighter is healed and keeps its surges; the warlord is one surge down (replays)', () => {
    const b = board([
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'warlord', abilities: AB, surges: 6, powers: [word()], triggers: feat("Chauntea's Comfort", TEXT).triggers }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, surges: 5, surgeValue: 7, hp: 10 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ]);
    b.r.die(6, 4);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'word', targetIds: ['fighter'] });
    assert.equal(b.r.at('fighter').hp, 10 + 7 + 4);
    assert.equal(b.r.at('fighter').surges, 5, 'the ally spends no surge');
    assert.equal(b.r.at('lord').surges, 5, 'the warlord loses one');
    replayOk(b);
  });
  it('the ally\'s OWN surge (its second wind) is not answered', () => {
    const b = board([
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, className: 'warlord', abilities: AB, surges: 6, powers: [word()], triggers: feat("Chauntea's Comfort", TEXT).triggers }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 20, surges: 5, surgeValue: 7, hp: 10 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ]);
    b.r.do({ type: 'SecondWind', actorId: 'fighter' } as never);
    assert.equal(b.r.at('fighter').surges, 4);
    assert.equal(b.r.at('lord').surges, 6);
  });
});

// ── 10. The action point's purpose (owed) ───────────────────────────────────────────────────────────────────────────
describe('0.8.331 #10 "When you spend an action point to make an attack / to use a power …" answers what the point bought (owed)', () => {
  it('the trigger grammar reads the purpose tail', () => {
    assert.deepEqual(parseTriggerText('When you spend an action point to take an extra action', 'you'), { when: 'spendActionPoint', who: 'self' });
    assert.deepEqual(parseTriggerText('When you spend an action point to make an attack', 'you'), { when: 'spendActionPoint', who: 'self', filter: { apSpentOn: 'attack' } });
    assert.deepEqual(parseTriggerText('When you spend an action point to make a melee attack', 'you'), { when: 'spendActionPoint', who: 'self', filter: { attackKind: ['melee'], apSpentOn: 'attack' } });
    assert.deepEqual(parseTriggerText('When you spend an action point to make an attack and the attack hits', 'you'), { when: 'hit', who: 'self', filter: { apAttack: true } });
    assert.deepEqual(parseTriggerText('When you spend an action point to use an arcane power', 'you')?.filter, { keyword: ['arcane'], apSpentOn: 'power' });
    assert.equal(parseTriggerText('When you spend an action point to make an attack with an alchemical item', 'you'), null, 'a purpose no filter carries fails loud');
  });
  it('a body about the creatures the attack HITS answers the hits ("each target you hit takes …")', () => {
    const c = feat('Calm Before the Flame', 'When you spend an action point to make an attack, each target you hit takes extra fire damage equal to your Constitution modifier and is knocked prone.', 11);
    assert.equal(c.triggers[0].when, 'hit');
    assert.deepEqual(c.triggers[0].filter, { apAttack: true });
    const arb = feat("Arbiter's Action", 'When you spend an action point to make an attack, any enemy you hit with that attack takes a -2 penalty to attack rolls (save ends).', 11);
    assert.equal((arb.triggers[0].then.effects![0] as { who?: string }).who, 'target', 'the creature hit, not the owner');
  });

  // A fighter with three action-point features: one about the spend, one about the attack, one about its hit.
  const triggers = (): TriggerDef[] => [
    ...feat('Spend Feature', 'When you spend an action point to take an extra action, you gain 3 temporary hit points.', 11).triggers,
    ...feat('Attack Feature', 'When you spend an action point to make an attack, you gain a +2 bonus to attack rolls until the end of your turn.', 11).triggers,
    ...feat('Hit Feature', 'When you spend an action point to make an attack, each target you hit with that attack is knocked prone.', 11).triggers,
  ];
  const field = () => board([
    pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers: triggers(),
      powers: [mba(12, '1d8+4', { id: 'fighter-mba' }), power({ id: 'focus', name: 'Battle Focus', kind: 'utility', action: 'standard', usage: { kind: 'atWill' }, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [] })] }),
    monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
  ]);
  const fired = (events: EncounterEvent[], label: string) => evs(events, 'TriggerFired').filter(t => t.label === label).length;

  it('the spend answers "to take an extra action"; the attack the point buys answers "to make an attack"; its hit answers "each target you hit" (replays)', () => {
    const b = field();
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    const spend = b.r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    assert.deepEqual([fired(spend, 'Spend Feature'), fired(spend, 'Attack Feature'), fired(spend, 'Hit Feature')], [1, 0, 0]);
    b.r.d20(15);
    const swing = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.deepEqual([fired(swing, 'Spend Feature'), fired(swing, 'Attack Feature'), fired(swing, 'Hit Feature')], [0, 1, 1]);
    assert.ok(b.r.at('orc').conditions.some(c => c.kind === 'prone'));
    replayOk(b);
  });
  it('an action point spent on a power that makes no attack answers neither attack head', () => {
    const b = field();
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    const use = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'focus', targetIds: ['fighter'] });
    assert.deepEqual([fired(use, 'Attack Feature'), fired(use, 'Hit Feature')], [0, 0]);
  });
  it('an attack that misses answers the attack head and not the hit head', () => {
    const b = field();
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    b.r.d20(1);
    const miss = b.r.do({ type: 'Attack', actorId: 'fighter', powerId: 'fighter-mba', targetIds: ['orc'] });
    assert.deepEqual([fired(miss, 'Attack Feature'), fired(miss, 'Hit Feature')], [1, 0]);
  });
});
