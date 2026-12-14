/**
 * Opportunity attacks need eyes, and Staff Expertise's second sentence.
 *
 * (tracker WllWOhELRMlguqjGtKps, a level-7 drow druid with Cloud of
 * Darkness, Magic Stones, a quarterstaff and Staff Expertise):
 *   A. "Cloud of Darkness asks me to pick targets" — the card prints no Target line.
 *   B. "I still provoked opportunity attacks when moving away from an enemy standing in the cloud."
 *   C. "Magic Stones still provoked with a staff in hand and Staff Expertise taken."
 *
 * RULES
 *   RC p.246, Opportunity Attacks, "Able to See Enemy": "You must be able to see the enemy." A blinded
 *     creature sees nothing (RC p.231, Blinded); a creature whose line of sight to the provoker is blocked
 *     sees nothing of it either.
 *   RC p.246, Opportunity Attacks: using a ranged or an area power while an enemy is adjacent provokes.
 *   Staff Expertise (Player Essentials: Heroes of the Fallen Lands): "In addition, when you make a ranged or
 *     an area attack with a staff as an implement, you don't provoke opportunity attacks for doing so."
 *   Cloud of Darkness (Forgotten Realms Player's Guide, drow racial utility), Effect only, no Target line:
 *     "The burst creates a cloud of darkness that remains in place until the end of your next turn. The cloud
 *     blocks line of sight, squares within it are totally obscured, and creatures entirely within it are
 *     blinded until they exit. You are immune to these effects."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/oa-sight-and-staff.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, evs, mba, monster, pc, power, runner, type PowerDef, type Runner } from './harness.js';
import { has } from '../../src/combat/conditions.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { buildTerrain, combatantsSee } from '../../src/combat/geometry.js';
import type { AbilityKey, NoProvokeAttack, WeaponInfo } from '../../src/combat/types.js';

const DRUID: Record<AbilityKey, number> = { str: 10, con: 14, dex: 14, int: 10, wis: 20, cha: 8 };
const QUARTERSTAFF: WeaponInfo = { name: 'Quarterstaff', dieExpr: '1d8', groups: ['staff'], properties: [], reach: 1, ranged: null, enhancement: 0 };
const WAND: WeaponInfo = { name: 'Wand', dieExpr: '', groups: ['wand'], properties: [], reach: 1, ranged: null, enhancement: 0 };
const SLING: WeaponInfo = { name: 'Sling', dieExpr: '1d6', groups: ['sling'], properties: ['load free'], reach: 1, ranged: { normal: 10, long: 20 }, enhancement: 0 };

const CLOUD_TEXT = 'The burst creates a cloud of darkness that remains in place until the end of your next turn. '
  + 'The cloud blocks line of sight, squares within it are totally obscured, and creatures entirely within it are '
  + 'blinded until they exit. You are immune to these effects.';

const STAFF_EXPERTISE_TEXT = 'You gain a +1 feat bonus to the attack rolls of implement powers and weapon powers that '
  + 'you use with a staff. This bonus increases to +2 at 11th level and +3 at 21st level. '
  + 'In addition, when you make a ranged or an area attack with a staff as an implement, you don\'t provoke opportunity '
  + 'attacks for doing so. '
  + 'When you make a melee weapon attack with a staff, the weapon\'s reach for that attack increases by 1.';

function cloudOfDarkness(): ReturnType<typeof compilePcPower> {
  return compilePcPower({
    id: 'ID_FMP_POWER_2473', name: 'Cloud of Darkness', usage: 'Encounter', actionType: 'Minor Action',
    attackType: 'Close', rangeLine: 'Close burst 1', keywords: [], className: 'Drow Racial', level: null,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: CLOUD_TEXT,
    triggerLine: null, specialLine: null, computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: 'Utility',
  } as unknown as Parameters<typeof compilePcPower>[0], { level: 7, abilities: DRUID });
}

function staffExpertise(): NoProvokeAttack[] {
  const c = compileFeature(
    { id: 'ID_FMP_FEAT_3151', name: 'Staff Expertise', kind: 'feat', text: STAFF_EXPERTISE_TEXT, hasBuilderRules: false, level: 7, owner: null } as unknown as Parameters<typeof compileFeature>[0],
    { level: 7, abilities: DRUID } as unknown as Parameters<typeof compileFeature>[1],
  );
  return c.noProvokeAttacks ?? [];
}

/** Magic Stones: an at-will ranged implement attack (the card the reporter shot with). */
function magicStones(): PowerDef {
  return power({
    name: 'Magic Stones', keywords: ['implement', 'primal'], kind: 'attack',
    area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 12, kind: 'ranged', implement: true },
    hit: [{ kind: 'damage', damage: { dice: '1d4+5', type: [] } }],
  });
}

/** A ranged WEAPON attack — the feat says nothing about it. */
function slingShot(): PowerDef {
  return power({
    name: 'Sling Shot', keywords: ['weapon'], kind: 'attack',
    area: { kind: 'ranged', range: 10, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 12, kind: 'ranged', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d6+5', type: [] } }],
  });
}

// ── A. The card that targets nobody ──────────────────────────────────────

describe('Cloud of Darkness — a card with no Target line targets nobody', () => {
  it('compiles with no targets to pick (the Targets panel never opens)', () => {
    // RULE: the compendium row prints an Effect and no Target; a burst that creates a cloud affects squares,
    // not chosen creatures. The old default ("each enemy" for a close card with no Target line) asked the
    // seat to choose before a power that chooses nothing.
    const { def } = cloudOfDarkness();
    assert.equal(def.kind, 'utility');
    assert.deepEqual(def.area, { kind: 'closeBurst', size: 1 });
    assert.equal(def.targets.count, 0, 'no targets to pick');
  });

  it('an attack card with no Target line still gathers the burst (the default is untouched)', () => {
    // The `count: 0` reading applies only to a card with no attack: an attack whose Target line the row
    // dropped keeps the "each enemy in the burst" default it always had.
    const { def } = compilePcPower({
      id: 'burst', name: 'Test Burst', usage: 'Encounter', actionType: 'Standard Action', attackType: 'Close',
      rangeLine: 'Close burst 2', keywords: ['Implement'], className: 'Druid', level: 3, target: null,
      attackLine: 'Wisdom vs. Reflex', hitLine: '2d6 + Wisdom modifier damage.', missLine: null,
      effectLine: null, triggerLine: null, specialLine: null, computedAttackBonus: 12,
      computedDamageExpression: null, targetDefense: 'Reflex', type: 'Attack',
    } as unknown as Parameters<typeof compilePcPower>[0], { level: 7, abilities: DRUID });
    assert.equal(def.targets.count, 'each');
    assert.equal(def.targets.filter, 'enemy');
  });

  it('the cloud itself compiles: a zone that blocks sight, totally obscures and blinds — and exempts its maker', () => {
    // RULE (FRPG): the burst creates a lasting cloud. It was landing whole in `notAutomated` — the card said
    // the words "cloud", not "zone", so nothing was ever placed.
    const { def, notAutomated } = cloudOfDarkness();
    const zone = def.effect.find((e): e is Extract<typeof e, { kind: 'zone' }> => e.kind === 'zone');
    assert.ok(zone, 'the Effect line makes a zone');
    assert.equal(zone.duration, 'eont', 'until the end of your next turn');
    assert.equal(zone.effects.blocksSight, true);
    assert.equal(zone.effects.totalConcealment, true, 'RC p.220: totally obscured squares');
    assert.equal(zone.effects.exceptOwner, true, '"You are immune to these effects"');
    assert.ok(zone.effects.whileInside?.some(e => e.kind === 'condition' && e.condition === 'blinded'),
      'creatures inside are blinded while they are inside');
    assert.deepEqual(notAutomated, [], 'nothing of the card is left unread');
  });
});

// -- B. An opportunity attack needs eyes -----------------------------------

/** The drow at (4,4), one enemy adjacent at (5,4), the drow acting first and holding the racial. */
function field(extra: Parameters<typeof monster>[1] = {}, heroPowers?: PowerDef[]): Runner {
  const r = runner(encounter({
    combatants: [
      pc('drow', {
        pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, speed: 6, level: 7, className: 'druid',
        ...(heroPowers ? { powers: heroPowers } : {}),
      }),
      monster('guard', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, ...extra }),
    ],
  }));
  r.start();
  return r;
}

describe('RC p.246 "Able to See Enemy" -- an opportunity attack needs line of sight', () => {
  it('a sighted adjacent enemy still gets its opportunity attack (the control)', () => {
    const r = field();
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'drow', path: [cell(3, 4), cell(2, 4)], mode: 'walk' });
    assert.equal(evs(events, 'OAProvoked').length, 1, 'nothing here is blind: the guard swings');
  });

  it('the drow drops her cloud and walks away: the enemy inside it is blinded and takes no opportunity attack', () => {
    // RULE (RC p.246): "You must be able to see the enemy"; RC p.231, Blinded: the creature cannot see.
    // The card (FRPG) blinds every creature entirely within the cloud -- and exempts its maker.
    const cloud = cloudOfDarkness().def;
    const r = field({}, [cloud, mba(11, '1d8+4')]);
    r.do({ type: 'UsePower', actorId: 'drow', powerId: cloud.id });
    assert.equal(has(r.at('guard'), 'blinded'), true, 'the guard stands in the darkness');
    assert.equal(has(r.at('drow'), 'blinded'), false, '"You are immune to these effects"');
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'drow', path: [cell(3, 4), cell(2, 4)], mode: 'walk' });
    assert.equal(evs(events, 'OAProvoked').length, 0, 'a blinded guard sees nothing to swing at');
  });

  it('a reach-2 enemy OUTSIDE the cloud, looking through it, takes none', () => {
    // The cloud sits between them: the enemy is neither blinded nor adjacent, but its line of sight is cut.
    const r = field({ pos: { x: 6, y: 4, elev: 0 }, reach: 2, traits: ['threateningReach'] } as never);
    r.state = {
      ...r.state,
      zones: [...r.state.zones, {
        id: 'zn-cloud', ownerId: 'drow', label: 'Cloud of Darkness',
        cells: ['5,3', '5,4', '5,5'],
        effects: { blocksSight: true, exceptOwner: true },
        duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'drow' },
      } as never],
    };
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'drow', path: [cell(3, 4), cell(2, 4)], mode: 'walk' });
    assert.equal(evs(events, 'OAProvoked').length, 0, 'the cloud is between the guard and the square she left');
  });

  it('the drow sees out of her own cloud; everyone else is blocked by it', () => {
    // RULE (FRPG): "The cloud blocks line of sight for all creatures except you."
    const r = field();
    const zones = [{
      id: 'zn-cloud', ownerId: 'drow', label: 'Cloud of Darkness',
      cells: ['5,4', '5,3', '5,5', '4,3', '4,5', '3,4'],
      effects: { blocksSight: true, exceptOwner: true },
      duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'drow' },
    }] as never;
    const drow = { ...r.at('drow'), pos: { x: 4, y: 4, elev: 0 } };
    const far = { ...r.at('guard'), pos: { x: 1, y: 4, elev: 0 } };
    const t = buildTerrain(r.state.battlefield, zones);
    assert.equal(combatantsSee(t, drow, far), true, 'the drow looks straight through her own darkness');
    assert.equal(combatantsSee(t, far, drow), false, 'the guard does not');
  });
});

// ── C. Staff Expertise's second sentence ─────────────────────────────────

describe('Staff Expertise — a ranged or area attack through a staff provokes nothing', () => {
  it('the feat compiles the sentence (it used to be filed as builder-side text)', () => {
    const entries = staffExpertise();
    assert.equal(entries.length, 1, 'one no-provoke entry');
    assert.deepEqual(entries[0].kinds.sort(), ['area', 'ranged']);
    assert.deepEqual(entries[0].predicate, {
      kind: 'and', all: [{ kind: 'implement' }, { kind: 'implementType', any: ['staff'] }],
    }, 'an implement attack made through a staff');
  });

  /** The drow with the feat, a staff as her implement, an enemy adjacent, and a target 5 squares off. */
  function shooter(implement: WeaponInfo, card: PowerDef): Runner {
    const r = runner(encounter({
      combatants: [
        pc('drow', {
          pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, level: 7, className: 'druid', abilities: DRUID,
          powers: [card], weapon: SLING, implement, implementResolved: true,
          noProvokeAttacks: staffExpertise(),
        } as never),
        monster('guard', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0 }),
        monster('mark', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    return r;
  }

  it('staff + Staff Expertise: a ranged implement attack next to an enemy provokes nothing', () => {
    const r = shooter(QUARTERSTAFF, magicStones());
    r.d20(18, 3);
    const events = r.do({ type: 'Attack', actorId: 'drow', powerId: r.at('drow').powers[0].def.id, targetIds: ['mark'] });
    assert.equal(evs(events, 'OAProvoked').length, 0, 'the feat says it does not provoke');
    assert.ok(evs(events, 'AttackRolled').length > 0 || evs(events, 'PowerUsed').length > 0, 'and the attack still happened');
  });

  it('the same hero with a WAND provokes: the feat is about a staff', () => {
    const r = shooter(WAND, magicStones());
    r.d20(18, 3);
    const events = r.do({ type: 'Attack', actorId: 'drow', powerId: r.at('drow').powers[0].def.id, targetIds: ['mark'] });
    assert.equal(evs(events, 'OAProvoked').length, 1, 'no staff in hand, no exemption');
  });

  it('a ranged WEAPON attack is unaffected, staff or no staff', () => {
    // The sentence covers "a ranged or an area attack with a staff AS AN IMPLEMENT"; a sling shot is neither.
    const r = shooter(QUARTERSTAFF, slingShot());
    r.d20(18, 3);
    const events = r.do({ type: 'Attack', actorId: 'drow', powerId: r.at('drow').powers[0].def.id, targetIds: ['mark'] });
    assert.equal(evs(events, 'OAProvoked').length, 1, 'a weapon attack still provokes');
  });
});
