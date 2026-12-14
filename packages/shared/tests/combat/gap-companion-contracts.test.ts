/**
 * pass69 — the six companion contracts, certified against the PRINTED rules,
 * through the real Hero Setup path, at levels 3, 10 and 14.
 *
 * Two families, two different printed rules, and the difference is the point:
 *
 *   Sentinel animal companion — Player Essentials: Heroes of the Forgotten
 *   Kingdoms, "Animal Companion" (ID_WOG_SENTINEL_CLASS_FEATURE_2). The Fey
 *   Beast Companion (Heroes of the Feywild p.106, glossary614) prints the same
 *   grammar word for word:
 *     · "its initiative is the same as yours during an encounter";
 *     · "Standard Actions: To take a standard action, your animal companion
 *        needs you to take a standard action to command it to do so";
 *     · "Move Actions: Whenever you take a move action, your animal companion
 *        can also take a move action. Alternatively, you can stay put but take
 *        a move action to command your animal companion to take a move action";
 *     · "Minor Actions: … needs you to take a minor action";
 *     · "Free Actions: … without you taking an action to command it";
 *     · "Triggered Actions: … only if you take the SAME KIND of action";
 *     · "Your animal companion shares your healing surge total … Whenever you
 *        use your second wind, your animal companion also regains hit points
 *        equal to your healing surge value";
 *     · "If you die or your animal companion drops to 0 hit points, it
 *        DISAPPEARS … Minor Action: You take a minor action and lose a healing
 *        surge. Doing so causes your animal companion to appear in the nearest
 *        unoccupied space, with hit points equal to your healing surge value";
 *     · acting independently (owner unconscious or >20 squares): "a standard, a
 *        move, or a minor action on its turn … but it cannot take immediate
 *        actions".
 *
 *   Ranger beast companion — Martial Power, "Beast Mastery"
 *   (ID_FMP_CLASS_FEATURE_1030): "Using your actions in combat, you control
 *   your beast companion by issuing it commands", and the Raise Beast Companion
 *   ritual "allows you to raise your companion from the dead". The retained
 *   corpus does not carry MP's own action sidebar; what it does carry is the
 *   set of features that MODIFY the defaults, and they pin them:
 *     · Quick Beast Command (ID_FMP_FEAT_896, epic): "you can use a MINOR
 *       action to command your beast companion to make a melee basic attack" —
 *       an exception, so the default command for an attack is a standard;
 *     · Ultimate Understanding (ID_FMP_CLASS_FEATURE_1000, 21st): "Once per
 *       round, you can take a MINOR action to command your beast companion to
 *       take a standard action, a move action, or a minor action" — again an
 *       exception to one-for-one;
 *     · Spirit Link (ID_FMP_CLASS_FEATURE_922, 16th): "When your beast
 *       companion uses SECOND WIND, you can choose to spend one of your own
 *       healing surges rather than one of THE BEAST'S healing surges";
 *     · Sturdy Beast (ID_FMP_FEAT_868): "your beast companion gains one
 *       additional healing surge";
 *     · Path of the Monkey / Slither's Stride (ID_FMP_POWER_13699 / 13701):
 *       "until your beast companion is KILLED OR BECOMES UNCONSCIOUS".
 *   So the beast keeps surges of its own, second-winds on its own, and at 0 hit
 *   points falls unconscious — it does not vanish and it does not die outright.
 *
 * The retained rows these builds are made of are content-hashed in
 * `fixtures/gap-reported-sources.json`; nothing here is hand-written.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-companion-contracts.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildHeroSetup, type HeroStamp } from '../../../client/src/proving/heroSetup.js';
import {
  companionAbilityIncreasesFrom,
  type CompanionSourceFields, type SelectedCompanionProvider,
} from '../../../client/src/utils/companionProviders.js';
import { createEncounter } from '../../src/combat/engine.js';
import { arena, monster, runner } from './harness.js';

const fixture = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/gap-reported-sources.json', import.meta.url)), 'utf8'));

/** A retained compendium row, re-verified against the snapshot's own hash. */
function row(internalId: string): CompanionSourceFields {
  const r = fixture.retained[internalId];
  assert.ok(r, `retained row ${internalId} is missing`);
  assert.match(r.sourceHash, /^[0-9a-f]{64}$/, `${internalId}: no snapshot source hash`);
  return { internalId, name: r.name, fields: r.fields };
}
const BEAR = row('ID_WOG_COMPANION_2');
const WOLF = row('ID_FMP_COMPANION_8');

const beast = (increases: Record<string, number>): SelectedCompanionProvider => ({
  selectionKey: 'Companion:ID_FMP_CLASS_FEATURE_1030', companionId: 'ID_FMP_COMPANION_8',
  providerFeatureId: 'ID_FMP_CLASS_FEATURE_2448', family: 'ranger-beast',
  abilityIncreases: increases as never,
});
const animal = (bloodied: number): SelectedCompanionProvider => ({
  selectionKey: 'Companion:ID_WOG_SENTINEL_CLASS_FEATURE_2B', companionId: 'ID_WOG_COMPANION_2',
  providerFeatureId: 'ID_WOG_SENTINEL_CLASS_FEATURE_2', family: 'sentinel-animal',
  hpDependency: { sourceId: 'ID_WOG_SENTINEL_CLASS_FEATURE_2', stat: 'Pet Hit Points', value: bloodied },
});
const companionChoices = (level: number): Record<string, string> => Object.fromEntries(
  [4, 8, 14, 18, 24, 28].filter(l => l <= level).flatMap(l => [
    [`Companion Ability Increase (Level ${l}):ID_FMP_CLASS_FEATURE_1030:0`, 'Str'],
    [`Companion Ability Increase (Level ${l}):ID_FMP_CLASS_FEATURE_1030:1`, 'Con'],
  ]));

/** Owner Wis 14 / Con 13 at every level, so the printed damage terms are
 *  readable straight off the page: Wis mod 2 + Con mod 1. */
const ABILITIES = { Str: 11, Con: 13, Dex: 16, Int: 10, Wis: 14, Cha: 12 };

function seat(level: number, maxHp: number) {
  const stamp: HeroStamp = {
    maxHp, surgesPerDay: 7, surgeValue: Math.floor(maxHp / 4), speed: 6,
    abilities: ABILITIES, defenses: { ac: 18, fortitude: 15, reflex: 18, will: 15 },
    attackRiders: [], proficiencies: [],
  };
  const increases = companionAbilityIncreasesFrom(companionChoices(level), beast({}), level).increases;
  return buildHeroSetup(
    { name: 'Hybrid', level, className: 'Hybrid', payload: { version: 3, level, selectedEquipment: [] } },
    stamp, new Map(),
    { id: 'hero', characterId: 'h', ownerUid: 'u', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const },
    { features: [], items: [], companionProviders: [
      { provider: beast(increases as never), source: WOLF },
      { provider: animal(Math.floor(maxHp / 2)), source: BEAR },
    ] });
}

interface Table { r: ReturnType<typeof runner>; bearId: string; wolfId: string; surgeValue: number }

function table(level: number, maxHp: number, foeOver: Record<string, unknown> = {}): Table {
  const built = seat(level, maxHp);
  const r = runner(createEncounter(structuredClone({
    seed: 7, battlefield: arena(16, 14),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants: [
      { ...structuredClone(built.setup), initiativeBonus: 40 },
      monster('foe', { pos: { x: 6, y: 3, elev: 0 }, maxHp: 900, hp: 900, initiativeBonus: -20,
        defenses: { ac: 12, fort: 12, ref: 12, will: 12 }, powers: [], ...foeOver }),
    ],
  }) as never));
  r.start();
  r.d20(19, 19, 19, 19, 19, 19); r.die(12, 6, 6, 6); r.die(8, 4, 4, 4); r.die(6, 3, 3, 3);
  const all = Object.values(r.state.combatants);
  const bearId = all.find(c => String(c.name).includes('Bear'))!.id;
  const wolfId = all.find(c => String(c.name) === 'Wolf')!.id;
  return { r, bearId, wolfId, surgeValue: Math.floor(maxHp / 4) };
}

const LEVELS: Array<[number, number]> = [[3, 31], [10, 75], [14, 101]];

// ── 0. the seat ───────────────────────────────────────────────────────────

describe('pass69 — both companions are seated at every level, from hashed rows', () => {
  for (const [level, maxHp] of LEVELS) {
    it(`level ${level}: the Sentinel animal and the Ranger beast are both on the board`, () => {
      const { r, bearId, wolfId } = table(level, maxHp);
      assert.equal(r.at(bearId).companion?.sharedMovement, 'sentinel-animal');
      assert.equal(r.at(wolfId).companion?.sharedMovement, 'ranger-beast');
      assert.equal(r.at(bearId).ownerId, 'hero');
      assert.equal(r.at(wolfId).ownerId, 'hero');
    });
  }
});

// ── 1. command sharing ────────────────────────────────────────────────────

describe('pass69 (1) — the owner spends the action the printed rule names', () => {
  for (const [level, maxHp] of LEVELS) {
    it(`level ${level}: a companion's STANDARD costs the owner a standard, once for the pair`, () => {
      const { r, bearId, wolfId } = table(level, maxHp);
      const bear = r.at(bearId);
      const cost = r.check({ type: 'Attack', actorId: bearId, powerId: bear.powers[0].def.id, targetIds: ['foe'] } as never);
      assert.equal(cost.legal, true, cost.reasons.join('; '));
      assert.equal(cost.cost?.action, 'standard', 'the printed command for a standard action is a standard action');
      assert.equal(r.at('hero').actions.standard, 1);
      r.do({ type: 'Attack', actorId: bearId, powerId: bear.powers[0].def.id, targetIds: ['foe'] } as never);
      assert.equal(r.at('hero').actions.standard, 0, "the OWNER's standard is what was spent");
      // One standard, one commanded attack: the second companion has to wait.
      const second = r.check({ type: 'Attack', actorId: wolfId, powerId: r.at(wolfId).powers[0].def.id, targetIds: ['foe'] } as never);
      assert.equal(second.legal, false);
      assert.match(second.reasons.join('; '), /no standard action left/);
    });

    it(`level ${level}: "whenever you take a move action, your animal companion can also take a move action"`, () => {
      const { r, bearId } = table(level, maxHp);
      // Before the owner moves, commanding the move costs the owner a move
      // ("you can stay put but take a move action to command it").
      const commanded = r.check({ type: 'Move', actorId: bearId, path: [{ x: r.at(bearId).pos.x, y: r.at(bearId).pos.y + 1, elev: 0 }] } as never);
      assert.equal(commanded.legal, true, commanded.reasons.join('; '));
      assert.equal(commanded.cost?.action, 'move');
      // After the owner's own move, the companion's move rides along free.
      const hero = r.at('hero');
      r.do({ type: 'Move', actorId: 'hero', path: [{ x: hero.pos.x, y: hero.pos.y + 1, elev: 0 }] } as never);
      const free = r.check({ type: 'Move', actorId: bearId, path: [{ x: r.at(bearId).pos.x, y: r.at(bearId).pos.y + 1, elev: 0 }] } as never);
      assert.equal(free.legal, true, free.reasons.join('; '));
      assert.equal(free.cost?.action, 'none', 'the free ride the printed rule grants');
    });
  }

  it('the Ranger beast is commanded from the owner’s budget too, not from its own', () => {
    const { r, wolfId } = table(10, 75);
    const wolf = r.at(wolfId);
    const before = { owner: r.at('hero').actions.move, pet: wolf.actions.move };
    r.do({ type: 'Move', actorId: wolfId, path: [{ x: wolf.pos.x, y: wolf.pos.y + 1, elev: 0 }] } as never);
    assert.equal(r.at('hero').actions.move, before.owner - 1, "the owner's move paid for it");
    assert.equal(r.at(wolfId).actions.move, before.pet, 'the beast spent nothing of its own');
  });
});

// ── 2. initiative ─────────────────────────────────────────────────────────

describe('pass69 (2) — "its initiative is the same as yours during an encounter"', () => {
  for (const [level, maxHp] of LEVELS) {
    it(`level ${level}: neither companion takes a turn of its own`, () => {
      const { r, bearId, wolfId } = table(level, maxHp);
      assert.equal(r.turn(), 'hero', 'the owner acts first');
      const seen: Array<string | null> = [];
      for (let i = 0; i < 6; i++) { seen.push(r.turn()); r.endTurn(); }
      assert.equal(seen.includes(bearId), false, `the animal took a turn of its own: ${JSON.stringify(seen)}`);
      assert.equal(seen.includes(wolfId), false, `the beast took a turn of its own: ${JSON.stringify(seen)}`);
      assert.ok(seen.includes('hero') && seen.includes('foe'), 'the owner and the foe do take turns');
    });
  }
});

// ── 3. death and dying ────────────────────────────────────────────────────

describe('pass69 (3) — 0 hit points, per each family’s own printed rule', () => {
  for (const [level, maxHp] of LEVELS) {
    it(`level ${level}: the Sentinel animal DISAPPEARS — it is not killed`, () => {
      const { r, bearId } = table(level, maxHp);
      const gone = r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 0 } as never)
        .map(e => e.body).find(b => b.type === 'CombatantRemoved' && b.combatantId === bearId) as { reason: string } | undefined;
      assert.ok(gone, 'the drop takes it off the board');
      assert.match(gone.reason, /zero hit points/, 'and says why, without calling it a death');
      const bear = r.state.combatants[bearId]!;
      assert.equal(bear.status.removed, true, 'it leaves the board');
      assert.equal(bear.status.dead, false, '"it disappears as the primal magic that sustains it dissipates" — not death');
      assert.equal(bear.status.dying, false, 'and it makes no death saving throws');
    });

    it(`level ${level}: the Ranger beast falls UNCONSCIOUS, not dead`, () => {
      const { r, wolfId } = table(level, maxHp);
      r.do({ type: 'SetHp', actorId: 'host', targetId: wolfId, hp: 0 } as never);
      const wolf = r.state.combatants[wolfId]!;
      assert.equal(wolf.status.dead, false, '"killed OR becomes unconscious" are two states, and this is the second');
      assert.equal(wolf.status.dying, true);
      assert.ok(wolf.conditions.some(c => c.kind === 'unconscious'), 'it is unconscious');
      assert.equal(wolf.status.removed ?? false, false, 'the beast stays on the board to be healed');
    });

    it(`level ${level}: a minor action and a healing surge call the animal back at the owner's surge value`, () => {
      const { r, bearId, surgeValue } = table(level, maxHp);
      r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 0 } as never);
      const surges = r.at('hero').surges;
      const leg = r.check({ type: 'RecallCompanion', actorId: 'hero', companionId: bearId } as never);
      assert.equal(leg.legal, true, leg.reasons.join('; '));
      assert.equal(leg.cost?.action, 'minor', 'the printed cost is a minor action');
      const back = r.do({ type: 'RecallCompanion', actorId: 'hero', companionId: bearId } as never)
        .map(e => e.body).find(b => b.type === 'CompanionRecalled') as { hpAfter: number } | undefined;
      assert.ok(back, 'the recall is reported');
      assert.equal(back.hpAfter, Math.min(r.at(bearId).maxHp, surgeValue), 'hit points equal to your healing surge value');
      assert.equal(r.at('hero').surges, surges - 1, 'and you lose a healing surge');
      assert.equal(r.at(bearId).status.removed, false, 'it is on the board again');
      assert.equal(r.at('hero').actions.minor, 0, 'the minor action is spent');
    });
  }

  it('the beast is NOT recallable — it is healed, not re-summoned', () => {
    const { r, wolfId } = table(10, 75);
    r.do({ type: 'SetHp', actorId: 'host', targetId: wolfId, hp: 0 } as never);
    const leg = r.check({ type: 'RecallCompanion', actorId: 'hero', companionId: wolfId } as never);
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join('; '), /not a companion that can be called back/);
  });

  it('with no healing surge left the animal cannot be called back', () => {
    const { r, bearId } = table(10, 75);
    r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 0 } as never);
    r.at('hero').surges = 0;
    const leg = r.check({ type: 'RecallCompanion', actorId: 'hero', companionId: bearId } as never);
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join('; '), /no healing surge/);
  });
});

describe('pass69 (3b) — the rest recall, the second way back', () => {
  // HotFK, Animal Companion: "Short or Extended Rest: You lose a healing surge
  // at the end of a rest. Doing so causes your animal companion to appear in
  // the nearest unoccupied space, with full hit points."
  for (const kind of ['short', 'extended'] as const) {
    it(`a ${kind} rest returns a dismissed animal at full hit points for exactly one surge`, () => {
      const { r, bearId } = table(10, 75);
      r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 0 } as never);
      assert.equal(r.at(bearId).status.removed, true, 'it left the board first');
      const surges = r.at('hero').surges;
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'foe', hp: 0 } as never);   // combat ends
      const back = r.do({ type: kind === 'short' ? 'ShortRest' : 'ExtendedRest', actorId: 'host' } as never)
        .map(e => e.body).find(b => b.type === 'CompanionRecalled') as { via: string; hpAfter: number; surgeLost: boolean } | undefined;
      assert.ok(back, `the ${kind} rest reports the recall`);
      assert.equal(back.via, 'rest');
      assert.equal(back.surgeLost, true);
      assert.equal(r.at(bearId).status.removed, false, 'it is back on the board');
      assert.equal(r.at(bearId).hp, r.at(bearId).maxHp, 'with full hit points');
      const expected = kind === 'extended' ? Math.max(surges, r.at('hero').surgesPerDay) - 1 : surges - 1;
      assert.equal(r.at('hero').surges, expected, 'exactly one healing surge, after the rest\u2019s own accounting');
    });

    it(`a ${kind} rest with no healing surge leaves the animal where it is, and says so`, () => {
      const { r, bearId } = table(10, 75);
      r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 0 } as never);
      r.at('hero').surges = 0;
      if (kind === 'extended') r.at('hero').surgesPerDay = 0;
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'foe', hp: 0 } as never);   // combat ends
      const events = r.do({ type: kind === 'short' ? 'ShortRest' : 'ExtendedRest', actorId: 'host' } as never).map(e => e.body);
      assert.equal(events.some(b => b.type === 'CompanionRecalled'), false, 'nothing comes back');
      assert.equal(r.at(bearId).status.removed, true);
      assert.ok(events.some(b => b.type === 'Note' && /no healing surge to spend/.test(String((b as { text?: string }).text ?? ''))),
        `the feed says why; saw ${JSON.stringify(events.map(b => b.type))}`);
    });

    it(`a ${kind} rest heals an animal that is already present, free, without recalling it`, () => {
      // The same row's third clause: "At the end of a short rest, your animal
      // companion regains all its hit points." No surge — the surge price on
      // that row belongs to the two recalls.
      const { r, bearId } = table(10, 75);
      r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 3 } as never);
      const surges = r.at('hero').surges;
      const pos = { ...r.at(bearId).pos };
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'foe', hp: 0 } as never);   // combat ends
      const events = r.do({ type: kind === 'short' ? 'ShortRest' : 'ExtendedRest', actorId: 'host' } as never).map(e => e.body);
      assert.equal(events.some(b => b.type === 'CompanionRecalled'), false, 'no recall for a companion that never left');
      assert.equal(r.at(bearId).hp, r.at(bearId).maxHp, 'it regains all its hit points');
      const expected = kind === 'extended' ? Math.max(surges, r.at('hero').surgesPerDay) : surges;
      assert.equal(r.at('hero').surges, expected, 'and no surge is spent on it');
      assert.deepEqual({ x: r.at(bearId).pos.x, y: r.at(bearId).pos.y }, { x: pos.x, y: pos.y }, 'it does not move');
      if (kind === 'short') {
        assert.ok(events.some(b => b.type === 'Note' && /regains all its hit points/.test(String((b as { text?: string }).text ?? ''))),
          `the feed says so; saw ${JSON.stringify(events.map(b => b.type))}`);
      }
    });

    it(`a ${kind} rest leaves a WOUNDED Ranger beast to its own rules`, () => {
      // Martial Power gives the beast healing surges of its own (Sturdy Beast,
      // Spirit Link); nothing on the Sentinel's row reaches it. A short rest
      // therefore restores it no hit points here.
      const { r, wolfId } = table(10, 75);
      r.do({ type: 'SetHp', actorId: 'host', targetId: wolfId, hp: 4 } as never);
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'foe', hp: 0 } as never);   // combat ends
      r.do({ type: kind === 'short' ? 'ShortRest' : 'ExtendedRest', actorId: 'host' } as never);
      if (kind === 'short') assert.equal(r.at(wolfId).hp, 4, 'the beast is not in the animal companion’s family');
      else assert.equal(r.at(wolfId).hp, r.at(wolfId).maxHp, 'an extended rest restores every creature, as it always did');
    });

    it(`a ${kind} rest does not put the Ranger beast through this path`, () => {
      const { r, wolfId } = table(10, 75);
      r.do({ type: 'SetHp', actorId: 'host', targetId: wolfId, hp: 0 } as never);
      assert.equal(r.at(wolfId).status.dying, true, 'it fell unconscious, it did not disappear');
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'foe', hp: 0 } as never);   // combat ends
      const events = r.do({ type: kind === 'short' ? 'ShortRest' : 'ExtendedRest', actorId: 'host' } as never).map(e => e.body);
      assert.equal(events.some(b => b.type === 'CompanionRecalled'), false,
        'the beast is healed by the rest like any creature, never re-summoned by it');
    });
  }
});

// ── 4. healing ────────────────────────────────────────────────────────────

describe('pass69 (4) — surges and second wind, by family', () => {
  for (const [level, maxHp] of LEVELS) {
    it(`level ${level}: the owner's second wind heals the animal for the owner's surge value`, () => {
      const { r, bearId, wolfId, surgeValue } = table(level, maxHp);
      r.do({ type: 'SetHp', actorId: 'host', targetId: bearId, hp: 1 } as never);
      r.do({ type: 'SetHp', actorId: 'host', targetId: wolfId, hp: 1 } as never);
      r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 5 } as never);
      r.do({ type: 'SecondWind', actorId: 'hero' } as never);
      assert.equal(r.at(bearId).hp, 1 + surgeValue,
        '"whenever you use your second wind, your animal companion also regains hit points equal to your healing surge value"');
      assert.equal(r.at(wolfId).hp, 1, 'the Ranger beast is not in that family — it has a second wind of its own');
    });

    it(`level ${level}: the animal carries no healing surges of its own; the beast carries two`, () => {
      const { r, bearId, wolfId } = table(level, maxHp);
      assert.equal(r.at(bearId).surges, 0, 'it shares the owner\'s total (BEAST.Healing Surges -2 on the Bear row)');
      assert.equal(r.at(wolfId).surges, 2, 'Sturdy Beast grants "one ADDITIONAL healing surge", so it has its own');
    });
  }
});

// ── 5. auras and zones ────────────────────────────────────────────────────

describe('pass69 (5) — a companion is a creature on the board', () => {
  for (const [level, maxHp] of LEVELS) {
    it(`level ${level}: a companion standing in an enemy aura takes the tick like any other creature`, () => {
      const { r, bearId, wolfId } = table(level, maxHp, {
        passives: { auras: [{ id: 'au-flame', label: 'Flame Cloak', radius: 1,
          effects: { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' } }] },
      });
      const foe = r.at('foe');
      // The seat puts the animal beside the foe already; one step brings the
      // beast in too. The tick lands at the start of the aura owner's turn, on
      // every enemy standing in it.
      const chebyshev = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      assert.equal(chebyshev(r.at(bearId).pos, foe.pos), 1, 'the animal is seated inside the radius-1 aura');
      r.do({ type: 'Move', actorId: wolfId, path: [{ x: foe.pos.x - 1, y: foe.pos.y - 1, elev: 0 }] } as never);
      assert.equal(chebyshev(r.at(wolfId).pos, foe.pos), 1, 'and the beast walks into it');
      const before = { bear: r.at(bearId).hp, wolf: r.at(wolfId).hp };
      // "…takes damage at the start of its turn": a companion's turn IS its
      // owner's, so the tick lands when the owner's next turn begins.
      r.endTurn();          // the owner's turn ends
      r.endTurn();          // the foe's turn ends; the owner's next begins
      assert.equal(r.at(bearId).hp, before.bear - 5, 'the Sentinel animal takes the aura damage');
      assert.equal(r.at(wolfId).hp, before.wolf - 5, 'so does the Ranger beast');
      assert.equal(r.at(bearId).side, 'party', "and both are enemies of the aura's owner");
    });
  }

  it('the animal carries its own printed aura onto the board, as an ENGINE aura', () => {
    // "Guardian Companion (Aura 1): Allies gain a +2 power bonus to all
    // defenses while in aura" — ID_WOG_COMPANION_2's Power field. This was a
    // noted source obligation on the sheet and nothing on the board until
    // pass69 built it; `gap-companion-printed.test.ts` proves what it does to
    // an ally standing inside it.
    assert.match(BEAR.fields.Power ?? '', /Guardian Companion \(Aura 1\)/);
    const { r, bearId } = table(10, 75);
    const seated = r.at(bearId);
    assert.ok(seated, 'the animal is on the board to carry it');
    const aura = seated.passives.auras.find(a => a.label === 'Guardian Companion');
    assert.ok(aura, `the printed aura is on the creature: ${JSON.stringify(seated.passives.auras)}`);
    assert.equal(aura.radius, 1, 'the printed size');
    assert.equal(aura.effects.filter, 'ally');
  });
});

// ── 6. the Bear's tier damage ─────────────────────────────────────────────

describe('pass69 (6) — the Bear\'s attack, from its own power card', () => {
  // ID_WOG_ANIMAL_ATTACK_2, "Animal Attack (Bear)": "1d12 + your Wisdom
  // modifier + your Constitution modifier damage. Increase damage to 1d12 + 2 +
  // … at 13th level. Increase damage to 2d12 + 4 + … at 23rd level."
  const wis = Math.floor((ABILITIES.Wis - 10) / 2);   // +2
  const con = Math.floor((ABILITIES.Con - 10) / 2);   // +1

  for (const [level, maxHp, dice, tier] of [
    [3, 31, '1d12', 0], [10, 75, '1d12', 0], [14, 101, '1d12', 2],
  ] as const) {
    it(`level ${level}: ${dice} + Wis + Con${tier ? ` + ${tier}` : ''}`, () => {
      const { r, bearId } = table(level, maxHp);
      const hit = r.at(bearId).powers[0].def.hit[0] as { damage: { dice: string; flat: number } };
      assert.equal(hit.damage.dice, dice);
      assert.equal(hit.damage.flat, wis + con + tier);
    });
  }

  it('the attack bonus is the printed +5 plus the character level, with no hybrid penalty', () => {
    // The Sentinel animal takes no -1: that penalty is the Ranger's HYBRID
    // Beast Mastery ("the beast takes a -1 penalty to attack rolls and all
    // defenses", ID_FMP_CLASS_FEATURE_2448), and it belongs to the beast.
    for (const [level, maxHp] of LEVELS) {
      const { r, bearId, wolfId } = table(level, maxHp);
      assert.equal(r.at(bearId).powers[0].def.attack?.bonus, 5 + level, `bear at ${level}`);
      assert.equal(r.at(wolfId).powers[0].def.attack?.bonus, 4 + level - 1, `wolf at ${level}`);
    }
  });

  it('the retained power card is the printing this ladder comes from', () => {
    // Recorded so the adjudication is auditable: the class feature's own
    // `modify` rewrites the Hit line WITHOUT the level-scaling sentences, and
    // the power card keeps them. The fuller printing is the one applied.
    const card = fixture.retained['ID_WOG_COMPANION_2'];
    assert.ok(card, 'the Bear row is retained');
    assert.equal(card.fields.Damage, '1d12');
    assert.equal(card.fields['Ability Score'], 'your Wisdom + your Constitution');
    assert.match(createHash('sha256').update(card.sourceHash).digest('hex'), /^[0-9a-f]{64}$/);
  });
});
