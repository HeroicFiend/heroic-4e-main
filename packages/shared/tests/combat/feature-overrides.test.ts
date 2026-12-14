/**
 * Class-feature trigger data — RAW encoding, level scaling, name matching,
 * the ENG-1 rider → modifier bridge, AND the same data driven through the
 * real engine (the "engine battery" half of the file: GIVEN a small
 * encounter → WHEN forced dice → THEN events and state).
 *
 *   npx tsx --test packages/shared/tests/combat/class-features.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import {
  FEATURE_OVERRIDES, FEATURE_FLAGS, MARK_FEATURES,
  classFeaturesFor, classRoleOf, featureByName, healingInfusionUsage, ridersToModifiers,
  stanceAuraFor, tierDice, tierOf,
} from '../../src/combat/featureOverrides.js';
import type { FeatureData } from '../../src/combat/featureOverrides.js';
import type { AbilityKey, Effect, Modifier, PowerDef, TriggerDef, TriggerWhen, WeaponInfo } from '../../src/combat/types.js';
import type { StampedRider } from '../../src/rules/attackRiders.js';
import {
  cell, dagger, encounter, ev, evs, mba, monster, pc, power, runner,
  type Command, type EncounterEvent, type Runner,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

type Abilities = Record<AbilityKey, number>;
const abil = (over: Partial<Abilities> = {}): Abilities =>
  ({ str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10, ...over });

function feats(cls: string, level: number, names: string[], abilities: Abilities = abil()) {
  return classFeaturesFor(cls, level, names, { abilities });
}

function trig(data: FeatureData, when: TriggerWhen, feature?: string): TriggerDef {
  const hit = (data.triggers ?? []).find(t => t.when === when && (!feature || t.feature === feature));
  assert.ok(hit, `no ${when}${feature ? ` (${feature})` : ''} trigger in ${JSON.stringify((data.triggers ?? []).map(t => t.when))}`);
  return hit;
}

function onlyMod(data: FeatureData): Modifier {
  assert.equal(data.modifiers?.length, 1, 'expected exactly one modifier');
  return data.modifiers![0];
}

function effectOf(t: TriggerDef, kind: Effect['kind']): Effect {
  const e = (t.then.effects ?? []).find(x => x.kind === kind);
  assert.ok(e, `no ${kind} effect in ${JSON.stringify((t.then.effects ?? []).map(x => x.kind))}`);
  return e;
}

// ── Fighter ───────────────────────────────────────────────────────────────

describe('fighter', () => {
  it('Combat Challenge emits the mark plus both punishment triggers', () => {
    const d = feats('fighter', 1, ['Combat Challenge']);
    assert.equal(d.matched.length, 1);
    assert.equal(d.matched[0], 'combatChallenge');
    assert.equal(d.triggers?.length, 3);
    const whens = d.triggers!.map(t => t.when).sort();
    assert.deepEqual(whens, ['afterAttack', 'markedEnemyAttacksOther', 'markedEnemyShifts']);
  });

  it('Combat Challenge marks every enemy it attacks until the end of its next turn', () => {
    const d = feats('fighter', 1, ['Combat Challenge']);
    const t = trig(d, 'afterAttack');
    assert.equal(t.actionCost, 'none');
    assert.equal(t.who, undefined, 'hit-family triggers are owned by the attacker: no `who`');
    assert.deepEqual(effectOf(t, 'mark'), { kind: 'mark', duration: 'eont', feature: 'combatChallenge', who: 'target' });
  });

  it('Combat Challenge punishes a marked adjacent enemy with an interrupt MBA', () => {
    const d = feats('fighter', 1, ['Combat Challenge']);
    for (const when of ['markedEnemyAttacksOther', 'markedEnemyShifts'] as const) {
      const t = trig(d, when);
      assert.equal(t.actionCost, 'immediateInterrupt');
      assert.equal(t.then.usePower, '$mba');
      assert.equal(t.auto, true);
      assert.equal(t.who, 'marked');
      assert.equal(t.filter?.adjacent, true);
      assert.equal(t.filter?.onlyIfMarkedByMe, true);
      assert.equal(t.feature, 'combatChallenge');
    }
    assert.equal(trig(d, 'markedEnemyAttacksOther').filter?.onlyIfNotIncludingMe, true);
  });

  it('Combat Superiority adds the Wisdom modifier to opportunity attacks', () => {
    const d = feats('fighter', 5, ['Combat Superiority'], abil({ wis: 18 }));
    const m = onlyMod(d);
    assert.equal(m.applies, 'attack');
    assert.equal(m.type, 'untyped');
    assert.equal(m.value, 4);
    assert.deepEqual(m.predicate, { kind: 'opportunityAttack' });
    assert.deepEqual(d.features, ['combatSuperiority']);
  });

  it('Combat Superiority tracks the Wisdom score (13 -> +1, 8 -> -1)', () => {
    assert.equal(onlyMod(feats('fighter', 1, ['Combat Superiority'], abil({ wis: 13 }))).value, 1);
    assert.equal(onlyMod(feats('fighter', 1, ['Combat Superiority'], abil({ wis: 8 }))).value, -1);
  });

  it('both fighter features resolve together from one granted list', () => {
    const d = feats('fighter', 1, ['Combat Challenge', 'Combat Superiority'], abil({ wis: 16 }));
    assert.deepEqual(d.matched, ['combatChallenge', 'combatSuperiority']);
    assert.equal(d.triggers?.length, 3);
    assert.equal(d.modifiers?.length, 1);
    assert.deepEqual(d.features, ['combatSuperiority']);
  });

  it('Weapon Talent (Essentials) is +1 to weapon-keyword attacks', () => {
    const m = onlyMod(feats('essentials-fighter', 1, ['Weapon Talent']));
    assert.equal(m.applies, 'attack');
    assert.equal(m.value, 1);
    assert.deepEqual(m.predicate, { kind: 'keyword', any: ['weapon'] });
  });
});

// ── Paladin ───────────────────────────────────────────────────────────────

describe('paladin', () => {
  const dmgDice = (level: number, cha: number): string => {
    const t = trig(feats('paladin', level, ['Divine Challenge'], abil({ cha })), 'markedEnemyAttacksOther');
    const e = effectOf(t, 'damage');
    assert.equal(e.kind, 'damage');
    return e.kind === 'damage' ? String(e.damage.dice) : '';
  };

  it('Divine Challenge deals 3 + Cha radiant in the heroic tier', () => {
    assert.equal(dmgDice(1, 18), '7');
    assert.equal(dmgDice(10, 10), '3');
  });

  it('Divine Challenge scales to 6 + Cha at 11th and 9 + Cha at 21st', () => {
    assert.equal(dmgDice(11, 18), '10');
    assert.equal(dmgDice(21, 18), '13');
  });

  it('Divine Challenge punishes once per round, costs no action, and is radiant', () => {
    const t = trig(feats('paladin', 1, ['Divine Challenge']), 'markedEnemyAttacksOther');
    assert.equal(t.actionCost, 'none');
    assert.equal(t.filter?.oncePerRound, true);
    assert.equal(t.filter?.onlyIfMarkedByMe, true);
    assert.equal(t.filter?.onlyIfNotIncludingMe, true);
    assert.equal(t.feature, 'divineChallenge');
    const e = effectOf(t, 'damage');
    assert.ok(e.kind === 'damage' && e.damage.type.includes('radiant') && e.damage.auto === true);
    assert.equal(e.kind === 'damage' ? e.who : null, 'triggering');
  });

  it('Divine Challenge sets the engagement flag the engine checks at end of turn', () => {
    assert.deepEqual(feats('paladin', 1, ['Divine Challenge']).features, ['divineChallengeEngage']);
  });

  it('Divine Sanction repeats the punishment under its own feature key', () => {
    const d = feats('paladin', 11, ['Divine Sanction'], abil({ cha: 20 }));
    const t = trig(d, 'markedEnemyAttacksOther');
    assert.equal(t.feature, 'divineSanction');
    assert.equal(t.filter?.oncePerRound, true);
    const e = effectOf(t, 'damage');
    assert.equal(e.kind === 'damage' ? e.damage.dice : '', '11'); // 6 + 5
    assert.equal(d.features, undefined, 'sanction does not carry the engage rule');
  });
});

// ── Swordmage ─────────────────────────────────────────────────────────────

describe('swordmage', () => {
  const reduce = (level: number, con = 10): number => {
    const t = trig(feats('swordmage', level, ['Aegis of Shielding'], abil({ con })), 'allyHit');
    return t.then.reduceDamage!;
  };

  it('Aegis of Shielding reduces 5 / 10 / 15 by tier', () => {
    assert.equal(reduce(1), 5);
    assert.equal(reduce(11), 10);
    assert.equal(reduce(21), 15);
  });

  it('Aegis of Shielding adds the Constitution modifier per RAW', () => {
    assert.equal(reduce(1, 18), 9);
    assert.equal(reduce(21, 16), 18);
  });

  it('Aegis of Shielding is an immediate interrupt on an ally hit within 10 squares', () => {
    const t = trig(feats('swordmage', 1, ['Aegis of Shielding']), 'allyHit');
    assert.equal(t.actionCost, 'immediateInterrupt');
    assert.equal(t.who, 'ally');
    assert.equal(t.filter?.range, 10);
    assert.equal(t.filter?.onlyIfMarkedByMe, true);
    assert.equal(t.auto, true);
    assert.equal(t.feature, 'aegisShielding');
  });

  it('Aegis of Assault teleports adjacent to the target on a HIT, then swings', () => {
    const t = trig(feats('swordmage', 1, ['Aegis of Assault']), 'markedEnemyAttacksOther');
    assert.equal(t.actionCost, 'immediateReaction');
    assert.equal(t.filter?.range, 10);
    assert.equal(t.filter?.onlyOnHit, true, 'RAW: "if that attack HITS"');
    assert.equal(t.filter?.markFeature, 'aegisAssault');
    assert.deepEqual(t.then.effects, [
      { kind: 'teleport', squares: 10, who: 'self', destination: 'adjacentToTarget' },
    ]);
    assert.equal(t.then.usePower, '$mba');
  });

  it('Aegis of Ensnarement drags the attacker in and makes it grant combat advantage', () => {
    const t = trig(feats('swordmage', 1, ['Aegis of Ensnarement']), 'markedEnemyAttacksOther');
    assert.equal(t.actionCost, 'immediateReaction');
    assert.equal(t.filter?.onlyOnHit, true);
    assert.equal(t.filter?.markFeature, 'aegisEnsnarement');
    assert.deepEqual(t.then.effects, [
      { kind: 'teleport', squares: 10, who: 'target', destination: 'adjacentToSelf' },
      { kind: 'grantCA', duration: 'eont', who: 'target' },
    ]);
  });

  it('each aegis punishes only its own mark', () => {
    const features = ['Aegis of Shielding', 'Aegis of Assault', 'Aegis of Ensnarement'] as const;
    const keys = ['aegisShielding', 'aegisAssault', 'aegisEnsnarement'] as const;
    features.forEach((name, i) => {
      const d = feats('swordmage', 1, [name]);
      for (const t of d.triggers ?? []) assert.equal(t.filter?.markFeature, keys[i], `${name} scopes to its own mark`);
    });
  });
});

// ── Warden ────────────────────────────────────────────────────────────────

describe('warden', () => {
  // 0.8.311: at the END of the turn, once the warden has moved — a start-of-turn mark missed every
  // enemy it walked up to, and the mark lasts until the end of the NEXT turn either way.
  it("Nature's Wrath marks each adjacent enemy as a free action at the end of the turn", () => {
    const t = trig(feats('warden', 1, ["Nature's Wrath"]), 'endOfTurn');
    assert.equal(t.actionCost, 'free');
    assert.equal(t.who, 'self');
    assert.deepEqual(effectOf(t, 'mark'), {
      kind: 'mark', duration: 'eont', feature: 'naturesWrath', who: 'eachAdjacentEnemy',
    });
  });

  it("Warden's Fury is a Strength vs Fortitude interrupt for 1[W] (2[W] at 21st)", () => {
    const t = trig(feats('warden', 1, ["Warden's Fury"]), 'markedEnemyAttacksOther');
    assert.equal(t.actionCost, 'immediateInterrupt');
    const p = t.then.power!;
    assert.equal(p.attack?.vs, 'fort');
    assert.equal(p.attack?.kind, 'melee');
    assert.equal(p.attack?.weapon, true);
    const dmg = p.hit[0];
    assert.ok(dmg.kind === 'damage' && dmg.damage.weaponDice === 1 && dmg.damage.ability === 'str');
    // RAW: "grants combat advantage to YOU AND YOUR ALLIES" — scoped to the warden's side.
    assert.deepEqual(p.hit[1], { kind: 'grantCA', duration: 'eont', who: 'target', to: 'ownerSide' });

    const epic = trig(feats('warden', 21, ["Warden's Fury"]), 'markedEnemyAttacksOther').then.power!;
    const epicDmg = epic.hit[0];
    assert.ok(epicDmg.kind === 'damage' && epicDmg.damage.weaponDice === 2);
  });

  it("Warden's Grasp slides 1, slows AND forbids shifting until the end of the triggering turn", () => {
    const d = feats('warden', 1, ["Warden's Grasp"]);
    const t = trig(d, 'markedEnemyAttacksOther');
    assert.equal(t.actionCost, 'immediateReaction');
    assert.equal(t.filter?.range, 5);
    assert.deepEqual(t.then.effects, [
      { kind: 'forcedMove', move: 'slide', squares: 1, who: 'triggering' },
      { kind: 'condition', condition: 'slowed', duration: 'thisTurn', who: 'triggering' },
      { kind: 'condition', condition: 'cannotShift', duration: 'thisTurn', who: 'triggering' },
    ]);
    assert.equal(d.notAutomated, undefined, 'the no-shift clause is a real condition now');
  });

  it("neither warden punishment scopes to a mark feature (RAW: any mark of yours)", () => {
    for (const name of ["Warden's Fury", "Warden's Grasp"]) {
      const t = trig(feats('warden', 1, [name]), 'markedEnemyAttacksOther');
      assert.equal(t.filter?.markFeature, undefined, `${name} punishes any warden mark`);
      assert.equal(t.filter?.onlyIfMarkedByMe, true);
    }
  });
});

// ── Battlemind ────────────────────────────────────────────────────────────

describe('battlemind', () => {
  it('Mind Spike echoes the triggering damage back at the marked attacker', () => {
    const d = feats('battlemind', 1, ['Mind Spike']);
    const t = trig(d, 'allyHit');
    assert.equal(t.actionCost, 'immediateReaction');
    assert.equal(t.who, 'ally');
    assert.equal(t.filter?.onlyIfMarkedByMe, true);
    assert.equal(t.filter?.onlyIfNotIncludingMe, true);
    // `who: 'target'` on an allyHit trigger is the ATTACKER (the marked enemy).
    assert.deepEqual(t.then.effects, [
      { kind: 'echoDamage', of: 'triggeringAttack', type: ['force', 'psychic'], who: 'target' },
    ]);
    assert.ok(d.notAutomated?.some(n => /ADJACENT/.test(n)), 'the adjacency gap is reported');
  });

  it('Blurred Step shifts 1 once per turn as a free action after an adjacent marked enemy has shifted', () => {
    // 0.8.354: the FINISHED shift (`moved`, shift mode) — a free action that is not an interrupt follows its trigger, and
    // only then is the square the enemy left free (FNoUBLfWSS3xl4K5JSCw). It was `markedEnemyShifts`, auto.
    const t = trig(feats('battlemind', 1, ['Blurred Step']), 'moved');
    assert.equal(t.who, 'enemy');
    assert.equal(t.actionCost, 'free');
    assert.deepEqual(t.filter, { moveMode: ['shift'], adjacent: true, onlyIfMarkedByMe: true, oncePerTurn: true });
    assert.notEqual(t.auto, true, 'offered to the seat, not taken for it');
    assert.deepEqual(t.then.effects, [{ kind: 'shift', squares: 1, who: 'self' }]);
  });
});

// ── Essentials defenders ──────────────────────────────────────────────────

describe('essentials defenders', () => {
  it('Defender Aura is an aura 1 that waives its -2 for aura owners and marked enemies', () => {
    const d = feats('knight', 1, ['Defender Aura']);
    assert.equal(d.auras?.length, 1);
    const a = d.auras![0];
    assert.equal(a.radius, 1);
    assert.equal(a.effects.attackPenalty, -2);
    assert.equal(a.effects.filter, 'enemy');
    assert.equal(a.effects.unlessTargets, 'auraOwner', 'an attack that includes an aura owner is unpenalised');
    assert.equal(a.effects.exemptIfMarked, true, 'marked enemies ignore the aura');
    assert.deepEqual(d.features, ['defenderAura'], 'the flag stays for the client, informational only');
    assert.equal(d.notAutomated?.length, 1, 'only the minor-action on/off clause is left');
    assert.ok(d.notAutomated?.some(n => /minor action/i.test(n)));
  });

  it('Power Strike adds 1[W] / 2[W] at 17th / 3[W] at 27th', () => {
    const w = (level: number): number =>
      trig(feats('knight', level, ['Power Strike']), 'hit').then.extraDamage!.weaponDice!;
    assert.equal(w(1), 1);
    assert.equal(w(16), 1);
    assert.equal(w(17), 2);
    assert.equal(w(27), 3);
  });

  it('Power Strike is a once-per-encounter free action the player opts into', () => {
    const d = feats('slayer', 1, ['Power Strike']);
    const t = trig(d, 'hit');
    assert.equal(t.actionCost, 'free');
    assert.equal(t.auto, false);
    assert.equal(t.who, undefined);
    assert.equal(t.filter?.oncePerEncounter, true);
    assert.equal(t.filter?.weaponOnly, true);
    assert.deepEqual(t.filter?.attackKind, ['melee']);
    // RAW: "You hit an enemy with a melee BASIC attack using a weapon."
    assert.equal(t.filter?.basic, 'melee');
    assert.equal(t.feature, 'powerStrike');
    assert.deepEqual(d.features, ['powerStrike']);
    // 0.8.330: the extra uses are the "Improved Power Strike" features' own rewrites (fix-0.8.330-sheet-lines.test.ts).
    assert.equal(d.notAutomated, undefined);
  });
});

// ── Designations ──────────────────────────────────────────────────────────

describe('designations', () => {
  it("Hunter's Quarry grants the minor-action designate power", () => {
    const d = feats('ranger', 1, ["Hunter's Quarry"]);
    assert.equal(d.powers?.length, 1);
    const p = d.powers![0];
    assert.equal(p.action, 'minor');
    assert.equal(p.usage.kind, 'atWill');
    assert.deepEqual(p.effect, [{ kind: 'designate', which: 'quarry', who: 'target' }]);
    assert.deepEqual(d.features, ['quarry']);
  });

  it("Hunter's Quarry dice ride the first hit in the ranger's turn window (SC1: oncePerTurn) and scale by tier", () => {
    for (const level of [5, 15, 25]) {
      const t = trig(feats('ranger', level, ["Hunter's Quarry"]), 'hit');
      assert.equal(t.filter?.oncePerTurn, true);
      assert.equal(t.filter?.oncePerRound, undefined);
      assert.equal(t.feature, 'quarry');
      assert.equal(t.actionCost, 'none');
      assert.deepEqual(t.then.extraDamage, { dice: '1d6', perTier: true });
      assert.equal(tierDice(level), `${tierOf(level)}d6`);
    }
    assert.equal(tierDice(5), '1d6');
    assert.equal(tierDice(15), '2d6');
    assert.equal(tierDice(25), '3d6');
  });

  it("Warlock's Curse is once per TURN and designates a curse", () => {
    const d = feats('warlock', 1, ["Warlock's Curse"]);
    const t = trig(d, 'hit');
    assert.equal(t.filter?.oncePerTurn, true);
    assert.equal(t.filter?.oncePerRound, undefined);
    assert.equal(t.feature, 'curse');
    assert.deepEqual(t.then.extraDamage, { dice: '1d6', perTier: true });
    assert.deepEqual(d.powers![0].effect, [{ kind: 'designate', which: 'curse', who: 'target' }]);
    assert.deepEqual(d.features, ['curse']);
  });

  it('Oath of Enmity designates the oath and raises the reroll flag', () => {
    const d = feats('avenger', 1, ['Oath of Enmity']);
    const p = d.powers![0];
    assert.equal(p.action, 'minor');
    assert.equal(p.usage.kind, 'encounter');
    assert.deepEqual(p.area, { kind: 'closeBurst', size: 10 });
    // Lane E1 (PrcVm57Y): then the refund on the oath target's drop.
    assert.deepEqual(p.effect[0], { kind: 'designate', which: 'oath', who: 'target' });
    assert.equal(p.effect.length, 2);
    assert.equal(p.effect[1].kind === 'grantTrigger' && p.effect[1].trigger.when, 'drops');
    assert.deepEqual(d.features, ['oathReroll']);
  });

  it('Sneak Attack is 2d6 / 3d6 at 11th / 5d6 at 21st with no perTier scaling', () => {
    const dice = (level: number): string =>
      trig(feats('rogue', level, ['Sneak Attack']), 'hit').then.extraDamage!.dice!;
    assert.equal(dice(1), '2d6');
    assert.equal(dice(10), '2d6');
    assert.equal(dice(11), '3d6');
    assert.equal(dice(20), '3d6');
    assert.equal(dice(21), '5d6');
    assert.equal(trig(feats('rogue', 21, ['Sneak Attack']), 'hit').then.extraDamage!.perTier, undefined);
  });

  it('Sneak Attack uses an active-turn receipt and requires combat advantage and an eligible weapon', () => {
    const d = feats('rogue', 1, ['Sneak Attack']);
    const t = trig(d, 'hit');
    assert.equal(t.filter?.requiresCA, true);
    assert.equal(t.filter?.weaponOnly, true);
    // Cross-actor refresh and same-turn suppression: pass64-striker-timing-review.test.ts.
    assert.equal(t.filter?.oncePerTurn, true);
    assert.deepEqual(t.filter?.weaponGroups, ['light blade', 'sling']);
    assert.deepEqual(t.filter?.weaponName, ['hand crossbow', 'shortbow']);
    assert.equal(t.who, undefined);
    assert.deepEqual(d.features, ['sneakAttack']);
  });

  it('Treetop Sniper adds bows to Sneak Attack without broadening crossbows', () => {
    const d = classFeaturesFor('rogue', 1, ['Sneak Attack'], { featNames: ['treetop sniper'] });
    const t = trig(d, 'hit');
    assert.deepEqual(t.filter?.weaponGroups, ['light blade', 'sling', 'bow']);
    assert.deepEqual(t.filter?.weaponName, ['hand crossbow', 'shortbow']);
  });

  it("Assassin's Shroud is d6 per stack — a DIE, not a dice expression", () => {
    // `extraDamageAmount` builds `${stacks}${die}`: 'd6' -> '3d6'. The old '1d6'
    // produced '3d1d6', which parseDice reads as the flat number 3.
    const per = (level: number): string =>
      trig(feats('assassin', level, ["Assassin's Shroud"]), 'hit').then.extraDamage!.dicePerStack!;
    assert.equal(per(1), 'd6');
    assert.equal(per(11), 'd6');
    assert.equal(per(21), 'd6');
    const d = feats('assassin', 1, ["Assassin's Shroud"]);
    assert.deepEqual(d.features, ['shroud']);
    assert.deepEqual(d.powers![0].effect, [{ kind: 'designate', which: 'shroud', who: 'target' }]);
    assert.equal(d.notAutomated?.length, 1, 'nothing is dropped at heroic');
    // The paragon/epic "+3 / +6 per shroud" has no flat-per-stack field: say so.
    assert.ok(feats('assassin', 11, ["Assassin's Shroud"]).notAutomated?.some(n => /1d6 \+ 3 PER SHROUD/.test(n)));
    assert.ok(feats('assassin', 21, ["Assassin's Shroud"]).notAutomated?.some(n => /1d6 \+ 6 PER SHROUD/.test(n)));
  });

  it("Assassin's Shroud also pays out on a MISS, for one shroud fewer", () => {
    const d = feats('assassin', 11, ["Assassin's Shroud"]);
    const hit = trig(d, 'hit', 'shroud');
    const miss = trig(d, 'missed', 'shroud');
    assert.deepEqual(hit.then.extraDamage, { dicePerStack: 'd6' });
    assert.deepEqual(miss.then.extraDamage, { dicePerStack: 'd6', stacksMinus: 1 });
    // Both automatic, both on the one `shroud` key so the engine clears the stacks once.
    for (const t of [hit, miss]) {
      assert.equal(t.auto, true);
      assert.equal(t.actionCost, 'none');
      assert.equal(t.feature, 'shroud');
    }
  });

  it('Backstab is 1d6 / 2d6 at 7th / 3d6 at 17th / 4d6 at 27th', () => {
    const dice = (level: number): string =>
      trig(feats('thief', level, ['Backstab']), 'hit').then.extraDamage!.dice!;
    assert.equal(dice(1), '1d6');
    assert.equal(dice(7), '2d6');
    assert.equal(dice(17), '3d6');
    assert.equal(dice(27), '4d6');
  });

  it('Backstab ships its +3 attack bonus as an opt-in modifier', () => {
    const d = feats('thief', 1, ['Backstab']);
    const m = onlyMod(d);
    assert.equal(m.applies, 'attack');
    assert.equal(m.type, 'power');
    assert.equal(m.value, 3);
    assert.equal(m.override, 'off');
    assert.deepEqual(m.predicate, {
      kind: 'and',
      all: [
        { kind: 'basic' },
        { kind: 'target.grantsCA' },
        { kind: 'manual', label: 'Backstab declared for this attack (once per encounter)' },
      ],
    });
    assert.equal(trig(d, 'hit').filter?.oncePerEncounter, true);
  });
});

// ── Barbarian and monk ────────────────────────────────────────────────────

describe('barbarian and monk', () => {
  it('Rampage grants a free melee basic attack once per round on a BARBARIAN crit', () => {
    const d = feats('barbarian', 1, ['Rampage']);
    const t = trig(d, 'crit');
    assert.equal(t.actionCost, 'free');
    assert.equal(t.filter?.oncePerRound, true);
    assert.deepEqual(t.filter?.powerClass, ['barbarian']);
    assert.equal(t.then.usePower, '$mba');
    assert.equal(t.who, undefined);
    assert.equal(t.auto, true);
    // SC1: the free choice of victim is a decided shape (the creature critted) — an automated line with its note.
    assert.equal(d.notAutomated, undefined);
    assert.equal(d.automated?.length, 1);
  });

  it('Stone Fist Flurry of Blows deals 3 + Strength modifier', () => {
    const t = trig(feats('monk', 1, ['Stone Fist Flurry of Blows'], abil({ str: 20 })), 'afterAttack');
    assert.equal(t.filter?.oncePerRound, true);
    assert.equal(t.feature, 'flurry');
    // 0.8.301: the packet sits inside the adjacent-enemy pick (the card's "One creature" at Melee 1).
    const pick = (t.then.effects ?? [])[0];
    assert.equal(pick?.kind, 'choose');
    const e = pick?.kind === 'choose' ? pick.then[0] : undefined;
    assert.equal(e?.kind === 'damage' ? e.damage.dice : '', '8');
    assert.equal(e?.kind === 'damage' ? e.damage.auto : false, true);
  });

  it('Centered Flurry of Blows deals 2 + Wisdom modifier and slides 1', () => {
    const t = trig(feats('monk', 1, ['Centered Flurry of Blows'], abil({ wis: 16 })), 'afterAttack');
    const pick = (t.then.effects ?? [])[0];
    assert.equal(pick?.kind, 'choose');
    const inner = pick?.kind === 'choose' ? pick.then : [];
    const e = inner[0];
    assert.equal(e?.kind === 'damage' ? e.damage.dice : '', '5');
    // 0.8.312 (schema 75): the slide ends adjacent to the monk for the attack's own target, anywhere for a pick
    // the attack did not target.
    assert.deepEqual(inner[1], { kind: 'forcedMove', move: 'slide', squares: 1, destination: 'adjacentToSelf', destinationOnlyIfTargeted: true, who: 'target' });
  });
});

// ── Leaders ───────────────────────────────────────────────────────────────

describe('leaders', () => {
  it('Combat Leader is +2 untyped to initiative', () => {
    const m = onlyMod(feats('warlord', 1, ['Combat Leader']));
    assert.equal(m.applies, 'initiative');
    assert.equal(m.type, 'untyped');
    assert.equal(m.value, 2);
    assert.deepEqual(m.predicate, { kind: 'always' });
    // 0.8.351 (O-LEADERS): the 10-square see-and-hear reach is checked when initiative is rolled — automated now.
    assert.ok(feats('warlord', 1, ['Combat Leader']).automated?.some(n => /within 10 squares/.test(n)));
  });

  it("Healer's Lore adds the Wisdom modifier to CLERIC healing-keyword powers only", () => {
    const d = feats('cleric', 1, ["Healer's Lore"], abil({ wis: 18 }));
    const m = onlyMod(d);
    assert.equal(m.applies, 'healing');
    assert.equal(m.value, 4);
    assert.deepEqual(m.predicate, {
      kind: 'and',
      all: [{ kind: 'keyword', any: ['healing'] }, { kind: 'power.class', any: ['cleric'] }],
    });
    assert.ok(!d.notAutomated?.some(n => /cannot scope by class/.test(n)), 'the class-scope gap is gone');
  });

  it('Virtue of Cunning listens on allyMissed and reaches 5 + Intelligence squares', () => {
    const d = feats('bard', 1, ['Virtue of Cunning'], abil({ int: 18 }));
    const t = trig(d, 'allyMissed');
    assert.equal(t.who, 'ally');
    assert.equal(t.filter?.range, 9);
    assert.equal(t.filter?.oncePerRound, true);
    assert.equal(t.actionCost, 'free');
    assert.equal(t.auto, true);
    assert.deepEqual(t.then.effects, [{ kind: 'forcedMove', move: 'slide', squares: 1, who: 'triggeringAlly' }]);
    // allyAttacked is never fired by the engine; the old encoding was inert.
    assert.equal((d.triggers ?? []).some(x => x.when === 'allyAttacked'), false);
  });

  it('Virtue of Valor grants 1 / 3 / 5 + Constitution temporary hit points to the triggering ally', () => {
    const temp = (level: number, con: number): number => {
      const t = trig(feats('bard', level, ['Virtue of Valor'], abil({ con })), 'allyBloodiesEnemy');
      const e = effectOf(t, 'heal');
      return e.kind === 'heal' ? e.tempHp! : -1;
    };
    assert.equal(temp(1, 14), 3);
    assert.equal(temp(11, 14), 5);
    assert.equal(temp(21, 14), 7);
    const d = feats('bard', 1, ['Virtue of Valor'], abil({ con: 14 }));
    const bloodies = trig(d, 'allyBloodiesEnemy');
    assert.equal(bloodies.filter?.range, 5);
    assert.equal(bloodies.filter?.oncePerRound, true);
    assert.deepEqual(bloodies.then.effects, [{ kind: 'heal', tempHp: 3, who: 'triggeringAlly' }]);
  });

  it('Virtue of Valor carries both halves on ONE once-per-round key', () => {
    const d = feats('bard', 1, ['Virtue of Valor'], abil({ con: 14 }));
    assert.equal(d.triggers?.length, 2);
    const whens = d.triggers!.map(t => t.when).sort();
    assert.deepEqual(whens, ['allyBloodiesEnemy', 'selfKills']);
    for (const t of d.triggers!) {
      assert.equal(t.feature, 'virtueOfValor', 'shared feature key = one grant per round across both halves');
      assert.equal(t.filter?.oncePerRound, true);
      assert.equal(t.who, 'ally');
    }
    assert.ok(d.notAutomated?.some(n => /selfKills/.test(n)), 'the drop half reports its engine gap');
  });

  it('Virtue of Prescience raises the DEFENCE THE ATTACK TARGETED, once per encounter', () => {
    const d = feats('bard', 1, ['Virtue of Prescience'], abil({ wis: 18 }));
    const t = trig(d, 'allyHit');
    assert.equal(t.actionCost, 'immediateInterrupt');
    assert.equal(t.filter?.range, 5);
    assert.equal(t.filter?.oncePerEncounter, true);
    // On an allyHit trigger the HIT ALLY is `triggeringAlly`; `triggering` is the attacker.
    assert.deepEqual(t.then.effects, [{
      kind: 'defenseBonus', value: 4, which: 'attacked', duration: 'thisTurn', who: 'triggeringAlly', bonusType: 'power',
    }]);
    assert.equal(d.notAutomated, undefined);
  });

  it('the Healing Word family and Healing Infusion delegate to the power compiler', () => {
    const hw = feats('cleric', 1, ['Healing Word']);
    assert.deepEqual(hw.matched, ['healingWord']);
    assert.deepEqual(feats('bard', 1, ['Majestic Word']).matched, ['healingWord']);
    assert.deepEqual(feats('warlord', 1, ['Inspiring Word']).matched, ['healingWord']);
    // SC1: a delegation is an automated line with its note, not a gap.
    assert.ok(hw.automated?.some(n => /power compiler/.test(n)));
    assert.equal(hw.notAutomated, undefined);
    assert.equal(hw.triggers, undefined);
    const art = feats('artificer', 1, ['Healing Infusion']);
    assert.deepEqual(art.matched, ['healingInfusion']);
    assert.ok(art.notAutomated?.length);
  });

  it('the shaman spirit companion is reported as a Session B gap', () => {
    const d = feats('shaman', 1, ['Companion Spirit']);
    assert.deepEqual(d.matched, ['companionSpirit']);
    assert.ok(d.notAutomated?.some(n => /conjuration/i.test(n)));
  });
});

// ── Strikers and others ───────────────────────────────────────────────────

describe('strikers and others', () => {
  it('Dragon Magic adds Strength to arcane damage, +2 at 11th and +4 at 21st', () => {
    const v = (level: number): number => onlyMod(feats('sorcerer', level, ['Dragon Magic'], abil({ str: 20 }))).value;
    assert.equal(v(1), 5);
    assert.equal(v(11), 7);
    assert.equal(v(21), 9);
    const m = onlyMod(feats('sorcerer', 1, ['Draconic Power'], abil({ str: 20 })));
    assert.equal(m.applies, 'damage');
    assert.deepEqual(m.predicate, { kind: 'keyword', any: ['arcane'] });
  });

  it('Wild Magic adds Dexterity to arcane damage on the same curve', () => {
    const m = onlyMod(feats('sorcerer', 11, ['Chaos Power'], abil({ dex: 18 })));
    assert.equal(m.value, 6);
    assert.equal(m.applies, 'damage');
  });

  it('Armor of Faith is +3 AC while shieldless, with the armour clause manual', () => {
    const m = onlyMod(feats('avenger', 1, ['Armor of Faith']));
    assert.equal(m.applies, 'defense');
    assert.deepEqual(m.defenses, ['ac']);
    assert.equal(m.value, 3);
    assert.equal(m.override, 'on');
    assert.deepEqual(m.predicate, {
      kind: 'and',
      all: [
        { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } },
        { kind: 'manual', label: 'wearing cloth armor or no armor' },
      ],
    });
  });

  it('Prime Shot is +1 to ranged attacks behind a manual ally-distance leaf', () => {
    const m = onlyMod(feats('ranger', 1, ['Prime Shot']));
    assert.deepEqual(m.predicate, {
      kind: 'and',
      all: [
        { kind: 'attackType', any: ['ranged'] },
        { kind: 'manual', label: 'no ally is nearer to the target than you' },
      ],
    });
  });

  it('First Strike is the engine flag that sources real combat advantage', () => {
    const d = feats('rogue', 1, ['First Strike']);
    assert.deepEqual(d.features, ['firstStrike']);
    // startOfEncounter is never fired by the engine; the old encoding was inert.
    assert.equal(d.triggers, undefined);
    assert.equal(d.modifiers, undefined);
    assert.equal(d.notAutomated, undefined);
  });

  it('Shadow Walk conceals after a 3-square move, once per turn', () => {
    const d = feats('warlock', 1, ['Shadow Walk']);
    const t = trig(d, 'moved');
    assert.equal(t.who, 'self');
    assert.equal(t.auto, true);
    assert.equal(t.actionCost, 'none');
    assert.equal(t.filter?.movedAtLeast, 3);
    assert.equal(t.filter?.oncePerTurn, true);
    assert.deepEqual(t.then.effects, [{ kind: 'condition', condition: 'concealed', duration: 'eont', who: 'self' }]);
    assert.equal(d.notAutomated, undefined);
  });

  it('Rogue Weapon Talent bumps the shuriken damage die to d6', () => {
    const d = feats('rogue', 1, ['Rogue Weapon Talent']);
    assert.equal(d.modifiers?.length, 2);
    const [dagger, die] = d.modifiers!;
    // 0.8.330: the dagger leaf reads the wielded weapon's name (fix-0.8.330-sheet-lines.test.ts) — no gap left.
    assert.deepEqual(dagger.predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponName', any: ['dagger', 'kukri', 'parrying dagger'] }] });
    assert.equal(dagger.stackingKey, 'rider:Rogue Weapon Talent');
    assert.equal(die.applies, 'damageDie');
    assert.equal(die.value, 6, 'a shuriken is d4; one size up is d6');
    assert.deepEqual(die.predicate, { kind: 'self.wielding', what: 'shuriken' });
    assert.equal(d.notAutomated, undefined);
  });
});

// ── Resolution ────────────────────────────────────────────────────────────

describe('classFeaturesFor', () => {
  it('ignores names that are not class features', () => {
    const d = feats('fighter', 1, ['Cleave', 'Reaping Strike', 'Tide of Iron']);
    assert.deepEqual(d.matched, []);
    assert.deepEqual(d.matchedNames, []);
    assert.equal(d.triggers, undefined);
    assert.equal(d.modifiers, undefined);
  });

  it('matches names case-insensitively and through curly apostrophes', () => {
    assert.deepEqual(feats('rogue', 1, ['SNEAK ATTACK']).matched, ['sneakAttack']);
    assert.deepEqual(feats('rogue', 1, ['  sneak   attack ']).matched, ['sneakAttack']);
    assert.deepEqual(feats('ranger', 1, ['Hunter’s Quarry']).matched, ['huntersQuarry']);
    assert.deepEqual(feats('warden', 1, ['Nature’s Wrath']).matched, ['naturesWrath']);
  });

  it('matches the CB hybrid variants of a feature', () => {
    assert.deepEqual(feats('fighter', 1, ['Combat Challenge (Hybrid)']).matched, ['combatChallenge']);
    assert.deepEqual(feats('fighter', 1, ['Combat Superiority (Hybrid)']).matched, ['combatSuperiority']);
  });

  it('builds each definition once even when two granted names map to it', () => {
    const d = feats('sorcerer', 1, ['Dragon Magic', 'Draconic Power'], abil({ str: 16 }));
    assert.deepEqual(d.matched, ['dragonMagic']);
    assert.deepEqual(d.matchedNames, ['Dragon Magic', 'Draconic Power']);
    assert.equal(d.modifiers?.length, 1);
  });

  it('merges triggers, modifiers, powers, auras and flags across a whole sheet', () => {
    const d = feats('ranger', 11, ["Hunter's Quarry", 'Prime Shot', 'Power Strike'], abil({ wis: 14 }));
    assert.deepEqual(d.matched, ['huntersQuarry', 'primeShot', 'powerStrike'], 'matched follows the granted order');
    assert.equal(d.triggers?.length, 2);
    assert.equal(d.modifiers?.length, 1);
    assert.equal(d.powers?.length, 1);
    assert.deepEqual(d.features, ['quarry', 'powerStrike']);
  });

  it('defaults every ability score to 10 when no abilities are supplied', () => {
    const d = classFeaturesFor('fighter', 1, ['Combat Superiority']);
    assert.equal(d.modifiers![0].value, 0);
  });

  it('tolerates junk entries in the granted list', () => {
    const d = classFeaturesFor('rogue', 1, ['', '   ', 'Sneak Attack', null as unknown as string]);
    assert.deepEqual(d.matched, ['sneakAttack']);
  });

  it('restrictTo keeps a colliding power name off the wrong class', () => {
    // "Armor of Faith" is both an Avenger class feature and a Cleric utility 2.
    assert.deepEqual(feats('avenger', 1, ['Armor of Faith']).matched, ['armorOfFaith']);
    assert.deepEqual(feats('cleric', 2, ['Armor of Faith']).matched, []);
    // Hybrids still qualify (substring match), unknown classes fail open.
    assert.deepEqual(feats('hybrid avenger|cleric', 1, ['Armor of Faith']).matched, ['armorOfFaith']);
    assert.deepEqual(classFeaturesFor(null, 1, ['Armor of Faith']).matched, ['armorOfFaith']);
    // Same guard for the Shadowthief power that shares Shadow Walk's title.
    assert.deepEqual(feats('rogue', 12, ['Shadow Walk']).matched, []);
    assert.deepEqual(feats('warlock', 1, ['Shadow Walk']).matched, ['shadowWalk']);
  });

  it('featureByName resolves a definition or null', () => {
    assert.equal(featureByName('combat challenge')?.key, 'combatChallenge');
    assert.equal(featureByName('Combat Challenge (Hybrid)')?.key, 'combatChallenge');
    assert.equal(featureByName('Twin Strike'), null);
  });
});

// ── ENG-1 stamp bridge ────────────────────────────────────────────────────

describe('ridersToModifiers', () => {
  it('turns a Weapon Focus damage rider into a weapon-keyword damage modifier', () => {
    const r: StampedRider = { t: 'damage', v: 1, type: 'feat', src: 'Weapon Focus', w: 'weapon' };
    const [m] = ridersToModifiers([r]);
    assert.equal(m.applies, 'damage');
    assert.equal(m.value, 1);
    assert.equal(m.type, 'feat');
    assert.equal(m.source, 'Weapon Focus');
    assert.deepEqual(m.predicate, { kind: 'keyword', any: ['weapon'] });
  });

  it('scopes Bracers of Archery to ranged weapon attacks', () => {
    const r: StampedRider = {
      t: 'damage', v: 2, type: 'item', src: 'Bracers of Archery', w: 'weapon', kinds: ['ranged'],
    };
    const [m] = ridersToModifiers([r]);
    assert.equal(m.type, 'item');
    assert.deepEqual(m.predicate, {
      kind: 'and',
      all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'attackType', any: ['ranged'] }],
    });
  });

  it('maps an implement rider to the implement keyword', () => {
    const r: StampedRider = {
      t: 'attack', v: 1, type: 'feat', src: 'Implement Expertise (Wand)', w: 'implement', requires: 'implement',
    };
    const [m] = ridersToModifiers([r]);
    assert.equal(m.applies, 'attack');
    // pass69 synergy GAP-8 (corrected, with the fix): the rider's SOURCE names the type it was taken for —
    // "Implement Expertise (WAND)" — and that scope now reaches the restored modifier. Before, the predicate
    // was `implement AND implement`, which any implement attack satisfies: the number was right only until the
    // implement in hand changed.
    // 0.8.305 (Staff Expertise): `w` is the SLOT the thing was in, not a word about the power, so it no longer
    // speaks when `requires` does — and one copy of each leaf keeps the card's reason line readable. The scope
    // is the same two facts: an implement power, made with a wand.
    assert.deepEqual(m.predicate, {
      kind: 'and',
      all: [{ kind: 'implementType', any: ['wand'] }, { kind: 'keyword', any: ['implement'] }],
    });
  });

  it('maps a usage-scoped rider to a usage predicate', () => {
    const r: StampedRider = {
      t: 'damage', v: 3, type: 'untyped', src: 'Daily Focus', w: 'any', usage: 'daily',
    };
    const [m] = ridersToModifiers([r]);
    assert.deepEqual(m.predicate, { kind: 'usage', any: ['daily'] });
    const atWill = ridersToModifiers([{ ...r, usage: 'at-will' }])[0];
    assert.deepEqual(atWill.predicate, { kind: 'usage', any: ['atWill'] });
  });

  it('maps a defense-scoped rider, normalising fortitude/reflex', () => {
    const [fort] = ridersToModifiers([
      { t: 'attack', v: 1, type: 'feat', src: 'Bludgeon Expertise', w: 'weapon', defense: 'fortitude' },
    ]);
    assert.deepEqual(fort.predicate, {
      kind: 'and',
      all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'vsDefense', any: ['fort'] }],
    });
    const [ref] = ridersToModifiers([
      { t: 'attack', v: 1, type: 'feat', src: 'Nimble Aim', w: 'any', defense: 'reflex' },
    ]);
    assert.deepEqual(ref.predicate, { kind: 'vsDefense', any: ['ref'] });
  });

  it('turns hitAbilities into a manual predicate', () => {
    const r: StampedRider = {
      t: 'damage', v: 2, type: 'item', src: "Tactician's Armor", w: 'any', hitAbilities: ['strength', 'charisma'],
    };
    const [m] = ridersToModifiers([r]);
    assert.deepEqual(m.predicate, {
      kind: 'manual',
      label: "the power's Hit line uses strength and charisma",
    });
  });

  it('maps a basic-attack rider and a tag rider', () => {
    const [basic] = ridersToModifiers([
      { t: 'damage', v: 2, type: 'feat', src: 'Killing Curse', w: 'weapon', basic: 'melee' },
    ]);
    assert.deepEqual(basic.predicate, {
      kind: 'and',
      all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'basic', which: 'melee' }],
    });
    const [tagged] = ridersToModifiers([
      { t: 'damage', v: 1, type: 'feat', src: 'Burning Blizzard', w: 'any', tags: ['fire', 'cold'] },
    ]);
    assert.deepEqual(tagged.predicate, {
      kind: 'and',
      all: [{ kind: 'keyword', any: ['fire'] }, { kind: 'keyword', any: ['cold'] }],
    });
  });

  it('an unconditional rider becomes an always predicate, and ability maps to untyped', () => {
    const [m] = ridersToModifiers([
      { t: 'damage', v: 1, type: 'ability', src: 'Bonus Entry', w: 'any' },
    ]);
    assert.deepEqual(m.predicate, { kind: 'always' });
    assert.equal(m.type, 'untyped');
  });

  it('is null-safe and gives every modifier a distinct id', () => {
    assert.deepEqual(ridersToModifiers(null), []);
    assert.deepEqual(ridersToModifiers(undefined), []);
    const mods = ridersToModifiers([
      { t: 'attack', v: 1, type: 'feat', src: 'A', w: 'any' },
      { t: 'damage', v: 1, type: 'feat', src: 'A', w: 'any' },
    ]);
    assert.equal(mods.length, 2);
    assert.equal(new Set(mods.map(m => m.id)).size, 2);
  });
});

// ── Registry integrity ────────────────────────────────────────────────────

describe('registry', () => {
  it('covers at least 25 class features with unique keys', () => {
    assert.ok(FEATURE_OVERRIDES.length >= 25, `only ${FEATURE_OVERRIDES.length} definitions`);
    const keys = FEATURE_OVERRIDES.map(d => d.key);
    assert.equal(new Set(keys).size, keys.length, 'duplicate key');
  });

  it('every definition has a class, a label and at least one lowercase name', () => {
    for (const d of FEATURE_OVERRIDES) {
      assert.ok(d.names.length >= 1, `${d.key} has no names`);
      for (const n of d.names) assert.equal(n, n.toLowerCase(), `${d.key}: name "${n}" is not lowercase`);
      assert.ok(d.className.length > 0, `${d.key} has no className`);
      assert.ok(d.label.length > 0, `${d.key} has no label`);
    }
  });

  it('every definition builds something at heroic, paragon and epic levels', () => {
    for (const level of [1, 11, 21, 30]) {
      for (const d of FEATURE_OVERRIDES) {
        const data = d.build({ level, abilities: abil({ str: 16, con: 14, dex: 14, int: 12, wis: 16, cha: 18 }), className: d.className });
        const filled = !!(data.triggers?.length || data.modifiers?.length || data.features?.length
          || data.auras?.length || data.powers?.length || data.notAutomated?.length || data.automated?.length);
        assert.ok(filled, `${d.key} produced nothing at level ${level}`);
      }
    }
  });

  it('every trigger carries a label, an actionCost and a feature key', () => {
    for (const d of FEATURE_OVERRIDES) {
      const data = d.build({ level: 1, abilities: abil(), className: d.className });
      for (const t of data.triggers ?? []) {
        assert.ok(t.label, `${d.key}: trigger without a label`);
        assert.ok(t.actionCost, `${d.key}: trigger without an actionCost`);
        assert.ok(t.feature, `${d.key}: trigger without a feature key (once-per budgets are keyed on it)`);
      }
    }
  });

  it('every emitted feature flag is documented in FEATURE_FLAGS', () => {
    const emitted = new Set<string>();
    for (const d of FEATURE_OVERRIDES) {
      for (const f of d.build({ level: 1, abilities: abil(), className: d.className }).features ?? []) emitted.add(f);
    }
    for (const f of emitted) assert.ok(FEATURE_FLAGS.includes(f), `undocumented feature flag: ${f}`);
    assert.ok(emitted.size >= 8, `only ${emitted.size} flags emitted`);
  });

  it('every mark effect uses a documented MARK_FEATURES key', () => {
    for (const d of FEATURE_OVERRIDES) {
      const data = d.build({ level: 1, abilities: abil(), className: d.className });
      for (const t of data.triggers ?? []) {
        for (const e of t.then.effects ?? []) {
          if (e.kind === 'mark' && e.feature) {
            assert.ok(MARK_FEATURES.includes(e.feature), `${d.key}: undocumented mark feature ${e.feature}`);
          }
        }
      }
    }
  });

  it('no definition emits extraDamage.perTier except the quarry/curse designations', () => {
    for (const d of FEATURE_OVERRIDES) {
      const data = d.build({ level: 21, abilities: abil(), className: d.className });
      for (const t of data.triggers ?? []) {
        if (t.then.extraDamage?.perTier) {
          assert.ok(['quarry', 'curse'].includes(t.feature ?? ''), `${d.key} sets perTier outside a designation`);
        }
      }
    }
  });

  it('tierOf splits the tiers at 11 and 21', () => {
    assert.equal(tierOf(1), 1);
    assert.equal(tierOf(10), 1);
    assert.equal(tierOf(11), 2);
    assert.equal(tierOf(20), 2);
    assert.equal(tierOf(21), 3);
    assert.equal(tierOf(30), 3);
    assert.equal(tierDice(1, 8), '1d8');
    assert.equal(tierDice(21, 10), '3d10');
  });
});

// ── Class roles ───────────────────────────────────────────────────────────

describe('classRoleOf', () => {
  it('resolves the four roles across eight classes', () => {
    assert.equal(classRoleOf('fighter'), 'defender');
    assert.equal(classRoleOf('Paladin'), 'defender');
    assert.equal(classRoleOf('rogue'), 'striker');
    assert.equal(classRoleOf('Ranger'), 'striker');
    assert.equal(classRoleOf('cleric'), 'leader');
    assert.equal(classRoleOf('warlord'), 'leader');
    assert.equal(classRoleOf('wizard'), 'controller');
    assert.equal(classRoleOf('Invoker'), 'controller');
  });

  it('returns null for hybrids, homebrew and empty input', () => {
    assert.equal(classRoleOf('Hybrid Fighter / Warlock'), null);
    assert.equal(classRoleOf('Sword Dancer'), null);
    assert.equal(classRoleOf(null), null);
    assert.equal(classRoleOf(undefined), null);
    assert.equal(classRoleOf(''), null);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// Engine battery — the registry data driven through the real engine.
// GIVEN a small encounter → WHEN forced dice → THEN events AND state.
// ══════════════════════════════════════════════════════════════════════════

type Setup = Parameters<typeof pc>[1];

/** A hero carrying one or more class features' engine data. */
function hero(id: string, cls: string, names: string[], over: Setup = {}, abilities: Abilities = abil()): Setup {
  const level = over.level ?? 1;
  const d = classFeaturesFor(cls, level, names, { abilities });
  return pc(id, {
    className: cls, abilities, level,
    ...(d.triggers ? { triggers: d.triggers } : {}),
    ...(d.modifiers ? { modifiers: d.modifiers } : {}),
    ...(d.features ? { features: d.features } : {}),
    ...(d.auras ? { auras: d.auras } : {}),
    ...over,
  });
}

/** TriggerFired events whose label matches. */
function fired(events: EncounterEvent[], re: RegExp) {
  return evs(events, 'TriggerFired').filter(t => re.test(t.label));
}

/** Damage landed on one combatant. */
function damageTo(events: EncounterEvent[], id: string) {
  return evs(events, 'DamageApplied').filter(d => d.targetId === id);
}

/** Mark `targetId` as if `byId`'s feature had done it. */
function markCmd(byId: string, targetId: string, feature: string): Command {
  return {
    type: 'ApplyEffect', actorId: 'host', targetId,
    effect: { kind: 'mark', duration: 'eont', feature, who: 'target' },
    sourceId: byId, label: feature,
  };
}

/** A plain monster melee attack: +bonus vs AC for `dice`. */
function orcSwing(id: string, bonus: number, dice = '1d8+3', extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Slam', basic: 'melee',
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus, kind: 'melee' },
    hit: [{ kind: 'damage', damage: { dice, type: [] } }],
    ...extra,
  });
}

const at = (x: number, y: number) => ({ x, y, elev: 0 });

// ── Paladin marks ─────────────────────────────────────────────────────────

describe('Divine Challenge / Divine Sanction — each mark punishes only its own', () => {
  // One paladin holding BOTH features, one enemy under each mark. The paladin
  // stands adjacent to the challenged orc so the engagement rule keeps the mark
  // alive past the end of its own turn.
  function setup(palPos = at(7, 1)): Runner {
    const r = runner(encounter({ combatants: [
      hero('pal', 'paladin', ['Divine Challenge', 'Divine Sanction'],
        { pos: palPos, initiativeBonus: 10 }, abil({ cha: 18 })),
      pc('fighter', { pos: at(6, 2), initiativeBonus: 5 }),
      monster('orcA', { pos: at(7, 2), initiativeBonus: 3, powers: [orcSwing('pw-a', 6)] }),
      monster('orcB', { pos: at(6, 3), initiativeBonus: 1, powers: [orcSwing('pw-b', 6)] }),
    ] }));
    r.start();
    r.do(markCmd('pal', 'orcA', 'divineChallenge'));
    r.do(markCmd('pal', 'orcB', 'divineSanction'));
    return r;
  }

  it('the challenged enemy takes 3 + Cha radiant, and the sanction stays silent', () => {
    // GIVEN — orcA carries the divineChallenge mark
    const r = setup();
    r.untilTurn('orcA');
    // WHEN — it hits the paladin's ally instead of the paladin
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orcA', powerId: 'pw-a', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Divine Challenge/).length, 1);
    assert.equal(fired(events, /Divine Sanction/).length, 0, 'the sanction is on a different mark');
    const radiant = damageTo(events, 'orcA').filter(d => d.damageType.includes('radiant'));
    assert.equal(radiant.length, 1);
    assert.equal(radiant[0].amount, 7, '3 + Charisma modifier at heroic tier');
    assert.equal(r.at('orcA').hp, 23);
  });

  it('the sanctioned enemy takes the sanction damage, and the challenge stays silent', () => {
    // GIVEN — orcB carries the divineSanction mark
    const r = setup();
    r.untilTurn('orcB');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orcB', powerId: 'pw-b', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Divine Sanction/).length, 1);
    assert.equal(fired(events, /Divine Challenge/).length, 0);
    assert.equal(damageTo(events, 'orcB').filter(d => d.damageType.includes('radiant')).length, 1);
    assert.equal(damageTo(events, 'orcA').length, 0, 'the other marked enemy is untouched');
  });

  it('the challenge lapses when the paladin neither attacked nor ended adjacent; the sanction does not', () => {
    // GIVEN — the paladin is five squares away from both orcs
    const r = setup(at(2, 2));
    // WHEN — the paladin's turn ends without engaging
    r.untilTurn('orcA');
    // THEN — only the divineChallenge mark is gone (RAW: the sanction has no engage rule)
    assert.equal(r.at('orcA').marks.markedBy, null, 'the challenge ended');
    assert.equal(r.at('orcB').marks.markedBy, 'pal', 'the sanction survives');
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orcA', powerId: 'pw-a', targetIds: ['fighter'] });
    assert.equal(fired(events, /Divine Challenge/).length, 0);
    assert.equal(damageTo(events, 'orcA').length, 0);
  });
});

// ── Swordmage aegises ─────────────────────────────────────────────────────

describe('Aegis of Assault — the reaction needs a HIT', () => {
  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('sm', 'swordmage', ['Aegis of Assault'], { pos: at(2, 2), initiativeBonus: 10 }, abil({ con: 14, str: 18 })),
      pc('fighter', { pos: at(8, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(8, 3), initiativeBonus: 0, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    r.do(markCmd('sm', 'orc', 'aegisAssault'));
    r.untilTurn('orc');
    return r;
  }

  it('a MISS by the marked enemy leaves the swordmage where it stands', () => {
    // GIVEN
    const r = setup();
    // WHEN — the orc misses the ally
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(fired(events, /Aegis of Assault/).length, 0);
    assert.equal(evs(events, 'Teleported').length, 0);
    assert.deepEqual({ x: r.at('sm').pos.x, y: r.at('sm').pos.y }, { x: 2, y: 2 });
  });

  it('a HIT teleports the swordmage adjacent to the target and swings a melee basic attack', () => {
    // GIVEN
    const r = setup();
    // WHEN — the orc hits the ally
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Aegis of Assault/).length, 1);
    const tp = ev(events, 'Teleported');
    assert.equal(tp.combatantId, 'sm');
    const sm = r.at('sm'), orc = r.at('orc');
    assert.equal(Math.max(Math.abs(sm.pos.x - orc.pos.x), Math.abs(sm.pos.y - orc.pos.y)), 1, 'landed adjacent to the target');
    const swings = evs(events, 'AttackDeclared').filter(a => a.attackerId === 'sm');
    assert.equal(swings.length, 1, 'the melee basic attack followed the teleport');
    assert.deepEqual(swings[0].targetIds, ['orc']);
  });
});

describe('Aegis of Ensnarement — the marked enemy is dragged to the swordmage', () => {
  it('a hit teleports the ENEMY next to the swordmage and makes it grant combat advantage', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      hero('sm', 'swordmage', ['Aegis of Ensnarement'], { pos: at(2, 2), initiativeBonus: 10 }),
      pc('fighter', { pos: at(8, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(8, 3), initiativeBonus: 0, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    r.do(markCmd('sm', 'orc', 'aegisEnsnarement'));
    r.untilTurn('orc');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN — the ORC moved, not the swordmage
    const tp = ev(events, 'Teleported');
    assert.equal(tp.combatantId, 'orc');
    const sm = r.at('sm'), orc = r.at('orc');
    assert.deepEqual({ x: sm.pos.x, y: sm.pos.y }, { x: 2, y: 2 }, 'the swordmage never moved');
    assert.equal(Math.max(Math.abs(sm.pos.x - orc.pos.x), Math.abs(sm.pos.y - orc.pos.y)), 1);
    const ca = orc.conditions.find(c => c.kind === 'grantingAdvantage');
    assert.ok(ca, 'the target grants combat advantage');
    assert.equal(ca.data?.toSide ?? null, null, 'RAW: to ALL creatures, not just the swordmage side');
  });
});

// ── Warden ────────────────────────────────────────────────────────────────

describe("Warden's Grasp — slowed AND unable to shift until the end of its turn", () => {
  it('the marked enemy is slid, slowed, and refused a shift it could still walk', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      hero('wd', 'warden', ["Warden's Grasp"], { pos: at(2, 2), initiativeBonus: 10 }),
      pc('fighter', { pos: at(5, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(6, 2), initiativeBonus: 0, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    r.do(markCmd('wd', 'orc', 'naturesWrath'));
    r.untilTurn('orc');
    // WHEN — the orc attacks someone other than the warden
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Warden's Grasp/).length, 1);
    assert.equal(evs(events, 'ForcedMoved').length, 1, 'slid 1 square');
    const orc = r.at('orc');
    assert.equal(orc.conditions.some(c => c.kind === 'slowed'), true);
    assert.equal(orc.conditions.some(c => c.kind === 'cannotShift'), true);
    // AND the no-shift clause bites: the same square is walkable but not shiftable.
    const to = cell(orc.pos.x, orc.pos.y + 1);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [to], mode: 'shift' }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'orc', path: [to], mode: 'walk' }).legal, true);
  });
});

// ── Essentials defender ───────────────────────────────────────────────────

describe('Defender Aura — a -2 that knows who it is protecting', () => {
  const PENALTY = /zone\/aura penalty/;
  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('kn', 'knight', ['Defender Aura'], { pos: at(3, 2), initiativeBonus: 10 }),
      pc('ally', { pos: at(5, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    return r;
  }

  it('an enemy inside the aura takes -2 attacking someone other than an aura owner', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['ally'] });
    // THEN
    const terms = ev(events, 'AttackResolved').terms;
    const pen = terms.find(t => PENALTY.test(t.label));
    assert.ok(pen, `expected the aura penalty, saw ${JSON.stringify(terms)}`);
    assert.equal(pen.value, -2);
  });

  it('the penalty is waived when the attack includes the aura owner', () => {
    // GIVEN
    const r = setup();
    // WHEN — the orc attacks the knight itself
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['kn'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => PENALTY.test(t.label)), false);
  });

  it('a marked enemy is exempt from the aura entirely', () => {
    // GIVEN
    const r = setup();
    r.do(markCmd('kn', 'orc', 'combatChallenge'));
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['ally'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => PENALTY.test(t.label)), false);
  });
});

// ── Bard virtues ──────────────────────────────────────────────────────────

describe('Virtue of Cunning — a MISS slides the ally, a hit does not', () => {
  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('bard', 'bard', ['Virtue of Cunning'], { pos: at(2, 2), initiativeBonus: 10 }, abil({ int: 18 })),
      pc('fighter', { pos: at(4, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(5, 2), initiativeBonus: 0, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    return r;
  }

  it('an enemy attack that misses the ally slides that ally 1 square', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(fired(events, /Virtue of Cunning/).length, 1);
    const slide = ev(events, 'ForcedMoved');
    assert.equal(slide.targetId, 'fighter', 'the MISSED ally is the one who slides');
    assert.equal(slide.move, 'slide');
    assert.equal(slide.squares, 1);
  });

  it('a hit slides nobody', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(fired(events, /Virtue of Cunning/).length, 0);
    assert.equal(evs(events, 'ForcedMoved').length, 0);
  });
});

describe('Virtue of Valor — an ALLY bloodying an enemy', () => {
  const bigHit = power({
    id: 'pw-big', name: 'Sure Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 12, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '12', type: [] } }],
  });

  it('the ally who bloodies gets 1 + Constitution temporary hit points', () => {
    // GIVEN — the orc is bloodied at 10 hp; the fighter deals a flat 12
    const r = runner(encounter({ combatants: [
      hero('bard', 'bard', ['Virtue of Valor'], { pos: at(2, 2), initiativeBonus: 10 }, abil({ con: 14 })),
      pc('fighter', { pos: at(3, 2), initiativeBonus: 5, powers: [bigHit] }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 20 }),
    ] }));
    r.start();
    r.untilTurn('fighter');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-big', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'Bloodied').combatantId, 'orc');
    assert.equal(fired(events, /Virtue of Valor/).length, 1);
    const temp = ev(events, 'TempHpGranted');
    assert.equal(temp.targetId, 'fighter', 'the temp HP go to the ally who bloodied it');
    assert.equal(temp.amount, 3, '1 + Constitution modifier at heroic tier');
    assert.equal(r.at('fighter').tempHp, 3);
  });

  it('the bard bloodying an enemy itself grants nothing (RAW: "any ALLY")', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      hero('bard', 'bard', ['Virtue of Valor'], { pos: at(3, 2), initiativeBonus: 10, powers: [bigHit] }, abil({ con: 14 })),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 20 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'bard', powerId: 'pw-big', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'Bloodied').combatantId, 'orc');
    assert.equal(evs(events, 'TempHpGranted').length, 0);
    assert.equal(r.at('bard').tempHp, 0);
  });
});

describe('Virtue of Prescience — the defence the attack targeted', () => {
  const vsWill = orcSwing('pw-will', 6, '1d8+3', { name: 'Mind Lash', attack: { vs: 'will', bonus: 6, kind: 'melee' } });

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('bard', 'bard', ['Virtue of Prescience'], { pos: at(2, 2), initiativeBonus: 10 }, abil({ wis: 18 })),
      pc('fighter', { pos: at(3, 2), initiativeBonus: 5, defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, powers: [orcSwing('pw-ac', 6), vsWill] }),
    ] }));
    r.start();
    r.untilTurn('orc');
    return r;
  }

  it('a hit against AC becomes a miss once the interrupt raises AC by Wisdom', () => {
    // GIVEN — AC 18, the orc rolls 19 total
    const r = setup();
    // WHEN
    r.d20(13);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-ac', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Virtue of Prescience/).length, 1);
    const res = ev(events, 'AttackResolved');
    assert.equal(res.total, 19);
    assert.equal(res.vsDefense, 'ac');
    assert.equal(res.defenseValue, 22, '18 + 4 (Wisdom)');
    assert.equal(res.outcome, 'miss', 'the interrupt turned the hit into a miss');
    const bonus = r.at('fighter').conditions.find(c => c.kind === 'defenseBonus');
    assert.ok(bonus);
    assert.deepEqual(bonus.data?.which, ['ac']);
    assert.equal(bonus.data?.value, 4);
  });

  it('an attack against Will raises WILL, not every defence', () => {
    // GIVEN — Will 12, the orc rolls 15 total
    const r = setup();
    // WHEN
    r.d20(9);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-will', targetIds: ['fighter'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.vsDefense, 'will');
    assert.equal(res.defenseValue, 16, '12 + 4 (Wisdom)');
    assert.equal(res.outcome, 'miss');
    const bonus = r.at('fighter').conditions.find(c => c.kind === 'defenseBonus');
    assert.ok(bonus);
    assert.deepEqual(bonus.data?.which, ['will']);
  });
});

// ── Rogue ─────────────────────────────────────────────────────────────────

describe('First Strike — real combat advantage until the target has acted', () => {
  it('the rogue has CA on a creature that has not acted, and loses it once it has', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      hero('rogue', 'rogue', ['First Strike', 'Sneak Attack'],
        { pos: at(2, 2), initiativeBonus: 10, weapon: dagger }, abil({ dex: 18, str: 12 })),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0, maxHp: 90, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    // WHEN — the rogue swings before the orc has ever had a turn
    r.d20(12);
    const first = r.do({ type: 'Attack', actorId: 'rogue', powerId: r.at('rogue').powers[0].def.id, targetIds: ['orc'] });
    // THEN — real combat advantage, so Sneak Attack rides along
    assert.equal(ev(first, 'AttackResolved').ca, true);
    assert.equal(fired(first, /Sneak Attack/).length, 1, 'First Strike satisfies requiresCA');
    // WHEN — the orc takes its turn, then the rogue swings again
    r.untilTurn('orc');
    r.endTurn();
    r.untilTurn('rogue');
    r.d20(12);
    const later = r.do({ type: 'Attack', actorId: 'rogue', powerId: r.at('rogue').powers[0].def.id, targetIds: ['orc'] });
    // THEN
    assert.equal(ev(later, 'AttackResolved').ca, false, 'the orc has acted now');
    assert.equal(fired(later, /Sneak Attack/).length, 0);
  });
});

describe('Rogue Weapon Talent — the shuriken damage die', () => {
  const shuriken: WeaponInfo = { name: 'Shuriken', dieExpr: '1d4', groups: ['light blade', 'shuriken'], properties: [], ranged: { normal: 6, long: 12 } };
  const swing = power({
    id: 'pw-w', name: 'Weapon Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 12, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
  });
  const damageExpr = (weapon: WeaponInfo): string => {
    const r = runner(encounter({ combatants: [
      hero('rogue', 'rogue', ['Rogue Weapon Talent'], { pos: at(2, 2), initiativeBonus: 10, powers: [swing], weapon }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-w', targetIds: ['orc'] });
    return evs(events, 'RollMade').filter(x => x.kind === 'damage')[0].expr;
  };

  it('a shuriken rolls one die size up (d4 -> d6); a dagger does not', () => {
    // GIVEN/WHEN/THEN
    assert.equal(damageExpr(shuriken), '1d6');
    assert.equal(damageExpr(dagger), '1d4');
  });
});

// ── Warlock ───────────────────────────────────────────────────────────────

describe('Shadow Walk — three squares from where the turn started, not two', () => {
  const walk = (steps: number) => {
    const r = runner(encounter({ combatants: [
      hero('wl', 'warlock', ['Shadow Walk'], { pos: at(2, 2), initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: at(9, 9), initiativeBonus: 0 }),
    ] }));
    r.start();
    const path = Array.from({ length: steps }, (_, i) => cell(3 + i, 2));
    return { r, events: r.do({ type: 'Move', actorId: 'wl', path, mode: 'walk' }) };
  };

  it('a 3-square move conceals the warlock until the end of its next turn', () => {
    // GIVEN/WHEN
    const { r, events } = walk(3);
    // THEN
    assert.equal(fired(events, /Shadow Walk/).length, 1);
    const cond = evs(events, 'ConditionApplied').filter(c => c.kind === 'concealed');
    assert.equal(cond.length, 1);
    assert.equal(cond[0].targetId, 'wl');
    assert.equal(cond[0].duration.kind, 'untilEndOfOwnerNextTurn');
    assert.equal(r.at('wl').conditions.some(c => c.kind === 'concealed'), true);
  });

  it('a 2-square move conceals nobody', () => {
    // GIVEN/WHEN
    const { r, events } = walk(2);
    // THEN
    assert.equal(fired(events, /Shadow Walk/).length, 0);
    assert.equal(evs(events, 'ConditionApplied').filter(c => c.kind === 'concealed').length, 0);
    assert.equal(r.at('wl').conditions.some(c => c.kind === 'concealed'), false);
  });
});

// ── Artificer ─────────────────────────────────────────────────────────────

describe('Healing Infusion — two powers, one pool', () => {
  const infusion = (id: string, name: string, level: number): PowerDef => power({
    id, name, keywords: ['arcane', 'healing'], className: 'artificer', action: 'minor',
    usage: healingInfusionUsage(level),
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
    effect: [{ kind: 'heal', amount: 4, who: 'target' }],
  });

  it('the pool is 2 at heroic and both infusion powers draw on it', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('art', { pos: at(2, 2), initiativeBonus: 10, className: 'artificer', hp: 10,
        powers: [infusion('pw-cure', 'Curative Admixture', 1), infusion('pw-resist', 'Resistive Formula', 1)] }),
      monster('orc', { pos: at(9, 9), initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.do({ type: 'UsePower', actorId: 'art', powerId: 'pw-cure', targetIds: ['art'] });
    r.do({ type: 'UsePower', actorId: 'art', powerId: 'pw-resist', targetIds: ['art'] });
    const third = r.check({ type: 'UsePower', actorId: 'art', powerId: 'pw-cure', targetIds: ['art'] });
    // THEN
    assert.equal(r.at('art').usage.pools?.healingInfusion, 0);
    assert.equal(third.legal, false);
    assert.ok(third.reasons.some(x => /healingInfusion/.test(x)), third.reasons.join('; '));
  });

  it('16th level creates a third infusion', () => {
    assert.deepEqual(healingInfusionUsage(1), { kind: 'encounter', uses: 2, pool: 'healingInfusion' });
    assert.deepEqual(healingInfusionUsage(15), { kind: 'encounter', uses: 2, pool: 'healingInfusion' });
    assert.deepEqual(healingInfusionUsage(16), { kind: 'encounter', uses: 3, pool: 'healingInfusion' });
    assert.deepEqual(healingInfusionUsage(30), { kind: 'encounter', uses: 3, pool: 'healingInfusion' });
  });
});

// ── Assassin ──────────────────────────────────────────────────────────────

describe("Assassin's Shroud — a hit spends every shroud, a miss spends them for one fewer", () => {
  const swing = power({
    id: 'pw-blade', name: 'Shadow Blade', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '2', type: [] } }],
  });
  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('as', 'assassin', ["Assassin's Shroud"], { pos: at(2, 2), initiativeBonus: 10, powers: [swing], weapon: dagger }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    // Two shrouds on the orc.
    for (let i = 0; i < 2; i++) {
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'designate', which: 'shroud', who: 'target' }, sourceId: 'as' });
    }
    assert.equal(r.at('orc').designations.shroudsBy[0].stacks, 2);
    return r;
  }

  it('a hit rolls 2d6 for two shrouds and clears them', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(15).die(6, 4, 5);
    const events = r.do({ type: 'Attack', actorId: 'as', powerId: 'pw-blade', targetIds: ['orc'] });
    // THEN
    const shroud = evs(events, 'RollMade').find(x => /Shroud/.test(x.label ?? ''));
    assert.ok(shroud, 'the shroud dice were rolled');
    assert.equal(shroud.expr, '2d6');
    assert.equal(shroud.value, 9);
    assert.equal(ev(events, 'DesignationDice').which, 'shroud');
    assert.equal(damageTo(events, 'orc')[0].amount, 11, '2 base + 9 shroud');
    assert.deepEqual(r.at('orc').designations.shroudsBy, [], 'the shrouds vanish');
  });

  it('a miss still pays out, for one shroud fewer', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(2).die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'as', powerId: 'pw-blade', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    const shroud = evs(events, 'RollMade').find(x => /Shroud/.test(x.label ?? ''));
    assert.ok(shroud, 'the miss still rolled shroud dice');
    assert.equal(shroud.expr, '1d6', 'stacks (2) minus one');
    const dmg = damageTo(events, 'orc');
    assert.equal(dmg.length, 1);
    assert.equal(dmg[0].amount, 4);
    assert.deepEqual(r.at('orc').designations.shroudsBy, []);
  });
});

// ── Essentials Power Strike ───────────────────────────────────────────────

describe('Power Strike — melee BASIC attacks only', () => {
  const cleaving = power({
    id: 'pw-not-basic', name: 'Cleaving Assault', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
  });
  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('kn', 'knight', ['Power Strike'], { pos: at(2, 2), initiativeBonus: 10, powers: [mba(8, '1d8+4'), cleaving] }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    return r;
  }

  it('a non-basic melee weapon power does not spend Power Strike', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'kn', powerId: 'pw-not-basic', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(fired(events, /Power Strike/).length, 0);
  });

  it('a melee basic attack adds 1[W]', () => {
    // GIVEN
    const r = setup();
    const basicId = r.at('kn').powers.find(p => p.def.basic === 'melee').def.id;
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'kn', powerId: basicId, targetIds: ['orc'] });
    // THEN
    assert.equal(fired(events, /Power Strike/).length, 1);
    const extra = evs(events, 'RollMade').find(x => x.label === 'Power Strike');
    assert.ok(extra, 'the extra 1[W] was rolled');
    assert.equal(extra.expr, '1d8', 'one longsword die');
  });
});

// ── Battlemind ────────────────────────────────────────────────────────────

describe('Mind Spike — the marked attacker takes what it dealt', () => {
  function setup(markedBy: string | null): Runner {
    const r = runner(encounter({ combatants: [
      // RAW: the marked enemy must be adjacent to the battlemind (Melee 1) — diagonal to both.
      hero('bm', 'battlemind', ['Mind Spike'], { pos: at(3, 3), initiativeBonus: 10 }),
      pc('fighter', { pos: at(3, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 90, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    if (markedBy) r.do(markCmd(markedBy, 'orc', 'mindSpike'));
    r.untilTurn('orc');
    return r;
  }

  it('an enemy marked by the battlemind takes force and psychic equal to its own damage', () => {
    // GIVEN
    const r = setup('bm');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Mind Spike/).length, 1);
    const dealt = damageTo(events, 'fighter')[0].amount;
    const echo = damageTo(events, 'orc');
    assert.equal(echo.length, 1);
    assert.deepEqual(echo[0].damageType, ['force', 'psychic']);
    assert.equal(echo[0].amount, dealt, 'the echo equals the damage the attack dealt');
    assert.ok(dealt > 0);
  });

  it('an enemy marked by somebody else spikes nothing', () => {
    // GIVEN — the FIGHTER marked the orc, not the battlemind
    const r = setup('fighter');
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['fighter'] });
    // THEN
    assert.equal(fired(events, /Mind Spike/).length, 0);
    assert.equal(damageTo(events, 'orc').length, 0);
  });
});

// ── Rain of Steel (a stance that carries an aura) ─────────────────────────

describe('Rain of Steel — the stance carries its aura', () => {
  const rain = power({
    id: 'pw-rain', name: 'Rain of Steel', action: 'minor', usage: { kind: 'daily' },
    keywords: ['martial', 'stance', 'weapon'], className: 'fighter',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'stance', label: 'Rain of Steel', modifiers: [], aura: stanceAuraFor('Rain of Steel') }],
  });

  it('an enemy that starts its turn adjacent takes 1[W]; an ally takes nothing', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('ft', { pos: at(3, 3), initiativeBonus: 10, powers: [mba(8, '1d8+4'), rain] }),
      pc('pal', { pos: at(3, 4), initiativeBonus: 8 }),
      monster('orc', { pos: at(4, 3), initiativeBonus: 0, maxHp: 90, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    // WHEN — the fighter assumes the stance
    const stanceEvents = r.do({ type: 'UsePower', actorId: 'ft', powerId: 'pw-rain' });
    assert.equal(ev(stanceEvents, 'StanceEntered').label, 'Rain of Steel');
    // THEN — the ally's turn start is untouched
    const allyTurn = r.endTurn();
    assert.equal(damageTo(allyTurn, 'pal').length, 0, 'the aura filters to enemies');
    // AND the enemy's turn start costs it 1[W]
    const orcTurn = r.endTurn();
    const tick = evs(orcTurn, 'AuraTicked').filter(t => t.ownerId === 'ft' && t.combatantId === 'orc');
    assert.equal(tick.length, 1);
    const dmg = damageTo(orcTurn, 'orc');
    assert.equal(dmg.length, 1);
    assert.equal(dmg[0].label, 'Rain of Steel');
    assert.ok(dmg[0].amount >= 1 && dmg[0].amount <= 8, `1d8 from the longsword, saw ${dmg[0].amount}`);
  });
});

// ── Cleave (the `oneAdjacentEnemy` rider) ─────────────────────────────────

describe('Cleave — one adjacent enemy OTHER than the target', () => {
  const strong = { str: 18, con: 15, dex: 13, int: 10, wis: 12, cha: 8 };
  const cleave = power({
    id: 'pw-cleave', name: 'Cleave', keywords: ['martial', 'weapon'], className: 'fighter',
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
    hit: [
      { kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } },
      { kind: 'damage', damage: { ability: 'str', type: [] }, who: 'oneAdjacentEnemy' },
    ],
  });

  it('the second enemy adjacent to the fighter takes the Strength modifier', () => {
    // GIVEN — str 18 (+4); orcA is the target, orcB is the other adjacent enemy
    const r = runner(encounter({ combatants: [
      pc('ft', { pos: at(3, 2), initiativeBonus: 10, powers: [cleave], abilities: strong }),
      monster('orcA', { pos: at(4, 2), initiativeBonus: 0, maxHp: 90 }),
      monster('orcB', { pos: at(2, 2), initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ft', powerId: 'pw-cleave', targetIds: ['orcA'] });
    // THEN
    assert.equal(damageTo(events, 'orcA').length, 1);
    const splash = damageTo(events, 'orcB');
    assert.equal(splash.length, 1, 'the OTHER adjacent enemy was cleaved');
    assert.equal(splash[0].amount, 4);
  });

  it('with only the target adjacent, nothing splashes', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('ft', { pos: at(3, 2), initiativeBonus: 10, powers: [cleave], abilities: strong }),
      monster('orcA', { pos: at(4, 2), initiativeBonus: 0, maxHp: 90 }),
      monster('orcB', { pos: at(9, 9), initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ft', powerId: 'pw-cleave', targetIds: ['orcA'] });
    // THEN
    assert.equal(damageTo(events, 'orcA').length, 1);
    assert.equal(damageTo(events, 'orcB').length, 0);
  });
});

// ── Barbarian ─────────────────────────────────────────────────────────────

describe('Rampage — a barbarian crit only', () => {
  const raging = power({
    id: 'pw-rage', name: 'Howling Strike', keywords: ['weapon'], className: 'barbarian',
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
  });
  const itemPower = power({
    id: 'pw-item', name: 'Flaming Burst', keywords: ['weapon'], className: 'item',
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
  });

  function setup(): Runner {
    const r = runner(encounter({ combatants: [
      hero('bb', 'barbarian', ['Rampage'], { pos: at(2, 2), initiativeBonus: 10, powers: [mba(10, '1d12+5'), raging, itemPower] }),
      monster('orc', { pos: at(3, 2), initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  }

  it('a crit with a barbarian power grants a free melee basic attack', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'bb', powerId: 'pw-rage', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    assert.equal(fired(events, /Rampage/).length, 1);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.powerName === 'Melee Basic Attack').length, 1);
  });

  it('a crit with a power of another class does not', () => {
    // GIVEN
    const r = setup();
    // WHEN
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'bb', powerId: 'pw-item', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    assert.equal(fired(events, /Rampage/).length, 0);
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.powerName === 'Melee Basic Attack').length, 0);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// ENGINE-BLOCKED rows. Each one is RAW, each one currently fails, and each
// carries the minimal repro in its skip reason. Un-skip when the engine
// lands the fix — do not weaken the assertion.
// ══════════════════════════════════════════════════════════════════════════

describe('ENGINE-BLOCKED — an immediate INTERRUPT on markedEnemyAttacksOther', () => {
  // attack.ts fires `markedEnemyAttacksOther` with `phase: 'reaction'` only,
  // and canPay() refuses an `immediateInterrupt` outside the interrupt phase.
  // Both RAW interrupts on that trigger are therefore dead.
  function setup(cls: string, name: string, feature: string): Runner {
    const r = runner(encounter({ combatants: [
      hero('def', cls, [name], { pos: at(3, 2), initiativeBonus: 10 }, abil({ str: 18, wis: 14 })),
      pc('cleric', { pos: at(5, 2), initiativeBonus: 5 }),
      monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 90, powers: [orcSwing('pw-orc', 6)] }),
    ] }));
    r.start();
    r.do(markCmd('def', 'orc', feature));
    r.untilTurn('orc');
    return r;
  }

  it('Combat Challenge: the marked enemy attacking another provokes the fighter\'s melee basic attack',
    () => {
      // GIVEN — the fighter has marked the adjacent orc
      const r = setup('fighter', 'Combat Challenge', 'combatChallenge');
      // WHEN — the orc attacks the cleric instead
      r.d20(15, 15);
      const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['cleric'] });
      // THEN — the punishment fires once (the fighter's own basic attack then
      // re-marks the orc through the afterAttack mark trigger, which is RAW).
      assert.equal(fired(events, /marked enemy attacks another/).length, 1);
      assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'def').length, 1);
    });

  it("Warden's Fury: the marked enemy attacking another provokes the warden's Strength vs Fortitude swing",
    () => {
      // GIVEN
      const r = setup('warden', "Warden's Fury", 'naturesWrath');
      // WHEN
      r.d20(15, 15);
      const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['cleric'] });
      // THEN
      assert.equal(fired(events, /Warden's Fury/).length, 1);
      const swing = evs(events, 'AttackDeclared').find(a => a.attackerId === 'def');
      assert.ok(swing);
      assert.equal(swing.vs, 'fort');
    });
});

describe('ENGINE-BLOCKED — allyHit range/adjacency should measure to the ATTACKER', () => {
  // filterOk() picks `subject` (the ally) as the counterpart for
  // range/adjacent on allyHit/allyAttacked; both features measure to the
  // marked enemy instead. onlyIfMarkedByMe and markFeature already special-
  // case allyHit and use `other` — range/adjacent need the same treatment.
  const javelin = power({
    id: 'pw-javelin', name: 'Javelin', basic: 'ranged',
    area: { kind: 'ranged', range: 20, long: 40 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 8, kind: 'ranged' },
    hit: [{ kind: 'damage', damage: { dice: '1d6+3', type: [] } }],
  });
  const wide = { width: 30, height: 12, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [] };

  it('Mind Spike does not fire when the marked enemy is not adjacent to the battlemind (Melee 1)',
    () => {
      // GIVEN — the orc shoots from 6 squares away; the ally is next to the battlemind
      const r = runner(encounter({ combatants: [
        hero('bm', 'battlemind', ['Mind Spike'], { pos: at(2, 2), initiativeBonus: 10 }),
        pc('fighter', { pos: at(3, 2), initiativeBonus: 5 }),
        monster('orc', { pos: at(9, 2), initiativeBonus: 0, maxHp: 90, powers: [javelin] }),
      ], battlefield: wide }));
      r.start();
      r.do(markCmd('bm', 'orc', 'mindSpike'));
      r.untilTurn('orc');
      // WHEN
      r.d20(18);
      const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-javelin', targetIds: ['fighter'] });
      // THEN — expected: no spike. Actual today: TriggerFired ['Mind Spike'] and
      // the orc takes force+psychic equal to the damage it dealt.
      assert.equal(fired(events, /Mind Spike/).length, 0);
      assert.equal(damageTo(events, 'orc').length, 0);
    });

  it('Aegis of Shielding does not fire when the marked enemy is more than 10 squares away',
    () => {
      // GIVEN — the orc shoots from 16 squares away
      const r = runner(encounter({ combatants: [
        hero('sm', 'swordmage', ['Aegis of Shielding'], { pos: at(2, 2), initiativeBonus: 10 }, abil({ con: 14 })),
        pc('fighter', { pos: at(3, 2), initiativeBonus: 5 }),
        monster('orc', { pos: at(18, 2), initiativeBonus: 0, maxHp: 90, powers: [javelin] }),
      ], battlefield: wide }));
      r.start();
      r.do(markCmd('sm', 'orc', 'aegisShielding'));
      r.untilTurn('orc');
      // WHEN
      r.d20(18);
      const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-javelin', targetIds: ['fighter'] });
      // THEN — expected: the shield is out of range and the ally takes the hit.
      // Actual today: TriggerFired ["Aegis of Shielding — reduce damage"], damage 0.
      assert.equal(fired(events, /Aegis of Shielding/).length, 0);
      assert.ok(damageTo(events, 'fighter')[0].amount > 0);
    });
});

describe('ENGINE-BLOCKED — Virtue of Valor when an ALLY drops an enemy', () => {
  // triggers.ts matches `selfKills` with `subject.id === owner.id`, ignoring
  // `who`. Every other "an ally did X" event (allyBloodiesEnemy, allyMissed,
  // moved) reads `who` through sideOf(); selfKills needs the same three lines.
  it('an ally reducing an enemy to 0 hit points grants the bard\'s temporary hit points',
    () => {
      // GIVEN — the fighter one-shots a 20 hp orc for 40
      const kill = power({
        id: 'pw-kill', name: 'Executioner Strike', keywords: ['weapon'],
        area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
        attack: { vs: 'ac', bonus: 12, kind: 'melee', weapon: true },
        hit: [{ kind: 'damage', damage: { dice: '40', type: [] } }],
      });
      const r = runner(encounter({ combatants: [
        hero('bard', 'bard', ['Virtue of Valor'], { pos: at(2, 2), initiativeBonus: 10 }, abil({ con: 14 })),
        pc('fighter', { pos: at(3, 2), initiativeBonus: 5, powers: [kill] }),
        monster('orc', { pos: at(4, 2), initiativeBonus: 0, maxHp: 20 }),
        monster('orc2', { pos: at(9, 9), initiativeBonus: 0, maxHp: 20 }),
      ] }));
      r.start();
      r.untilTurn('fighter');
      // WHEN
      r.d20(15);
      const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-kill', targetIds: ['orc'] });
      // THEN — expected: 3 temp HP on the fighter. Actual today: Died ['orc'],
      // TriggerFired [] and TempHpGranted [].
      assert.equal(ev(events, 'Died').combatantId, 'orc');
      assert.equal(fired(events, /Virtue of Valor/).length, 1);
      const temp = ev(events, 'TempHpGranted');
      assert.equal(temp.targetId, 'fighter');
      assert.equal(temp.amount, 3);
    });
});
