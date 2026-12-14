/**
 * GAP HUNT (pass69) — probe group 7: leader healing from the printed cards.
 *
 * SOURCE-BACKED. Both cards are compiled through compilePcPower from their
 * retained printed fields (fixtures/gap-healing-sources.json, fetched
 * 2026-09-11 from the read-only compendium mirror):
 *
 *   Healing Word — ID_FMP_POWER_1455, PHB, Cleric/Druid feature power.
 *     Action Type: "Minor Action"; Attack Type: "Close burst 5 (10 at 11th
 *     level, 15 at 21st level)"; Target: "You or one ally in the burst";
 *     Effect: "The target can spend a healing surge and regain 1d6 additional
 *     hit points."; Special: "You can use this power twice per encounter, but
 *     only once per round."
 *   Inspiring Word — ID_FMP_POWER_1590, PHB, Warlord feature power, the same
 *     shape with Target "You or one ally in burst".
 *
 * What Healing Word already has an accepted receipt for — the recipient's
 * choice, which sheet pays the surge, the zero-surge preflight, Healer's Lore's
 * +Wisdom — is rules-compiler/pass63-leader-healing.md. That ground is cited
 * and guarded lightly here; the NEW probes are the burst's reach, line of
 * effect, and the two places Healer's Lore must NOT reach.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-leader.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, ev, monster, pc, runner, type Modifier, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, rangeLineForLevel } from '../../src/combat/compilePcPower.js';
import { cardFromSource, source } from './gap-healing-sources.js';

const CLERIC = { str: 13, con: 12, dex: 10, int: 11, wis: 18, cha: 16 };
const WARLORD = { str: 18, con: 13, dex: 11, int: 12, wis: 10, cha: 16 };

/** The canonical modifier featureOverrides.ts builds for Healer's Lore at
 *  Wisdom 18 (id "cf:Healer's Lore:healing"). */
const HEALERS_LORE: Modifier = {
  id: "cf:Healer's Lore:healing", source: "Healer's Lore", applies: 'healing', type: 'untyped', value: 4,
  predicate: { kind: 'and', all: [{ kind: 'keyword', any: ['healing'] }, { kind: 'power.class', any: ['cleric'] }] },
};

function healingWord(level = 1): PowerDef {
  return compilePcPower(cardFromSource('ID_FMP_POWER_1455', { className: 'Cleric', level }), { abilities: CLERIC, level } as never).def;
}
function inspiringWord(level = 1): PowerDef {
  return compilePcPower(cardFromSource('ID_FMP_POWER_1590', { className: 'Warlord', level }), { abilities: WARLORD, level } as never).def;
}

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

describe('pass69 probe 7 — Healing Word and Inspiring Word, compiled from the printed cards', () => {
  it('the retained printed fields are the ones under test', () => {
    const hw = source('ID_FMP_POWER_1455').fields;
    assert.equal(hw['Action Type'], 'Minor Action');
    assert.match(hw['Attack Type'], /^Close burst 5\b/);
    assert.equal(hw['Target'], 'You or one ally in the burst');
    assert.match(hw['Effect'], /The target can spend a healing surge and regain 1d6 additional hit points\./);
    assert.match(hw['Special'], /twice per encounter, but only once per round/);
  });

  it('Healing Word compiles to a minor action, close burst 5, you-or-one-ally, twice per encounter', () => {
    const p = healingWord(1);
    assert.equal(p.action, 'minor');
    assert.deepEqual(p.area, { kind: 'closeBurst', size: 5 });
    assert.equal(p.targets.filter, 'allyOrSelf');
    assert.deepEqual(p.usage, { kind: 'encounter', uses: 2 });
    assert.deepEqual(p.keywords, ['healing']);
    // 0.8.308: `who: 'target'` is whoever the card was aimed at — its own Target line admits the caster,
    // and the heal no longer has to be forced to 'ally' and rescued by a self-targeting special case.
    assert.deepEqual(p.effect, [{ kind: 'heal', surge: true, dice: '1d6', who: 'target', allowUnconscious: true }]);
  });

  it('the card heals the RECIPIENT’s surge value from the RECIPIENT’s sheet, plus the printed d6', () => {
    // SOURCE-BACKED; the fuller receipt is pass63-leader-healing.md.
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, className: 'cleric', abilities: CLERIC, initiativeBonus: 20, powers: [healingWord()], surges: 8, surgeValue: 6 }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, surges: 9, surgeValue: 9, maxHp: 39 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'fighter', 30); // 39 -> 9
    r.die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['fighter'] });
    const healed = ev(events, 'Healed');
    assert.equal(healed.targetId, 'fighter');
    assert.equal(healed.amount, 13, 'the fighter’s surge value 9 plus the d6 of 4');
    assert.equal(r.at('fighter').surges, 8, 'the recipient pays the surge');
    assert.equal(r.at('cleric').surges, 8, 'the healer pays nothing');
  });

  it('"You or one ally in the burst" reaches the user itself', () => {
    // SOURCE-BACKED. The user's own squares are not in a close burst, but the
    // printed target line names them (ENGINE-SEMANTICS Session E).
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, className: 'cleric', abilities: CLERIC, initiativeBonus: 20, powers: [healingWord()], surges: 8, surgeValue: 6 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'cleric', 20);
    const legality = r.check({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['cleric'] });
    assert.equal(legality.legal, true, legality.reasons.join('; '));
    r.die(6, 3);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['cleric'] });
    assert.equal(ev(events, 'Healed').targetId, 'cleric');
  });

  it('an ally six squares away is outside the printed close burst 5 and the refusal says so', () => {
    // SOURCE-BACKED — the reach the card prints, enforced.
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, className: 'cleric', abilities: CLERIC, initiativeBonus: 20, powers: [healingWord()], surges: 8, surgeValue: 6 }),
      pc('near', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 10 }),   // 5 squares: inside
      pc('far', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 9 }),     // 6 squares: outside
      monster('orc', { pos: { x: 10, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'near', 10); hurt(r, 'far', 10);
    assert.equal(r.check({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['near'] }).legal, true);
    const legality = r.check({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['far'] });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.join('; ').length > 0, legality.reasons.join('; '));
  });

  it('a wall between the leader and the ally puts the ally outside the burst (line of effect)', () => {
    // SOURCE-BACKED power, direct-setup battlefield. RC: a burst fills only the
    // squares with line of effect from its origin.
    const board = arena(12, 12, { blocked: ['1,4', '2,4', '3,4'] });
    const r = runner(encounter({ battlefield: board, combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, className: 'cleric', abilities: CLERIC, initiativeBonus: 20, powers: [healingWord()], surges: 8, surgeValue: 6 }),
      pc('walled', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 10, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'walled', 10);
    const legality = r.check({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['walled'] });
    assert.equal(legality.legal, false, 'three squares away but behind a wall');
  });

  it("Healer's Lore adds Wisdom when the cleric's own card lets the ally spend a surge", () => {
    // SOURCE-BACKED. Accepted receipt: pass63-leader-healing.md (14 = surge
    // value 6 + d6 4 + Wisdom 4). Guarded here so the two exclusions below
    // are measured against a bonus that is demonstrably live.
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, className: 'cleric', abilities: CLERIC, initiativeBonus: 20, powers: [healingWord()], surges: 8, surgeValue: 6, modifiers: [HEALERS_LORE] }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, surges: 9, surgeValue: 6, maxHp: 39 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'fighter', 30);
    r.die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: healingWord().id, targetIds: ['fighter'] });
    assert.equal(ev(events, 'Healed').amount, 14);
  });

  it("Healer's Lore does not reach a potion the cleric pours down an ally", () => {
    // SOURCE-BACKED potion (ID_FMP_MAGIC_ITEM_1138) + the canonical modifier.
    // Printed trigger: "with one of your cleric powers that has the healing
    // keyword" — a consumable is not one of the cleric's powers.
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, className: 'cleric', abilities: CLERIC, initiativeBonus: 20, powers: [healingWord()], surges: 8, surgeValue: 6, modifiers: [HEALERS_LORE] }),
      pc('fighter', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, surges: 9, surgeValue: 6, maxHp: 39 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'fighter', 30);
    r.do({ type: 'GrantItem', actorId: 'host', targetId: 'cleric', consumable: { id: 'potion-r1', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1, inHand: true } });
    const events = r.do({ type: 'DrinkPotion', actorId: 'cleric', consumableId: 'potion-r1', targetId: 'fighter' });
    assert.equal(ev(events, 'Healed').amount, 10, 'the printed 10, with no +4');
  });

  it("Healer's Lore does not reach a warlord's Inspiring Word even when the modifier is on the sheet", () => {
    // SOURCE-BACKED. The predicate demands power.class 'cleric'; Inspiring Word
    // compiles with className 'warlord'.
    const iw = inspiringWord(1);
    assert.equal(iw.className, 'warlord');
    const r = runner(encounter({ combatants: [
      pc('warlord', { pos: { x: 2, y: 2, elev: 0 }, className: 'warlord', abilities: WARLORD, initiativeBonus: 20, powers: [iw], surges: 8, surgeValue: 6, modifiers: [HEALERS_LORE] }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, surges: 9, surgeValue: 6, maxHp: 39 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    hurt(r, 'fighter', 30);
    r.die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'warlord', powerId: iw.id, targetIds: ['fighter'] });
    assert.equal(ev(events, 'Healed').amount, 10, 'surge value 6 + the d6 of 4, and nothing else');
  });

  it('Inspiring Word carries the Martial keyword and the same twice-per-encounter budget', () => {
    const p = inspiringWord(1);
    assert.equal(p.action, 'minor');
    assert.deepEqual(p.area, { kind: 'closeBurst', size: 5 });
    assert.deepEqual(p.usage, { kind: 'encounter', uses: 2 });
    assert.deepEqual(p.keywords.slice().sort(), ['healing', 'martial']);
  });

  it('the burst grows with the printed level line: 10 squares at 11th level', () => {
    // SOURCE-BACKED. The retained card prints
    //   "Attack Type: Close burst 5 (10 at 11th level, 15 at 21st level)".
    // OBSERVED: areaFrom (compilePcPower.ts) reads the first number out of the
    // range line and never consults ctx.level, so the burst stays 5 at levels
    // 11 and 21 — while the Effect line's own scaling on the SAME card is
    // applied (1d6 -> 3d6 -> 5d6). No note is emitted either, so the card the
    // seat reads says 10 squares and the engine enforces 5.
    // Eleven retained cards print this pattern, almost all of them leader
    // signature heals: Healing Word, Inspiring Word, Majestic Word, the three
    // Healing Infusions, Rune of Mending, Aegis of Shielding, Improved Razor
    // Storm, Flame Zephyr.
    assert.deepEqual(healingWord(11).area, { kind: 'closeBurst', size: 10 });
    assert.deepEqual(inspiringWord(11).area, { kind: 'closeBurst', size: 10 });
  });

  it('nothing about the range is reported, because nothing about it is dropped', () => {
    // CORRECTED (pass69 healing GAP-4). This probe used to assert that the
    // compiler at least NOTED the scaling it was throwing away — the honest
    // half-measure, offered because the silent loss was what made GAP-4 worth
    // ranking. The scaling is applied now, so a note would be wrong: the card
    // is whole, and the assertion is flipped to guard that instead of deleted.
    const compiled = compilePcPower(cardFromSource('ID_FMP_POWER_1455', { className: 'Cleric', level: 11 }), { abilities: CLERIC, level: 11 } as never);
    assert.deepEqual(compiled.def.area, { kind: 'closeBurst', size: 10 });
    assert.deepEqual(
      compiled.notAutomated.filter(n => /burst|11th level|range/i.test(n)), [],
      `the range is compiled, so nothing about it should be reported: ${JSON.stringify(compiled.notAutomated)}`,
    );
  });

  it('the burst is the printed 5 below 11th level and 15 from 21st', () => {
    // RULE (printed): "Close burst 5 (10 at 11th level, 15 at 21st level)" —
    // the steps are thresholds, so level 10 is still 5 and level 30 is 15.
    assert.deepEqual(healingWord(1).area, { kind: 'closeBurst', size: 5 });
    assert.deepEqual(healingWord(10).area, { kind: 'closeBurst', size: 5 });
    assert.deepEqual(healingWord(20).area, { kind: 'closeBurst', size: 10 });
    assert.deepEqual(healingWord(21).area, { kind: 'closeBurst', size: 15 });
    assert.deepEqual(inspiringWord(30).area, { kind: 'closeBurst', size: 15 });
  });

  it('the extra dice grow with the printed level line: 3d6 at 11th level', () => {
    // SOURCE-BACKED. "Level 11: 3d6 additional hit points."
    const e = healingWord(11).effect[0] as Extract<PowerDef['effect'][number], { kind: 'heal' }>;
    assert.equal(e.dice, '3d6');
  });
});

// ── The same parse on a card that is not a leader heal ───────────────────
//
// pass69 healing GAP-4 asked for a second source-backed card, from outside the
// leader-heal family, so the parenthetical parse is proven GENERAL rather than
// fitted to Healing Word's wording. The brief named Aegis of Shielding and
// Flame Zephyr; neither prints the shape in the retained 2026-09-08 snapshot
// (Aegis of Shielding is a flat "Close burst 2" there, and Flame Zephyr is a
// summoned-companion block with no Attack Type line at all), so this uses
// Turn Undead instead — a Cleric Channel Divinity ATTACK power, not a heal,
// whose printed line is "Close burst 2 (3 at 11th level, 5 at 21st level)".
//
// Fourteen non-homebrew power rows in that snapshot print level steps inside
// the Attack Type line: Healing Word, Inspiring Word, Majestic Word, Rune of
// Mending, Ardent Surge, the three Healing Infusions, Turn Undead, Command
// Undead, Dragonfear, Shield of the Silver Flame, Undying's Command and
// Kelemvor's Judgment — four different range forms and three spellings.

describe('pass69 probe 7 — the printed level steps are read on any range line, not just a leader heal', () => {
  function turnUndead(level: number): PowerDef {
    return compilePcPower(cardFromSource('ID_FMP_POWER_146', { className: 'Cleric', level }), { abilities: CLERIC, level } as never).def;
  }

  it('the retained printed fields are the ones under test', () => {
    const f = source('ID_FMP_POWER_146').fields;
    assert.equal(f['Attack Type'], 'Close burst 2 (3 at 11th level, 5 at 21st level)');
    assert.equal(f['Action Type'], 'Standard Action');
    assert.equal(f['Target'], 'Each undead creature in burst');
  });

  it('Turn Undead grows 2 → 3 → 5 with the printed steps', () => {
    assert.deepEqual(turnUndead(1).area, { kind: 'closeBurst', size: 2 });
    assert.deepEqual(turnUndead(11).area, { kind: 'closeBurst', size: 3 });
    assert.deepEqual(turnUndead(21).area, { kind: 'closeBurst', size: 5 });
  });

  it('the card still compiles whole at every step', () => {
    // The range is not the only thing on the card: the Hit line's own level
    // tiers (1d10 → 2d10 → 3d10) were already read, and must stay read.
    const dice = (level: number): string | undefined => {
      const hit = compilePcPower(cardFromSource('ID_FMP_POWER_146', { className: 'Cleric', level }), { abilities: CLERIC, level } as never).def.hit[0];
      return hit.kind === 'damage' ? hit.damage.dice : undefined;
    };
    assert.equal(dice(1), '1d10');
    assert.equal(dice(11), '2d10');
    assert.equal(dice(21), '3d10');
  });

  it('the parse reads the other printed spellings too', () => {
    // Unit-level, so the generality is proven without retaining nine more
    // cards: a close BLAST with steps (Undying's Command), an area line whose
    // step carries the whole tail, a single-step card (Ardent Surge), the
    // "increase to close burst 10" spelling (Dragonfear), and a line with no
    // parenthetical at all.
    assert.equal(rangeLineForLevel('Close blast 3 (5 at 11th level, 7 at 21st level)', 11), 'Close blast 5');
    assert.equal(rangeLineForLevel('Close blast 3 (5 at 11th level, 7 at 21st level)', 1), 'Close blast 3');
    assert.equal(rangeLineForLevel('Area burst 1 within 10 (2 within 10 at 11th level)', 11), 'Area burst 2 within 10');
    assert.equal(rangeLineForLevel('Close burst 5 (10 at 16th level)', 15), 'Close burst 5');
    assert.equal(rangeLineForLevel('Close burst 5 (10 at 16th level)', 16), 'Close burst 10');
    assert.equal(rangeLineForLevel('Close burst 5 (increase to close burst 10 at 21st level)', 21), 'Close burst 10');
    assert.equal(rangeLineForLevel('Close burst 5', 21), 'Close burst 5');
    assert.equal(rangeLineForLevel('Melee weapon', 21), 'Melee weapon');
    assert.equal(rangeLineForLevel(null, 21), null);
  });
});
