/**
 * Phase 3 correctness pass — healing, temporary hit points, regeneration and dying (PLAYABLE-NOTES-PLAN)
 *
 * Adversarial checks of the recovery rules every fight touches — who can be healed and from where, what a healing
 * surge buys, the temporary pool, regeneration, dying, the death save and stabilizing — looking for automation that
 * fires WIDER or EARLIER than its printed rule, or silently not at all (wrong automation is worse than none). Each case
 * asserts the rule as printed; one the engine still gets wrong stays a `todo` naming the defect.
 *
 * The printed rules are the retained compendium's glossary entries, frozen with their hashes in
 * fixtures/gap-healing-sources.json (Healing Surges PHB 293 / RC 258; Healing in combat PHB 293 / RC 257; Temporary Hit
 * Points PHB 293 / RC 258; Second wind PHB 291 / RC 248; Dying PHB 277 / RC 231; Dying and Death PHB 295 / RC 260;
 * Regeneration PHB 293 / RC 260; the Heal skill's First Aid). What earlier suites already pin is cited, not re-tested:
 *   - surge value ¼ max rounded down; a spend restores the value; never above maximum (the surge still spent); "as if
 *     you had spent" spends none (twice over, a ceiling in values); no surge → a surge heal is refused unrolled, a
 *     surge-less heal lands; a dying creature is healed from 0, wakes, stays prone: gap-healing-surges.test.ts,
 *     death-dying.test.ts, s3-damage-healing.test.ts
 *   - temporary hit points: the higher pool, the book's 10/8/5 example, lost first, not bloodied, a dying creature
 *     stays dying, survive the encounter's end, gone at a short or an extended rest, a minion's pool:
 *     gap-healing-temp-hp.test.ts, damage.test.ts
 *   - second wind: standard action, +2 all defenses to the start of the next turn, once per encounter, refused at 0
 *     surges and while dying, a short rest returns it, a minor action for a dwarf, adventurers only:
 *     gap-healing-second-wind.test.ts, pass60-dwarven-second-wind.test.ts
 *   - regeneration: start of turn, no surge, nothing at 0 or fewer, the largest applies, "while bloodied", noHealing
 *     blocks it: gap-healing-regeneration.test.ts, regeneration-rules.test.ts
 *   - dying: 0 or fewer → dying, unconscious, prone, −5; death saves (9 or lower a strike, 10–19 nothing, 20+ a surge
 *     or nothing without one, three strikes, the bonus counts, the strikes survive healing and go at a rest); stable
 *     stops the saves until damage; coup de grace; monsters die at 0 (the melee knock-out choice): death-dying.test.ts,
 *     gap-healing-dying.test.ts, first-aid.test.ts, phase3-saves.test.ts
 *   - KNOWN (documented ADJUDICATION, ENGINE-SEMANTICS "First Aid"): first aid's "use second wind" grants second wind's
 *     +2 defenses, which the printed Heal skill withholds (first-aid.test.ts pins it).
 *
 *   node --import tsx --test packages/shared/tests/combat/phase3-heal.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import {
  encounter, ev, evs, has, monster, noEv, pc, power, runner,
  type Effect, type Runner, type TriggerDef,
} from './harness.js';

// ── helpers ───────────────────────────────────────────────────────────────

const at = (x: number, y: number) => ({ x, y, elev: 0 });

/** The medic (acts first), the hero beside it — 31 hp, bloodied value 15, surge value 7, 11 surges — and an ogre far
 *  off that keeps the fight going. The hero's turn follows the medic's. */
function party(heroOver: Parameters<typeof pc>[1] = {}, medicOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('medic', { pos: at(3, 2), initiativeBonus: 20, ...medicOver }),
    pc('hero', { pos: at(2, 2), initiativeBonus: 10, ...heroOver }),
    monster('ogre', { pos: at(9, 9), initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}

const hurt = (r: Runner, id: string, amount: number, type: string[] = []) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type } } });
/** Lay `effect` on `targetId` as if `sourceId`'s power had. */
const lay = (r: Runner, targetId: string, effect: Effect, sourceId = 'medic') =>
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId, targetId, effect });

/** "Whenever you spend a healing surge, you regain 5 additional hit points" — a feature keyed on the spend itself. */
const SURGE_FEATURE: TriggerDef = {
  when: 'spentHealingSurge', who: 'self', actionCost: 'none', auto: true,
  label: 'Surge rider', feature: 'surgeRider',
  then: { effects: [{ kind: 'heal', amount: 5, who: 'self' }] },
};

// ── who can be healed, and from where ─────────────────────────────────────

describe('Healing (RC p.257 "Healing in combat"; RC p.231 Dying: "This condition ends immediately on the creature when it regains hit points")', () => {
  it('the negative bloodied value is the line — −14 is dying, −15 is dead — and the dead take no healing and no temporary hit points', () => {
    // RULE: RC p.260 "Death: When an adventurer takes damage that reduces his or her current hit points to his or her
    // bloodied value expressed as a negative number, the adventurer dies" (the book's Fargrim: bloodied at 30, dead at −30).
    // GIVEN — 45 damage takes the hero (bloodied value 15) to −14
    const r = party();
    hurt(r, 'hero', 45);
    assert.equal(r.at('hero').status.dying, true);
    assert.equal(r.at('hero').status.dead, false);
    // WHEN — one more point reaches −15
    assert.equal(ev(hurt(r, 'hero', 1), 'Died').reason, 'negativeBloodied');
    // … and a leader's surge heal with a temporary-hit-point rider reaches the body
    const surges = r.at('hero').surges;
    const res = r.tryDo({ type: 'ApplyEffect', actorId: 'host', sourceId: 'medic', targetId: 'hero', effect: { kind: 'heal', surge: true, dice: '1d6', tempHp: 5 } });
    // THEN — nothing: no surge, no roll, no hit points, no pool
    noEv(res.events, 'Healed');
    noEv(res.events, 'TempHpGranted');
    assert.equal(evs(res.events, 'RollMade').length, 0);
    const hero = r.at('hero');
    assert.deepEqual([hero.hp, hero.surges, hero.tempHp, hero.status.dead], [-15, surges, 0, true]);
  });

  it('stabilizing leaves the current hit point total where it is; the heal that follows counts from 0 and wakes the hero', () => {
    // RULE: the Heal skill's First Aid — "Stabilize the Dying … the character can stop making death saving throws
    // until he or she takes damage. The character's current hit point total doesn't change as a result of being
    // stabilized." Then RC p.231 (Dying ends when it regains hit points) and the 0-first rule of RC p.260.
    // GIVEN — the hero at −4; the medic's Heal check makes DC 15
    const r = party({}, { skills: { Heal: 11 } });
    hurt(r, 'hero', 35);
    r.d20(4);
    r.do({ type: 'FirstAid', actorId: 'medic', targetId: 'hero', mode: 'stabilize' });
    // THEN — still −4, stable, unconscious; no death save at the end of its turn
    assert.equal(r.at('hero').hp, -4);
    assert.equal(r.at('hero').status.stable, true);
    assert.equal(has(r.at('hero'), 'unconscious'), true);
    r.untilTurn('hero');
    noEv(r.endTurn(), 'DeathSave');
    // WHEN — 3 hit points of healing
    const events = lay(r, 'hero', { kind: 'heal', amount: 3 });
    // THEN — from 0, not from −4: at 3, awake, still prone
    assert.equal(ev(events, 'Healed').hpAfter, 3);
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(has(r.at('hero'), 'unconscious'), false);
    assert.equal(has(r.at('hero'), 'prone'), true);
  });

  it('a dying hero that "cannot regain hit points" stays dying when a heal reaches it', () => {
    // RULE: the Dying condition ends "when it regains hit points" — and this hero regains none. The surge the heal asks
    // for is still spent: ENGINE-SEMANTICS "Potions" — a blocked heal spends its surge as Second Wind does (see the
    // NOTED case on an unhurt target below: the engine has no "can" for "the target can spend a healing surge").
    // GIVEN — the hero at −4 under "cannot regain hit points"
    const r = party();
    hurt(r, 'hero', 35);
    lay(r, 'hero', { kind: 'condition', condition: 'noHealing', duration: 'encounter' }, 'ogre');
    // WHEN — a surge heal
    const events = lay(r, 'hero', { kind: 'heal', surge: true });
    // THEN — nothing came back and nothing ended
    assert.equal(ev(events, 'Healed').amount, 0);
    assert.equal(r.at('hero').hp, -4);
    assert.equal(r.at('hero').status.dying, true);
    assert.equal(has(r.at('hero'), 'unconscious'), true);
    assert.equal(r.at('hero').surges, 10, 'NOTED: the surge is spent for nothing');
  });

  it('healing ends the unconsciousness of dying, not an "unconscious (save ends)" a power laid — that one keeps its own save', () => {
    // RULE: RC p.231 — it is the DYING condition that "ends immediately on the creature when it regains hit points";
    // a separate effect ends by its own clock (RC p.227: a save ends it).
    // Was a todo (WRONG, wider): `wakeUp` (effects.ts) removed every `unconscious` instance, so a heal, a death save of
    // 20 or the host's SetHp also woke a hero from a monster's sleep or poison. Now only the dying's own instance
    // (`dyingUnconscious`: laid by `startDying`) ends; a rest ends the others with its other conditions (next case).
    // Left: a TIMED unconscious (no save) merges with the dying's permanent one under RC p.226's one-instance rule, so
    // it still ends with the heal — only a (save ends) one is tracked apart.
    // GIVEN — an ogre's poison put the hero to sleep (save ends), then 35 damage left it dying at −4
    const r = party();
    lay(r, 'hero', { kind: 'condition', condition: 'unconscious', duration: 'saveEnds' }, 'ogre');
    hurt(r, 'hero', 35);
    assert.equal(r.at('hero').status.dying, true);
    // WHEN — 10 hit points of healing
    lay(r, 'hero', { kind: 'heal', amount: 10 });
    // THEN — no longer dying, but still asleep: the poison's clock still holds it
    const hero = r.at('hero');
    assert.equal(hero.hp, 10);
    assert.equal(hero.status.dying, false);
    assert.deepEqual(hero.conditions.filter(c => c.kind === 'unconscious').map(c => c.duration.kind), ['saveEnds'], 'the sleep is still on it');
    // … until the save at the end of its own turn wakes it (and it rolls no death save: it is not dying)
    r.untilTurn('hero');
    r.d20(15);
    const end = r.endTurn();
    noEv(end, 'DeathSave');
    assert.equal(has(r.at('hero'), 'unconscious'), false);
  });

  it('a rest still ends that sleep: a short rest keeps only the dying\'s own unconsciousness, an extended rest wakes the hero outright', () => {
    // RULE: the rest ends the effects on a creature (ENGINE-SEMANTICS, rests); a hero still dying is treated as
    // stabilized by a short rest and woken by an extended one (gap-healing-rests.test.ts pins both without the sleep).
    // GIVEN — asleep (save ends) and dying at −4 when the fight ends
    const r = party();
    lay(r, 'hero', { kind: 'condition', condition: 'unconscious', duration: 'saveEnds' }, 'ogre');
    hurt(r, 'hero', 35);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'retreat' });
    // WHEN — a short rest
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN — the sleep is gone; the Dying condition and its own unconsciousness stay (stable, still at −4)
    const rested = r.at('hero');
    assert.deepEqual(rested.conditions.filter(c => c.kind === 'unconscious').map(c => c.sourceLabel), ['dying']);
    assert.deepEqual([rested.hp, rested.status.dying, rested.status.stable], [-4, true, true]);
    // WHEN — an extended rest
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN — up, at full, and not unconscious by anything
    const up = r.at('hero');
    assert.deepEqual([up.hp, up.status.dying, has(up, 'unconscious')], [31, false, false]);
  });
});

// ── healing surges ────────────────────────────────────────────────────────

describe('Healing surges (RC p.258; RC p.257: "Even if he or she is unconscious, the power uses a healing surge and restores hit points")', () => {
  it('a dying hero with no surge left gets nothing from a surge heal, and is woken by a heal that spends none', () => {
    // RULE: RC p.257 — a surge heal "uses a healing surge"; "Some healing powers restore hit points without requiring
    // your character to spend a healing surge." The glossary prints no exception for the dying (the RC's "Dying and
    // Death" has none either), so with no surge the surge heal restores nothing.
    // GIVEN — no surges, dying at −4
    const r = party({ surges: 0 });
    hurt(r, 'hero', 35);
    // WHEN — a Healing-Word-shaped heal: spend a surge, plus 1d6
    const refused = lay(r, 'hero', { kind: 'heal', surge: true, dice: '1d6' });
    // THEN — refused whole: no roll for a rider nobody pays for, still dying
    noEv(refused, 'Healed');
    assert.equal(evs(refused, 'RollMade').length, 0);
    assert.equal(r.at('hero').status.dying, true);
    // WHEN — a heal that spends no surge
    const woke = lay(r, 'hero', { kind: 'heal', amount: 5 });
    // THEN — from 0 to 5, awake
    assert.equal(ev(woke, 'Healed').hpAfter, 5);
    assert.equal(r.at('hero').status.dying, false);
  });

  it('NOTED — "can spend a healing surge" on an unhurt creature spends it anyway: the engine never declines for the target', () => {
    // RULE: Healing Word's "the target can spend a healing surge" is the target's option; an unhurt creature regains
    // nothing by spending. The engine's `heal` spends whenever `surge` is set — only the rest loop stops at maximum
    // (`spendRestSurges`, turns.ts). A single-target card is aimed by its user, but a multi-target one ("each ally
    // adjacent to your spirit companion can spend a healing surge") drains a surge from every unhurt ally in it.
    // GIVEN — the hero at full hit points
    const r = party();
    // WHEN — a surge heal reaches it
    const events = lay(r, 'hero', { kind: 'heal', surge: true, dice: '1d6' });
    // THEN — no hit points came back, and a surge left the sheet
    assert.equal(ev(events, 'Healed').amount, 0);
    assert.equal(r.at('hero').hp, 31);
    assert.equal(r.at('hero').surges, 10, 'NOTED: spent for nothing');
  });
});

// ── the death save's surge ────────────────────────────────────────────────

describe('Death saving throws (RC p.260: "20 or Higher: … being able to spend a healing surge … and then the healing surge restores hit points as normal")', () => {
  it('a 20 spends the surge the ordinary way: "whenever you spend a healing surge" features fire on it', () => {
    // RULE: the 20 is a healing-surge spend ("If the adventurer … now spends it"), and a spend "restores hit points as
    // normal" — so what keys on spending a surge keys on this one (ENGINE-SEMANTICS S8b: `spentHealingSurge` is fired
    // from `heal` for second wind, a healing power, a potion, a consumable).
    // Was a todo (WRONG, silent): `deathSave` (turns.ts) took the surge off the sheet and set the hit points by hand —
    // `heal` never ran, so `spentHealingSurge` triggers, the `spendsSurge` clock event and zone/aura `onSurge` all
    // missed it (pass69 GAP-2 closed the same hole for potions). The 20 now spends through `heal`.
    // GIVEN — a hero whose feature adds 5 hit points to every surge it spends, dying at −4
    const r = party({ triggers: [SURGE_FEATURE] });
    hurt(r, 'hero', 35);
    // WHEN — a 20 on its death save
    r.untilTurn('hero');
    r.d20(20);
    const events = r.endTurn();
    // THEN — the surge value from 0, and the feature's 5 on top
    assert.equal(ev(events, 'DeathSave').result, 'surge');
    assert.equal(r.at('hero').hp, 12, '7 from the surge + 5 from the feature');
    assert.equal(r.at('hero').surges, 10);
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(r.state.history.thisEncounter.surgesSpent, 1);
  });

  it('a 20 cannot bring back a hero that "cannot regain hit points": no hit points, and the surge stays on the sheet', () => {
    // RULE: "cannot regain hit points" denies healing from any source, and the 20 only lets the adventurer spend a
    // surge that "restores hit points as normal". NOTED-RULING: the engine does not spend it — a spend that restores
    // nothing is never in the adventurer's interest (the literal "is no longer dying … conscious" after a spend that
    // restored nothing is the other reading; the engine keeps the hero dying, as for any heal it cannot take).
    // Was a todo (WRONG, wider): the death save's surge ignored `noHealing` — the hero regained its surge value and
    // woke while "cannot regain hit points" held.
    // GIVEN — dying at −4 under "cannot regain hit points"
    const r = party();
    hurt(r, 'hero', 35);
    lay(r, 'hero', { kind: 'condition', condition: 'noHealing', duration: 'encounter' }, 'ogre');
    // WHEN — a 20 on its death save
    r.untilTurn('hero');
    r.d20(20);
    const events = r.endTurn();
    // THEN — no change
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
    noEv(events, 'Healed');
    const hero = r.at('hero');
    assert.deepEqual([hero.hp, hero.surges, hero.status.dying], [-4, 11, true]);
  });

  it('damage to a dying hero lowers its hit points and adds no failed death save', () => {
    // RULE: RC p.260 — "Any additional damage he or she takes continues to reduce that current hit point total until
    // the adventurer dies"; a strike comes only from a death save of 9 or lower (the automatic failure on damage is a
    // later edition's rule, not this one).
    // GIVEN — dying at −4 with one strike
    const r = party();
    hurt(r, 'hero', 35);
    r.untilTurn('hero');
    r.d20(5);
    r.endTurn();
    assert.equal(r.at('hero').status.deathFailures, 1);
    // WHEN — 3 more damage
    hurt(r, 'hero', 3);
    // THEN — lower, still one strike
    assert.equal(r.at('hero').hp, -7);
    assert.equal(r.at('hero').status.deathFailures, 1);
    assert.equal(r.at('hero').status.dying, true);
  });
});

// ── temporary hit points ──────────────────────────────────────────────────

describe('Temporary hit points (RC p.258)', () => {
  it('they sit on top of maximum hit points, healing never becomes them, and "cannot regain hit points" does not stop them', () => {
    // RULE: "Don't Count toward Maximum"; "Temporary hit points aren't healing … Keep track of them as a separate pool".
    // GIVEN — the hero at full hit points
    const r = party();
    // WHEN — 5 temporary hit points
    lay(r, 'hero', { kind: 'heal', tempHp: 5 });
    // THEN — 31 and 5, not capped at 31
    assert.deepEqual([r.at('hero').hp, r.at('hero').tempHp], [31, 5]);
    // WHEN — 10 hit points of healing at full
    lay(r, 'hero', { kind: 'heal', amount: 10 });
    // THEN — nothing spills into the pool
    assert.deepEqual([r.at('hero').hp, r.at('hero').tempHp], [31, 5]);
    // WHEN — denied healing, it gains 8 temporary hit points
    lay(r, 'hero', { kind: 'condition', condition: 'noHealing', duration: 'encounter' }, 'ogre');
    lay(r, 'hero', { kind: 'heal', tempHp: 8 });
    // THEN — the higher pool, denial or not
    assert.equal(r.at('hero').tempHp, 8);
  });

  it('resistance comes off the damage before the temporary pool does', () => {
    // RULE: "Lose Temporary Hit Points First: When a creature takes damage, first subtract its temporary hit points
    // from the damage" — the damage the creature takes, which is what is left after its resistance (RC p.224).
    // GIVEN — resist 5 fire and 3 temporary hit points
    const r = party({ resist: [{ type: 'fire', value: 5 }] });
    lay(r, 'hero', { kind: 'heal', tempHp: 3 });
    // WHEN — 10 fire damage
    const events = hurt(r, 'hero', 10, ['fire']);
    // THEN — 5 resisted, 3 off the pool, 2 off the hit points
    const applied = ev(events, 'DamageApplied');
    assert.deepEqual([applied.intake.resisted, applied.intake.tempAbsorbed, applied.amount], [5, 3, 2]);
    assert.deepEqual([r.at('hero').hp, r.at('hero').tempHp], [29, 0]);
  });
});

// ── regeneration ──────────────────────────────────────────────────────────

describe('Regeneration (RC p.260: "If a creature has regeneration and at least 1 hit point, it regains … at the start of its turn")', () => {
  /** A regenerating troll (regeneration 10) on fire (ongoing 5), at `hp`. */
  function burningTroll(hp: number): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: at(2, 2), initiativeBonus: 10 }),
      monster('troll', { pos: at(6, 2), initiativeBonus: 5, maxHp: 100, hp, passives: { regeneration: { amount: 10 } } }),
      monster('ogre', { pos: at(9, 9), initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    lay(r, 'troll', { kind: 'ongoing', amount: 5, type: 'fire' }, 'hero');
    return r;
  }

  it('NOTED-RULING — the ongoing damage lands before the regeneration: a troll the fire takes to 0 does not regenerate', () => {
    // RULE: the start-of-turn order is ENGINE-SEMANTICS' pipeline (2. ongoing damage, 3. regeneration if hp > 0).
    // The printed start of a turn lists ongoing damage, then regeneration, and (wording from memory) lets the
    // creature order its start-of-turn effects — the fixed order is the engine's ruling, the less generous one.
    // GIVEN — the troll at 3
    const r = burningTroll(3);
    // WHEN — its turn starts
    const events = r.untilTurn('troll');
    // THEN — the 5 fire drops it, and a monster at 0 dies before regeneration could apply
    assert.equal(ev(events, 'Died').combatantId, 'troll');
    noEv(events, 'Regenerated');
  });

  it('a troll the fire leaves at 1 hit point still regenerates', () => {
    // RULE: "at least 1 hit point".
    // GIVEN — the troll at 6
    const r = burningTroll(6);
    // WHEN — its turn starts
    const events = r.untilTurn('troll');
    // THEN — 6 − 5 = 1, then 10 back
    assert.equal(ev(events, 'Regenerated').amount, 10);
    assert.equal(r.at('troll').hp, 11);
  });
});

// ── monsters at 0 ─────────────────────────────────────────────────────────

describe('Monsters at 0 hit points (RC p.231: "Monsters normally die when they drop to 0 hit points")', () => {
  it('under the ask knock-out policy a RANGED drop still kills: the knock-out choice is a melee attacker\'s', () => {
    // RULE: PHB p.295 "Knocking Creatures Unconscious" (wording from memory: the choice to knock a creature out rather
    // than kill it comes with a melee attack); ENGINE-SEMANTICS: "unless dropped by a melee attack and knockOutPolicy
    // 'ask'". The melee half is pinned in death-dying.test.ts.
    // GIVEN — a bolt that deals 10, an orc on 1 hit point four squares off
    const bolt = power({
      id: 'pw-bolt', name: 'Bolt', keywords: ['arcane', 'implement'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }],
    });
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: at(2, 2), initiativeBonus: 10, powers: [bolt] }),
        monster('orc', { pos: at(6, 2), initiativeBonus: 5, hp: 1 }),
        monster('ogre', { pos: at(9, 9), initiativeBonus: 0, maxHp: 200 }),
      ],
      options: { knockOutPolicy: 'ask' },
    }));
    r.start();
    // WHEN — the bolt hits
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] });
    // THEN — dead, and nobody is asked
    noEv(events, 'DecisionOpened');
    assert.equal(ev(events, 'Died').combatantId, 'orc');
    assert.equal(r.at('orc').status.dead, true);
  });
});
