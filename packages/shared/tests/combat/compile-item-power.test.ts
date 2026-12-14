/**
 * Magic-item compiler — enhancement, critical, property and power lines of
 * an item card, each with a verdict; item powers on the bar through the PC
 * power compiler; weapon properties against what the engine honours.
 *
 * Run: npx tsx --test packages/shared/tests/combat/compile-item-power.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  compileItem, compileItemPower, critDieExprFrom, itemPowerBlocks, parseItemPowerBlock, weaponPropertiesFrom, weaponPropertyLines,
  type ItemInput,
} from '../../src/combat/compileItemPower.js';
import { familyOf } from '../../src/combat/families.js';
import type { AbilityKey, Effect } from '../../src/combat/types.js';

const FIGHTER = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const CTX = { level: 5, abilities: FIGHTER, weaponDieExpr: '1d8' };

function item(over: Partial<ItemInput> & { name: string; fields: Record<string, string> }): ItemInput {
  return { id: over.id ?? over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: over.name, fields: over.fields, enhancement: over.enhancement ?? 0, level: over.level ?? null, slot: over.slot ?? null, category: over.category ?? 'item', hasBuilderRules: over.hasBuilderRules ?? false };
}

// ── Power blocks ──────────────────────────────────────────────────────────

describe('compileItemPower — power blocks', () => {
  it('reads the head: usage, keywords and action', () => {
    const { input, usageRaw } = parseItemPowerBlock('Power (Daily ✦ Fire): Minor Action. Trigger: You hit an enemy. Effect: The target takes 1d6 fire damage.', 'Flame Blade');
    assert.equal(usageRaw, 'Daily ✦ Fire');
    assert.deepEqual(input.keywords, ['Fire']);
    assert.equal(input.actionType, 'Minor Action');
    assert.equal(input.triggerLine, 'You hit an enemy.');
    assert.equal(input.effectLine, 'The target takes 1d6 fire damage.');
    assert.equal(input.name, 'Flame Blade (power)');
  });

  it('the key\'s usage fills in when the block head has none ("Utility Power (Daily)")', () => {
    const { usageRaw } = parseItemPowerBlock('Minor Action. You regain 10 hit points.', 'Amulet', 'Daily');
    assert.equal(usageRaw, 'Daily');
  });

  it('an attack power keeps its Attack, Hit and Miss lines', () => {
    const { input } = parseItemPowerBlock('Power (Daily ✦ Lightning): Standard Action. Attack: Dexterity vs. Reflex. Hit: 2d8 lightning damage. Miss: Half damage. Effect: You shift 1 square.', 'Storm Rod');
    assert.equal(input.attackLine, 'Dexterity vs. Reflex');
    assert.equal(input.hitLine, '2d8 lightning damage.');
    assert.equal(input.missLine, 'Half damage.');
    assert.equal(input.effectLine, 'You shift 1 square.');
    assert.equal(input.computedAttackBonus, null); // Character context is supplied by compileItemPower.
  });

  it('a daily item power draws on the item-daily budget, and (S4 fix) its next-attack sentence reads', () => {
    const p = compileItemPower('Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.', 'Bracers of Archery', '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'itemDaily' });
    assert.equal(p.def.action, 'minor');
    // S4 (fix stage) moved this row's contract by design: "ignore cover on your next attack this turn when
    // using a bow or crossbow" is one use of an ignoreCover modifier under the weapon predicate — nothing noted.
    assert.deepEqual(p.notAutomated, []);
    const e = p.def.effect[0] as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(e.modifier.applies, 'ignoreCover');
    assert.equal(e.oneUse, true);
  });

  it('a consumable expends itself (S4: with its charge count and the word the bar\'s control uses)', () => {
    const p = compileItemPower('Power (Consumable): Minor Action. You drink the potion and regain 10 hit points.', 'Potion of Healing', '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 1, consume: 'drink' });
  });

  it('an at-will item power is at-will', () => {
    const p = compileItemPower('Power (At-Will • Fire): Free Action. All untyped damage dealt by this weapon changes to fire damage.', 'Flaming Weapon', '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'atWill' });
    assert.equal(p.def.action, 'free');
  });

  it('a "Use this power when you hit" block compiles to a trigger (implicit trigger)', () => {
    const p = compileItemPower('Power (Daily • Fire): Free Action. Use this power when you hit with the weapon. Deal 1d6 fire damage, and the target takes ongoing 5 fire damage (save ends).', 'Flaming Weapon', '', CTX);
    assert.equal(p.def.trigger?.when, 'hit');
    assert.equal(p.def.trigger?.actionCost, 'free');
    // The card's own "Use this power when" sentence is the trigger: nothing to note about it.
    assert.ok(!p.notAutomated.some(n => /trigger inferred/.test(n)), p.notAutomated.join(' | '));
  });

  it('splits two blocks in one field and reads the key usage', () => {
    const blocks = itemPowerBlocks({
      Power: 'Power (At-Will • Fire): Free Action. All untyped damage dealt by this weapon changes to fire damage.\rPower (Daily • Fire): Free Action. Use this power when you hit with the weapon. Deal 1d6 fire damage.',
      'Utility Power (Encounter)': 'Minor Action. You shift 1 square.',
      Property: 'not a power',
    });
    assert.equal(blocks.length, 3);
    assert.equal(blocks[2].keyUsage, 'Encounter');
    assert.match(blocks[1].text, /^Power \(Daily/);
  });
});

// ── Critical dice ─────────────────────────────────────────────────────────

describe('compileItemPower — critical lines', () => {
  it('"+1d6 damage per plus" scales with the enhancement', () => {
    assert.deepEqual(critDieExprFrom('+1d6 damage per plus', 2), { expr: '2d6', note: null });
    // S3: a typed crit die keeps its type (the engine rolls it as fire, not as untyped damage).
    assert.deepEqual(critDieExprFrom('+1d8 fire damage per plus', 3), { expr: '3d8', type: ['fire'], note: null });
    assert.deepEqual(critDieExprFrom('+1d10 damage per plus', 0), { expr: '1d10', note: null });
  });

  it('a critical line without "per plus" is flat', () => {
    assert.deepEqual(critDieExprFrom('+1d6 damage', 4), { expr: '1d6', note: null });
  });

  // ── S3 (item.critDice): the whole family, read off the real Critical lines ──

  it('"+1d8 per plus" without the word damage is still dice (Stern Mountain Totem +2)', () => {
    assert.deepEqual(critDieExprFrom('+1d8 per plus', 2), { expr: '2d8', note: null });
    assert.deepEqual(critDieExprFrom('+6d8', 6), { expr: '6d8', note: null });
  });

  it('a typed die names its type (Frost Fury Weapon +3, Symbol of the Radiant Flame +2)', () => {
    assert.deepEqual(critDieExprFrom('+1d6 cold damage per plus', 3), { expr: '3d6', type: ['cold'], note: null });
    assert.deepEqual(critDieExprFrom('+1d6 fire and radiant damage per plus', 2).type, ['fire', 'radiant']);
  });

  it('an alternate die under a scope is a predicate the engine can read (Bloodhunter Totem +1, Dragonslayer Weapon +4)', () => {
    const totem = critDieExprFrom('+1d6 damage per plus, or +1d10 damage per plus against a bloodied target', 3);
    assert.equal(totem.expr, '3d6');
    assert.deepEqual(totem.alternates, [{ expr: '3d10', when: { kind: 'target.isBloodied' } }]);
    assert.equal(totem.note, null);
    const slayer = critDieExprFrom('+4d8 damage or +4d12 damage against dragons', 4);
    assert.deepEqual(slayer.alternates, [{ expr: '4d12', when: { kind: 'target.creatureType', any: ['dragon'] } }]);
    // "while you're bloodied" is the wielder's state, not the target's (Blood Fury Weapon +3).
    const fury = critDieExprFrom("+1d8 damage per plus, or +1d12 damage per plus while you're bloodied", 2);
    assert.deepEqual(fury.alternates?.[0].when, { kind: 'self.bloodied' });
  });

  it('a scope the predicate grammar cannot read stays a note, never a silent alternate (Banishing Spellblade +3)', () => {
    const c = critDieExprFrom('+1d6 damage per plus, or +1d8 per plus when used as an implement for an arcane power', 3);
    assert.equal(c.expr, '3d6');
    assert.equal(c.alternates, undefined);
    assert.match(c.note ?? '', /^critical: /);
    assert.equal(familyOf(c.note ?? ''), 'item.critDice');
  });

  it('what follows the dice is read by the rider grammar (Unforgettable Cudgel +2, Avalanche Hammer +1)', () => {
    const c = critDieExprFrom('+1d6 damage per plus, and the target is dazed (save ends)', 1);
    assert.equal(c.expr, '1d6');
    assert.deepEqual(c.riders, [{ kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' }]);
    assert.equal(c.note, null);
    const hammer = critDieExprFrom('+1d10 damage per plus, and the target is knocked prone.', 2);
    assert.equal(hammer.expr, '2d10');
    assert.deepEqual(hammer.riders, [{ kind: 'knockProne', who: 'target' }]);
  });

  it('a line with no dice is all riders (Earth-Wrought Hammer +3, Jagged Weapon +4)', () => {
    const c = critDieExprFrom('The target is knocked prone.', 2);
    assert.equal(c.expr, null);
    assert.deepEqual(c.riders, [{ kind: 'knockProne', who: 'target' }]);
    assert.equal(c.note, null);
    const jagged = critDieExprFrom('Ongoing 10 damage (save ends)', 4);
    assert.deepEqual(jagged.riders, [{ kind: 'ongoing', amount: 10, type: 'untyped', who: 'target' }]);
  });

  it("a rider the grammar only half reads keeps its dice and fails loud (Avalanche's Wake Totem +4)", () => {
    const c = critDieExprFrom('+1d6 damage per plus, and you push the target 1 square per plus.', 4);
    assert.equal(c.expr, '4d6');
    assert.deepEqual(c.riders, [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }]);
    assert.match(c.note ?? '', /per plus/);
  });

  it('"None" is nothing to roll and nothing to say; "See Special" fails loud (Blacksmelt Weapon +3, Lesser Shadowbane +6)', () => {
    assert.deepEqual(critDieExprFrom('None', 3), { expr: null, note: null });
    assert.deepEqual(critDieExprFrom('', 3), { expr: null, note: null });
    assert.match(critDieExprFrom('See Special', 6).note ?? '', /^critical dice:/);
  });

  it('an ability modifier multiplied by the enhancement is not expressible and is not lost (Graceful Weapon +2)', () => {
    const c = critDieExprFrom('+ Dexterity modifier damage x2', 2);
    assert.equal(c.expr, null);
    assert.equal(c.riders, undefined);
    assert.match(c.note ?? '', /^critical dice:/);
  });
});

// ── Weapon properties ─────────────────────────────────────────────────────

describe('compileItemPower — weapon properties', () => {
  it('S4: every property the flags carry is the engine\'s; one no rule claims is still noted', () => {
    // The contract moved by design: versatile, defensive, thrown, load, small and stout are read from the
    // item data now (`weaponPropertiesFrom`), so they are no longer "weapon property: X" notes.
    const lines = weaponPropertyLines('Longsword', { Properties: 'Versatile' });
    assert.equal(lines[0].verdict, 'automated');
    const axe = weaponPropertyLines('Greataxe', { Properties: 'High Crit' });
    assert.equal(axe[0].verdict, 'automated');
    const brutal = weaponPropertyLines('Execution axe', { Properties: 'Brutal 2, High Crit' });
    assert.deepEqual(brutal.map(l => l.verdict), ['automated', 'automated']);
    // "Mounted" is a homebrew property with no rule in the compendium's weapon table: fail loud.
    const odd = weaponPropertyLines('Lance of the Steppes', { Properties: 'Mounted, small, versatile' });
    assert.deepEqual(odd.map(l => l.verdict), ['noted', 'automated', 'automated']);
    assert.equal(odd[0].family, 'item.weaponProperty');
    assert.equal(odd[0].note, 'weapon property: mounted');
  });
});

// ── Whole items ───────────────────────────────────────────────────────────

describe('compileItem — whole cards', () => {
  it('Bracers of Archery: the property is the stamp\'s (rider rules), the power is on the bar and (S4 fix) automated', () => {
    const c = compileItem(item({
      name: 'Bracers of Archery', level: 6, slot: 'Arms', hasBuilderRules: true,
      fields: { Property: 'Gain a +2 item bonus to damage rolls when attacking with a bow or crossbow.', Power: 'Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.' },
    }), CTX);
    assert.equal(c.powers.length, 1);
    assert.equal(c.property?.verdict, 'automated');
    assert.equal(c.property?.lines[0].via, 'builder');
    // S4 (fix stage) moved this row's contract by design: the daily's sentence reads now (lIaMPYTE).
    assert.equal(c.verdict, 'automated');
    assert.ok(c.lines.some(l => l.kind === 'itemPower' && l.verdict === 'automated'));
  });

  it('Bracers of Archery without rule nodes: the property compiles to a damage modifier scoped to bows and crossbows (S2a)', () => {
    const c = compileItem(item({ name: 'Bracers of Archery', fields: { Property: 'Gain a +2 item bonus to damage rolls when attacking with a bow or crossbow.' } }), CTX);
    assert.equal(c.verdict, 'automated');
    assert.equal(c.lines[0].verdict, 'automated');
    assert.deepEqual(c.property?.modifiers, [{ source: 'Bracers of Archery', applies: 'damage', type: 'item', value: 2, predicate: { kind: 'weaponGroup', any: ['bow', 'crossbow'] } }]);
  });

  it('Flaming Weapon +1: enhancement (stamp), critical (engine), two powers', () => {
    const c = compileItem(item({
      name: 'Flaming Weapon', enhancement: 1, category: 'item',
      fields: {
        Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 fire damage',
        Power: 'Power (At-Will • Fire): Free Action. All untyped damage dealt by this weapon changes to fire damage. Another free action returns the damage to normal.\rPower (Daily • Fire): Free Action. Use this power when you hit with the weapon. Deal 1d6 fire damage, and the target takes ongoing 5 fire damage (save ends).',
      },
    }), CTX);
    assert.equal(c.critDieExpr, '1d6');
    assert.equal(c.powers.length, 2);
    assert.equal(c.lines[0].via, 'stamp');
    assert.equal(c.lines[1].via, 'engine');
    assert.equal(c.lines[1].verdict, 'automated');
    assert.deepEqual(c.powers[1].def.usage, { kind: 'itemDaily' });
  });

  it('a Vicious Weapon +2 rolls 2d12 on a crit', () => {
    const c = compileItem(item({ name: 'Vicious Weapon', enhancement: 2, fields: { Enhancement: '+2 attack rolls and damage rolls', Critical: '+1d12 damage per plus' } }), CTX);
    assert.equal(c.critDieExpr, '2d12');
    assert.equal(c.verdict, 'automated');
  });

  it("Frost Fury Weapon +1: a typed crit die with an alternate under the wielder's own state (S3)", () => {
    const c = compileItem(item({
      name: 'Frost Fury Weapon', enhancement: 1, category: 'weapon',
      fields: {
        Enhancement: '+1 attack rolls and damage rolls',
        Critical: "+1d6 cold damage per plus, or +1d10 cold damage per plus while you're bloodied",
      },
    }), CTX);
    assert.equal(c.critDieExpr, '1d6');
    assert.deepEqual(c.critDieType, ['cold']);
    assert.deepEqual(c.critAlternates, [{ expr: '1d10', type: ['cold'], when: { kind: 'self.bloodied' } }]);
    assert.equal(c.critRiders, undefined);
    // The Critical line is the engine's, whole: nothing about it is noted.
    const crit = c.lines.find(l => l.text.startsWith('Critical:'));
    assert.equal(crit?.verdict, 'automated');
    assert.equal(crit?.via, 'engine');
    assert.equal(c.verdict, 'automated');
  });

  it('Avalanche Hammer +1: the crit rider rides on CompiledItem, not in a note (S3)', () => {
    const c = compileItem(item({
      name: 'Avalanche Hammer', enhancement: 1, category: 'weapon',
      fields: { Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d10 damage per plus, and the target is knocked prone.' },
    }), CTX);
    assert.equal(c.critDieExpr, '1d10');
    assert.deepEqual(c.critRiders, [{ kind: 'knockProne', who: 'target' }]);
    assert.deepEqual(c.notAutomated, []);
    assert.equal(c.verdict, 'automated');
  });

  it('S4: a weapon whose properties the data reads is automated; an unread property is still noted', () => {
    const sword = compileItem(item({ name: 'Longsword', category: 'weapon', fields: { Properties: 'Versatile', Group: 'Heavy Blade', Damage: '1d8' } }), CTX);
    assert.equal(sword.verdict, 'automated');
    assert.deepEqual(sword.notAutomated, []);
    const axe = compileItem(item({ name: 'Greataxe', category: 'weapon', fields: { Properties: 'High Crit', Group: 'Axe', Damage: '1d12' } }), CTX);
    assert.equal(axe.verdict, 'automated');
    const homebrew = compileItem(item({ name: 'Flying Spin Kick', category: 'weapon', fields: { Properties: 'Flying', Group: 'Unarmed', Damage: '1d10' } }), CTX);
    assert.equal(homebrew.verdict, 'noted');
    assert.deepEqual(homebrew.notAutomated, ['weapon property: flying']);
  });

  it('a property the residual policy classifies is no play effect with its rule', () => {
    const c = compileItem(item({ name: 'Cloak of the Bard', fields: { Property: 'You can speak and understand Elven.' } }), CTX);
    assert.equal(c.verdict, 'noPlayEffect');
    assert.equal(c.lines[0].rule, 1);
  });

  it('every line names its source item', () => {
    const c = compileItem(item({ name: 'Odd Ring', fields: { Property: 'The ring hums.', Power: 'Power (Daily): Minor Action. You shift 2 squares.' } }), CTX);
    assert.ok(c.lines.every(l => l.source === 'Odd Ring'));
    assert.ok(c.lines.length >= 2);
  });

  it('a card with nothing to compile has no lines and is automated', () => {
    const c = compileItem(item({ name: 'Plain Cloak', fields: { Gold: '10' } }), CTX);
    assert.deepEqual(c.lines, []);
    assert.equal(c.verdict, 'automated');
  });
});

// ── S4: consumables on the bar, and the weapon data ───────────────────────
// The consumable cards the compendium prints — potions, alchemical items,
// whetstones, poisons, ammunition — with their usage, their charge count and
// the word the bar's control says; and `weaponPropertiesFrom`, which builds the
// engine's WeaponInfo flags out of the item's own Properties and Range fields.

describe('S4 — item.consumableUsage: the consumable cards', () => {
  it('Potion of Healing (heroic tier): drunk, one charge, a surge spent for a flat amount', () => {
    const p = compileItemPower('Power (Consumable • Healing): Minor Action. Drink this potion and spend a healing surge. Instead of the hit points you would normally regain, you regain 10 hit points.', 'Potion of Healing', '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 1, consume: 'drink' });
    assert.equal(p.def.action, 'minor');
    // The fix stage: "instead of the hit points you would normally regain" is the surge's VALUE withheld,
    // not a second heal on top — and nothing on the card is left over.
    assert.deepEqual(p.def.effect, [
      { kind: 'consume', what: 'potion', who: 'self' },
      // 0.8.308: every heal on a HEALING-keyword card carries `allowUnconscious` (RC p.87), where it used to
      // be stamped on seven leader powers by name. It steers the brain's target choice, so a dying ally is
      // now a creature this potion may be poured into — which is what 0.8.307's DrinkPotion.targetId allows.
      { kind: 'heal', surge: true, noHitPoints: true, who: 'self', allowUnconscious: true },
      { kind: 'heal', amount: 10, who: 'self', allowUnconscious: true },
    ]);
    assert.deepEqual(p.notAutomated, []);
  });

  it("Alchemist's Fire: the one-line attack block is the card's attack, not prose to throw away", () => {
    const p = compileItemPower('Power (Consumable • Fire): Standard Action. Make an attack: Area burst 1 within 10; +4 vs. Reflex; on a hit, deal 1d6 fire damage; on miss, deal half damage.', "Alchemist's Fire", '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 1 });
    assert.deepEqual(p.def.area, { kind: 'areaBurst', size: 1, within: 10 });
    assert.deepEqual(p.def.attack, { vs: 'ref', bonus: 4, kind: 'area' });
    assert.deepEqual(p.def.hit, [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'], halfOnMiss: true } }]);
    assert.deepEqual(p.notAutomated, []);
  });

  it('Augmenting Whetstone (level 6): a consumable that hands the weapon an enhancement for the encounter', () => {
    const p = compileItemPower('Power (Consumable): Minor Action. Touch this whetstone to a melee or ranged weapon you hold. The weapon gains a +2 enhancement bonus on attack rolls and damage rolls until the end of the encounter.', 'Augmenting Whetstone', '', CTX);
    // The fix stage: touching it to a weapon is the same consume family as applying an oil (the engine picks
    // the main hand); the enhancement is a standing modifier, NOT a next-hit rider, so it stays beside the
    // consume rather than inside it.
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 1, consume: 'apply' });
    assert.deepEqual(p.def.effect.map(e => e.kind), ['consume', 'modifier', 'modifier']);
    assert.deepEqual(p.def.effect[0], { kind: 'consume', what: 'other', applyTo: 'weapon', who: 'self' });
    assert.deepEqual(p.notAutomated, []);
  });

  it('Bloodroot Poison (heroic tier): the charge is APPLIED to a weapon, and the rider rides the next hit', () => {
    const p = compileItemPower('Power (Consumable * Poison): Minor Action. You apply the poison to your melee weapon or one piece of your ammunition. During this encounter, the next creature you hit with a weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends).', 'Bloodroot Poison', '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 1, consume: 'apply' });
    // The fix stage: the next-hit sentence is the consume's RIDERS, read by the grammar (the engine no longer
    // folds whatever follows a consume), and "During this encounter" is the window, not a leftover.
    assert.equal(p.def.effect.length, 1, JSON.stringify(p.def.effect));
    const c = p.def.effect[0] as Extract<Effect, { kind: 'consume' }>;
    assert.deepEqual({ kind: c.kind, what: c.what, applyTo: c.applyTo, who: c.who }, { kind: 'consume', what: 'poison', applyTo: 'weapon', who: 'self' });
    assert.deepEqual(c.riders?.map(r => r.kind), ['damage', 'condition']);
    assert.deepEqual(p.notAutomated, []);
  });

  it("Alchemist's Essence Ammunition: the same block with no verb, and an attack bonus the sheet must resolve", () => {
    const p = compileItemPower("Power (Consumable * Varies): Standard Action. Area burst 1 within weapon range (creatures in the burst) The item's level + 3 vs. Reflex Hit: The target takes 1d6 damage of the chosen type. Miss: Half damage.", "Alchemist's Essence Ammunition", '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 1 });
    assert.equal(p.def.attack?.vs, 'ref');
    assert.deepEqual(p.def.hit, [{ kind: 'damage', damage: { dice: '1d6', type: [], halfOnMiss: true } }]);
    // "The item's level + 3" is not a number the compiler can resolve: it says so instead of guessing 0.
    assert.ok(p.notAutomated.includes('no computed attack bonus — the sheet could not resolve this attack'), p.notAutomated.join(' | '));
  });

  it('a charge count printed on the card is read ("this flask holds 3 charges")', () => {
    const p = compileItemPower('Power (Consumable): Minor Action. This flask holds 3 charges. You drink the elixir.', 'Elixir of Invisibility', '', CTX);
    assert.deepEqual(p.def.usage, { kind: 'consumable', charges: 3, consume: 'drink' });
  });

  it('Bracers of Archery (heroic tier): the DAILY item power still draws on the item-daily budget', () => {
    const c = compileItem(item({
      name: 'Bracers of Archery', level: 6, slot: 'Arms', hasBuilderRules: true,
      fields: {
        Property: 'Gain a +2 item bonus to damage rolls when attacking with a bow or crossbow.',
        Power: 'Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.',
      },
    }), CTX);
    assert.deepEqual(c.powers[0].def.usage, { kind: 'itemDaily' });
    assert.equal(c.property?.verdict, 'automated');
    // The fix stage (lIaMPYTE): the daily itself reads — ignore cover, one use, this turn, bows and crossbows.
    const e = c.powers[0].def.effect[0] as Extract<Effect, { kind: 'modifier' }>;
    assert.equal(e.kind, 'modifier');
    assert.equal(e.modifier.applies, 'ignoreCover');
    assert.equal(e.oneUse, true);
    assert.equal(e.duration, 'thisTurn');
    assert.deepEqual(e.modifier.predicate, { kind: 'weaponGroup', any: ['bow', 'crossbow'] });
    assert.deepEqual(c.powers[0].notAutomated, []);
    assert.ok(c.lines.filter(l => l.kind === 'itemPower').every(l => l.verdict === 'automated'), JSON.stringify(c.lines));
  });
});

describe('S4 — item.weaponProperty: WeaponInfo built from the compendium item', () => {
  it('Dagger: light thrown off Dexterity, an off-hand weapon, and the printed 5/10 range', () => {
    assert.deepEqual(weaponPropertiesFrom({ Properties: 'Light Thrown, Off-hand', Range: '5/10', Damage: '1d4', Group: 'Light Blade', 'Hands Required': 'One-Handed' }), {
      properties: ['light thrown', 'off-hand'], lightThrown: true, offHand: true, ranged: { normal: 5, long: 10 },
    });
  });

  it('Bastard sword: versatile — one-handed, +1 damage in two hands (PH p.218)', () => {
    assert.deepEqual(weaponPropertiesFrom({ Properties: 'Versatile', Damage: '1d10', 'Hands Required': 'One-Handed' }), { properties: ['versatile'], versatile: true });
  });

  it('Hand Crossbow: load free, and a ranged weapon own 10/20', () => {
    assert.deepEqual(weaponPropertiesFrom({ Properties: 'Load Free', Range: '10/20', 'Hands Required': 'One-Handed' }), {
      properties: ['load free'], load: 'free', ranged: { normal: 10, long: 20 },
    });
  });

  it('Urgrosh: defensive (+1 AC with another melee weapon in hand) and stout (treat as two-handed); "-" is no range', () => {
    assert.deepEqual(weaponPropertiesFrom({ Properties: 'Defensive, Stout', Range: '-', Damage: '1d12', 'Hands Required': 'One-Handed' }), {
      properties: ['defensive', 'stout'], defensive: true, stout: true,
    });
  });

  it('Trident: heavy thrown off Strength, versatile, and the short 3/6 throw', () => {
    assert.deepEqual(weaponPropertiesFrom({ Properties: 'Heavy Thrown, Versatile', Range: '3/6', Damage: '1d8', 'Hands Required': 'One-Handed' }), {
      properties: ['heavy thrown', 'versatile'], heavyThrown: true, versatile: true, ranged: { normal: 3, long: 6 },
    });
  });

  it('Craghammer: "Brutal" with no number takes it from the Full Text; a two-handed weapon says so', () => {
    const crag = weaponPropertiesFrom({ Properties: 'Versatile, Brutal', 'Full Text': "Craghammer Properties: Versatile (...). Brutal 2 (A brutal weapon's minimum damage is higher...).", 'Hands Required': 'One-Handed' });
    assert.equal(crag.brutal, 2);
    const pick = weaponPropertiesFrom({ Properties: 'High Crit, Small', 'Hands Required': 'Two-Handed' });
    assert.deepEqual(pick, { properties: ['high crit', 'small'], highCrit: true, small: true, twoHanded: true });
  });
});

// ── S8b (Phase 8): the long tail — items, the named cards ─────────────────
// Every card below is the compendium's own item entry, its fields pasted whole
// (`npx tsx scripts/qa-tmp/s8b-item.mts "<name>" -f`), compiled end to end through `compileItem`. The "\r" inside a
// field value is the compendium's own line break — it is what prints as "Minor Action.Effect:" with no space — so
// the text here is the text the audit reads. Each family below carries at least one NEGATIVE: a spelling beside the
// family's own that must stay noted, so the rule is keyed to the phrase and not to the card.

describe('S8b — the long tail: items', () => {
  const notes = (c: ReturnType<typeof compileItem>): string[] => c.lines.filter(l => l.verdict === 'noted').map(l => l.note ?? '');

  // ── The block head: a keyed usage, the head-less action word, the action printed twice ──

  describe('S8b — items: the power block head in every spelling', () => {
    it('Justice\'s Edge: "Minor Action.<CR>Effect: …" under the "Utility Power (Daily)" key is a minor-action item daily; the Property is the negative', () => {
      const c = compileItem(item({
        name: "Justice's Edge", enhancement: 5, category: 'item',
        fields: {
          Special: "Justice's Edge can be used as a holy symbol of Bahamut. It adds its enhancement bonus to attack rolls and damage rolls and the extra damage its property grants (if applicable) when used in this manner. You gain no weapon proficiency bonus to attack rolls when using Justice's Edge as an implement.",
          Critical: '+5d6 radiant damage',
          Property: 'Your radiant powers deal 1d10 extra radiant damage when used through this weapon.',
          Enhancement: '+5 attack rolls and damage rolls',
          'Utility Power (Daily)': 'Minor Action.\rEffect: You and each ally within 10 squares of you gain a +5 power bonus to Fortitude, Reflex, and Will until the end of your next turn.',
        },
      }), CTX);
      const p = c.powers[0];
      assert.equal(p.def.action, 'minor');
      assert.deepEqual(p.def.usage, { kind: 'itemDaily' });
      // 0.8.365 (lane R2's Oxford-comma list): "Fortitude, Reflex, and Will" is one bonus to the three defenses (it was split
      // in two), for the user and each ally within 10 squares.
      assert.deepEqual(p.def.effect.map(e => e.kind), ['defenseBonus']);
      const bonus = p.def.effect[0] as Extract<Effect, { kind: 'defenseBonus' }>;
      assert.deepEqual([...bonus.which].sort(), ['fort', 'ref', 'will']);
      assert.equal(bonus.who, 'eachAllyOrSelfWithin10');
      assert.deepEqual(p.notAutomated, []);
      assert.equal(c.lines.find(l => l.kind === 'itemPower')?.verdict, 'automated');
      // The negative: the Property's "when used through this weapon" is a scope on a power SOURCE, not the item
      // power's own qualifier — it stays noted with its family.
      assert.deepEqual(notes(c), ['Your radiant powers when used through this weapon']);
    });

    it('Iron Hand Anvil Breaker: "Move Action.<CR>Effect: …" is a move action on the encounter clock; the next-attack sentence is the negative', () => {
      const c = compileItem(item({
        name: 'Iron Hand Anvil Breaker', level: 2, category: 'item',
        fields: { 'Utility Power (Encounter)': 'Move Action.\rEffect: You move up to half your speed. The next melee attack you make this turn deals 1d6 extra damage.' },
      }), CTX);
      const p = c.powers[0];
      assert.equal(p.def.action, 'move');
      assert.deepEqual(p.def.usage, { kind: 'encounter' });
      // Nothing about the head is noted; the standing "next melee attack this turn" packet is the gap that remains.
      assert.deepEqual(notes(c), ['The next melee attack this turn']);
    });

    it('Cloak of Arne: "Utility Power * Encounter: No Action." reads its usage after the asterisk — no "usage not understood"', () => {
      const c = compileItem(item({
        name: 'Cloak of Arne', slot: 'Neck', category: 'item', hasBuilderRules: true,
        fields: {
          Power: "Utility Power * Encounter: No Action. Trigger: You fail a saving throw made against the effects of one of Rasmus's attacks. Effect: You save. You can choose to lose a healing surge, and if you do, you do not expend this power.",
          Property: 'You gain a +2 item bonus to all defenses against attacks made by Rasmus.',
        },
      }), CTX);
      const p = c.powers[0];
      assert.deepEqual(p.def.usage, { kind: 'encounter' });
      assert.equal(p.def.action, 'none');
      assert.equal(p.def.trigger?.when, 'saveFailed');
      assert.ok(!p.notAutomated.some(n => /usage/i.test(n)), p.notAutomated.join(' | '));
      // The negatives on the same card: "You save" (a saving throw the engine does not hand out) and the power that
      // does not expend itself both stay noted.
      assert.deepEqual(p.notAutomated, ['You save', 'if you do, you do not expend this power']);
    });

    it('Wand of Orcus: "Free Action. Free Action." is ONE free action, and the second one is not a note', () => {
      const c = compileItem(item({
        name: 'Wand of Orcus', enhancement: 6, category: 'item', hasBuilderRules: true,
        fields: {
          Power: "Power (Daily • Arcane, Psychic): Standard Action. You can use legion's hold (wizard 29).\rPower (Encounter • Necrotic): Free Action. Free Action. You can use this power when you attack an enemy with the Wand. On a miss, the target takes necrotic damage equal to its bloodied value. When you hit, the target is reduced to 0 hit points (resistance or immunity to necrotic damage does not apply).",
          Critical: '+6d6 damage',
          Property: 'You can speak and understand the Abyssal language and read the Barazhad script.',
          Enhancement: '+6 attack rolls and damage rolls',
        },
      }), CTX);
      assert.equal(c.powers.length, 2);
      assert.equal(c.powers[0].def.action, 'standard');
      const necrotic = c.powers[1];
      assert.equal(necrotic.def.action, 'free');
      assert.deepEqual(necrotic.def.usage, { kind: 'encounter' });
      // 0.8.331 (lanes items-owed-1003 + rogue-warlord-1003, merged): "when you attack an enemy with the Wand" had read as an
      // ENEMY attacking the owner (a free-action trigger that fired on every swing at the wielder). It is now the owner's
      // OWN attack through this wand (`usedPower` + `fromAttack`, the own-item weapon marker), and the head is no longer noted.
      assert.ok(!necrotic.notAutomated.some(n => /you attack an enemy with the Wand/i.test(n)), necrotic.notAutomated.join(' | '));
      assert.equal(necrotic.def.trigger?.when, 'usedPower', JSON.stringify(necrotic.def.trigger));
      assert.ok(necrotic.def.trigger?.filter?.fromAttack && (necrotic.def.trigger?.filter?.weaponName ?? []).length > 0, JSON.stringify(necrotic.def.trigger?.filter));
      assert.ok(!necrotic.notAutomated.some(n => /free action/i.test(n)), necrotic.notAutomated.join(' | '));
      // The negative: what the card says AFTER the doubled action word is still read and still fails loud.
      assert.ok(necrotic.notAutomated.some(n => /reduced to 0 hit points/.test(n)), necrotic.notAutomated.join(' | '));
    });
  });

  // ── The alchemical attack bonus written as the item's own level ──

  describe('S8b — items: "The item\'s level + 3 vs. Reflex" resolves against the card\'s level', () => {
    const ESSENCE_SPECIAL = 'When this item is created, the alchemist chooses acid, cold, fire, lightning, or poison.  The item gains that keyword, and all damage dealt by the item is of that damage type.';

    it("Alchemist's Essence (Level 1): level 1 + 3 = +4 vs. Reflex, area burst 1 within 10, 1d6 with half on a miss", () => {
      const c = compileItem(item({
        name: "Alchemist's Essence (Level 1)", level: 1, category: 'item',
        fields: {
          Power: "Power (Consumable * Varies): Standard Action.\rArea burst 1 within 10 (creatures in the burst)\rThe item's level + 3 vs. Reflex\rHit: The target takes 1d6 damage of the chosen type.\rMiss: Half damage.",
          Special: ESSENCE_SPECIAL,
        },
      }), CTX);
      const p = c.powers[0];
      assert.deepEqual(p.def.attack, { vs: 'ref', bonus: 4, kind: 'area' });
      assert.deepEqual(p.def.area, { kind: 'areaBurst', size: 1, within: 10 });
      assert.deepEqual(p.def.hit, [{ kind: 'damage', damage: { dice: '1d6', type: [], halfOnMiss: true } }]);
      // The negative: the damage TYPE chosen when the item was made is not on the card, and stays noted.
      assert.deepEqual(notes(c), ['of the chosen type']);
    });

    it("Alchemist's Essence (Level 6): the same line on a level-6 card is +9", () => {
      const c = compileItem(item({
        name: "Alchemist's Essence (Level 6)", level: 6, category: 'item',
        fields: {
          Power: "Power (Consumable * Varies): Standard Action.\rArea burst 1 within 10 (creatures in the burst)\rThe item's level + 3 vs. Reflex\rHit: The target takes 2d6 damage of the chosen type.\rMiss: Half damage.",
          Special: ESSENCE_SPECIAL,
        },
      }), CTX);
      assert.deepEqual(c.powers[0].def.attack, { vs: 'ref', bonus: 9, kind: 'area' });
      assert.deepEqual(c.powers[0].def.hit, [{ kind: 'damage', damage: { dice: '2d6', type: [], halfOnMiss: true } }]);
    });

    it("Alchemist's Essence Ammunition (Level 12): +15, and the block still reads with the ammunition's own delivery", () => {
      const c = compileItem(item({
        name: "Alchemist's Essence Ammunition (Level 12)", level: 12, category: 'item',
        fields: {
          Power: "Power (Consumable * Varies): Standard Action.\rArea burst 1 within weapon range (creatures in the burst)\rThe item's level + 3 vs. Reflex\rHit: The target takes 3d6 damage of the chosen type.\rMiss: Half damage.",
          Special: ESSENCE_SPECIAL,
        },
      }), CTX);
      assert.deepEqual(c.powers[0].def.attack, { vs: 'ref', bonus: 15, kind: 'area' });
      assert.deepEqual(notes(c), ['of the chosen type']);
    });

    it('Tethercord (level 13): a PRINTED number wins over the level (+17, not 13 + 3)', () => {
      const c = compileItem(item({
        name: 'Tethercord (level 13)', level: 13, category: 'item',
        fields: { Power: 'Power (Consumable): Standard Action. Make an attack: Ranged 5/10; +17 vs. Reflex; the target cannot move more than 3 squares from the space it occupies when it is hit (save ends).' },
      }), CTX);
      assert.deepEqual(c.powers[0].def.attack, { vs: 'ref', bonus: 17, kind: 'ranged' });
      // The negative: the tether itself is a restriction the engine has no condition for, and it stays noted.
      assert.deepEqual(notes(c), ['the target cannot move more than 3 squares from the space it occupies when it is hit (save ends)']);
    });
  });

  // ── "with this weapon" as a qualifier, "during this encounter" as the clock ──

  describe('S8b — items: "with this weapon" and the encounter clock', () => {
    it('Weapon of Accuracy +1 (Ranged): a one-use +2 attack modifier that lasts the encounter — the whole card automated', () => {
      const c = compileItem(item({
        name: 'Weapon of Accuracy +1 (Ranged)', level: 3, enhancement: 1, category: 'item',
        fields: {
          Power: 'Utility Power (Encounter): Minor Action. Effect: You gain a +2 power bonus to your next attack roll with this weapon during this encounter.',
          Critical: '+1d6 damage',
          Enhancement: '+1 attack rolls and damage rolls',
        },
      }), CTX);
      assert.equal(c.verdict, 'automated');
      const p = c.powers[0];
      assert.deepEqual(p.def.usage, { kind: 'encounter' });
      const e = p.def.effect[0] as Extract<Effect, { kind: 'modifier' }>;
      assert.equal(e.modifier.applies, 'attack');
      assert.equal(e.modifier.value, 2);
      assert.equal(e.oneUse, true);
      assert.equal(e.duration, 'encounter');
      assert.deepEqual(c.notAutomated, []);
    });

    it('Quicksilver Blade +1: "You score a critical hit with this weapon" is the crit trigger, and the move action comes back', () => {
      const c = compileItem(item({
        name: 'Quicksilver Blade +1', level: 2, enhancement: 1, category: 'item', hasBuilderRules: true,
        fields: {
          Power: 'Power (Daily): Free Action. Trigger: You score a critical hit with this weapon. Effect: You gain a move action that you must use before the end of your turn.',
          Critical: '+1d6 damage per plus',
          Property: "You gain an item bonus to initiative checks equal to the blade's enhancement bonus.",
          Enhancement: '+1 attack rolls and damage rolls',
        },
      }), CTX);
      assert.equal(c.verdict, 'automated');
      assert.equal(c.powers[0].def.trigger?.when, 'crit');
      assert.deepEqual(c.powers[0].def.effect, [{ kind: 'regainAction', action: 'move', who: 'self' }]);
      assert.deepEqual(c.notAutomated, []);
    });

    it('Flesh Seeker +1 (the negative): the same three words inside "against that target" do NOT automate the line', () => {
      const c = compileItem(item({
        name: 'Flesh Seeker +1', level: 2, enhancement: 1, category: 'item',
        fields: {
          Power: 'Power (Encounter): Free Action. Use when you hit an enemy with this weapon. You gain a +1 power bonus on your next attack against that target with this weapon.',
          Critical: '+1d6 damage',
          Enhancement: '+1 attack rolls and damage rolls',
        },
      }), CTX);
      // The qualifier alone buys nothing: the bonus is scoped to ONE target, which the modifier grammar cannot
      // express yet, and the "Use when you hit" head is a trigger the block did not lift. Both stay noted.
      assert.deepEqual(notes(c), [
        'Use when you hit an enemy with this weapon',
        'You gain a +1 power bonus on your next attack against that target with this weapon',
      ]);
      assert.deepEqual(c.lines.filter(l => l.verdict === 'noted').map(l => l.family), ['trigger.selfAttack', 'modifier.permanentScoped']);
    });
  });

  // ── none.light (rule 1): the light an item gives off ──

  describe('S8b — items: none.light, the light an item gives off (rule 1)', () => {
    it("Champion of the Light's Blessing (level 3): both light sentences are no play effect under rule 1; the aura is the negative", () => {
      const c = compileItem(item({
        name: "Champion of the Light's Blessing (level 3)", level: 3, category: 'item', hasBuilderRules: true,
        fields: {
          Power: 'Power (At-Will): Minor Action. You emit bright light in a 5-square radius. As a minor action, you can stop emitting light.\rPower (Daily • Healing): Minor Action. An ally within 5 squares of you can spend a healing surge, and that ally gains a +1 item bonus to saving throws until the end of the encounter.',
          Property: 'Aura of Protection From Dark Forces: An Aura such that you and adjacent allies gain 2 points of armor class and +2 saving throw against attacks from creatures vulnerable to Radiant. \r\t\tAlso the champion of the light visibly glows to the forces of darkness he is protected against.',
        },
      }), CTX);
      const light = c.lines.filter(l => l.family === 'none.light');
      assert.deepEqual(light.map(l => l.verdict), ['noPlayEffect', 'noPlayEffect']);
      assert.deepEqual(light.map(l => l.rule), [1, 1]);
      assert.deepEqual(light.map(l => l.note), ['You emit bright light in a 5-square radius', 'As a minor action, you can stop emitting light']);
      // The negative: the aura on the same card is a real play effect this session does not yet build, so it is
      // noted with its own family, never swept in with the light.
      const aura = c.lines.find(l => l.family === 'stance.aura');
      assert.equal(aura?.verdict, 'noted');
      assert.equal(aura?.rule, undefined);
      // And the daily beside the at-will still compiles whole.
      assert.deepEqual(c.powers[1].def.effect.map(e => e.kind), ['heal', 'modifier']);
      assert.deepEqual(c.powers[1].notAutomated, []);
    });
  });

  // ── none.stampRestated (rule 3): the Enhancement line said twice ──

  describe('S8b — items: none.stampRestated, the enhancement the stamp already applies (rule 3)', () => {
    it('Fochlucan Bandore +1: "As an implement, it grants a +1 enhancement bonus…" restates the stamp', () => {
      const c = compileItem(item({
        name: 'Fochlucan Bandore', level: 3, enhancement: 1, slot: 'Off-hand', category: 'item',
        fields: {
          Power: 'Power (Daily): Standard Action. Use this power during a short rest. At the end of the short rest, one ally who remained within 20 squares of you during the rest gains a +1 power bonus to weapon damage rolls until the end of his or her next short rest or extended rest.\rSong of Rest: The power bonus equals +2.',
          Critical: '+1d6 damage',
          Property: 'Bards can use this item as an implement for bard powers and bard paragon path powers. As an implement, it grants a +1 enhancement bonus to attack rolls and damage rolls, and it deals 1d6 extra damage on a critical hit.',
          Enhancement: '+1 attack rolls and damage rolls',
        },
      }), CTX);
      const restated = c.lines.find(l => l.family === 'none.stampRestated');
      assert.equal(restated?.verdict, 'noPlayEffect');
      assert.equal(restated?.rule, 3);
      assert.equal(restated?.note, 'As an implement, it grants a +1 enhancement bonus to attack rolls and damage rolls, and it deals 1d6 extra damage on a critical hit.');
      // Who may wield it is the builder's business (rule 2), and the Enhancement line itself is the stamp's.
      assert.equal(c.lines.find(l => l.family === 'none.builderSide')?.rule, 2);
      assert.equal(c.lines[0].via, 'stamp');
    });

    it('Doss Lute +2: the same sentence at +2 is the same family (a phrase family, not a card)', () => {
      const c = compileItem(item({
        name: 'Doss Lute', level: 7, enhancement: 2, slot: 'Off-hand', category: 'item',
        fields: {
          Power: "Power (Daily): Standard Action. Use this power during a short rest. At the end of the short rest, choose yourself or an ally who remained within 20 squares of you during the rest. Until the end of that character's next short rest or extended rest, he or she gains a +1 power bonus to saving throws.\rSong of Rest: The power bonus equals +2.",
          Critical: '+2d6 damage',
          Property: 'Bards can use this item as an implement for bard powers and bard paragon path powers. As an implement, it grants a +2 enhancement bonus to attack rolls and damage rolls, and it deals 2d6 extra damage on a critical hit.',
          Enhancement: '+2 attack rolls and damage rolls',
        },
      }), CTX);
      const restated = c.lines.find(l => l.family === 'none.stampRestated');
      assert.equal(restated?.verdict, 'noPlayEffect');
      assert.equal(restated?.rule, 3);
    });

    it('Warsoul Weapon +1 (the negative): a Property "+2 item bonus to initiative checks" is a real bonus, not a restatement', () => {
      const c = compileItem(item({
        name: 'Warsoul Weapon +1', level: 3, enhancement: 1, category: 'item', hasBuilderRules: true,
        fields: {
          Power: 'Power (Daily): Immediate Interrupt. Trigger: An enemy adjacent to you shifts. Effect: Make a melee basic attack with this weapon against the triggering enemy.',
          Special: 'Only a warforged character can use this weapon. It is always a component weapon.',
          Critical: '+1d6 damage',
          Property: 'You gain a +2 item bonus to initiative checks.',
          Enhancement: '+1 attack rolls and damage rolls',
        },
      }), CTX);
      assert.equal(c.verdict, 'automated');
      assert.equal(c.lines.some(l => l.family === 'none.stampRestated'), false);
      assert.equal(c.property?.verdict, 'automated');
    });
  });

  // ── none.outOfCombat (rule 1): the poison put in food ──

  describe('S8b — items: none.outOfCombat, the ingested poison (rule 1)', () => {
    it('Bloodroot Poison (heroic tier): the applied block is play; the block poured "into a drink or onto a plate of food" is rule 1', () => {
      const c = compileItem(item({
        name: 'Bloodroot Poison (heroic tier)', level: 1, category: 'item',
        fields: { Power: 'Power (Consumable * Poison): Minor Action. You apply the poison to your melee weapon or one piece of your ammunition. During this encounter, the next creature you hit with a weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends).\rPower (Consumable * Poison): Minor Action. You pour the poison into a drink or onto a plate of food. The first creature to consume the food or drink within the next hour is dazed until the end of its next extended rest.' },
      }), CTX);
      // The negative, on the card's own first block: poison APPLIED to a weapon is in play — a consume with the
      // next hit's riders, automated, never rule 1.
      const applied = c.powers[0].def.effect[0] as Extract<Effect, { kind: 'consume' }>;
      assert.deepEqual({ what: applied.what, applyTo: applied.applyTo }, { what: 'poison', applyTo: 'weapon' });
      assert.deepEqual(applied.riders?.map(r => r.kind), ['damage', 'condition']);
      assert.equal(c.lines[0].verdict, 'automated');
      // The second block is the dinner table: both sentences are no play effect under rule 1.
      const residual = c.lines.filter(l => l.verdict === 'noPlayEffect');
      assert.deepEqual(residual.map(l => l.family), ['none.outOfCombat', 'none.outOfCombat']);
      assert.deepEqual(residual.map(l => l.rule), [1, 1]);
      assert.equal(residual[0].note, 'into a drink or onto a plate of food');
    });

    it('Myconid Essence: the same shape on another poison — the pour is rule 1, the 24-hour penalty is the negative', () => {
      const c = compileItem(item({
        name: 'Myconid Essence', level: 12, category: 'item',
        fields: { Power: 'Utility Power (Consumable • Poison): Minor Action. Effect: You pour the essence into a drink or onto a plate of food. Within the next hour, the first creature to consume the food or drink takes a –4 penalty to Strength-based ability checks, Strength-based skill checks, and Strength-based damage rolls for 24 hours.' },
      }), CTX);
      const pour = c.lines.find(l => l.note === 'You pour the essence into a drink or onto a plate of food');
      assert.equal(pour?.verdict, 'noPlayEffect');
      assert.equal(pour?.family, 'none.outOfCombat');
      assert.equal(pour?.rule, 1);
      // The negative: the penalty the drinker takes is a modifier the grammar half reads, and it fails loud rather
      // than riding the pour into the residual.
      assert.ok(notes(c).some(n => /-4 penalty to Strength-based ability checks/.test(n)), notes(c).join(' | '));
    });
  });

  // ── The honesty fix: "half damage" that is not a Miss line's restatement ──

  describe('S8b — items: "half damage" is only restated on a Miss line', () => {
    it('Potion of Spectral Form: attacks that "deal half damage" are a real effect — NOTED, never residual', () => {
      const c = compileItem(item({
        name: 'Potion of Spectral Form', level: 5, category: 'item',
        fields: { 'Power (Poison * Consumable)': 'Minor Action. \rYou become insubstantial and gain phasing until the end of your next turn. While insubstantial, all attacks made by you deal half damage except those that deal force or psychic damage, and you take half damage from all attacks except those that deal force or psychic damage.' },
      }), CTX);
      const half = c.lines.filter(l => /half damage/.test(l.note ?? ''));
      assert.deepEqual(half.map(l => l.verdict), ['noted', 'noted']);
      assert.deepEqual(half.map(l => l.rule), [undefined, undefined]);
      assert.deepEqual(half.map(l => l.family), ['condition.invisibleHidden', 'reaction.reduceDamage']);
      // What the grammar does read on the same card still lands: phasing until the end of the next turn.
      assert.deepEqual(c.powers[0].def.effect, [{ kind: 'moveMode', mode: 'phasing', duration: 'eont', who: 'self' }]);
    });

    it("Alchemist's Essence (Level 11) (the negative): a Miss line that says only \"Half damage.\" is still the swing's own half, and nothing is noted for it", () => {
      const c = compileItem(item({
        name: "Alchemist's Essence (Level 11)", level: 11, category: 'item',
        fields: {
          Power: "Power (Consumable * Varies): Standard Action.\rArea burst 1 within 10 (creatures in the burst)\rThe item's level + 3 vs. Reflex\rHit: The target takes 3d6 damage of the chosen type.\rMiss: Half damage.",
          Special: 'When this item is created, the alchemist chooses acid, cold, fire, lightning, or poison.  The item gains that keyword, and all damage dealt by the item is of that damage type.',
        },
      }), CTX);
      assert.deepEqual(c.powers[0].def.hit, [{ kind: 'damage', damage: { dice: '3d6', type: [], halfOnMiss: true } }]);
      assert.deepEqual(c.powers[0].def.miss, []);
      assert.equal(notes(c).some(n => /half damage/i.test(n)), false);
    });
  });

  // ── The soulfangs stay honest: a gap this session leaves is a gap ──

  describe('S8b — items: the soulfangs are noted, not residual', () => {
    it('Roused Spirit Soulfang (level 2): the standing bonus and the damage that cannot be reduced both fail loud', () => {
      const c = compileItem(item({
        name: 'Roused Spirit Soulfang (level 2)', level: 2, category: 'item',
        fields: { Power: "Power (Consumable): Minor Action. Until you remove this soulfang, you gain a +2 power bonus to attack rolls and a +2 power bonus to damage rolls with spirit's shield or spirit's fangs and you take damage equal to half your healing surge value at the start of your turn or if you remove the soulfang on the turn you use it. Damage caused by this soulfang cannot be reduced by any means." },
      }), CTX);
      assert.equal(c.verdict, 'noted');
      assert.deepEqual(c.lines.map(l => l.verdict), ['noted', 'noted']);
      assert.deepEqual(c.lines.map(l => l.family), ['attack.rollBonusOnThis', 'damage.unreducible']);
      // The negative that matters for the residual: neither line carries a rule, so neither can be published as
      // "no play effect" — a soulfang is a gap Phase 8 leaves open, and it says so.
      assert.deepEqual(c.lines.map(l => l.rule), [undefined, undefined]);
      assert.equal(c.lines[1].note, 'Damage caused by this soulfang cannot be reduced by any means');
    });
  });
});
