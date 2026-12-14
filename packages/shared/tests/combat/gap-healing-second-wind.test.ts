/**
 * GAP HUNT (pass69) — probe group 3: second wind.
 *
 * Printed rule, quoted from the retained compendium entry "Second wind"
 * (sheepy_glossary_glossary334, PHB p.291 / RC p.248), fetched 2026-09-11:
 *
 *   "Use Second Wind
 *    - Action: Standard action. A character can take this action only once per
 *      encounter, so he or she can take it again after a short or an extended
 *      rest. A character can use his or her second wind without taking an
 *      action if another character administers first aid to him or her using
 *      the Heal skill.
 *    - Spend a Healing Surge: The character spends a healing surge to regain
 *      hit points.
 *    - +2 Bonus to All Defenses: The character gains a +2 bonus to all defenses
 *      until the start of his or her next turn. However, the character does not
 *      gain this bonus if he or she uses second wind as a result of someone
 *      administering first aid."
 *   "Unless otherwise noted in the stat block of a monster or DM-controlled
 *    character, this action is available only to adventurers."
 *
 * And the Heal skill's First Aid usage (ID_FMP_SKILL_USAGE_63):
 *   "Use Second Wind: Make a DC 10 Heal check to allow an adjacent character to
 *    use his or her second wind without the character having to take an action
 *    to do so. The character doesn't gain the defense bonuses normally granted
 *    by second wind."
 *
 * The dwarf's minor-action second wind already has an accepted source-backed
 * receipt (rules-compiler/pass60-dwarven-second-wind.md); it is cited, and only
 * the cost plumbing is guarded here.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-second-wind.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, ev, evs, has, monster, pc, power, rect, runner, type Modifier, type PowerDef, type Runner } from './harness.js';

/** The canonical Healer's Lore modifier the cleric override builds
 *  (featureOverrides.ts, id "cf:Healer's Lore:healing"), Wisdom 18 -> +4. */
const HEALERS_LORE: Modifier = {
  id: "cf:Healer's Lore:healing",
  source: "Healer's Lore",
  applies: 'healing',
  type: 'untyped',
  value: 4,
  predicate: { kind: 'and', all: [
    { kind: 'keyword', any: ['healing'] },
    { kind: 'power.class', any: ['cleric'] },
  ] },
};

function arena1(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, ...heroOver }),
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  return r;
}

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

/** An ordinary encounter attack power, so a probe can watch Second Wind and an
 *  encounter power come back on the same clock (pass69, rules fidelity). */
function encounterPower(): PowerDef {
  return power({
    id: 'pw-enc', name: 'Encounter Swing', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    usage: { kind: 'encounter' },
    hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }],
  });
}

describe('pass69 probe 3 — second wind (PHB p.291 / RC p.248)', () => {
  it('second wind is a standard action that spends a surge and restores the surge value', () => {
    // DIRECT SETUP.
    const r = arena1();
    hurt(r, 'hero', 20); // 31 -> 11, surge value 7
    const surgesBefore = r.at('hero').surges;
    const legality = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(legality.legal, true);
    assert.equal(legality.cost.action, 'standard');
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(ev(events, 'Healed').amount, 7);
    assert.equal(ev(events, 'Healed').surgeSpent, true);
    assert.equal(ev(events, 'SecondWind').hpAfter, 18);
    assert.equal(r.at('hero').surges, surgesBefore - 1);
    assert.equal(r.at('hero').actions.standard, 0);
  });

  it('second wind grants +2 to all defenses until the start of the user’s next turn', () => {
    // DIRECT SETUP.
    const r = arena1();
    hurt(r, 'hero', 20);
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(has(r.at('hero'), 'secondWindDefense'), true);
    r.endTurn();                 // orc's turn
    assert.equal(has(r.at('hero'), 'secondWindDefense'), true, 'still up on the enemy turn');
    r.endTurn();                 // back to the hero: start of its next turn
    assert.equal(has(r.at('hero'), 'secondWindDefense'), false);
  });

  it('second wind is once per encounter, and the refusal says so', () => {
    // DIRECT SETUP.
    const r = arena1();
    hurt(r, 'hero', 25);
    r.do({ type: 'SecondWind', actorId: 'hero' });
    r.endTurn(); r.endTurn();    // a fresh turn, a fresh standard action
    const legality = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /already used this encounter/i.test(x)), legality.reasons.join('; '));
  });

  it('second wind is refused at zero surges, with an honest reason', () => {
    // DIRECT SETUP. RC: second wind IS the surge spend; with no surge there is
    // nothing to spend, so the whole action is off the table.
    const r = arena1({ surges: 0 });
    hurt(r, 'hero', 20);
    const legality = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /no healing surges left/i.test(x)), legality.reasons.join('; '));
    assert.equal(r.at('hero').actions.standard, 1, 'a refused command spends nothing');
    assert.equal(r.at('hero').history.secondWindUsed, false, 'and burns no use');
  });

  it('a dying hero cannot use its own second wind, and the refusal names the reason', () => {
    // DIRECT SETUP. The dying creature is unconscious and takes no actions
    // (glossary "Dying"); the printed way out is someone else's Heal check.
    const r = arena1();
    hurt(r, 'hero', 41); // -> -10, dying
    const legality = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /dying|cannot act|unconscious/i.test(x)), legality.reasons.join('; '));
  });

  it('a short rest gives second wind back (RC: "he or she can take it again after a short or an extended rest")', () => {
    // DIRECT SETUP.
    const r = arena1();
    hurt(r, 'hero', 25);
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.at('hero').history.secondWindUsed, true);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').history.secondWindUsed, false);
  });

  it('clearing a delve room does NOT give second wind back: it waits for the rest, exactly as encounter powers do', () => {
    // CORRECTED (pass69, rules fidelity). This probe recorded the engine's old
    // ADJUDICATION — a room clear handed Second Wind back free. RC p.248 prints
    // both halves of the rule, "only once per encounter, so he or she can take
    // it again after a short or an extended rest", and PHB p.54 puts encounter
    // POWERS on the rest ("You regain the use of an encounter power after a
    // short rest"). The delve is ONE EncounterState with rooms, and the engine's
    // own doctrine is that encounter powers come back with the rest the delve
    // rations, never at a room boundary. Second Wind was the only per-encounter
    // resource coming back free at every room clear; it is on the same clock as
    // the encounter powers now, which is the clock the printed rule shares with
    // them at a table.
    const board = arena(12, 12, { rooms: [{ id: 'r1', cells: rect(1, 1, 10, 5), status: 'held', members: ['orc'] }] });
    const r = runner(encounter({ battlefield: board, combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [encounterPower()] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 10, roomId: 'r1' }),
    ] }));
    r.start();
    hurt(r, 'hero', 20);
    r.do({ type: 'SecondWind', actorId: 'hero' });
    // Both are standard actions, so the encounter power is spent next turn.
    r.endTurn(); r.untilTurn('hero');
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc', targetIds: ['orc'] });
    assert.equal(r.at('hero').history.secondWindUsed, true);
    assert.equal(r.at('hero').powers.find(x => x.def.id === 'pw-enc')!.expended, true);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 20, type: [] } } });
    assert.equal(evs(events, 'RoomCleared').length, 1);
    // THEN both per-encounter resources are still spent — one clock, not two
    assert.equal(r.at('hero').history.secondWindUsed, true, 'second wind waits for the rest');
    assert.equal(r.at('hero').powers.find(x => x.def.id === 'pw-enc')!.expended, true, 'and so does the encounter power');
    // AND the action point IS per-encounter, which is a different rule and unchanged
    assert.equal(r.at('hero').actions.apUsedThisEncounter, false);
    // AND the rest brings both back together
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').history.secondWindUsed, false);
    assert.equal(r.at('hero').powers.find(x => x.def.id === 'pw-enc')!.expended, false);
  });

  it('a feature that lowers the cost is honoured (dwarven resilience: a minor action)', () => {
    // DIRECT SETUP for the plumbing only; the source-backed receipt for the
    // dwarf is rules-compiler/pass60-dwarven-second-wind.md.
    const r = arena1({ secondWindAction: 'minor' });
    hurt(r, 'hero', 20);
    const legality = r.check({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(legality.cost.action, 'minor');
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.at('hero').actions.standard, 1, 'the standard action is still in hand');
    assert.equal(r.at('hero').actions.minor, 0);
  });

  it("Healer's Lore does not add Wisdom to the cleric's own second wind", () => {
    // DIRECT SETUP carrying the canonical override modifier. Printed trigger:
    // "when you let a creature spend a healing surge to regain hit points with
    // one of your cleric powers that has the healing keyword" — second wind is
    // neither a cleric power nor a healing-keyword power.
    const r = arena1({ className: 'cleric', modifiers: [HEALERS_LORE] });
    hurt(r, 'hero', 20);
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(ev(events, 'Healed').amount, 7, 'the surge value alone, no +4');
  });

  it("the Heal skill's three first-aid uses are all commands now", () => {
    // CORRECTED (pass69, rules fidelity). This probe recorded a NOTED-HONESTLY
    // gap: the printed Heal skill (ID_FMP_SKILL_USAGE_63) has three first-aid
    // usages — use second wind (DC 10), stabilize the dying (DC 15), grant a
    // saving throw (DC 15) — and the engine implemented only the middle one, as
    // `Stabilize`. All three are the `FirstAid` command now (RC p.145); its own
    // probes are in first-aid.test.ts. `Stabilize` is kept as the older,
    // narrower verb for the same DC 15 use, which is what the hero bot and the
    // client's action bar still reach for.
    const r = arena1();
    hurt(r, 'hero', 41);
    assert.equal(typeof r.check({ type: 'Stabilize', actorId: 'orc', targetId: 'hero' }).legal, 'boolean', 'Stabilize is still a real command');
    // The orc is not the hero's ally, so first aid from IT is refused for that
    // reason — which proves the command exists and reads the ally rule.
    const fromEnemy = r.check({ type: 'FirstAid', actorId: 'orc', targetId: 'hero', mode: 'secondWind' });
    assert.equal(fromEnemy.legal, false);
    assert.ok(fromEnemy.reasons.some(x => /not an ally/.test(x)), fromEnemy.reasons.join('; '));
  });

  it('second wind is an adventurer action: a monster carrying surges is still refused (RC p.248)', () => {
    // DIRECT SETUP. RC: "Unless otherwise noted in the stat block of a monster
    // or DM-controlled character, this action is available only to adventurers."
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, surges: 2, surgeValue: 7 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 10, type: [] } } });
    r.endTurn(); // the orc's turn
    assert.equal(r.turn(), 'orc');
    assert.equal(r.at('orc').surges, 2);
    const legality = r.check({ type: 'SecondWind', actorId: 'orc' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /monsters have no Second Wind/i.test(x)), legality.reasons.join('; '));
  });
});
