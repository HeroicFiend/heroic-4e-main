/**
 * pass69 (companions) — every PRINTED companion benefit, seated or listed.
 *
 * The seated companion used to carry its printed benefits as prose: the Bear's
 * "Guardian Companion (Aura 1): Allies gain a +2 power bonus to all defenses
 * while in aura" was a sentence beside the creature and nothing on the board,
 * the Boar never charged faster or harder, the Raptor never flew. This battery
 * holds every companion row the retained corpus prints to the same standard:
 * each printed benefit is either BUILT (and proved here on the board, through
 * the same aura/modifier/movement machinery everything else uses) or LISTED
 * with its printed words for the coordinator to decide.
 *
 * The rows come from `fixtures/pass69-companion-rows.json`, written by
 * `rules-compiler/pass69-companion-rows.mjs` off the retained production
 * snapshot with each row's own `sourceHash` re-verified; nothing here is
 * hand-written. The printed text quoted in each test's name is the row's.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-companion-printed.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildHeroSetup, companionPrintedTraits, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import {
  deriveCompanionSetupFields,
  type CompanionSourceFields, type SelectedCompanionProvider,
} from '../../../client/src/utils/companionProviders.js';
import { createEncounter } from '../../src/combat/engine.js';
import { defenseWithTerms } from '../../src/combat/modifiers.js';
import { grantsCombatAdvantage } from '../../src/combat/conditions.js';
import { speedFor } from '../../src/combat/engine/movement.js';
import type { MonsterSetup } from '../../src/combat/types.js';
import { arena, monster, runner, evs } from './harness.js';

const fixture = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/pass69-companion-rows.json', import.meta.url)), 'utf8'));

/** The fixture is a content hash of the retained rows: it may not drift silently. */
const stable = (v: unknown) => JSON.stringify(v);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');

function row(internalId: string): CompanionSourceFields {
  const r = fixture.retained[internalId];
  assert.ok(r, `retained row ${internalId} is missing`);
  assert.match(r.sourceHash, /^[0-9a-f]{64}$/, `${internalId}: no snapshot source hash`);
  return { internalId, name: r.name, fields: r.fields };
}

/** Owner Wis 14 / Con 13, so the printed Sentinel damage terms read off the page. */
const ABILITIES = { Str: 11, Con: 13, Dex: 16, Int: 10, Wis: 14, Cha: 12 };
const LEVEL = 5, OWNER_HP = 44;

function provider(internalId: string): SelectedCompanionProvider {
  return internalId.startsWith('ID_WOG_')
    ? {
      selectionKey: `Companion:${internalId}`, companionId: internalId,
      providerFeatureId: 'ID_WOG_SENTINEL_CLASS_FEATURE_2', family: 'sentinel-animal',
      hpDependency: { sourceId: 'ID_WOG_SENTINEL_CLASS_FEATURE_2', stat: 'Pet Hit Points', value: Math.floor(OWNER_HP / 2) },
    }
    : {
      selectionKey: `Companion:${internalId}`, companionId: internalId,
      providerFeatureId: 'ID_FMP_CLASS_FEATURE_1030', family: 'ranger-beast',
    };
}

/** The creature as the real Hero Setup path seats it, from the hashed row. */
function seatOf(internalId: string): { setup: MonsterSetup; notes: string[] } {
  const stamp: HeroStamp = {
    maxHp: OWNER_HP, surgesPerDay: 7, surgeValue: Math.floor(OWNER_HP / 4), speed: 6,
    abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 },
    attackRiders: [], proficiencies: [],
  };
  const built = buildHeroSetup(
    { name: 'Owner', level: LEVEL, className: 'Hybrid', payload: { version: 3, level: LEVEL, selectedEquipment: [] } },
    stamp, new Map(),
    { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
    { features: [], items: [], companionProviders: [{ provider: provider(internalId), source: row(internalId) }] });
  const pet = built.setup.companions?.[0];
  assert.ok(pet, `${internalId}: the creature was not seated — ${built.lines.filter(l => l.family === 'companion').map(l => l.text).join(' | ')}`);
  return { setup: pet, notes: built.lines.filter(l => l.family === 'companion').map(l => l.text) };
}

/** The Sentinel's own "Animal Companion" class feature, as the sheet carries it. */
function classFeature() {
  const r = fixture.retained['ID_WOG_SENTINEL_CLASS_FEATURE_2'];
  assert.ok(r?.description, 'the class feature row is retained with its printed text');
  return [{ id: 'ID_WOG_SENTINEL_CLASS_FEATURE_2', name: r.name, kind: 'classFeature' as const, text: String(r.description), hasBuilderRules: false, level: 1 }];
}

/** The seated creature on a board with the owner, one ally and one foe. */
function board(internalId: string, opts: { allyAt?: { x: number; y: number }; foeAt?: { x: number; y: number }; foeOver?: Record<string, unknown>; withFeature?: boolean } = {}) {
  const { setup, notes } = seatOf(internalId);
  const built = buildHeroSetup(
    { name: 'Owner', level: LEVEL, className: 'Hybrid', payload: { version: 3, level: LEVEL, selectedEquipment: [] } },
    { maxHp: OWNER_HP, surgesPerDay: 7, surgeValue: 11, speed: 6, abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 }, attackRiders: [], proficiencies: [] },
    new Map(),
    { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
    { features: opts.withFeature ? classFeature() : [], items: [], companionProviders: [{ provider: provider(internalId), source: row(internalId) }] });
  const r = runner(createEncounter(structuredClone({
    seed: 7, battlefield: arena(18, 14),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants: [
      { ...structuredClone(built.setup), initiativeBonus: 40 },
      monster('ally', { side: 'party', controller: 'host', name: 'Ally', pos: { ...(opts.allyAt ?? { x: 10, y: 10 }), elev: 0 },
        maxHp: 60, hp: 60, initiativeBonus: 30, defenses: { ac: 16, fort: 14, ref: 14, will: 14 }, powers: [] }),
      monster('foe', { pos: { ...(opts.foeAt ?? { x: 11, y: 10 }), elev: 0 }, maxHp: 900, hp: 900, initiativeBonus: -20,
        defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [], ...(opts.foeOver ?? {}) }),
    ],
  }) as never));
  r.start();
  const petId = setup.id;
  return { r, petId, setup, notes };
}

// ── 0. the fixture itself ─────────────────────────────────────────────────

describe('pass69 (companions) — the printed rows are the retained snapshot’s', () => {
  it('the retained companion rows hash to the value the generator recorded', () => {
    assert.equal(sha(stable(fixture.retained)), fixture.retainedHash);
    assert.equal(fixture.generator, 'rules-compiler/pass69-companion-rows.mjs');
  });

  it('every companion row carries its own snapshot source hash', () => {
    const ids = Object.keys(fixture.retained).filter(id => /COMPANION_\d+$/.test(id));
    assert.ok(ids.length >= 13, `expected the whole companion family, saw ${ids.length}`);
    for (const id of ids) assert.match(fixture.retained[id].sourceHash, /^[0-9a-f]{64}$/);
  });
});

// ── 1. the printed-feature inventory ──────────────────────────────────────

/**
 * One row per printed companion, naming what each printed benefit becomes.
 * `built` is what the seat puts on the board; `listed` is what it states
 * verbatim instead. A row with neither prints no benefit at all.
 */
const INVENTORY: Array<{ id: string; name: string; built: string[]; listed: string[] }> = [
  { id: 'ID_WOG_COMPANION_2', name: 'Bear Companion', built: ['aura:Guardian Companion'], listed: ['Senses'] },
  { id: 'ID_WOG_COMPANION_1', name: 'Wolf Companion', built: ['aura:Faithful Pack Hound'], listed: ['Senses'] },
  { id: 'ID_FMP_COMPANION_1', name: 'Bear', built: [], listed: [] },
  { id: 'ID_FMP_COMPANION_2', name: 'Boar', built: ['damage:charging', 'speed:charging'], listed: [] },
  { id: 'ID_FMP_COMPANION_3', name: 'Cat', built: [], listed: [] },
  { id: 'ID_FMP_COMPANION_4', name: 'Lizard', built: ['attack:opportunityAttack'], listed: [] },
  { id: 'ID_FMP_COMPANION_5', name: 'Raptor', built: ['speeds:fly'], listed: [] },
  { id: 'ID_FMP_COMPANION_6', name: 'Serpent', built: ['damage:opportunityAttack', 'speeds:swim'], listed: [] },
  { id: 'ID_FMP_COMPANION_7', name: 'Spider', built: ['speeds:climb'], listed: [] },
  { id: 'ID_FMP_COMPANION_8', name: 'Wolf', built: ['damage:target.grantsCA'], listed: [] },
  { id: 'ID_FMP_COMPANION_54', name: 'Vadalis-bred Griffon', built: ['speeds:fly'], listed: [] },
  { id: 'ID_FMP_COMPANION_90', name: 'Horse', built: [], listed: ['Mount Companion'] },
  { id: 'ID_FMP_COMPANION_91', name: 'Simian', built: ['speeds:climb'], listed: ['Manipulate Items'] },
];

describe('pass69 (companions) — every printed benefit is built or listed, none dropped', () => {
  for (const expected of INVENTORY) {
    it(`${expected.name}: the printed benefits are accounted for`, () => {
      const source = row(expected.id);
      assert.equal(source.name, expected.name);
      const resolved = deriveCompanionSetupFields(provider(expected.id), source, LEVEL,
        { bloodiedValue: Math.floor(OWNER_HP / 2), Wis: ABILITIES.Wis, Con: ABILITIES.Con });
      assert.equal(resolved.status, 'resolved', `the creature must seat: ${resolved.status === 'unresolved' ? resolved.reasons.join(' ') : ''}`);
      if (resolved.status !== 'resolved') return;
      const c = resolved.value;
      const traits = companionPrintedTraits('pet', c.printedBenefits, {
        abilities: { str: c.abilities.Str, con: c.abilities.Con, dex: c.abilities.Dex, int: c.abilities.Int, wis: c.abilities.Wis, cha: c.abilities.Cha },
        speed: c.speed,
      });
      const built = [
        ...traits.auras.map(a => `aura:${a.label}`),
        ...traits.modifiers.map(m => `${m.applies}:${m.predicate.kind}`),
        ...Object.keys(traits.speeds).filter(k => k !== 'hover').map(k => `speeds:${k}`),
      ].sort();
      assert.deepEqual(built, [...expected.built].sort(), `built benefits for ${expected.name}`);
      assert.deepEqual(traits.unbuilt.map(u => u.field).sort(), [...expected.listed].sort(), `listed benefits for ${expected.name}`);
      // Nothing is listed without its printed words.
      for (const u of traits.unbuilt) {
        assert.ok(u.text.length > 0, `${expected.name}: ${u.field} was listed with no printed text`);
        const flat = (t: string) => t.replace(/\s+/g, ' ').trim();
        assert.ok(Object.values(c.printedBenefits).some(v => flat(v).includes(flat(u.text))), `${expected.name}: ${u.field} text is not the printed text`);
      }
    });
  }

  it('a benefit the compendium prints TWICE on one row is built once', () => {
    // The Wolf prints its Combat Advantage clause under `Power` AND under
    // `Combat Advantage`; the Boar prints its charge clause the same way.
    for (const id of ['ID_FMP_COMPANION_8', 'ID_FMP_COMPANION_2', 'ID_FMP_COMPANION_4', 'ID_FMP_COMPANION_6']) {
      const source = row(id);
      const restated = Object.entries(source.fields).filter(([k]) => k === 'Power').length;
      assert.equal(restated, 1, `${source.name} prints a Power field`);
      const resolved = deriveCompanionSetupFields(provider(id), source, LEVEL, { bloodiedValue: 22, Wis: 14, Con: 13 });
      assert.equal(resolved.status, 'resolved');
      if (resolved.status !== 'resolved') return;
      const c = resolved.value;
      const traits = companionPrintedTraits('pet', c.printedBenefits, {
        abilities: { str: c.abilities.Str, con: c.abilities.Con, dex: c.abilities.Dex, int: c.abilities.Int, wis: c.abilities.Wis, cha: c.abilities.Cha },
        speed: c.speed,
      });
      const rollMods = traits.modifiers.filter(m => m.applies !== 'speed');
      assert.equal(rollMods.length, 1, `${source.name}: the restated clause was built ${rollMods.length} times`);
    }
  });

  it('the seat states every built benefit and every listed one beside the creature', () => {
    const { notes } = seatOf('ID_FMP_COMPANION_2');
    assert.ok(notes.some(t => /seated as a damage modifier/.test(t)), notes.join(' | '));
    assert.ok(notes.some(t => /seated as a speed modifier/.test(t)), notes.join(' | '));
    const listed = seatOf('ID_FMP_COMPANION_90').notes;
    assert.ok(listed.some(t => /Mount Companion/.test(t) && /printed benefit not built/.test(t)), listed.join(' | '));
  });
});

// ── 2. the Sentinel auras, through the aura machinery ─────────────────────

describe('pass69 (companions) — "Guardian Companion (Aura 1): Allies gain a +2 power bonus to all defenses while in aura"', () => {
  it('the printed aura is an ENGINE aura on the seated creature, with its printed size', () => {
    const { setup } = seatOf('ID_WOG_COMPANION_2');
    const aura = setup.passives?.auras?.[0];
    assert.ok(aura, 'the Bear carries no aura');
    assert.equal(aura.label, 'Guardian Companion');
    assert.equal(aura.radius, 1, 'the printed aura is Aura 1');
    assert.equal(aura.effects.filter, 'ally', '"Allies" — not the bear itself');
    assert.deepEqual(aura.effects.whileInside, [{ kind: 'defenseBonus', value: 2, which: 'all', bonusType: 'power', duration: 'encounter' }]);
  });

  it('an ally the creature walks up to gains +2 to every defense, and loses it when the creature leaves', () => {
    // The companion is seated beside its owner at (4,4); the ally waits at (8,4).
    const { r, petId } = board('ID_WOG_COMPANION_2', { allyAt: { x: 8, y: 4 }, foeAt: { x: 15, y: 11 } });
    const defenses = () => (['ac', 'fort', 'ref', 'will'] as const).map(k => defenseWithTerms(r.at('ally'), k, []).value);
    const outside = defenses();
    // Commanding the companion's move costs the OWNER a move action (the printed rule).
    r.do({ type: 'Move', actorId: petId, path: [{ x: 5, y: 4, elev: 0 }, { x: 6, y: 4, elev: 0 }, { x: 7, y: 4, elev: 0 }], mode: 'walk' } as never);
    assert.equal(Math.abs(r.at(petId).pos.x - r.at('ally').pos.x), 1, 'the creature is adjacent, i.e. inside its own aura 1');
    assert.deepEqual(defenses(), outside.map(v => v + 2), 'the printed +2 to ALL defenses');
    const terms = defenseWithTerms(r.at('ally'), 'ac', []).terms;
    assert.ok(terms.some(t => t.value === 2 && t.type === 'power'), `a POWER bonus, as printed: ${JSON.stringify(terms)}`);
    // A new round, and the creature walks away again.
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Move', actorId: petId, path: [{ x: 6, y: 4, elev: 0 }, { x: 5, y: 4, elev: 0 }, { x: 4, y: 4, elev: 0 }], mode: 'walk' } as never);
    assert.deepEqual(defenses(), outside, 'the aura travels with the creature; the ally left behind loses it');
  });

  it('the creature is not its own ally: the bear does not bonus itself', () => {
    const { r, petId } = board('ID_WOG_COMPANION_2');
    const own = defenseWithTerms(r.at(petId), 'ac', []);
    assert.ok(!own.terms.some(t => t.value === 2 && t.type === 'power'), `"Allies" excludes the owner of the aura: ${JSON.stringify(own.terms)}`);
  });
});

describe('pass69 (companions) — "Faithful Pack Hound (Aura 1): Enemies grant combat advantage while in the aura"', () => {
  it('the printed aura is an ENGINE aura with the printed size and filter', () => {
    const { setup } = seatOf('ID_WOG_COMPANION_1');
    const aura = setup.passives?.auras?.[0];
    assert.ok(aura, 'the Wolf carries no aura');
    assert.equal(aura.label, 'Faithful Pack Hound');
    assert.equal(aura.radius, 1);
    assert.equal(aura.effects.filter, 'enemy');
    assert.deepEqual(aura.effects.whileInside, [{ kind: 'condition', condition: 'grantingAdvantage', duration: 'encounter' }]);
  });

  it('an enemy the creature walks up to grants combat advantage, and stops when it leaves', () => {
    const { r, petId } = board('ID_WOG_COMPANION_1', { allyAt: { x: 15, y: 11 }, foeAt: { x: 8, y: 4 } });
    const ca = () => grantsCombatAdvantage(r.at('foe'), 'melee', false, r.at('hero'));
    assert.deepEqual(ca(), [], 'not while the creature is across the room');
    r.do({ type: 'Move', actorId: petId, path: [{ x: 5, y: 4, elev: 0 }, { x: 6, y: 4, elev: 0 }, { x: 7, y: 4, elev: 0 }], mode: 'walk' } as never);
    assert.deepEqual(ca(), ['target is granting combat advantage'], 'the printed aura');
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Move', actorId: petId, path: [{ x: 6, y: 4, elev: 0 }, { x: 5, y: 4, elev: 0 }, { x: 4, y: 4, elev: 0 }], mode: 'walk' } as never);
    assert.deepEqual(ca(), [], 'and it ends when the aura no longer covers the enemy');
  });
});

// ── 3. the Ranger beasts' printed clauses, on the board ───────────────────// ── 3. the Ranger beasts' printed clauses, on the board ───────────────────

describe('pass69 (companions) — "When a wolf has combat advantage against a target, the wolf gains a bonus to damage rolls against the target equal to the wolf\'s Wisdom modifier"', () => {
  const attack = (grantCA: boolean) => {
    const { r, petId } = board('ID_FMP_COMPANION_8', { foeAt: { x: 5, y: 4 }, allyAt: { x: 15, y: 11 } });
    if (grantCA) {
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'foe', label: 'test',
        effect: { kind: 'condition', condition: 'grantingAdvantage', duration: 'encounter' } } as never);
    }
    r.d20(19); r.die(8, 5);
    const pet = r.at(petId);
    const events = r.do({ type: 'Attack', actorId: petId, powerId: pet.powers[0].def.id, targetIds: ['foe'] } as never);
    const resolved = evs(events, 'AttackResolved')[0]!;
    assert.equal(resolved.ca, grantCA, 'the combat-advantage state the engine saw');
    return evs(events, 'DamageApplied')[0]!;
  };

  it('the printed damage bonus rides the creature under a combat-advantage predicate', () => {
    const { setup } = seatOf('ID_FMP_COMPANION_8');
    const m = setup.modifiers?.find(x => x.applies === 'damage');
    assert.ok(m, 'the Wolf carries no damage modifier');
    assert.equal(m.predicate.kind, 'target.grantsCA');
    assert.equal(m.value, 2, "the wolf's own Wisdom modifier (14 → +2)");
  });

  it('the bonus lands only when the wolf actually has combat advantage', () => {
    const plain = attack(false), withCA = attack(true);
    assert.equal(withCA.amount - plain.amount, 2, `the wolf's Wisdom modifier: ${withCA.amount} vs ${plain.amount}`);
  });
});

describe('pass69 (companions) — "When charging, a boar gains a +2 bonus to its damage roll" / "Secondary Speed: 8 when charging"', () => {
  it('the printed charge speed is what the engine charges with, and only then', () => {
    const { r, petId } = board('ID_FMP_COMPANION_2');
    const pet = r.at(petId);
    assert.equal(speedFor(pet, 'walk'), 6, 'the printed walking speed');
    assert.equal(speedFor(pet, 'walk', { charging: true }), 8, 'the printed charging speed');
  });

  it('the printed damage bonus rides the creature under a charging predicate', () => {
    const { setup } = seatOf('ID_FMP_COMPANION_2');
    const damage = setup.modifiers?.find(m => m.applies === 'damage');
    assert.ok(damage, 'the Boar carries no damage modifier');
    assert.equal(damage.predicate.kind, 'charging');
    assert.equal(damage.value, 2);
  });

  it('a charge deals the printed +2 that a plain attack does not', () => {
    const run = (charge: boolean) => {
      const { r, petId } = board('ID_FMP_COMPANION_2', { foeAt: { x: 8, y: 4 } });
      const pet = r.at(petId);
      r.d20(19); r.die(8, 5);
      if (!charge) {
        r.do({ type: 'Move', actorId: petId, path: [{ x: 7, y: 4, elev: 0 }], mode: 'teleport' } as never);
        const events = r.do({ type: 'Attack', actorId: petId, powerId: pet.powers[0].def.id, targetIds: ['foe'] } as never);
        return evs(events, 'DamageApplied')[0]!.amount;
      }
      const path = [{ x: pet.pos.x + 1, y: 4, elev: 0 }, { x: pet.pos.x + 2, y: 4, elev: 0 }, { x: 7, y: 4, elev: 0 }];
      const events = r.do({ type: 'Charge', actorId: petId, targetId: 'foe', path } as never);
      return evs(events, 'DamageApplied')[0]!.amount;
    };
    assert.equal(run(true) - run(false), 2, 'the printed charge damage bonus');
  });
});

describe('pass69 (companions) — the printed opportunity-attack clauses', () => {
  /** The foe starts beside the creature and, on its own turn, walks away. */
  function provoke(id: string) {
    const { r, petId } = board(id, { foeAt: { x: 5, y: 4 }, allyAt: { x: 15, y: 11 } });
    r.untilTurn('foe');
    r.d20(19); r.die(8, 5); r.die(12, 6); r.die(6, 3);
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 6, y: 4, elev: 0 }, { x: 7, y: 4, elev: 0 }], mode: 'walk' } as never);
    return { r, petId, events };
  }

  it('"A lizard gains a +2 bonus to the attack roll when making an opportunity attack"', () => {
    const { petId, events } = provoke('ID_FMP_COMPANION_4');
    const oa = evs(events, 'AttackResolved').find(a => a.attackerId === petId);
    assert.ok(oa, `the creature took no opportunity attack: ${evs(events, 'OAProvoked').length} provoked`);
    assert.ok(oa.terms.some(t => t.value === 2 && /opportunity/i.test(t.label)), `the printed +2: ${JSON.stringify(oa.terms)}`);
  });

  it('"A serpent gains a bonus to opportunity attack damage rolls equal to its Strength modifier"', () => {
    const { setup } = seatOf('ID_FMP_COMPANION_6');
    const m = setup.modifiers?.find(x => x.applies === 'damage');
    assert.ok(m, 'the Serpent carries no damage modifier');
    assert.equal(m.predicate.kind, 'opportunityAttack');
    assert.equal(m.value, Math.floor((setup.abilities!.str - 10) / 2), "the creature's own Strength modifier");
  });

  it('the serpent’s printed bonus lands on the opportunity attack and not on its own attack', () => {
    // Its own standard attack, commanded by the owner: no opportunity bonus.
    const plainBoard = board('ID_FMP_COMPANION_6', { foeAt: { x: 5, y: 4 }, allyAt: { x: 15, y: 11 } });
    plainBoard.r.d20(19); plainBoard.r.die(8, 5);
    const pet = plainBoard.r.at(plainBoard.petId);
    const plain = evs(plainBoard.r.do({ type: 'Attack', actorId: plainBoard.petId, powerId: pet.powers[0].def.id, targetIds: ['foe'] } as never), 'DamageApplied')[0]!.amount;
    // The same attack as an opportunity attack.
    const { petId, events } = provoke('ID_FMP_COMPANION_6');
    const oa = evs(events, 'DamageApplied').find(d => d.sourceId === petId);
    assert.ok(oa, 'the opportunity attack dealt no damage');
    assert.equal(oa.amount - plain, Math.floor((pet.abilities.str - 10) / 2), 'the printed Strength-modifier bonus, on the opportunity attack only');
  });
});

describe('pass69 (companions) — the printed movement modes', () => {
  const modes: Array<{ id: string; name: string; printed: string; expect: Record<string, number | boolean>; traits: string[] }> = [
    { id: 'ID_FMP_COMPANION_5', name: 'Raptor', printed: 'Fly 7 squares (hover)', expect: { fly: 7, hover: true }, traits: ['flying', 'hover'] },
    { id: 'ID_FMP_COMPANION_6', name: 'Serpent', printed: 'swim 5 squares', expect: { swim: 5 }, traits: [] },
    { id: 'ID_FMP_COMPANION_7', name: 'Spider', printed: 'climb 6 squares (spider climb)', expect: { climb: 6 }, traits: ['spiderClimb'] },
    { id: 'ID_FMP_COMPANION_54', name: 'Vadalis-bred Griffon', printed: 'fly 8', expect: { fly: 8 }, traits: ['flying'] },
    { id: 'ID_FMP_COMPANION_91', name: 'Simian', printed: '6, climb 6', expect: { climb: 6 }, traits: [] },
  ];
  for (const m of modes) {
    it(`${m.name}: "${m.printed}" is a movement mode the engine can use`, () => {
      const { setup } = seatOf(m.id);
      for (const [k, v] of Object.entries(m.expect)) assert.equal((setup.speeds as Record<string, unknown>)?.[k], v, `${k} of ${m.name}`);
      for (const t of m.traits) assert.ok(setup.passives?.traits?.includes(t as never), `${m.name} is missing the ${t} trait`);
      const { r, petId } = board(m.id);
      for (const [k, v] of Object.entries(m.expect)) {
        if (typeof v !== 'number' || k === 'hover') continue;
        assert.equal(speedFor(r.at(petId), k as 'fly' | 'swim' | 'climb'), v, `${k} speed on the board`);
      }
    });
  }
});

// ── 4. the printed rows the resolver used to refuse ───────────────────────

describe('pass69 (companions) — a printed size or speed the resolver could not read cost the player the creature', () => {
  it('"Large" seats the creature at large instead of refusing it', () => {
    const { setup } = seatOf('ID_FMP_COMPANION_54');
    assert.equal(setup.size, 'large');
  });

  it('"Medium or Large, choose at creation." seats the creature and states the choice', () => {
    const { setup, notes } = seatOf('ID_FMP_COMPANION_90');
    assert.equal(setup.size, 'medium');
    assert.ok(notes.some(t => /Size is printed as a choice/.test(t)), notes.join(' | '));
  });

  it('"6, climb 6" is a walking speed AND a climb speed, not a malformed field', () => {
    const { setup } = seatOf('ID_FMP_COMPANION_91');
    assert.equal(setup.speed, 6);
    assert.equal(setup.speeds?.climb, 6);
  });
});

// ── 5. the printed surge-sharing rule ─────────────────────────────────────

describe('pass69 (companions) — "Your animal companion shares your healing surge total"', () => {
  // HotFK, "Animal Companion": "Your animal companion shares your healing surge
  // total. Whenever an effect requires your animal companion to spend a healing
  // surge, the surge is deducted from your total. Whenever you use your second
  // wind, your animal companion also regains hit points equal to your healing
  // surge value."
  const printed = () => String(fixture.retained['ID_WOG_SENTINEL_CLASS_FEATURE_2'].description);

  it('the printed text is the row’s', () => {
    assert.match(printed(), /shares your healing surge total/i);
    assert.match(printed(), /your animal companion also regains hit points equal to your healing surge value/i);
  });

  for (const withFeature of [false, true]) {
    it(`the owner's second wind heals the animal for the OWNER's surge value, once — ${withFeature ? 'with' : 'without'} the printed line compiled onto the sheet`, () => {
      const { r, petId } = board('ID_WOG_COMPANION_2', { withFeature });
      r.do({ type: 'SetHp', actorId: 'host', targetId: petId, hp: 1 } as never);
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 5 } as never);
      const owner = r.at('hero');
      const surgeValue = owner.surgeValue, surges = owner.surges;
      r.do({ type: 'SecondWind', actorId: 'hero' } as never);
      assert.equal(r.at('hero').hp, 5 + surgeValue, 'the owner heals ONCE — not twice');
      assert.equal(r.at(petId).hp, 1 + surgeValue, "the creature heals the OWNER's surge value, once");
      assert.equal(r.at('hero').surges, surges - 1, 'one surge, from the owner’s total');
    });
  }

  it('a surge an effect makes the animal spend comes out of the OWNER’s total', () => {
    const { r, petId } = board('ID_WOG_COMPANION_2');
    r.do({ type: 'SetHp', actorId: 'host', targetId: petId, hp: 1 } as never);
    const owner = r.at('hero');
    const surges = owner.surges, surgeValue = owner.surgeValue;
    assert.equal(r.at(petId).surges, 0, 'the creature carries no surges of its own');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: petId, label: 'healing word',
      effect: { kind: 'heal', surge: true } } as never);
    assert.equal(r.at(petId).hp, 1 + surgeValue, "the OWNER's surge value, not a quarter of the creature's hit points");
    assert.equal(r.at('hero').surges, surges - 1, '"the surge is deducted from your total"');
  });
});


// ── 6. what the live delve found ──────────────────────────────────────────

/**
 * Both of these were found by playing a practice delve in the browser with the
 * reported Sentinel/Ranger hybrid (community build 7dc5c55b4497ca92, a Bear
 * animal and a Wolf beast), not by reading code.
 */
describe('pass69 (companions) — a companion travels with its owner between rooms', () => {
  /** The owner alone in an exploration phase, its two companions beside it. */
  function delve() {
    const { setup } = seatOf('ID_WOG_COMPANION_2');
    const built = buildHeroSetup(
      { name: 'Owner', level: LEVEL, className: 'Hybrid', payload: { version: 3, level: LEVEL, selectedEquipment: [] } },
      { maxHp: OWNER_HP, surgesPerDay: 7, surgeValue: 11, speed: 6, abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 }, attackRiders: [], proficiencies: [] },
      new Map(),
      { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const },
      { features: [], items: [], companionProviders: [{ provider: provider('ID_WOG_COMPANION_2'), source: row('ID_WOG_COMPANION_2') }] });
    const r = runner(createEncounter(structuredClone({
      seed: 7, battlefield: arena(24, 14),
      options: { mode: 'delve', exploration: true, autoRolls: { initiative: false }, autoPlayerReactions: true },
      combatants: [
        { ...structuredClone(built.setup), initiativeBonus: 40 },
        // No enemy: the walk across the room must not be interrupted by contact,
        // which would start combat after the first step and end exploration.
      ],
    }) as never));
    r.start();
    return { r, petId: setup.id };
  }

  it('the delve opens in exploration with the creature beside its owner', () => {
    const { r, petId } = delve();
    assert.equal(r.state.phase, 'exploration');
    assert.ok(Math.max(Math.abs(r.at(petId).pos.x - r.at('hero').pos.x), Math.abs(r.at(petId).pos.y - r.at('hero').pos.y)) <= 2);
  });

  it('an Explore across the room brings the creature along — it is not left at the entrance', () => {
    const { r, petId } = delve();
    // The creature is seated at (4,4); the owner walks the row below it.
    const path = [];
    for (let x = 4; x <= 16; x++) path.push({ x, y: 5, elev: 0 });
    const leg = r.check({ type: 'Explore', actorId: 'hero', path } as never);
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    const events = r.do({ type: 'Explore', actorId: 'hero', path } as never);
    const hero = r.at('hero'), pet = r.at(petId);
    assert.equal(hero.pos.x, 16, `the owner walked, but stands at ${hero.pos.x},${hero.pos.y}`);
    const gap = Math.max(Math.abs(pet.pos.x - hero.pos.x), Math.abs(pet.pos.y - hero.pos.y));
    assert.equal(gap, 1, `the creature is at its owner's heels, not ${gap} squares back`);
    assert.ok(evs(events, 'Moved').some(m => m.combatantId === petId), 'and the seat is told it moved');
  });

  it('a short step does not shuffle a creature already at the owner’s heels', () => {
    const { r, petId } = delve();
    const before = { ...r.at(petId).pos };
    r.do({ type: 'Explore', actorId: 'hero', path: [{ x: 3, y: 5, elev: 0 }] } as never);
    assert.deepEqual({ x: r.at(petId).pos.x, y: r.at(petId).pos.y }, { x: before.x, y: before.y });
  });

  it('a dismissed creature is not dragged back onto the board by its owner walking', () => {
    const { r, petId } = delve();
    r.do({ type: 'SetHp', actorId: 'host', targetId: petId, hp: 0 } as never);
    assert.equal(r.at(petId).status.removed, true, 'the printed rule dismisses it at 0 hit points');
    const path = [];
    for (let x = 4; x <= 16; x++) path.push({ x, y: 5, elev: 0 });
    r.do({ type: 'Explore', actorId: 'hero', path } as never);
    assert.equal(r.at(petId).status.removed, true, 'it is still off the board — only a recall brings it back');
  });
});

describe('pass69 (companions) — a recalled companion arrives standing in what it stands in', () => {
  it('the printed aura is live again the moment the creature is called back', () => {
    // Found live: the Bear was recalled adjacent to its owner with its
    // Guardian Companion aura intact, and the owner's defenses stayed 2 lower,
    // because nothing had re-read who stands inside what since it left.
    // The owner is an ALLY of its own animal, and a recall always places the
    // creature beside the owner, so the owner's AC is the clean measure.
    const { r, petId } = board('ID_WOG_COMPANION_2', { allyAt: { x: 15, y: 10 }, foeAt: { x: 15, y: 11 } });
    const ac = () => defenseWithTerms(r.at('hero'), 'ac', []).value;
    const inside = ac();
    r.do({ type: 'SetHp', actorId: 'host', targetId: petId, hp: 0 } as never);
    assert.equal(r.at(petId).status.removed, true);
    assert.equal(ac(), inside - 2, 'the bonus goes when the creature does');
    r.do({ type: 'RecallCompanion', actorId: 'hero', companionId: petId } as never);
    assert.equal(r.at(petId).status.removed, false, 'the creature is back');
    assert.equal(ac(), inside, 'and so is its printed aura');
  });
});

// ── 7. the companion's own clocks ─────────────────────────────────────────

/**
 * A companion whose "initiative is the same as yours during an encounter"
 * (HotFK) takes no turn of its own, and the engine hung every end-of-turn and
 * start-of-turn rule on the turn's combatant alone. So a creature that was
 * dazed (save ends) stayed dazed for the encounter, and ongoing damage on it
 * never ticked once. Found by the round-three review; the scenario below is the
 * reviewer's, driven through real `EndTurn` commands.
 */
describe('pass69 (companions) — the creature\u2019s own saves and ongoing damage resolve on its owner\u2019s turn', () => {
  /** Land ongoing 5 fire and dazed (save ends) on the creature. */
  function afflict(r: ReturnType<typeof runner>, petId: string): void {
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: petId, label: 'brazier',
      effect: { kind: 'ongoing', amount: 5, type: 'fire', duration: 'saveEnds' } } as never);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: petId, label: 'brazier',
      effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } } as never);
  }
  /** Round the table back to the owner's turn. */
  function nextOwnerTurn(r: ReturnType<typeof runner>): void {
    r.endTurn();
    r.untilTurn('hero');
  }

  for (const [row, family] of [['ID_WOG_COMPANION_2', 'the Sentinel animal'], ['ID_FMP_COMPANION_8', 'the Ranger beast']] as const) {
    it(`${family}: ongoing damage ticks at its owner\u2019s turn start, and a save is rolled at its owner\u2019s turn end`, () => {
      const { r, petId } = board(row, { foeAt: { x: 15, y: 11 }, allyAt: { x: 15, y: 10 } });
      const start = r.at(petId).hp;
      afflict(r, petId);
      assert.equal(r.at(petId).hp, start, 'nothing has ticked yet');

      // End the owner's turn: the creature's save is rolled with the owner's.
      r.d20(3, 4);                    // the owner has none; these are the creature's two, both failures
      const ending = r.endTurn();
      const failed = evs(ending, 'SaveRolled').filter(x => x.combatantId === petId);
      assert.equal(failed.length, 2, `one save per (save ends) effect: ${JSON.stringify(failed)}`);
      assert.ok(failed.every(x => !x.success), 'a 3 fails');
      assert.equal(r.at(petId).conditions.some(x => x.kind === 'dazed'), true, 'still dazed');

      // Round the table: the creature takes its ongoing damage at the owner's turn start.
      r.untilTurn('hero');
      assert.equal(r.at(petId).hp, start - 5, 'ongoing 5 fire, once, at the owner\u2019s turn start');
      const ticked = r.log.map(e => e.body).filter(b => b.type === 'OngoingTicked' && b.combatantId === petId);
      assert.equal(ticked.length, 1, 'and the seat is told, naming the creature');

      // And it saves at the end of that turn — a 10 or better ends it (RC p.279).
      r.d20(14, 16);                  // one per (save ends) effect, both over 10
      const ending2 = r.endTurn();
      const saved = evs(ending2, 'SaveRolled').filter(x => x.combatantId === petId);
      assert.ok(saved.length >= 1 && saved.every(x => x.success), `a 14 saves: ${JSON.stringify(saved)}`);
      assert.equal(r.at(petId).conditions.some(x => x.kind === 'dazed'), false, 'the daze is gone');
      r.untilTurn('hero');
      assert.equal(r.at(petId).hp, start - 5, 'and the ongoing damage does not tick again');
    });
  }

  it('the owner rolls first, so the die order is fixed', () => {
    const { r, petId } = board('ID_WOG_COMPANION_2', { foeAt: { x: 15, y: 11 }, allyAt: { x: 15, y: 10 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', label: 'test',
      effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds' } } as never);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: petId, label: 'test',
      effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } } as never);
    r.d20(18, 2);   // the owner's save first, then the creature's
    const ending = r.endTurn();
    const rolls = evs(ending, 'SaveRolled');
    assert.deepEqual(rolls.map(x => x.combatantId), ['hero', petId], 'owner, then companion');
    assert.equal(rolls[0].natural, 18); assert.equal(rolls[1].natural, 2);
    assert.equal(r.at('hero').conditions.some(x => x.kind === 'slowed'), false);
    assert.equal(r.at(petId).conditions.some(x => x.kind === 'dazed'), true);
  });

  it('a creature whose owner is off the board keeps its own slot, and resolves there', () => {
    // The printed fallback: with nobody to command it, a Ranger's beast acts on
    // its own turn — and that is where its own clocks run, exactly as before.
    const { r, petId } = board('ID_FMP_COMPANION_8', { foeAt: { x: 15, y: 11 }, allyAt: { x: 15, y: 10 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: petId, label: 'test',
      effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } } as never);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: -100 } as never);
    assert.equal(r.at('hero').status.dead, true);
    // Its own slot is in the order, and its save is rolled on its own turn.
    assert.ok(r.state.order.includes(petId), 'the creature keeps a slot of its own');
    r.d20(19);
    for (let i = 0; i < 8 && r.at(petId).conditions.some(x => x.kind === 'dazed'); i++) r.endTurn();
    assert.equal(r.at(petId).conditions.some(x => x.kind === 'dazed'), false, 'it saved on its own turn');
  });
});

/**
 * NOT BUILT tonight, and reported instead — HotFK, "Animal Companion": "You take
 * actions so that it can act, and ITS INITIATIVE IS THE SAME AS YOURS during an
 * encounter." The live delve showed owner 20, Bear Companion 22, Wolf 15: three
 * rolls, three slots in the tracker. Making `rollInitiative` copy the owner's
 * value works and is two dozen lines, but it dissolves the premise of a STANDING
 * pass58 contract — `pass58-independent-companions.test.ts`, "orphan activation
 * cannot be reused at a revived owner later slot" — which is built on the pet
 * having a slot of its own between the ally's and the owner's. Under the printed
 * rule there is no such separate slot, so that scenario stops existing rather
 * than failing. That is a call for the coordinator, not for this lane tonight.
 */
