/**
 * 0.8.330 — review fixes, lane pn-review-fixes-1 (the read-only review of the merged wave).
 *
 *  A1. An interrupt that answers with the card itself (a close-burst "each" card, or an attack) applies the damage
 *      reduction / the saving-throw reroll its own lines print: Reactive Resistance, Radiant Armor, Ray of Reprisal,
 *      Turnabout Riposte (Effect line, read by the window off the trigger), Savage Parry and Masterful Parry (Hit line,
 *      folded in when the response hits), Dread Blessing (the reroll of the failed save).
 *
 * Card text as the local compendium mirror prints it.
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-review-fixes-1.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, ev, evs, has, mba, monster, monsterAttack, pc, runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/types.js';

const ABIL: Record<AbilityKey, number> = { str: 16, con: 14, dex: 14, int: 12, wis: 18, cha: 16 };

function card(over: Partial<PcPowerInput> & { name: string }, level = 10): { def: PowerDef; notes: string[] } {
  const input = {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter', actionType: over.actionType ?? 'Immediate Interrupt',
    attackType: over.attackType ?? 'Personal', rangeLine: over.rangeLine ?? over.attackType ?? 'Personal', keywords: over.keywords ?? [],
    className: over.className ?? null, level: over.level ?? level, target: over.target ?? null,
    attackLine: over.attackLine ?? null, hitLine: over.hitLine ?? null, missLine: over.missLine ?? null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: over.requirementLine ?? null, sustainLine: null, computedAttackBonus: over.attackLine ? 8 : null, computedDamageExpression: null,
    targetDefense: over.targetDefense ?? null, type: over.type ?? 'Utility',
    ...(over.secondaryAttackLine ? { secondaryAttackLine: over.secondaryAttackLine, secondaryHitLine: over.secondaryHitLine ?? null, secondaryMissLine: over.secondaryMissLine ?? null } : {}),
  } as PcPowerInput;
  const c = compilePcPower(input, { level, abilities: ABIL, weaponDieExpr: '1d8' } as never);
  return { def: c.def, notes: c.notAutomated };
}

// ── A1: the cards ────────────────────────────────────────────────────────────────────────────────────────────────
const REACTIVE_RESISTANCE = card({ name: 'Reactive Resistance', className: 'Ardent', keywords: ['Psionic'], attackType: 'Close burst 10',
  target: 'You or the ally in burst', triggerLine: 'An attack damages you or an ally',
  effectLine: 'The damage the target takes from the triggering attack is reduced by an amount equal to your level.' });
const RADIANT_ARMOR = card({ name: 'Radiant Armor', usage: 'Daily', className: 'Cleric', keywords: ['Divine'], attackType: 'Close burst 5',
  target: 'The character in the burst who takes the damage', triggerLine: 'You or an ally within 5 squares of you takes damage.',
  effectLine: 'The damage dealt to the target is reduced to 0. Any other effects still apply.' });
const RAY_OF_REPRISAL = card({ name: 'Ray of Reprisal', usage: 'Daily', className: 'Paladin', keywords: ['Divine', 'Implement', 'Radiant'], type: 'Attack',
  attackType: 'Close burst 5', target: 'The triggering enemy', attackLine: 'Charisma vs. Fortitude', targetDefense: 'Fortitude',
  triggerLine: 'An enemy within 5 squares of you hits your ally', hitLine: '3d6 + Charisma modifier radiant damage.', missLine: 'Half damage.',
  effectLine: "The ally hit takes half damage from the triggering enemy's attack." }, 9);
const TURNABOUT_RIPOSTE = card({ name: 'Turnabout Riposte', className: 'Fighter', keywords: ['Martial', 'Weapon'], type: 'Attack',
  attackType: 'Melee 1', target: 'The triggering enemy', attackLine: 'Strength vs. AC', targetDefense: 'AC',
  triggerLine: 'An enemy adjacent to you hits an ally with a melee attack',
  hitLine: '2[W] + Strength modifier damage, and you can shift 2 squares and must end adjacent to the target.',
  effectLine: 'The ally takes only half damage from the triggering attack.' }, 23);
const SAVAGE_PARRY = card({ name: 'Savage Parry', className: 'Fighter', keywords: ['Invigorating', 'Martial', 'Weapon'], type: 'Attack',
  attackType: 'Melee weapon', target: 'The triggering enemy', attackLine: 'Strength vs. AC', targetDefense: 'AC',
  triggerLine: 'An enemy hits an ally with a melee attack',
  hitLine: 'Strength modifier damage, and the ally takes only half damage from the triggering attack.' }, 7);
const MASTERFUL_PARRY = card({ name: 'Masterful Parry', usage: 'Daily', className: 'Fighter', keywords: ['Martial', 'Reliable', 'Weapon'], type: 'Attack',
  attackType: 'Melee weapon', target: 'The triggering enemy', attackLine: 'Strength + 2 vs. AC', targetDefense: 'AC',
  triggerLine: 'An enemy marked by you would hit you with a melee attack.',
  hitLine: 'You take half damage from the triggering attack and make a secondary attack against the same target.' }, 15);
const DREAD_BLESSING = card({ name: 'Dread Blessing', usage: 'Daily', className: 'Student of Evard', keywords: ['Arcane', 'Shadow'], attackType: 'Close burst 5',
  triggerLine: 'One ally within 5 squares of you misses with an attack roll or fails a saving throw.',
  effectLine: 'You lose a healing surge, and the ally rerolls the triggering roll with a +4 power bonus and must use the second result. If the new result is a miss or a failed saving throw, this power is not expended.' });

describe('0.8.330 review A1 — the card\'s own answer to the triggering event rides the trigger', () => {
  it('Effect-line answers: the reduction and the reroll are on the trigger; the card keeps the rest', () => {
    // Nothing else to do: the trigger alone answers (no use of an empty burst).
    for (const c of [REACTIVE_RESISTANCE, RADIANT_ARMOR]) {
      assert.equal(c.def.trigger?.then.power, undefined, c.def.name);
      assert.equal(c.def.trigger?.then.effects?.length, 1, c.def.name);
      assert.equal(c.def.trigger?.then.effects?.[0].kind, 'reduceDamage', c.def.name);
    }
    assert.deepEqual(REACTIVE_RESISTANCE.def.trigger?.then.effects, [{ kind: 'reduceDamage', amount: 10 }], 'your level (10)');
    assert.deepEqual(RADIANT_ARMOR.def.trigger?.then.effects, [{ kind: 'reduceDamage', toZero: true }]);
    for (const c of [RAY_OF_REPRISAL, TURNABOUT_RIPOSTE]) {
      assert.deepEqual(c.def.trigger?.then.effects, [{ kind: 'reduceDamage', half: true }], c.def.name);
      assert.ok(c.def.trigger?.then.power?.attack, `${c.def.name}: the attack is still made`);
      assert.ok(!c.def.trigger?.then.power?.effect.some(e => e.kind === 'reduceDamage'), `${c.def.name}: not left in the card`);
    }
    // 0.8.348 (D-REROLL): the ally's missed attack roll is answered at the roll's stage one now, so the attack half rides
    // the trigger beside the save's (`when: 'allyMisses'`, `alsoWhen: 'saveFailed'`), with the same +4.
    assert.deepEqual(DREAD_BLESSING.def.trigger?.then.effects, [{ kind: 'rerollAttack', bonus: 4 }, { kind: 'rerollSave', bonus: 4 }]);
    assert.equal(DREAD_BLESSING.def.trigger?.alsoWhen, 'saveFailed');
    assert.deepEqual(DREAD_BLESSING.def.trigger?.then.power?.effect, [{ kind: 'loseSurge', who: 'self' }], 'the surge is the card\'s');
    assert.ok(!DREAD_BLESSING.notes.some(n => /failed-save window does not read/.test(n)), DREAD_BLESSING.notes.join(' | '));
    // Hit-line answers wait on the response's hit: they stay on the card's Hit line (the engine folds them in).
    for (const c of [SAVAGE_PARRY, MASTERFUL_PARRY]) {
      assert.ok(c.def.trigger?.then.power?.hit.some(e => e.kind === 'reduceDamage' && e.half), c.def.name);
      assert.deepEqual(c.def.trigger?.then.effects ?? [], [], c.def.name);
    }
  });
});

// ── the fights ─────────────────────────────────────────────────────────────────────────────────────────────────────
const CLUB = monsterAttack('Club', 9, 'ac', '1d8+3', { basic: 'melee' });

interface Fight { r: ReturnType<typeof runner>; setup: EncounterSetup }
function fight(opts: { powers?: PowerDef[]; seat?: boolean; hero?: Partial<PcSetup>; ally?: Partial<PcSetup> | null; foe?: Partial<MonsterSetup> }): Fight {
  const setup: EncounterSetup = {
    seed: 3301, battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: !opts.seat },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, surgeValue: 15, abilities: ABIL, controller: opts.seat ? 'player:u1' : 'host', powers: [mba(12, '1d8+4', { id: 'hero-mba' }), ...(opts.powers ?? [])], ...opts.hero }),
      ...(opts.ally ? [pc('ally', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, level: 10, maxHp: 60, abilities: ABIL, controller: opts.seat ? 'player:u2' : 'host', ...opts.ally })] : []),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: [CLUB], ...opts.foe }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.untilTurn('orc');
  return { r, setup };
}
const swing = (r: Fight['r'], target = 'hero') => r.do({ type: 'Attack', actorId: 'orc', powerId: CLUB.id, targetIds: [target] });
const expended = (r: Fight['r'], who: string, name: string): boolean => !!r.at(who).powers.find(p => p.def.name === name)?.expended;
function replayed(f: Fight): void {
  const rep = replayEvents(f.setup, f.r.log, f.r.state.rngLog);
  assert.deepEqual(rep.rejected, []);
  assert.deepEqual(rep.state, f.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
const noReduceNote = (events: ReturnType<Fight['r']['do']>): void => {
  assert.ok(!events.some(e => e.type === 'Note' && /no damage to reduce here/.test(String((e as { text?: string }).text ?? ''))), 'no "no damage to reduce here"');
};

describe('0.8.330 review A1 — in play', () => {
  it('Reactive Resistance, automatic owner: the 8 is reduced by 10 and the card is spent', () => {
    const f = fight({ powers: [REACTIVE_RESISTANCE.def] });
    f.r.d20(15).die(8, 5);
    const events = swing(f.r);
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Reactive Resistance'));
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(expended(f.r, 'hero', 'Reactive Resistance'), true);
    noReduceNote(events);
    replayed(f);
  });

  it('Reactive Resistance, a seat: asked at the hit; using it lands the hit for 0', () => {
    const f = fight({ powers: [REACTIVE_RESISTANCE.def], seat: true });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'attackHit', `the defender's hit window: ${f.r.state.pendingDecisions.map(x => x.kind).join(',')}`);
    assert.equal(f.r.at('hero').hp, 60, 'nothing has landed yet');
    const after = f.r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: d.options.find(o => o.label === 'Reactive Resistance')!.powerId });
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(expended(f.r, 'hero', 'Reactive Resistance'), true);
    noReduceNote(after);
    replayed(f);
  });

  it('Radiant Armor, an ally\'s card: the hero takes 0 and the cleric\'s daily is spent', () => {
    const f = fight({ ally: { powers: [mba(8), RADIANT_ARMOR.def] } });
    f.r.d20(15).die(8, 5);
    const events = swing(f.r);
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Radiant Armor' && t.ownerId === 'ally'));
    assert.equal(f.r.at('hero').hp, 60);
    assert.equal(expended(f.r, 'ally', 'Radiant Armor'), true);
    noReduceNote(events);
    replayed(f);
  });

  it('Ray of Reprisal, an ally\'s card: the ray is made at the orc and the hero takes half of the 8', () => {
    const f = fight({ ally: { powers: [mba(8), RAY_OF_REPRISAL.def] } });
    f.r.d20(15).die(8, 5).d20(15).die(6, 3, 3, 3);
    const events = swing(f.r);
    assert.ok(evs(events, 'AttackResolved').some(a => a.attackerId === 'ally'), 'the ray is made');
    assert.equal(f.r.at('hero').hp, 56, 'half of 8');
    assert.equal(expended(f.r, 'ally', 'Ray of Reprisal'), true);
    noReduceNote(events);
    replayed(f);
  });

  it('Turnabout Riposte, an ally\'s card answered by the seat: half damage whether or not the riposte hits', () => {
    const f = fight({ seat: true, ally: { level: 23, powers: [mba(8), TURNABOUT_RIPOSTE.def] } });
    f.r.d20(15).die(8, 5);
    swing(f.r);
    const d = f.r.state.pendingDecisions.find(x => x.forId === 'ally');
    assert.ok(d, `the fighter's window: ${f.r.state.pendingDecisions.map(x => `${x.forId}:${x.kind}`).join(',')}`);
    f.r.d20(1);
    const after = f.r.do({ type: 'React', actorId: 'ally', decisionId: d!.id, powerId: d!.options.find(o => o.label === 'Turnabout Riposte')!.powerId });
    assert.ok(evs(after, 'AttackResolved').some(a => a.attackerId === 'ally' && a.outcome !== 'hit' && a.outcome !== 'crit'), 'the riposte missed');
    assert.equal(f.r.at('hero').hp, 56, 'half of 8: an Effect line');
    noReduceNote(after);
    replayed(f);
  });

  it('Savage Parry: on a hit the ally takes half; on a miss the full damage lands (a Hit line)', () => {
    const hit = fight({ ally: { level: 7, powers: [mba(8), SAVAGE_PARRY.def] } });
    hit.r.d20(15).die(8, 5).d20(18);
    const events = swing(hit.r);
    assert.ok(evs(events, 'AttackResolved').some(a => a.attackerId === 'ally' && a.outcome === 'hit'), 'the parry hit');
    assert.equal(hit.r.at('hero').hp, 56, 'half of 8');
    noReduceNote(events);
    replayed(hit);
    const miss = fight({ ally: { level: 7, powers: [mba(8), SAVAGE_PARRY.def] } });
    miss.r.d20(15).die(8, 5).d20(1);
    swing(miss.r);
    assert.equal(miss.r.at('hero').hp, 52, 'the parry missed: the full 8');
    assert.equal(expended(miss.r, 'ally', 'Savage Parry'), true);
    replayed(miss);
  });

  it('Dread Blessing, an ally\'s card: the hero\'s failed save is rerolled with +4, and the ally loses a healing surge', () => {
    const setup: EncounterSetup = {
      seed: 3302, battlefield: arena(),
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, abilities: ABIL, powers: [mba(12)] }),
        pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, level: 10, maxHp: 60, abilities: ABIL, powers: [mba(8), DREAD_BLESSING.def] }),
        monster('orc', { pos: { x: 8, y: 8, elev: 0 }, maxHp: 120, powers: [CLUB] }),
      ],
    };
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } as never });
    const surges = r.at('ally').surges;
    r.d20(4, 7);
    const events = r.endTurn();
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Dread Blessing' && t.ownerId === 'ally'));
    assert.deepEqual([ev(events, 'SaveRolled').total, ev(events, 'SaveRolled').success], [11, true], '7 + 4');
    assert.equal(has(r.at('hero'), 'dazed'), false);
    assert.equal(r.at('ally').surges, surges - 1, 'the surge is paid');
    assert.ok(!events.some(e => e.type === 'Note' && /nothing to reroll here/.test(String((e as { text?: string }).text ?? ''))));
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.rejected, []);
    assert.deepEqual(rep.state, r.state);
  });
});

// ── A2: "against the attack" on a head that is not an enemy's attack on the owner ──────────────────────────────────
const TRAP_SENSE = card({ name: 'Trap Sense', className: 'Dungeoneering', triggerLine: 'A trap or a hazard makes a melee or a ranged attack roll against you',
  effectLine: 'You gain a +4 power bonus to all defenses against the attack. If the attack misses you, the trap repeats the attack as a free action against an enemy adjacent to you.' });
const DRAGON_FLAME_SACRIFICE = card({ name: 'Dragon Flame Sacrifice', className: 'Knight of Unyielding Bastion', keywords: ['Divine', 'Teleportation'], attackType: 'Close burst 5',
  target: 'That ally', triggerLine: 'An ally within the burst is targeted by a close burst attack that does not include you',
  effectLine: 'You and the target exchange spaces. You gain a +2 power bonus to defenses against the attack.' }, 12);

describe('0.8.330 review A2 — a trap\'s or an ally\'s head is not "an enemy attacks you"', () => {
  it('Trap Sense and Dragon Flame Sacrifice compile no trigger and say so', () => {
    for (const c of [TRAP_SENSE, DRAGON_FLAME_SACRIFICE]) {
      assert.equal(c.def.trigger, undefined, c.def.name);
      assert.ok(c.notes.some(n => /^trigger not understood:/.test(n)), `${c.def.name}: ${c.notes.join(' | ')}`);
    }
  });

  it('the other ally-led heads the catch-all misread are refused too; the exclusion reading stays (Sheltering Storm)', () => {
    for (const head of ['An ally makes a close or an area attack', 'An ally within 3 squares of you makes an opportunity attack', 'A trap attacks you.',
      'An ally within 6 squares of you is the target of a ranged or melee attack.']) {
      assert.equal(parseTriggerText(head, 'you'), null, head);
    }
    assert.equal(parseTriggerText('An enemy within 5 squares of you attacks you', 'you')?.when, 'attacked');
    assert.equal(parseTriggerText('when any ally adjacent to you is targeted by an attack that does not include you as a target', 'you')?.when, 'enemyAttacksOther');
  });

  it('in play: the orc\'s club is judged against the hero\'s own AC (no +4 from Trap Sense)', () => {
    const f = fight({ powers: [TRAP_SENSE.def] });
    f.r.d20(9).die(8, 5);
    const events = swing(f.r);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit', '9 + 9 = 18 vs AC 18');
    assert.ok(!evs(events, 'TriggerFired').some(t => t.label === 'Trap Sense'));
    assert.equal(expended(f.r, 'hero', 'Trap Sense'), false);
    replayed(f);
  });
});

// ── A3: a clause that opens with "+N damage" and goes on ───────────────────────────────────────────────────────────
describe('0.8.330 review A3 — a leading "+N damage" is read only when it is the whole clause (or a "for each" count)', () => {
  it('Orb of Darkest Defiling +2: the crit is +2d6; the +2d8 "when you use a power with arcane defiling" is a note, not on every crit', () => {
    const orb = compileItem({ id: 'orb', name: 'Orb of Darkest Defiling', enhancement: 2, level: 8, slot: 'Off-hand', category: 'item', hasBuilderRules: false,
      fields: { Critical: '+2d6 damage, +2d8 damage when you use a power with arcane defiling', Enhancement: '+2 attack rolls and damage rolls', 'Magic Item Type': 'Orb', 'Item Slot': 'Off-hand' } } as never,
      { level: 8, abilities: ABIL, weaponDieExpr: '1d8' } as never) as unknown as { critDieExpr?: string; critRiders?: unknown[]; lines: Array<{ verdict: string; note?: string; text: string }> };
    assert.equal(orb.critDieExpr, '2d6');
    assert.deepEqual(orb.critRiders ?? [], [], 'no unconditional +2d8');
    assert.ok(orb.lines.some(l => l.verdict === 'noted' && /\+2d8 damage when you use a power with arcane defiling/.test(l.note ?? '')), JSON.stringify(orb.lines.map(l => l.note)));
  });

  it('"+ 1d6 fire damage against bloodied targets" is reported whole; "+ 1d8 lightning damage" and "+ 1 damage for each enemy adjacent to you" are still terms', () => {
    const cond = parseEffectText('+ 1d6 fire damage against bloodied targets.', { who: 'hit', sourceLabel: 'probe' } as never);
    assert.ok(!cond.effects.some(e => e.kind === 'damage'), JSON.stringify(cond.effects));
    assert.ok(cond.notAutomated.some(n => /1d6 fire damage against bloodied targets/.test(n)), cond.notAutomated.join(' | '));
    const storm = parseEffectText('+ 1d8 lightning damage.', { who: 'hit', sourceLabel: 'Storm Throw' } as never);
    assert.deepEqual(storm.effects.find(e => e.kind === 'damage'), { kind: 'damage', damage: { dice: '1d8', type: ['lightning'], auto: true, extra: true } });
    const cleave = parseEffectText('+ 1 damage for each enemy adjacent to you.', { who: 'hit', sourceLabel: 'Great Cleave' } as never);
    const d = cleave.effects.find(e => e.kind === 'damage');
    assert.ok(d && d.kind === 'damage' && d.damage.flat === 1 && d.damage.per?.of === 'enemyAdjacentToSelf', JSON.stringify(cleave.effects));
  });
});

// ── A4: Rogue Weapon Talent's weapons are the rule nodes' (dagger, kukri, parrying dagger) ─────────────────────────
describe('0.8.330 review A4 — Rogue Weapon Talent: the kukri keeps its +1', () => {
  const RWT = compileFeature({ id: 'rwt', name: 'Rogue Weapon Talent (Hybrid)', kind: 'classFeature',
    text: 'When you wield a shuriken, your weapon damage die increases by one size. In addition, you gain a +1 bonus to weapon attack rolls with daggers.' },
  { level: 1, abilities: ABIL, className: 'rogue' } as never);
  const terms = (weapon: { name: string; dieExpr: string; groups: string[]; properties: string[]; enhancement: number }): number[] => {
    const r = runner(createEncounter({ seed: 3303, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon, powers: [mba(8, '1d4+4', { id: 'pw-mba' })], modifiers: [...RWT.modifiers] } as never),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ] } as EncounterSetup));
    r.start();
    r.d20(15);
    const resolved = ev(r.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-mba', targetIds: ['orc'] }), 'AttackResolved');
    return (resolved.terms ?? []).filter(t => t.label === 'Rogue Weapon Talent').map(t => t.value);
  };
  it('a kukri, a parrying dagger and a dagger: +1 once; a short sword: none', () => {
    assert.deepEqual(terms({ name: 'Kukri', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 0 }), [1]);
    assert.deepEqual(terms({ name: 'Parrying Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['defensive', 'off-hand'], enhancement: 0 }), [1]);
    assert.deepEqual(terms({ name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], enhancement: 0 }), [1]);
    assert.deepEqual(terms({ name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 0 }), []);
  });
});

// ── A5: "your allies" with a scope the effect does not carry ───────────────────────────────────────────────────────
describe('0.8.330 review A5 — each ally, only where the clause\'s scope is carried', () => {
  const FEY = compileFeature({ id: 'bff', name: "Binder's Favor (Fey)", kind: 'classFeature',
    text: 'When you hit an enemy with fascinating shadows, your allies have partial concealment against that enemy until the end of your next turn.' },
  { level: 11, abilities: ABIL, className: 'warlock' } as never);

  it('Binder\'s Favor (Fey): each ally is concealed against the enemy hit — not against everyone', () => {
    const t = FEY.triggers.find(x => x.feature === 'bindersFavorFey');
    assert.ok(t, JSON.stringify(FEY.notAutomated));
    assert.deepEqual(t.then.effects, [{ kind: 'condition', condition: 'concealed', duration: 'eont', data: { vsWho: 'triggering' }, who: 'eachAlly' }]);
    assert.deepEqual(FEY.notAutomated, []);
  });

  it('in play: the ally\'s concealment names the orc the warlock hit', () => {
    const shadows = { ...mba(12, '1d8+4', { id: 'pw-shadows' }), name: 'Fascinating Shadows', basic: undefined } as PowerDef;
    const r = runner(createEncounter({ seed: 3304, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 11, abilities: ABIL, powers: [shadows], triggers: FEY.triggers } as never),
        pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, level: 11 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('ogre', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ] } as EncounterSetup));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shadows', targetIds: ['orc'] });
    const conceal = r.at('ally').conditions.filter(c => c.kind === 'concealed');
    assert.equal(conceal.length, 1, JSON.stringify(r.at('ally').conditions.map(c => c.kind)));
    assert.equal(conceal[0].data?.vsId, 'orc');
  });

  it('a scope the effect does not carry is reported whole and laid on nobody (not every ally against everyone)', () => {
    for (const s of ['Your allies have partial concealment against that creature until the end of your next turn.',
      'While within the zone, any ally gains a +1 bonus to attack rolls and damage rolls against the target.']) {
      const p = parseEffectText(s, { who: 'effect', sourceLabel: 'probe' } as never);
      assert.ok(!p.effects.some(e => (e as { who?: string }).who === 'eachAlly'), `${s}: ${JSON.stringify(p.effects)}`);
      assert.ok(p.notAutomated.length > 0, s);
    }
    // Carried: the scope rides the effect, so every ally keeps it.
    const carried = parseEffectText('Your allies gain a +2 power bonus to attack rolls against the target until the end of your next turn.', { who: 'effect', sourceLabel: 'probe' } as never);
    assert.equal((carried.effects[0] as { who?: string }).who, 'eachAlly');
    assert.deepEqual(carried.notAutomated, []);
  });
});

// ── A6: a "…, and … then …" continuation of a withheld event head ──────────────────────────────────────────────────
describe('0.8.330 review A6 — the continuation of a reported event head is that head\'s body', () => {
  it('Blinding Provocation: the blinded enemy\'s melee basic attack is not made when it is hit; both halves are noted', () => {
    const c = card({ name: 'Blinding Provocation', usage: 'Daily', className: 'Fighter', keywords: ['Martial', 'Weapon'], type: 'Attack',
      attackType: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC',
      hitLine: '4[W] + Strength modifier damage, and the target is blinded (save ends). Until the target is no longer blinded, whenever it misses with a melee attack, you can slide the target 1 square as an opportunity action, and the target then makes a melee basic attack against one creature of your choice as a free action.',
      missLine: 'Half damage, and the target is blinded until the end of your next turn.' }, 25);
    assert.ok(!c.def.hit.some(e => e.kind === 'usePower'), JSON.stringify(c.def.hit));
    assert.ok(c.def.hit.some(e => e.kind === 'condition' && e.condition === 'blinded'), 'the blindness still lands');
    assert.ok(c.notes.some(n => /the target then makes a melee basic attack/.test(n)), c.notes.join(' | '));
  });

  it('Shackles of the Chained God: "…, and then each enemy adjacent to it takes 10 force damage" waits on the ongoing damage — not dealt at once', () => {
    const c = card({ name: 'Shackles of the Chained God', usage: 'Daily', type: 'Attack', attackType: 'Ranged 10', target: 'One creature', attackLine: 'Wisdom vs. Fortitude', targetDefense: 'Fortitude',
      hitLine: '4d6 + Wisdom modifier force damage, and the target takes ongoing 20 force damage and is immobilized (save ends both).',
      effectLine: "Whenever the target takes this power's ongoing damage, each enemy within 5 squares of it is pulled 1 square toward it, and then each enemy adjacent to it takes 10 force damage." }, 29);
    assert.deepEqual(c.def.effect, []);
    assert.ok(c.notes.some(n => /each enemy adjacent to it takes 10 force damage/.test(n)), c.notes.join(' | '));
  });
});

// ── B1: the seat raises a power card's encounter budget (heroSetup); the engine spends it once per turn ─────────────
describe('0.8.330 review B1 — Blood Drinker with Improved Blood Drinker: two uses an encounter', () => {
  it('fires on the hits of two turns and not a third time', () => {
    const bd = card({ name: 'Blood Drinker', actionType: 'No Action', className: 'Vampire', keywords: ['Healing'],
      triggerLine: 'You hit an enemy with a melee attack.', effectLine: 'The target takes 1d10 extra damage from the triggering attack, and you gain a healing surge.' }, 5);
    // As the seat stamps it (heroSetup, review fix B1): the extra use on the card, once per turn.
    const seated = { ...bd.def, usage: { kind: 'encounter', uses: 2 }, trigger: { ...bd.def.trigger!, filter: { ...(bd.def.trigger!.filter ?? {}), oncePerAnyTurn: true } } } as PowerDef;
    const r = runner(createEncounter({ seed: 3305, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('vamp', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 5, abilities: ABIL, surges: 2, powers: [mba(20, '1d8+4', { id: 'pw-mba' }), seated] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 900, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ] } as EncounterSetup));
    r.start();
    const fired: number[] = [];
    for (let turn = 0; turn < 3; turn++) {
      r.d20(15);
      const events = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'pw-mba', targetIds: ['orc'] });
      fired.push(evs(events, 'TriggerFired').filter(t => t.label === 'Blood Drinker').length);
      r.untilTurn('orc'); r.untilTurn('vamp');
    }
    assert.deepEqual(fired, [1, 1, 0], 'two uses an encounter (the once-per-turn hold is the trigger filter Power Strike already pins)');
  });
});

// ── B2: a standing resistance "equal to your <ability> modifier" ───────────────────────────────────────────────────
describe('0.8.330 review B2 — standing resistances resolve their ability term', () => {
  const feat = (name: string, text: string, level = 11) => compileFeature({ id: name, name, kind: 'classFeature', text }, { level, abilities: ABIL, className: null } as never);
  it('Storm Scion (Con 14): resist 2 lightning and 2 thunder — not 0', () => {
    const c = feat('Storm Scion', 'You gain lightning resistance and thunder resistance equal to your Constitution modifier.');
    assert.deepEqual(c.resist, [{ type: 'lightning', value: 2 }, { type: 'thunder', value: 2 }]);
  });
  it('Scorn the Dead (Str 16): "resist necrotic equal to 5 + your Strength modifier" is 8; Zebechial\'s Blessing (level 11, Cha 16): 5 + 3', () => {
    assert.deepEqual(feat('Scorn the Dead', 'You gain resist necrotic equal to 5 + your Strength modifier.').resist, [{ type: 'necrotic', value: 8 }]);
    assert.deepEqual(feat("Zebechial's Blessing", 'You gain resistance to lightning equal to one-half your level + your Charisma modifier.').resist, [{ type: 'lightning', value: 8 }]);
  });
  it('Burn Everything: the fire resistance your powers IGNORE is not a resistance you gain — a note', () => {
    const c = feat('Burn Everything', 'Your arcane fire powers ignore an amount of fire resistance equal to your Intelligence modifier.');
    assert.deepEqual(c.resist, []);
    assert.equal(c.verdict, 'noted');
  });
});

// ── B5: "If X, … instead" with the word at the end, replacing the one effect before it ─────────────────────────────
describe('0.8.330 review B5 — a late "instead" replaces the one effect before it', () => {
  const attack = (name: string, hitLine: string, level = 3) => card({ name, actionType: 'Standard Action', type: 'Attack', attackType: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', hitLine }, level);
  it('Winter\'s Edge: slowed, or immobilized INSTEAD when marked by you — never both', () => {
    const c = attack("Winter's Edge", '1[W] + Strength modifier cold damage, and the target is slowed until the end of your next turn. If it is marked by you, the target is immobilized until the end of your next turn instead.');
    assert.ok(!c.def.hit.some(e => e.kind === 'condition'), 'no bare slow beside the gate');
    const gate = c.def.hit.find(e => e.kind === 'when');
    assert.deepEqual(gate, { kind: 'when', predicate: { kind: 'target.markedByMe' }, then: [{ kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'target' }], else: [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }] });
  });
  it('Bogtangle Dart: "If the target is already slowed, it becomes immobilized … instead" — the same shape', () => {
    const c = attack('Bogtangle Dart', '1[W] damage, and the target is slowed until the end of your next turn. If the target is already slowed, it becomes immobilized until the end of your next turn instead.');
    const gate = c.def.hit.find(e => e.kind === 'when');
    assert.ok(gate && gate.kind === 'when' && gate.else?.[0]?.kind === 'condition', JSON.stringify(c.def.hit));
    assert.ok(!c.def.hit.some(e => e.kind === 'condition'));
  });
  it('Principle of the Razor: "you deal 2d6 extra damage instead" replaces the daze, which no gate here can say — reported, not added', () => {
    const c = attack('Principle of the Razor', '2[W] + Strength modifier damage, and the target is dazed until the end of your next turn. If the target is already dazed, you deal 2d6 extra damage instead.');
    assert.ok(!c.def.hit.some(e => e.kind === 'when'), JSON.stringify(c.def.hit));
    assert.ok(c.notes.some(n => /2d6 extra damage instead/.test(n)), c.notes.join(' | '));
  });
  it('in play: an unmarked orc is slowed only; a marked orc is immobilized only', () => {
    const c = attack("Winter's Edge", '1[W] + Strength modifier cold damage, and the target is slowed until the end of your next turn. If it is marked by you, the target is immobilized until the end of your next turn instead.');
    for (const marked of [false, true]) {
      const r = runner(createEncounter({ seed: 3306, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
        combatants: [
          pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 3, abilities: ABIL, powers: [c.def] }),
          monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        ] } as EncounterSetup));
      r.start();
      if (marked) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', sourceId: 'hero', label: 'mark', effect: { kind: 'mark', duration: 'eont' } as never });
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'hero', powerId: c.def.id, targetIds: ['orc'] });
      assert.deepEqual([has(r.at('orc'), 'slowed'), has(r.at('orc'), 'immobilized')], marked ? [false, true] : [true, false], marked ? 'marked' : 'unmarked');
    }
  });
});

// ── [PRE] Dread Smite / Holy Smite: the paladin's own targeting, and the tiers ────────────────────────────────────
describe('0.8.330 review [PRE] — "You target an enemy with an at-will weapon attack power" is the paladin\'s own use', () => {
  const DREAD = 'The target takes cold and necrotic damage equal to 2 + your Charisma modifier. If the triggering attack hits, the target also takes ongoing 5 cold and necrotic damage (save ends).\r\tLevel 7: 4 + Charisma modifier cold and necrotic damage.\r\tLevel 17: 7 + Charisma modifier cold and necrotic damage, and ongoing 10 cold and necrotic damage (save ends).\r\tLevel 27: 10 + Charisma modifier cold and necrotic damage, and ongoing 15 cold and necrotic damage (save ends).';
  const smite = (name: string, effectLine: string, level: number) => card({ name, usage: 'Encounter', actionType: 'Free Action', className: 'Paladin', keywords: ['Divine'], type: 'Attack',
    triggerLine: 'You target an enemy with an at-will weapon attack power.', effectLine }, level);

  it('the trigger is the use of an at-will weapon power, not an enemy\'s attack on the paladin; a named multi-target power stays reported', () => {
    const t = parseTriggerText('You target an enemy with an at-will weapon attack power.', 'you');
    assert.deepEqual(t, { when: 'usedPower', who: 'self', filter: { usage: ['atWill'], keyword: ['weapon'] } });
    assert.equal(parseTriggerText("When you target an enemy with maledictor's doom", 'you'), null);
  });

  it('Dread Smite\'s tiers: 4 / 7 / 10 + Charisma damage, the ongoing 5 / 10 / 15 still behind "if the triggering attack hits"', () => {
    for (const [lvl, amt, ongoing] of [[7, '4', 5], [17, '7', 10], [27, '10', 15]] as const) {
      const c = smite('Dread Smite', DREAD, lvl);
      const dmg = c.def.trigger?.then.effects?.find(e => e.kind === 'damage');
      assert.ok(dmg && dmg.kind === 'damage' && dmg.damage.dice === amt && dmg.damage.ability === 'cha' && (dmg as { who?: string }).who === 'target', `L${lvl}: ${JSON.stringify(c.def.trigger?.then.effects)}`);
      assert.ok(!c.def.trigger?.then.effects?.some(e => e.kind === 'ongoing'), `L${lvl}: no ongoing on every use`);
      assert.ok(c.notes.some(n => new RegExp(`ongoing ${ongoing} cold and necrotic`).test(n)), `L${lvl}: ${c.notes.join(' | ')}`);
    }
  });

  it('in play: the smite lands on the orc the paladin swings at; the orc\'s own attack does not spend it', () => {
    const c = smite('Holy Smite', 'The target takes radiant damage equal to 2 + your Charisma modifier. If the triggering attack hits, the target is also dazed until the end of your next turn.', 1);
    const at = { ...mba(8, '1d8+4', { id: 'pw-mba' }), usage: { kind: 'atWill' }, keywords: ['weapon'] } as PowerDef;
    const r = runner(createEncounter({ seed: 3307, battlefield: arena(), options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('pal', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, level: 1, abilities: ABIL, maxHp: 60, powers: [at, c.def] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 200, powers: [CLUB] }),
      ] } as EncounterSetup));
    r.start();
    r.d20(15).die(8, 5);
    const theirs = r.do({ type: 'Attack', actorId: 'orc', powerId: CLUB.id, targetIds: ['pal'] });
    assert.ok(!evs(theirs, 'TriggerFired').some(t => t.label === 'Holy Smite'), 'not on the orc\'s swing');
    r.untilTurn('pal');
    const hp = r.at('orc').hp;
    r.d20(1);
    const mine = r.do({ type: 'Attack', actorId: 'pal', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.ok(evs(mine, 'TriggerFired').some(t => t.label === 'Holy Smite'), 'on the paladin\'s own at-will weapon attack');
    assert.equal(hp - r.at('orc').hp, 2 + 3, '2 + Charisma 16: the smite lands even though the swing missed');
    assert.equal(r.at('pal').powers.find(p => p.def.name === 'Holy Smite')?.expended, true);
  });
});
