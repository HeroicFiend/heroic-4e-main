/**
 * 0.8.318 (round 4) — the attack events say what power made them.
 *
 * The hit, crit and miss payloads carried the triggering power's id and little else, so every PC rider gated on the
 * power's KEYWORDS ("whenever you hit with a fire power" — 107 riders) or its NAME ("when you hit an enemy with your
 * eldritch blast" — 28) could never answer: its filter read a field the event did not have. Every event of a swing now
 * carries the power's name, keywords, class, usage, weapon and basic (`powerFacts` in engine/attack.ts).
 *
 * Firing them meant reading them right first — each of the 135 was read against its card:
 *  - keywords side by side are ONE power carrying them all ("an arcane fire power" → `keywordAll`), "or" is either;
 *  - the creature the hit lands on is read ("an adjacent enemy", "an enemy marked by you", "an enemy adjacent to your
 *    spirit companion", "an enemy granting combat advantage to you") or the head is not automated ("an undead
 *    creature", "a creature of the elemental origin", "a target that has fire resistance");
 *  - a name that is no power is not one: an item's own weapon ("with the Axe") is its weapon attack, "the chosen
 *    power" / "your dilettante power" / "the immortal origin" are not automated, a book reference or "attack power"
 *    is not part of the name.
 *
 * Card text: prod (https://heroic4e.com/api/entries/<id>), 2026-09-24.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.318-power-facts.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner, type PowerDef, type TriggerDef } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { EncounterEvent } from '../../src/combat/types.js';

const AB = { str: 18, con: 14, dex: 16, int: 16, wis: 14, cha: 12 };
/** A feat's triggers as the delve compiles them. */
const featTriggers = (name: string, text: string, level = 5): TriggerDef[] =>
  compileFeature({ id: `feat-${name}`, name, kind: 'feat', text }, { level, abilities: AB, className: null }).triggers;
const head = (text: string) => parseTriggerText(text, 'you');

/** An attack card with the named keywords (the swing the rider must — or must not — answer). */
const card = (name: string, keywords: string[], extra: Partial<PowerDef> = {}): PowerDef => power({
  id: `pw-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name, keywords, area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 40, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d4', type: [] } }], ...extra,
});
/** One swing by a hero carrying the rider(s); how often each label answered it. */
function swing(triggers: TriggerDef[], attack: PowerDef, d20 = 15, monsterAt = { x: 3, y: 2 }): { fired: (label: string) => number; events: EncounterEvent[] } {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [attack], triggers }),
    monster('m', { pos: { ...monsterAt, elev: 0 }, maxHp: 900, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start();
  r.d20(d20);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: attack.id, targetIds: ['m'] });
  return { events, fired: (label: string) => evs(events, 'TriggerFired').filter(e => e.label === label).length };
}

describe('0.8.318 (round 4) — a rider gated on the power\'s keyword or name answers its hit, once', () => {
  it('Echoes of Thunder: a thunder attack power\'s hit, and not another power\'s', () => {
    const t = featTriggers('Echoes of Thunder', 'When you hit with any thunder attack power, you gain a +1 bonus to damage rolls until the end of your next turn. The bonus increases to +2 at 11th level and +3 at 21st level.');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].filter, { keyword: ['thunder'] });
    assert.equal(swing(t, card('Thunderwave', ['Arcane', 'Implement', 'Thunder'])).fired(t[0].label!), 1, 'one thunder hit, one answer');
    assert.equal(swing(t, card('Magic Missile', ['Arcane', 'Force', 'Implement'])).fired(t[0].label!), 0);
  });

  it('Gifted Death Dealer: the eldritch blast\'s hit, and not magic missile\'s', () => {
    const t = featTriggers('Gifted Death Dealer', 'When you hit a creature with your eldritch blast, you deal extra damage equal to your Intelligence modifier.');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].filter, { powerName: ['eldritch blast'] });
    assert.equal(swing(t, card('Eldritch Blast', ['Arcane', 'Implement'])).fired(t[0].label!), 1);
    assert.equal(swing(t, card('Magic Missile', ['Arcane', 'Force', 'Implement'])).fired(t[0].label!), 0);
  });

  it('Arcane Fire: an arcane FIRE power (both keywords), not every arcane power', () => {
    const t = featTriggers('Arcane Fire', 'When you hit a target with an arcane fire power, that target gains vulnerable 5 cold against the first arcane attack power you use against it before the end of your next turn.');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].filter, { keywordAll: ['arcane', 'fire'] });
    assert.equal(swing(t, card('Burning Hands', ['Arcane', 'Fire', 'Implement'])).fired(t[0].label!), 1);
    assert.equal(swing(t, card('Magic Missile', ['Arcane', 'Force', 'Implement'])).fired(t[0].label!), 0, 'arcane alone');
    assert.equal(swing(t, card('Fire Seeds', ['Divine', 'Fire', 'Implement'])).fired(t[0].label!), 0, 'fire alone');
  });

  it('the crit and the miss carry the power too (a crit rider gated on a keyword, a miss rider on a name)', () => {
    const critT: TriggerDef = { when: 'crit', who: 'self', filter: { keyword: ['fire'] }, then: { effects: [{ kind: 'heal', amount: { flat: 1 } } as never] }, actionCost: 'free', label: 'probe crit' } as TriggerDef;
    assert.equal(swing([critT], card('Burning Hands', ['Arcane', 'Fire', 'Implement']), 20).fired('probe crit'), 1);
    assert.equal(swing([critT], card('Magic Missile', ['Arcane', 'Force', 'Implement']), 20).fired('probe crit'), 0);
    const missT: TriggerDef = { when: 'missed', who: 'self', filter: { powerName: ['eldritch blast'] }, then: { effects: [{ kind: 'heal', amount: { flat: 1 } } as never] }, actionCost: 'free', label: 'probe miss' } as TriggerDef;
    assert.equal(swing([missT], card('Eldritch Blast', ['Arcane', 'Implement'], { attack: { vs: 'ac', bonus: -40, kind: 'melee' } }), 2).fired('probe miss'), 1);
    assert.equal(swing([missT], card('Magic Missile', ['Arcane', 'Implement'], { attack: { vs: 'ac', bonus: -40, kind: 'melee' } }), 2).fired('probe miss'), 0);
  });
});

describe('0.8.318 (round 4) — read before they fire: the creature hit, the keywords\' join, the name', () => {
  it('"an adjacent enemy" (Tidal Rage) holds at the table: an adjacent hit answers, a hit two squares off does not', () => {
    const t = head('when you hit an adjacent enemy with a primal power');
    assert.deepEqual(t, { when: 'hit', who: 'self', filter: { keyword: ['primal'], adjacent: true } });
    const trig = { ...t!, then: { effects: [{ kind: 'heal', amount: { flat: 1 } } as never] }, actionCost: 'none', label: 'Tidal Rage (probe)' } as TriggerDef;
    const reach2 = (name: string) => card(name, ['Primal', 'Weapon'], { area: { kind: 'melee', reach: 2 } });
    assert.equal(swing([trig], reach2('Primal Swing')).fired('Tidal Rage (probe)'), 1);
    assert.equal(swing([trig], reach2('Primal Swing'), 15, { x: 4, y: 2 }).fired('Tidal Rage (probe)'), 0);
  });

  it('the creature hit: marked by you, beside your spirit companion, granting you combat advantage — or not automated', () => {
    assert.deepEqual(head('When you hit an enemy marked by you with an arcane attack power')?.filter, { keyword: ['arcane'], onlyIfMarkedByMe: true });
    // 0.8.331 (lane items-owed-1003): "using this totem" is the item's own implement — the marker its compiler binds.
    assert.deepEqual(head('You hit an enemy adjacent to your spirit companion with a primal attack power using this totem')?.filter, { keyword: ['primal'], adjacentToCompanion: true, weaponName: ['$this'] });
    assert.deepEqual(head('when you hit an enemy that is granting combat advantage to you with an arcane attack power')?.filter, { keyword: ['arcane'], requiresCA: true });
    assert.deepEqual(head('When you have combat advantage against your oath of enmity target and hit it with an avenger power')?.filter, { powerClass: ['avenger'], designated: 'oath', requiresCA: true });
    // Prod: Raven Queen's Outrage, Demonbane Malediction, Surging Flame, Weighty Soul.
    assert.equal(head('Whenever you hit an undead creature with an encounter or daily power with the radiant keyword, you can also slide that creature 1 square'), null);
    assert.equal(head('If you hit a creature of the elemental origin with your maledictor\'s doom power'), null);
    assert.equal(head('When you hit a target that has fire resistance with a fire power'), null);
    assert.equal(head('When you hit an insubstantial creature with a power that has the radiant keyword'), null);
  });

  it('"or" is either keyword; side by side is both (a primal implement power)', () => {
    assert.deepEqual(head('Whenever you hit an enemy with a thunder or lightning power')?.filter, { keyword: ['thunder', 'lightning'] });
    assert.deepEqual(head('You hit an enemy with a primal implement power using this totem')?.filter, { keywordAll: ['primal', 'implement'], weaponName: ['$this'] });
    assert.deepEqual(head('When you hit a creature with a cold wizard power')?.filter, { keyword: ['cold'], powerClass: ['wizard'] });
  });

  it('a name that is no power: the item\'s own weapon, a chosen power, a creature\'s origin; a book reference and "attack power" dropped', () => {
    // Prod: Spear of Urrok the Brave ("Use this power when you hit an enemy with the Spear." — the item compiler hands
    // the head from "when" on), Axe of the Dwarvish Lords, Gauntlets of the Blood War.
    // 0.8.330 (lane pn-wrong-auto-3): the item's own weapon (`weaponName` '$this', bound to the item by its compiler).
    assert.deepEqual(head('when you hit an enemy with the Spear.'), { when: 'hit', who: 'self', filter: { weaponOnly: true, weaponName: ['$this'] } });
    assert.deepEqual(head('when you hit an enemy with the Axe'), { when: 'hit', who: 'self', filter: { weaponOnly: true, weaponName: ['$this'] } });
    assert.equal(head('When you hit a creature with the chosen power'), null);
    assert.equal(head('When you hit an enemy with your dilettante power'), null);
    assert.equal(head('when you hit a creature with the immortal origin.'), null);
    assert.deepEqual(head('When you hit a target with your disrupting advance')?.filter, { powerName: ['disrupting advance'] });
    assert.deepEqual(head('You hit an enemy with your spirit\'s shield power (Player\'s Handbook 2, page 121).')?.filter, { powerName: ['spirit\'s shield'] });
    assert.deepEqual(head('When you hit an enemy with your firepulse attack power')?.filter, { powerName: ['firepulse'] });
    assert.deepEqual(head('After you hit an enemy with the illusory ambush power using this wand')?.filter, { powerName: ['illusory ambush'], weaponName: ['$this'] });
  });

  it('a power use named by a purpose the event cannot see is not automated (Dire Totem, Taunting Visage)', () => {
    assert.equal(head('When you use your wild shape power (Player\'s Handbook 2, page 84) to assume your beast form'), null);
  });

  it('"you DAMAGE a target with your mind spike" is not a hit (mind spike and flurry of blows roll no attack): not automated', () => {
    // Prod: Punishing Spike; Mind Spike's Effect — "The target takes force and psychic damage equal to the damage that
    // its attack dealt to your ally" (no attack roll).
    assert.equal(head('When you damage a target with your mind spike'), null);
    assert.equal(head('You damage an enemy with your Flurry of Blows power.'), null);
  });
});

// Keep the harness import honest for the helpers above.
export const _mba = mba;
