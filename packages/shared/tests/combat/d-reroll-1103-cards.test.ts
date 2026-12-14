/**
 * 0.8.348 (lane D-REROLL) — the reroll family as the compiler reads it from the prod card text (checked against
 * heroic4e.com/api/entries on 2026-11-03), and the saving-throw half of the ally's cards in the failed-save window.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-reroll-1103-cards.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, ev, evs, mba, monster, pc, runner, type PowerDef } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { AbilityKey, EncounterSetup, PcSetup } from '../../src/combat/types.js';

const ABIL: Record<AbilityKey, number> = { str: 16, con: 14, dex: 14, int: 14, wis: 16, cha: 16 };

function card(over: Partial<PcPowerInput> & { name: string }, level = 10): { def: PowerDef; notes: string[] } {
  const input = {
    id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name,
    usage: over.usage ?? 'Encounter', usageRaw: over.usage ?? 'Encounter', actionType: over.actionType ?? 'Immediate Interrupt',
    attackType: over.attackType ?? 'Personal', rangeLine: over.rangeLine ?? over.attackType ?? 'Personal', keywords: over.keywords ?? [],
    className: over.className ?? null, level: over.level ?? level, target: over.target ?? null,
    attackLine: null, hitLine: null, missLine: null,
    effectLine: over.effectLine ?? null, triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null,
    requirementLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: 'Utility',
  } as PcPowerInput;
  const c = compilePcPower(input, { level, abilities: ABIL, weaponDieExpr: '1d8' } as never);
  return { def: c.def, notes: c.notAutomated };
}

// Prod text, verbatim (ids in the report).
const DEATH_FOR_DEATH = card({ name: 'Death for Death', usage: 'Daily', attackType: 'Ranged 5', rangeLine: 'Ranged 5', target: 'The triggering ally', className: 'Avenger', triggerLine: 'An ally misses with an attack', effectLine: "The ally loses 1 healing surge and rerolls the attack with a bonus to the attack equal to your Wisdom modifier. If the ally doesn't have a healing surge to lose, he or she instead loses hit points equal to his or her surge value." });
const UNINTENDED_FEINT = card({ name: 'Unintended Feint', usage: 'Daily', actionType: 'Immediate Reaction', attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'The triggering ally in burst', className: 'Bard', triggerLine: 'An ally within 5 squares of you misses with an attack', effectLine: 'The target can reroll the attack and has combat advantage for it.' });
const DREAD_BLESSING = card({ name: 'Dread Blessing', usage: 'Daily', attackType: 'Close burst 5', rangeLine: 'Close burst 5', keywords: ['Arcane', 'Shadow'], className: 'Student of Evard', triggerLine: 'One ally within 5 squares of you misses with an attack roll or fails a saving throw.', effectLine: 'You lose a healing surge, and the ally rerolls the triggering roll with a +4 power bonus and must use the second result. If the new result is a miss or a failed saving throw, this power is not expended.' });
const FATED_OUTCOME = card({ name: 'Fated Outcome', attackType: 'Ranged 10', rangeLine: 'Ranged 10', className: 'Fate Weaver', triggerLine: 'One ally within range of you misses on an attack roll, fails a saving throw, or fails a skill check.', effectLine: 'The ally rerolls the attack roll, the saving throw, or the skill check, adding your Strength, Wisdom, or Charisma modifier to it.' }, 12);
const DEMONIC_BARGAIN = card({ name: 'Demonic Bargain', actionType: 'Free Action', className: 'Drow', triggerLine: 'You roll damage and dislike the result.', effectLine: 'You reroll the damage and must use the second result. You then take psychic damage equal to twice your level.' });
const RAGEBLOOD = card({ name: 'Rageblood Armor', usage: 'Daily', actionType: 'Free Action', triggerLine: 'You make a damage roll and dislike the result.', effectLine: 'You reroll the damage and use either result.' });
const DAMAGE_GAMBIT = card({ name: 'Damage Gambit', actionType: 'Free Action', className: 'Sorcerer', triggerLine: 'You make a damage roll.', effectLine: "Reroll the damage roll, and use the new result. If the new result is higher than the triggering damage roll's result, you deal extra damage equal to your Charisma modifier. If the new result is lower, you take psychic damage equal to your Charisma modifier." });
const ELVEN_ACCURACY = card({ name: 'Elven Accuracy', actionType: 'Free Action', className: 'Elf Racial', triggerLine: 'You make an attack roll and dislike the result.', effectLine: "Reroll the attack roll. Use the second roll, even if it's lower." }, 1);

describe('D-REROLL — the reroll family as compiled', () => {
  it('an ally\'s missed-roll reroll is a trigger again (it was dropped to the by-hand panel since 0.8.330)', () => {
    assert.equal(DEATH_FOR_DEATH.def.trigger?.when, 'allyMisses');
    assert.deepEqual(DEATH_FOR_DEATH.def.trigger?.then.effects, [{ kind: 'rerollAttack', bonus: 3 }, { kind: 'loseSurge', who: 'ally' }]);
    assert.ok(!DEATH_FOR_DEATH.notes.some(n => /not automated/.test(n)), JSON.stringify(DEATH_FOR_DEATH.notes));
    assert.equal(UNINTENDED_FEINT.def.trigger?.when, 'allyMisses');
    // Re-pinned by 0.8.351 O-REROLL-B: "and has combat advantage for it" is read onto the reroll.
    assert.deepEqual(UNINTENDED_FEINT.def.trigger?.then.effects, [{ kind: 'rerollAttack', combatAdvantage: true }]);
    // The combat advantage for the reroll is not read: it stays a note (the reroll is made without it).
    assert.deepEqual(UNINTENDED_FEINT.notes, [], 're-pinned by O-REROLL-B: the combat advantage is read');
  });

  it('Dread Blessing and Fated Outcome answer the ally\'s miss AND its failed save, with the same bonus', () => {
    for (const [c, bonus] of [[DREAD_BLESSING, 4], [FATED_OUTCOME, 3]] as const) {
      const t = c.def.trigger!;
      assert.equal(t.when, 'allyMisses', c.def.name);
      assert.equal(t.alsoWhen, 'saveFailed', c.def.name);
      // 0.8.353 (O-REROLL-D): Fated Outcome's "or fails a skill check" is a third head now: the ally's failed check is
      // rerolled with the same bonus (`rerollCheckText.withSkillCheckHead`); Dread Blessing names no check.
      const check = c === FATED_OUTCOME ? [{ kind: 'rerollCheck', keep: 'second', bonus }] : [];
      assert.deepEqual(t.then.effects, [{ kind: 'rerollAttack', bonus }, { kind: 'rerollSave', bonus }, ...check], c.def.name);
    }
    assert.ok(DREAD_BLESSING.notes.every(n => !/rerolled attack roll/.test(n)), JSON.stringify(DREAD_BLESSING.notes));
    assert.deepEqual(FATED_OUTCOME.notes, []);
    assert.ok((FATED_OUTCOME.def.trigger?.also ?? []).some(h => h.when === 'skillCheckFailed' && h.who === 'ally'));
  });

  it('the damage reroll: "You make a damage roll" is the owner\'s own hit; "either result" keeps the better roll', () => {
    assert.deepEqual(parseTriggerText('You make a damage roll and dislike the result.'), { when: 'hit', who: 'self' });
    assert.deepEqual(parseTriggerText('You roll damage and dislike the result.'), { when: 'hit', who: 'self' });
    // Re-pinned by 0.8.351 O-REROLL-B (Luckbender Gloves): "for a melee WEAPON attack" is read (attack kind + weapon).
    assert.deepEqual(parseTriggerText('You make a damage roll for a melee weapon attack.'), { when: 'hit', who: 'self', filter: { attackKind: ['melee'], weaponOnly: true } });
    assert.equal(parseTriggerText('You make a damage roll as part of a charge.')?.when === 'hit', false, 'another qualifier stays unread');
    assert.equal(RAGEBLOOD.def.trigger?.when, 'hit');
    assert.deepEqual(RAGEBLOOD.def.trigger?.then.effects, [{ kind: 'rerollDamage', keep: 'higher' }]);
    assert.deepEqual(RAGEBLOOD.notes, []);
  });

  it('"You roll damage for a melee attack" is the owner\'s melee hit (it had read as an enemy attacking in melee)', () => {
    const pod = card({ name: 'Path of Destruction (Channel Divinity)', actionType: 'Free Action', keywords: ['Divine'], className: 'Feat', triggerLine: 'You roll damage for a melee attack', effectLine: 'You reroll the damage and use either result.' });
    assert.deepEqual(pod.def.trigger?.when, 'hit');
    assert.deepEqual(pod.def.trigger?.filter?.attackKind, ['melee']);
    assert.deepEqual(pod.def.trigger?.then.effects, [{ kind: 'rerollDamage', keep: 'higher' }]);
  });

  it('a reroll whose head is not the moment its roll is shown is made by hand (Determined Accuracy)', () => {
    const da = card({ name: 'Determined Accuracy', actionType: 'Immediate Reaction', className: 'Feat', triggerLine: 'You use elven accuracy to reroll an attack and dislike the new result.', effectLine: "Reroll the attack roll with a +2 power bonus. Use this result, even if it's lower." });
    assert.equal(da.def.trigger, undefined, 'it had read as an enemy attacking the owner and was spent on nothing');
    const pre = card({ name: 'Test Pre-roll Reroll', triggerLine: 'An enemy attacks you.', effectLine: 'The attacker must reroll the attack.' });
    assert.equal(pre.def.trigger, undefined);
    assert.ok(pre.notes.some(n => /attack reroll is not automated/.test(n)), JSON.stringify(pre.notes));
  });

  // Re-pinned by 0.8.351 O-REROLL-B: both prices are read now (o-reroll-b-1105-cards.test.ts plays them); a price still
  // unread keeps the refusal (the ROLL_DRAWBACK guard is unchanged).
  it('a damage reroll is made with its price read (Demonic Bargain, Damage Gambit — O-REROLL-B)', () => {
    for (const c of [DEMONIC_BARGAIN, DAMAGE_GAMBIT]) {
      assert.equal(c.def.trigger?.when, 'hit', c.def.name);
      assert.deepEqual(c.notes, [], c.def.name);
    }
  });

  it('Elven Accuracy is unchanged (its own roll, no note)', () => {
    assert.equal(ELVEN_ACCURACY.def.trigger?.when, 'madeAttackRoll');
    assert.deepEqual(ELVEN_ACCURACY.def.trigger?.then.effects, [{ kind: 'rerollAttack' }]);
    assert.deepEqual(ELVEN_ACCURACY.notes, []);
  });
});

// ── The saving-throw half, in the failed-save window ──────────────────────

function saveTable(ally: Partial<PcSetup>): { r: ReturnType<typeof runner>; setup: EncounterSetup } {
  const setup: EncounterSetup = {
    seed: 348, battlefield: arena(), objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, level: 10, maxHp: 60, abilities: ABIL, powers: [mba(12, '1d8+4', { id: 'hero-mba' })] }),
      pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, level: 10, maxHp: 60, abilities: ABIL, ...ally }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 120 }),
    ],
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

describe('D-REROLL — the saving-throw variant (Dread Blessing in the failed-save window)', () => {
  it('the ally\'s card rerolls the hero\'s failed save with +4 (the same card that rerolls a missed attack)', () => {
    const { r } = saveTable({ powers: [mba(8), DREAD_BLESSING.def] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' as never } });
    r.d20(4, 7);
    const events = r.endTurn();
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Dread Blessing' && t.ownerId === 'ally'), JSON.stringify(evs(events, 'Note').map(n => n.text)));
    assert.deepEqual([ev(events, 'SaveRolled').total, ev(events, 'SaveRolled').success], [11, true]);
  });

  it('…and the same card rerolls the hero\'s missed attack with +4, the ally paying its surge', () => {
    const { r } = saveTable({ powers: [mba(8), DREAD_BLESSING.def] });
    r.state.combatants['orc'].pos = { x: 3, y: 2, elev: 0 }; // beside the hero
    const surges = r.at('ally').surges;
    r.d20(2, 6); // 2 + 12 = 14 vs AC 17 misses; 6 + 12 + 4 = 22 hits
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['orc'] });
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Dread Blessing' && t.when === 'allyMisses'));
    const res = ev(events, 'AttackResolved');
    assert.deepEqual([res.natural, res.total, res.outcome], [6, 22, 'hit']);
    assert.equal(r.at('ally').surges, surges - 1, 'the user loses the healing surge');
  });
});
