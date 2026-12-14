import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseItemPropertyBonuses, isNumericEffectStat, isTypedEffectStat, isCardFoldStat, effectStatLabel,
  buildPropertyEffects,
} from '../../packages/shared/src/rules/itemProperties.ts';
import { toggleItemEffect, extendedRestPatch } from '../../packages/shared/src/rules/liveState.ts';

/**
 * Item Property parser — fixtures are REAL Property strings pulled from prod
 * (heroic4e.com) plus homebrew phrasings. The parser must fail closed:
 * dynamic/ability-derived/flavor text yields nothing.
 */

function byStat(text, stat) {
  return parseItemPropertyBonuses(text).filter(b => b.stat === stat);
}

test('always-on skill bonus (Diadem of Acuity): Insight + Perception, item-typed', () => {
  const bonuses = parseItemPropertyBonuses('You gain a +2 item bonus to Insight checks and Perception checks.');
  const stats = bonuses.map(b => b.stat).sort();
  assert.deepEqual(stats, ['Insight Misc', 'Perception Misc']);
  for (const b of bonuses) {
    assert.equal(b.value, 2);
    assert.equal(b.type, 'item');
    assert.equal(b.condition, null);
    assert.equal(b.confidence, 'high');
  }
});

test('always-on skill + ability check (Gauntlets of Ogre Power): Athletics only', () => {
  // "Strength ability checks" has no stat bucket — must not invent one.
  const stats = parseItemPropertyBonuses('You gain a +4 item bonus to Athletics checks and Strength ability checks.').map(b => b.stat);
  assert.ok(stats.includes('Athletics Misc'));
  assert.ok(!stats.some(s => /str/i.test(s)));
});

test('always-on all-defenses (homebrew): expands to four defense stats, high conf', () => {
  const bonuses = parseItemPropertyBonuses('You gain a +1 item bonus to all defenses.');
  assert.deepEqual(bonuses.map(b => b.stat).sort(), ['AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense']);
  assert.ok(bonuses.every(b => b.confidence === 'high' && b.condition === null && b.type === 'item'));
});

test('generic homebrew always-on Fortitude', () => {
  const b = parseItemPropertyBonuses('You gain a +2 item bonus to Fortitude.');
  assert.equal(b.length, 1);
  assert.equal(b[0].stat, 'Fortitude Defense');
  assert.equal(b[0].value, 2);
  assert.equal(b[0].confidence, 'high');
});

test('equipment-conditional (Rhythm Blade): AC+Reflex, offHand, increases-by stacks (untyped)', () => {
  const bonuses = parseItemPropertyBonuses('While you wield this weapon in your off hand, your shield bonus to AC and Reflex increases by 1.');
  assert.deepEqual(bonuses.map(b => b.stat).sort(), ['AC', 'Reflex Defense']);
  for (const b of bonuses) {
    assert.equal(b.value, 1);
    // "increases by" modifies the existing shield bonus → must stack additively.
    assert.equal(b.type, 'untyped');
    assert.equal(b.equipCondition, 'offHand');
    assert.equal(b.confidence, 'high'); // equip-gated counts as high
    assert.ok(b.condition && /off hand/i.test(b.condition));
  }
});

test('situational with duration (Boots of the Fencing Master): AC+Reflex, low conf, conditional', () => {
  const bonuses = parseItemPropertyBonuses('When you shift, gain a +1 item bonus to AC and Reflex defense until the end of your next turn.');
  assert.deepEqual(bonuses.map(b => b.stat).sort(), ['AC', 'Reflex Defense']);
  for (const b of bonuses) {
    assert.equal(b.confidence, 'low');     // duration forces situational
    assert.ok(b.condition);
    assert.equal(b.equipCondition, undefined);
  }
});

test('opportunity attacks (Strikebacks): own stat, reminder-only (not card-fold)', () => {
  const b = parseItemPropertyBonuses('Gain a +1 item bonus to opportunity attacks.');
  assert.equal(b.length, 1);
  assert.equal(b[0].stat, 'opportunity attacks');
  assert.equal(isNumericEffectStat('opportunity attacks'), false);
  assert.equal(isCardFoldStat('opportunity attacks'), false); // no card to fold into
});

test('melee damage (Iron Armbands): damage rolls, scope melee, card-fold, default ON', () => {
  const b = byStat('Gain a +6 item bonus to melee damage rolls.', 'damage rolls');
  assert.equal(b.length, 1);
  assert.equal(b[0].value, 6);
  assert.equal(b[0].scope, 'melee');
  assert.equal(b[0].condition, null); // always-on, no trigger
  assert.equal(isCardFoldStat('damage rolls'), true);
  assert.equal(b[0].confidence, 'high'); // always-on card bonus defaults ON
  // built stored effect defaults enabled
  const fx = buildPropertyEffects('Gain a +6 item bonus to melee damage rolls.');
  assert.equal(fx[0].enabled, true);
  assert.equal(fx[0].scope, 'melee');
});

test('triggered damage (Bracers of Mighty Striking): the trigger IS the scope', () => {
  // This used to stay a low-confidence manual toggle, on the reasoning that a
  // trigger must not be blanket-folded. The scope answers that better than the
  // toggle did: "melee basic" is NARROWER than blanket, it is a condition the
  // card and the engine both already evaluate, and while the card asked a
  // human the delve was already swinging with the +2 — 1d6+7 on the card for
  // a 1d6+9 hit.
  const b = parseItemPropertyBonuses('When you hit with a melee basic attack, you gain a +6 item bonus to the damage roll.');
  const dmg = b.find(x => x.stat === 'damage rolls');
  assert.ok(dmg);
  assert.equal(dmg.scope, 'melee basic');
  assert.equal(dmg.condition, null);
  assert.equal(dmg.confidence, 'high');
  assert.equal(dmg.type, 'item');
});

test('a trigger the parser cannot fully read still stays a low-confidence toggle', () => {
  const b = parseItemPropertyBonuses('When you hit a bloodied enemy, you gain a +2 item bonus to the damage roll.');
  const dmg = b.find(x => x.stat === 'damage rolls');
  assert.ok(dmg);
  assert.ok(dmg.condition, 'fail closed on the half it cannot verify');
  assert.equal(dmg.confidence, 'low');
});

test('saving-throw bonus with condition: note-only, situational', () => {
  const b = parseItemPropertyBonuses('Gain a +2 item bonus to saving throws against effects that apply the slowed, immobilized, or restrained condition.');
  assert.ok(b.some(x => x.stat === 'saving throws' && x.confidence === 'low'));
});

test('resistance: resist N type parses to resist:<type>', () => {
  const b = byStat('You gain resist 5 fire.', 'resist:fire');
  assert.equal(b.length, 1);
  assert.equal(b[0].value, 5);
  assert.equal(isNumericEffectStat('resist:fire'), true);
});

test('initiative + speed always-on', () => {
  const init = byStat('You gain a +2 item bonus to initiative checks.', 'Initiative Misc');
  assert.equal(init[0]?.value, 2);
  const speed = byStat('Gain a +1 item bonus to speed.', 'Speed');
  assert.equal(speed[0]?.value, 1);
});

// ── Negatives: must NOT parse ────────────────────────────────────────────

test('dynamic value (Cloak of Distortion "equal to enhancement bonus") → nothing', () => {
  assert.deepEqual(parseItemPropertyBonuses(
    "You gain an item bonus to all defenses against ranged attacks from more than 5 squares away equal to this item's enhancement bonus."), []);
});

test('ability-derived (Belt of Mountain Endurance "add your Strength modifier") → nothing', () => {
  assert.deepEqual(parseItemPropertyBonuses(
    'When you spend a healing surge, you can add your Strength modifier to the surge value.'), []);
});

test('flavor / non-bonus text → nothing', () => {
  assert.deepEqual(parseItemPropertyBonuses('You take no damage from a fall.'), []);
  assert.deepEqual(parseItemPropertyBonuses('When you charge, your movement made as part of the charge does not provoke opportunity attacks.'), []);
  assert.deepEqual(parseItemPropertyBonuses('If you use your second wind while bloodied, you can expend two healing surges instead of one.'), []);
});

test('critical damage dice must NOT parse as a bonus', () => {
  assert.deepEqual(parseItemPropertyBonuses('Critical: +1d6 fire damage.'), []);
});

test('power-block header is skipped', () => {
  assert.deepEqual(parseItemPropertyBonuses('Power (Daily): Free Action. You gain a +2 bonus to all defenses until the start of your next turn.'), []);
});

test('empty / null input → empty array', () => {
  assert.deepEqual(parseItemPropertyBonuses(null), []);
  assert.deepEqual(parseItemPropertyBonuses(''), []);
  assert.deepEqual(parseItemPropertyBonuses(undefined), []);
});

// ── Helpers ──────────────────────────────────────────────────────────────

test('stat routing helpers', () => {
  assert.equal(isTypedEffectStat('AC'), true);
  // Skill Misc joined the typed pool (dual-write) so same-type item bonuses
  // stack take-highest — see skill-misc-stacking.test.ts.
  assert.equal(isTypedEffectStat('Athletics Misc'), true);
  assert.equal(isTypedEffectStat('Initiative Misc'), false);
  assert.equal(isNumericEffectStat('Athletics Misc'), true);
  assert.equal(isNumericEffectStat('saving throws'), false);
  assert.equal(effectStatLabel('Fortitude Defense'), 'Fort');
  assert.equal(effectStatLabel('Athletics Misc'), 'Athletics');
  assert.equal(effectStatLabel('resist:fire'), 'resist fire');
});

test('stable id: same text → same id across calls', () => {
  const a = parseItemPropertyBonuses('You gain a +2 item bonus to Fortitude.')[0];
  const b = parseItemPropertyBonuses('You gain a +2 item bonus to Fortitude.')[0];
  assert.equal(a.id, b.id);
  assert.ok(a.id.length > 0);
});

// ── buildPropertyEffects: defaults + precedence + toggle preservation ──────

test('buildPropertyEffects defaults always-on ON, situational OFF, equip ON', () => {
  const always = buildPropertyEffects('You gain a +2 item bonus to Fortitude.');
  assert.equal(always[0].enabled, true);
  assert.equal(always[0].origin, 'parsed');

  const situational = buildPropertyEffects('When you shift, gain a +1 item bonus to AC until the end of your next turn.');
  assert.ok(situational.every(e => e.enabled === false));

  const equip = buildPropertyEffects('While you wield this weapon in your off hand, your shield bonus to AC and Reflex increases by 1.');
  assert.ok(equip.every(e => e.enabled === true && e.equipCondition === 'offHand'));
});

test('buildPropertyEffects precedence guard: statadd rule node defaults twin OFF', () => {
  const rawRules = [{ tag: 'statadd', attrs: { name: 'Fortitude Defense', value: '+2' } }];
  const fx = buildPropertyEffects('You gain a +2 item bonus to Fortitude.', { rawRules });
  assert.equal(fx[0].enabled, false);
  assert.equal(fx[0].alreadyCoded, true);
});

test('buildPropertyEffects preserves prior user toggle across re-capture', () => {
  const first = buildPropertyEffects('You gain a +2 item bonus to Fortitude.');
  first[0].enabled = false; // user turned it off
  const second = buildPropertyEffects('You gain a +2 item bonus to Fortitude.', { previous: first });
  assert.equal(second[0].enabled, false); // preserved by id
});

test('buildPropertyEffects carries manual effects through re-capture', () => {
  const manual = { id: 'manual:AC:1:item', stat: 'AC', value: 1, type: 'item', label: '+1 AC', condition: null, enabled: true, origin: 'manual' };
  const rebuilt = buildPropertyEffects('You gain a +2 item bonus to Fortitude.', { previous: [manual] });
  assert.ok(rebuilt.some(e => e.origin === 'manual' && e.id === 'manual:AC:1:item'));
});

// ── liveState reducer ──────────────────────────────────────────────────────

test('toggleItemEffect sets/no-ops the override map', () => {
  const state = { itemEffectOverrides: {} };
  const patch = toggleItemEffect(state, 'itemA:fx1', true);
  assert.deepEqual(patch, { itemEffectOverrides: { 'itemA:fx1': true } });
  // no-op when already at the target value
  assert.equal(toggleItemEffect({ itemEffectOverrides: { 'itemA:fx1': true } }, 'itemA:fx1', true), null);
});

test('extendedRestPatch clears item-effect overrides', () => {
  const patch = extendedRestPatch({ maxHp: 20, maxSurges: 8, itemEffectOverrides: { 'x:y': true } });
  assert.deepEqual(patch.itemEffectOverrides, {});
});

test('damage-before-attack head noun (Ioun Stone of Intellect): +5 goes to DAMAGE, not attack', () => {
  // "damage rolls of Intelligence-based attacks" contains both words —
  // checking 'attack' first misfiled this as +5 to hit.
  const text = 'You gain a +4 item bonus to Intelligence-based skill checks and Intelligence ability checks. You also gain a +5 item bonus to the damage rolls of Intelligence-based attacks.';
  const dmg = byStat(text, 'damage rolls');
  assert.equal(dmg.length, 1);
  assert.equal(dmg[0].value, 5);
  assert.equal(dmg[0].type, 'item');
  assert.equal(byStat(text, 'attack rolls').length, 0, 'no phantom attack bonus');
});

test('attack-first phrasing still parses as attack', () => {
  const atk = byStat('You gain a +1 item bonus to attack rolls with thunder powers.', 'attack rolls');
  assert.equal(atk.length, 1);
  assert.equal(atk[0].value, 1);
});

test('reversed-subject skill bonus (Belt of Resilience) parses as a situational chip', () => {
  // "Heal checks made to aid you gain a +2 item bonus" — subject-first
  // grammar the parser used to drop entirely (quality-sweep pass 3).
  const fx = byStat('Heal checks made to aid you gain a +2 item bonus.', 'Heal Misc');
  assert.equal(fx.length, 1);
  assert.equal(fx[0].value, 2);
  assert.equal(fx[0].confidence, 'low', 'scoped bonus must not fold silently');
});

test('head-word skill with trailing scope prose (Crystal Ball) is situational', () => {
  const fx = byStat('While you have the crystal ball in your possession, you gain a +4 bonus to Arcana checks for scrying rituals.', 'Arcana Misc');
  assert.equal(fx.length, 1);
  assert.equal(fx[0].value, 4);
  assert.equal(fx[0].confidence, 'low', 'residual prose demotes to situational');
});

test('plain skill bonus stays high-confidence (no residual regression)', () => {
  const fx = byStat('You gain a +2 item bonus to Athletics checks.', 'Athletics Misc');
  assert.equal(fx.length, 1);
  assert.equal(fx[0].confidence, 'high');
});

test('SB2 (mZBY0ATQ): an exclusion is not a bonus — Gauntlets of Ogre Power gives no attack roll', () => {
  const text = 'Gain a +1 item bonus to Athletics checks and Strength ability checks (but not Strength attacks).';
  assert.deepEqual(byStat(text, 'attack rolls'), []);
  assert.equal(byStat(text, 'Athletics Misc').length, 1);
});

test('0.8.344 (SsOeLwRvZhOICiNhVotn #4): critical hit damage is not a bonus to damage rolls (Ring of Giants)', () => {
  const text = 'Gain a +2 bonus to critical hit damage per enhancement bonus of the weapon you wield.';
  assert.deepEqual(byStat(text, 'damage rolls'), [], 'never folded into every damage roll');
  assert.equal(byStat(text, 'critical hit damage').length, 1);
  assert.equal(isCardFoldStat('critical hit damage'), false);
  assert.equal(isNumericEffectStat('critical hit damage'), false);
  // A saved chip from the old reading is reparsed onto the new stat (the builder's heal keeps the chip's id).
  assert.deepEqual(buildPropertyEffects(text).map(e => e.stat), ['critical hit damage']);
  // The instruments' "… and it deals 4d6 extra damage on a critical hit" keep the enhancement reading they had.
  const lute = 'When used as an implement, it grants a +4 enhancement bonus to attack rolls and damage rolls, and it deals 4d6 extra damage on a critical hit.';
  assert.deepEqual(byStat(lute, 'critical hit damage'), []);
  assert.equal(byStat(lute, 'damage rolls').length, 1);
});
