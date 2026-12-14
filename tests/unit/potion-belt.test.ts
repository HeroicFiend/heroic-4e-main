/**
 * The potions a sheet BOUGHT reach the delve's potion control (pass69 epic
 * delve, GAP-2). heroSetup compiled each carried potion as a consumable power
 * on the bar but left `PcSetup.consumables` empty, so `DrinkPotion` answered
 * "no such potion" for a level-30 hero standing there with two epic potions.
 * Only the potions the host granted at a potion-room clear were drinkable.
 *
 * The belt is derived from the compiled power — never re-parsed from the card —
 * and carries that power's id, so the bar and the belt are two controls on one
 * object. The engine spends both when either is used
 * (packages/shared/tests/combat/gap-epic-potion.test.ts covers that half).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { createEncounter, execute, propose } from '../../packages/shared/src/combat/engine.ts';
import { arenaSetup } from '../../packages/shared/src/proving/sim.ts';

const sources = JSON.parse(readFileSync(fileURLToPath(
  new URL('../../packages/shared/tests/combat/fixtures/gap-epic-sources.json', import.meta.url)), 'utf8'));

function retained(internalId: string): { name: string; level: number | null; fields: Record<string, string> } {
  const entry = sources.entries[internalId];
  assert.ok(entry, `retained row ${internalId} is missing`);
  return entry.row;
}

const stamp: HeroStamp = {
  maxHp: 228, surgesPerDay: 18, surgeValue: 60, speed: 6,
  abilities: { Str: 28, Con: 24, Dex: 14, Int: 12, Wis: 15, Cha: 10 },
  defenses: { ac: 41, fortitude: 50, reflex: 41, will: 41 },
  proficiencies: [],
};
const seat = { id: 'hero', characterId: 'c-30', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };

function seatWith(items: Array<{ id: string; internalId: string; quantity?: number }>) {
  return buildHeroSetup(
    { name: 'Epic', level: 30, className: 'Fighter', payload: { version: 3, level: 30, selectedEquipment: [] } },
    stamp, new Map(), seat,
    {
      features: [],
      items: items.map(({ id, internalId, quantity }) => {
        const row = retained(internalId);
        return {
          id, name: row.name, slot: null, enhancement: 0, level: row.level ?? null,
          category: 'item', fields: row.fields, hasBuilderRules: false,
          ...(quantity != null ? { quantity } : {}),
        };
      }),
    },
  );
}

describe('the sheet’s potions reach the belt', () => {
  const built = seatWith([
    { id: 'i-recovery', internalId: 'ID_FMP_MAGIC_ITEM_1136' },
    { id: 'i-life', internalId: 'ID_FMP_MAGIC_ITEM_1137' },
  ]);

  it('both potions are on the belt as well as on the bar', () => {
    const belt = built.setup.consumables ?? [];
    assert.equal(belt.length, 2, `observed ${JSON.stringify(belt)}`);
    const bar = built.setup.powers.filter(p => p.usage.kind === 'consumable');
    assert.equal(bar.length, 2);
    // One object, two controls: the ids agree, so the engine can spend both.
    assert.deepEqual(belt.map(c => c.id).sort(), bar.map(p => p.id).sort());
  });

  it('the belt entry carries the kind and amount the retained text prints', () => {
    const recovery = (built.setup.consumables ?? []).find(c => c.name.startsWith('Potion of Recovery'));
    assert.ok(recovery, 'the potion of recovery is on the belt');
    // "spend a healing surge. Instead of the hit points you would normally
    // regain, you regain 50 hit points."
    assert.equal(recovery.kind, 'potionHealing');
    assert.equal(recovery.amount, 50);
    assert.equal(recovery.uses, 1);
  });

  it('a potion whose printed effect is not compiled says so rather than pretending', () => {
    const life = (built.setup.consumables ?? []).find(c => c.name.startsWith('Potion of Life'));
    assert.ok(life);
    assert.equal(life.kind, 'other');
    assert.equal(life.amount, 0);
    assert.ok(built.notAutomated.some(n => /Potion of Life.*restores nothing/.test(n.text)),
      `expected a noted line for the uncompiled potion; saw ${JSON.stringify(built.notAutomated.map(n => n.text).slice(0, 8))}`);
  });

  it('a stack of potions is a stack of uses on the belt AND on the card', () => {
    const stacked = seatWith([{ id: 'i-recovery', internalId: 'ID_FMP_MAGIC_ITEM_1136', quantity: 3 }]);
    assert.equal((stacked.setup.consumables ?? [])[0]?.uses, 3);
    const card = stacked.setup.powers.find(p => p.usage.kind === 'consumable');
    assert.equal((card?.usage as { charges?: number } | undefined)?.charges, 3,
      'the card counts the same stack — `usesAtSetup` seeds usesLeft from charges');
  });

  it('drinking one of a stack of three leaves two on both controls', () => {
    const stacked = seatWith([{ id: 'i-recovery', internalId: 'ID_FMP_MAGIC_ITEM_1136', quantity: 3 }]);
    const beltId = (stacked.setup.consumables ?? [])[0]!.id;
    let state = createEncounter(arenaSetup(69, [structuredClone(stacked.setup)], [],
      undefined, { exploration: true }) as never);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' } as never).state;
    state = execute(state, { type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 100 } as never).state;
    const drink = propose(state, { type: 'DrinkPotion', actorId: 'hero', consumableId: beltId } as never);
    assert.equal(drink.legal, true, drink.reasons.join('; '));
    state = execute(state, { type: 'DrinkPotion', actorId: 'hero', consumableId: beltId } as never).state;

    const hero = state.combatants.hero as unknown as {
      consumables: Array<{ id: string; uses: number }>;
      powers: Array<{ def: { id: string }; expended?: boolean; usesLeft?: number }>;
    };
    assert.equal(hero.consumables.find(c => c.id === beltId)?.uses, 2, 'two potions left on the belt');
    const card = hero.powers.find(p => p.def.id === beltId);
    assert.equal(card?.usesLeft, 2, 'and two on the power-bar card');
    assert.equal(card?.expended ?? false, false, 'the card is not expended while the stack holds');
    assert.equal(propose(state, { type: 'DrinkPotion', actorId: 'hero', consumableId: beltId } as never).legal, true,
      'the next one can still be drunk');
  });

  it('the LAST of a stack expends the card and empties the belt', () => {
    const stacked = seatWith([{ id: 'i-recovery', internalId: 'ID_FMP_MAGIC_ITEM_1136', quantity: 3 }]);
    const beltId = (stacked.setup.consumables ?? [])[0]!.id;
    let state = createEncounter(arenaSetup(69, [structuredClone(stacked.setup)], [],
      undefined, { exploration: true }) as never);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' } as never).state;
    for (let i = 0; i < 3; i++) {
      state = execute(state, { type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 100 } as never).state;
      state = execute(state, { type: 'DrinkPotion', actorId: 'hero', consumableId: beltId } as never).state;
    }
    const hero = state.combatants.hero as unknown as {
      consumables: Array<{ id: string; uses: number }>;
      powers: Array<{ def: { id: string }; expended?: boolean; usesLeft?: number }>;
    };
    assert.equal(hero.consumables.find(c => c.id === beltId)?.uses, 0);
    assert.equal(hero.powers.find(p => p.def.id === beltId)?.expended, true);
    assert.equal(propose(state, { type: 'DrinkPotion', actorId: 'hero', consumableId: beltId } as never).legal, false);
  });

  it('a hero carrying no consumables gets no belt at all', () => {
    const bare = buildHeroSetup(
      { name: 'Epic', level: 30, className: 'Fighter', payload: { version: 3, level: 30, selectedEquipment: [] } },
      stamp, new Map(), seat, { features: [], items: [] });
    assert.equal(bare.setup.consumables, undefined);
  });
});
