/**
 * GAP hunt — four-hero epic delve stress run (pass69).
 *
 * GAP-2: the potions a sheet BOUGHT never become engine consumables. All four
 * level-30 heroes carried a Potion of Recovery (L25) and a Potion of Life
 * (L30); heroSetup compiled each as a `consumable` power on the bar, but left
 * `PcSetup.consumables` empty, so the delve's own DrinkPotion command answers
 * "no such potion" for a hero standing there with two epic potions in the bag.
 * Only the potions the host hands out at a potion-room clear (GrantItem) are
 * drinkable that way.
 *
 * Observed in rules-compiler/pass69-epic-delve.md (probe table, "The delve's
 * DrinkPotion command sees the potions the sheet bought"), 2026-09-11:
 * 4 of 4 heroes — `DrinkPotion legal=false (no such potion); the sheet carries
 * 2 consumable power(s)`. The power-bar route still works: UsePower on the
 * compiled Potion of Life healed 50.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { arena, encounter, monster, pc, power, runner } from './harness.js';
import { propose } from '../../src/combat/engine.js';

const sources = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/gap-epic-sources.json', import.meta.url)), 'utf8'));

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
      .map(k => [k, sortDeep((value as Record<string, unknown>)[k])]));
  }
  return value;
}

function retained(internalId: string): any {
  const entry = sources.entries[internalId];
  assert.ok(entry, `retained row ${internalId} is missing from gap-epic-sources.json`);
  const hash = createHash('sha256').update(JSON.stringify(sortDeep(entry.row))).digest('hex');
  assert.equal(hash, entry.sha256, `retained row ${internalId} changed (content hash)`);
  return entry.row;
}

/** A level-30 hero carrying the two epic potions the pass69 sheets carried,
 *  seated the way heroSetup now seats them: a consumable power on the bar AND
 *  a belt entry sharing that power's id. `beltless` reproduces the shape the
 *  gap hunt observed, for the negative control. */
function epicHeroWithSheetPotions(opts: { beltless?: boolean } = {}) {
  const life = retained('ID_FMP_MAGIC_ITEM_1137');
  const recovery = retained('ID_FMP_MAGIC_ITEM_1136');
  // The amounts are the ones the retained Power text prints: the potion of
  // recovery spends a surge and restores 50; the potion of life's own clause
  // ("restored to life at 50 hit points") is a revival the compiler does not
  // express, so it reaches the belt as an inert `other`.
  const belt = [
    { id: 'potion-recovery', name: recovery.name, kind: 'potionHealing' as const, amount: 50, uses: 1, inHand: true }, // 0.8.317 r2: in hand
    { id: 'potion-life', name: life.name, kind: 'other' as const, amount: 0, uses: 1 },
  ];
  return pc('hero', {
    level: 30, maxHp: 228, surges: 18, surgeValue: 60,
    abilities: { str: 28, con: 24, dex: 14, int: 12, wis: 15, cha: 10 },
    defenses: { ac: 41, fort: 50, ref: 41, will: 41 },
    ...(opts.beltless ? {} : { consumables: belt }),
    powers: [
      power({ id: 'potion-recovery', name: recovery.name, action: 'minor', usage: { kind: 'consumable', charges: 1 } as never, kind: 'utility',
        area: { kind: 'personal' } as never, targets: { count: 'self', filter: 'self' } as never,
        effect: [{ kind: 'heal', surge: true, who: 'self', noHitPoints: true }, { kind: 'heal', amount: 50, who: 'self' }] as never }),
      power({ id: 'potion-life', name: life.name, action: 'minor', usage: { kind: 'consumable', charges: 1 } as never, kind: 'utility',
        area: { kind: 'personal' } as never, targets: { count: 'self', filter: 'self' } as never }),
    ],
  });
}

describe('GAP-2 — the epic potions on the sheet are invisible to DrinkPotion', () => {
  it('positive control: a potion the host grants is drinkable', () => {
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [epicHeroWithSheetPotions(), monster('foe', { pos: { x: 6, y: 2, elev: 0 } })],
    }));
    r.start();
    r.do({ type: 'GrantItem', actorId: 'host', targetId: 'hero',
      consumable: { id: 'granted-potion', name: 'Healing Potion', kind: 'potionHealing', amount: 30, uses: 1, inHand: true } } as never);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 80 } as never);
    const leg = propose(r.state, { type: 'DrinkPotion', actorId: 'hero', consumableId: 'granted-potion' } as never);
    assert.equal(leg.legal, true, `granted potion should be drinkable; reasons ${leg.reasons.join('; ')}`);
  });

  it('the sheet\'s potions do reach the power bar', () => {
    const hero = epicHeroWithSheetPotions();
    const consumables = hero.powers.filter(p => (p.usage as { kind?: string }).kind === 'consumable');
    assert.equal(consumables.length, 2, 'both epic potions compile as consumable powers');
    assert.deepEqual(consumables.map(p => p.name).sort(),
      ['Potion of Life (epic tier)', 'Potion of Recovery (epic tier)']);
  });

  // GAP-2 (attempted fix): heroSetup left PcSetup.consumables empty, so
  // DrinkPotion answered "no such potion" for a hero carrying two epic potions.
  it('a hero carrying a sheet potion can drink it with DrinkPotion', () => {
    const hero = epicHeroWithSheetPotions();
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [hero, monster('foe', { pos: { x: 6, y: 2, elev: 0 } })],
    }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 80 } as never);
    const belt = (r.state.combatants.hero as unknown as { consumables?: Array<{ id: string }> }).consumables ?? [];
    assert.ok(belt.length > 0, `expected the sheet's potions on the belt; observed ${JSON.stringify(belt)}`);
    const leg = propose(r.state, { type: 'DrinkPotion', actorId: 'hero', consumableId: 'potion-recovery' } as never);
    assert.equal(leg.legal, true, `expected legal; observed reasons ${leg.reasons.join('; ')}`);
  });

  it('the potion heals what its retained text prints, and is spent exactly once', () => {
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [epicHeroWithSheetPotions(), monster('foe', { pos: { x: 6, y: 2, elev: 0 } })],
    }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 80 } as never);
    const before = r.state.combatants.hero.surges;
    r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'potion-recovery' } as never);
    const hero = r.state.combatants.hero as unknown as {
      hp: number; surges: number; consumables: Array<{ id: string; uses: number }>;
      powers: Array<{ def: { id: string }; expended?: boolean; usesLeft?: number }>;
    };
    assert.equal(hero.hp, 130, 'the potion of recovery restores the 50 its text prints');
    assert.equal(hero.surges, before - 1, 'and spends the healing surge it asks for');
    assert.equal(hero.consumables.find(x => x.id === 'potion-recovery')?.uses, 0, 'the belt entry is spent');
    // One object, two controls: the card on the bar is spent with it.
    const card = hero.powers.find(p => p.def.id === 'potion-recovery');
    assert.equal(card?.expended, true, 'the same potion cannot also be used from the power bar');
    assert.equal(propose(r.state, { type: 'DrinkPotion', actorId: 'hero', consumableId: 'potion-recovery' } as never).legal,
      false, 'and it cannot be drunk twice');
  });

  it('using the potion from the POWER BAR spends the belt entry too', () => {
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [epicHeroWithSheetPotions(), monster('foe', { pos: { x: 6, y: 2, elev: 0 } })],
    }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 80 } as never);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'potion-recovery' } as never);
    const hero = r.state.combatants.hero as unknown as { consumables: Array<{ id: string; uses: number }> };
    assert.equal(hero.consumables.find(x => x.id === 'potion-recovery')?.uses, 0);
    assert.equal(propose(r.state, { type: 'DrinkPotion', actorId: 'hero', consumableId: 'potion-recovery' } as never).legal, false);
  });

  it('negative control: without the belt the potion control is still blind', () => {
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [epicHeroWithSheetPotions({ beltless: true }), monster('foe', { pos: { x: 6, y: 2, elev: 0 } })],
    }));
    r.start();
    const leg = propose(r.state, { type: 'DrinkPotion', actorId: 'hero', consumableId: 'potion-recovery' } as never);
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /no such potion/.test(x)), leg.reasons.join('; '));
  });
});
