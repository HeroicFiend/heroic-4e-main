/**
 * 0.8.308 — the leader-heal family stops being a table of names.
 *
 * `HEAL_WORD_POWERS` (compilePcPower) was a set of seven power NAMES. Every card whose name was in it had
 * its own compiled effects DELETED and replaced with one canonical heal — a surge plus `healWordDice(level)`,
 * which is Healing Word's printed progression — and had `usage`/`oncePerRound` forced to "twice per
 * encounter, three times from 16th". Three of the seven were wrong, and two matched no power at all:
 *
 *   Healing Word (ID_FMP_POWER_1455)      — table right: 1d6/2d6/3d6/4d6/5d6/6d6.
 *   Inspiring Word (ID_FMP_POWER_1590)    — table right, same printed text.
 *   Ardent Surge (ID_FMP_POWER_10273)     — table right (its burst scales differently, at 16th not 11th).
 *   Majestic Word (ID_FMP_POWER_2339)     — table WRONG: the printed progression is one tier lower (no dice
 *                                           at all below 6th), the amount carries a Charisma modifier the
 *                                           table dropped, and "You also slide the target 1 square" was
 *                                           thrown away with the rest of the compiled effects.
 *   Battle Chant (ID_FMP_POWER_5030)      — table WRONG: a War Chanter attack-bonus utility with no healing
 *                                           on it at all, handed a surge heal and a 2/encounter cap.
 *   "healing infusion" / "spirit boon"    — matched NO power. The artificer's real card is "Healing Infusion:
 *                                           Curative Admixture" (ID_FMP_POWER_4128) and was never covered;
 *                                           the Spirit Boon class feature is a +1 bonus, not a heal.
 *
 * Every card now compiles from its own printed text: the usage sentences through `liftUsageRules`, the
 * amount and its tiers through `applyLevelScaling`, and the unconscious-ally rule from the HEALING keyword
 * (RC p.87), which is where the rules put it rather than on a list of seven names.
 *
 * Contract: ENGINE-SEMANTICS.md § 0.8.308.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.308-leader-heals.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, mba, monster, pc, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Command, Effect, PowerDef } from '../../src/combat/index.js';

/** Cha 20 (+5), Wis 18 (+4) — so a dropped ability rider shows up as a missing number, not a zero. */
const LEADER = { str: 12, con: 14, dex: 12, int: 16, wis: 18, cha: 20 };

/** The printed cards, exactly as the compendium carries them (/api/entries/<id>). */
const PRINTED: Record<string, { cls: string; fields: Record<string, string> }> = {
  'Healing Word': {
    cls: 'Cleric',
    fields: {
      'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Power Type': 'Feature',
      'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)',
      Keywords: 'Healing', Target: 'You or one ally in the burst',
      Effect: 'The target can spend a healing surge and regain 1d6 additional hit points.Level 6: 2d6 additional hit points.Level 11: 3d6 additional hit points.Level 16: 4d6 additional hit points.Level 21: 5d6 additional hit points.Level 26: 6d6 additional hit points.',
      Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter.',
    },
  },
  'Inspiring Word': {
    cls: 'Warlord',
    fields: {
      'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Power Type': 'Feature',
      'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)',
      Keywords: 'Healing, Martial', Target: 'You or one ally in burst',
      Effect: 'The target can spend a healing surge and regain 1d6 additional hit points.Level 6: 2d6 additional hit points.Level 11: 3d6 additional hit points.Level 16: 4d6 additional hit points.Level 21: 5d6 additional hit points.Level 26: 6d6 additional hit points.',
      // This one names ITSELF in the tier sentence where the others say "this power".
      Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use inspiring word three times per encounter.',
    },
  },
  'Majestic Word': {
    cls: 'Bard',
    fields: {
      'Power Usage': 'Encounter (Special)', 'Action Type': 'Minor Action', 'Power Type': 'Feature',
      'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)',
      Keywords: 'Arcane, Healing', Target: 'You or one ally in burst',
      Effect: 'The target can spend a healing surge and regain additional hit points equal to your Charisma modifier. You also slide the target 1 square.Level 6: 1d6 + Charisma modifier additional hit points.Level 11: 2d6 + Charisma modifier additional hit points.Level 16: 3d6 + Charisma modifier additional hit points.Level 21: 4d6 + Charisma modifier additional hit points.Level 26: 5d6 + Charisma modifier additional hit points.',
      Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter, but only once per round.',
    },
  },
  'Ardent Surge': {
    cls: 'Ardent',
    fields: {
      'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Power Type': 'Feature',
      'Attack Type': 'Close burst 5 (10 at 16th level)',
      Keywords: 'Healing, Psionic', Target: 'You or one ally',
      // The compendium separates this card's tiers with tabs, not spaces.
      Effect: 'The target can spend a healing surge and regain 1d6 additional hit points.\tLevel 6: 2d6 additional hit points.\tLevel 11: 3d6 additional hit points.\tLevel 16: 4d6 additional hit points.\tLevel 21: 5d6 additional hit points.\tLevel 26: 6d6 additional hit points.',
      Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter, but only once per round.',
    },
  },
  'Battle Chant': {
    cls: 'War Chanter',
    fields: {
      'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Power Type': 'Utility',
      'Attack Type': 'Close burst 10', Keywords: 'Arcane', Target: 'You and each ally in burst',
      Effect: 'Choose an enemy in the burst. Each target gains a +2 power bonus to attack rolls against that enemy until the end of your next turn.',
    },
  },
  'Healing Infusion: Curative Admixture': {
    cls: 'Artificer',
    fields: {
      'Power Usage': 'Encounter (Special)', 'Action Type': 'Minor Action', 'Power Type': 'Feature',
      'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)',
      Keywords: 'Healing', Target: 'You or one ally in burst',
      Effect: 'The target regains hit points equal to its healing surge value + your Wisdom modifier, and you expend an infusion crafted with your Healing Infusion class feature.Level 6: Healing surge value + your Wisdom modifier + 2.Level 11: Healing surge value + your Wisdom modifier + 4.Level 16: Healing surge value + your Wisdom modifier + 6.Level 21: Healing surge value + your Wisdom modifier + 8.Level 26: Healing surge value + your Wisdom modifier + 10.',
      Special: 'You can use two Healing Infusion powers per encounter, but only one per round. At 16th level, you can use three Healing Infusion powers per encounter, but only one per round.',
    },
  },
};

function compile(name: string, level: number): PowerDef {
  const c = PRINTED[name];
  const f = c.fields;
  const input = {
    id: `pw-${name}`, name,
    usage: f['Power Usage'], usageRaw: f['Power Usage'],
    actionType: f['Action Type'], attackType: f['Attack Type'], rangeLine: f['Attack Type'],
    keywords: f.Keywords.split(',').map(s => s.trim()),
    className: c.cls, level,
    target: f.Target ?? null,
    attackLine: null, hitLine: null, missLine: null,
    effectLine: f.Effect ?? null,
    triggerLine: null, specialLine: f.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: f['Power Type'],
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities: LEADER, className: c.cls.toLowerCase() } as never) as { def: PowerDef }).def;
}

const heal = (def: PowerDef): (Effect & { kind: 'heal' }) | undefined =>
  (def.effect ?? []).find(e => e.kind === 'heal') as (Effect & { kind: 'heal' }) | undefined;

// ── the three the old table got right: the numbers must not move ─────────────

describe('0.8.308 — the cards the name table happened to suit are unchanged', () => {
  for (const name of ['Healing Word', 'Inspiring Word', 'Ardent Surge']) {
    it(`${name} keeps its printed 1d6-per-tier progression`, () => {
      // Exactly the numbers `healWordDice` produced, now read off the card instead of a table.
      for (const [level, dice] of [[1, '1d6'], [5, '1d6'], [6, '2d6'], [11, '3d6'], [16, '4d6'], [21, '5d6'], [26, '6d6']] as const) {
        const h = heal(compile(name, level));
        assert.ok(h, `${name} L${level} heals`);
        assert.equal(h!.surge, true, `${name} L${level} spends the surge`);
        assert.equal(h!.dice, dice, `${name} L${level}`);
        assert.equal(h!.ability, undefined, `${name} L${level} adds no ability it never printed`);
        assert.equal(h!.allowUnconscious, true, `${name} L${level} may be used on an unconscious ally`);
      }
    });

    it(`${name} is twice per encounter, three times from 16th, once per round`, () => {
      assert.deepEqual(compile(name, 1).usage, { kind: 'encounter', uses: 2 }, name);
      assert.deepEqual(compile(name, 16).usage, { kind: 'encounter', uses: 3 }, `${name} at 16th`);
      assert.equal(compile(name, 1).oncePerRound, true, name);
      assert.equal(compile(name, 1).action, 'minor', name);
    });
  }

  it('Inspiring Word\'s tier sentence names the card itself and is still read', () => {
    // "At 16th level, you can use INSPIRING WORD three times per encounter." — the usage grammar only ever
    // accepted "this power"/"the power", so this card alone stayed at two uses for the whole epic tier.
    assert.deepEqual(compile('Inspiring Word', 16).usage, { kind: 'encounter', uses: 3 });
  });

  it('each card keeps its own printed burst, which do not scale alike', () => {
    assert.deepEqual(compile('Healing Word', 11).area, { kind: 'closeBurst', size: 10 });
    assert.deepEqual(compile('Healing Word', 21).area, { kind: 'closeBurst', size: 15 });
    // Ardent Surge grows at 16th and never reaches 15.
    assert.deepEqual(compile('Ardent Surge', 11).area, { kind: 'closeBurst', size: 5 });
    assert.deepEqual(compile('Ardent Surge', 16).area, { kind: 'closeBurst', size: 10 });
    assert.deepEqual(compile('Ardent Surge', 21).area, { kind: 'closeBurst', size: 10 });
  });
});

// ── Majestic Word: the card the table was wrong about ────────────────────────

describe('0.8.308 — Majestic Word heals what it prints', () => {
  it('below 6th level it is a surge plus Charisma, with NO dice', () => {
    for (const level of [1, 5]) {
      const h = heal(compile('Majestic Word', level));
      // BEFORE: dice '1d6' and no Charisma at all — Healing Word's first tier, on a card that prints none.
      assert.equal(h!.surge, true, `L${level}`);
      assert.equal(h!.dice, undefined, `L${level} prints no dice yet`);
      // A bare "equal to your Charisma modifier" is resolved to its number by the compiler's own
      // `substituteAbilityCounts` pre-pass, as it is on every other card that prints one; the tier lines
      // below keep the live `ability` because their amount is dice PLUS the modifier.
      assert.equal(h!.amount, 5, `L${level} adds the bard's Charisma (20 → +5)`);
      assert.equal(h!.allowUnconscious, true, `L${level}`);
    }
  });

  it('that first-tier amount really is the bard\'s Charisma, not a constant', () => {
    const c = PRINTED['Majestic Word'];
    const withCha = (cha: number): number | undefined => {
      const f = c.fields;
      const def = (compilePcPower({
        id: 'pw-mw', name: 'Majestic Word', usage: f['Power Usage'], usageRaw: f['Power Usage'],
        actionType: f['Action Type'], attackType: f['Attack Type'], rangeLine: f['Attack Type'],
        keywords: f.Keywords.split(',').map(s => s.trim()), className: c.cls, level: 1,
        target: f.Target, attackLine: null, hitLine: null, missLine: null, effectLine: f.Effect,
        triggerLine: null, specialLine: f.Special, requirementLine: null, sustainLine: null,
        computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: f['Power Type'],
      } as unknown as PcPowerInput, { level: 1, abilities: { ...LEADER, cha }, className: 'bard' } as never) as { def: PowerDef }).def;
      return heal(def)?.amount;
    };
    assert.equal(withCha(20), 5);
    assert.equal(withCha(16), 3);
    assert.equal(withCha(10), 0);
  });

  it('its progression is one tier below Healing Word\'s, and keeps the Charisma rider', () => {
    // BEFORE → AFTER: L6 2d6 → 1d6+Cha, L11 3d6 → 2d6+Cha, L16 4d6 → 3d6+Cha, L21 5d6 → 4d6+Cha,
    // L26 6d6 → 5d6+Cha. The table over-healed by a full 1d6 at every level from 6th up.
    for (const [level, dice] of [[6, '1d6'], [10, '1d6'], [11, '2d6'], [16, '3d6'], [21, '4d6'], [26, '5d6']] as const) {
      const h = heal(compile('Majestic Word', level));
      assert.equal(h!.dice, dice, `L${level}`);
      assert.equal(h!.ability, 'cha', `L${level} keeps the Charisma rider`);
      assert.equal(h!.surge, true, `L${level} still spends the surge`);
    }
  });

  it('"You also slide the target 1 square" survives at EVERY level', () => {
    // BEFORE: the slide compiled below 6th level and vanished from 6th up, because the level tier replaced
    // the whole base sentence instead of revising its amount.
    for (const level of [1, 6, 7, 11, 16, 21, 26]) {
      const def = compile('Majestic Word', level);
      const slide = (def.effect ?? []).find(e => e.kind === 'forcedMove') as
        { move?: string; squares?: number } | undefined;
      assert.ok(slide, `L${level} still slides`);
      assert.equal(slide!.move, 'slide', `L${level}`);
      assert.equal(slide!.squares, 1, `L${level}`);
      assert.deepEqual(def.notAutomated ?? [], [], `L${level} reports nothing it should be running`);
    }
  });

  it('it keeps the usage the card prints', () => {
    assert.deepEqual(compile('Majestic Word', 7).usage, { kind: 'encounter', uses: 2 });
    assert.deepEqual(compile('Majestic Word', 16).usage, { kind: 'encounter', uses: 3 });
    assert.equal(compile('Majestic Word', 7).oncePerRound, true);
  });
});

describe('0.8.308 — and the table plays it', () => {
  /** Heal a wounded ally three squares off, with any tier die forced to 4. */
  function sing(level: number): { healed: number; slid: boolean } {
    const def = compile('Majestic Word', level);
    const bard = pc('bard', { name: 'Lyric', abilities: LEADER, maxHp: 60, surges: 8, surgeValue: 15, powers: [mba(7), def], pos: cell(3, 3) });
    const ally = pc('ally', { name: 'Tank', maxHp: 60, surges: 8, surgeValue: 15, powers: [mba(7)], pos: cell(6, 3) });
    const r = runner(encounter({ battlefield: arena(), combatants: [bard, ally, monster('orc', { pos: cell(10, 10) })] }));
    r.start();
    r.untilTurn('bard');
    r.state.combatants['ally'].hp = 10;
    r.die(6, 4);
    const from = { ...r.at('ally').pos };
    const before = r.at('ally').hp;
    const res = r.tryDo({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['ally'] } as Command);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    const to = r.at('ally').pos;
    return { healed: r.at('ally').hp - before, slid: to.x !== from.x || to.y !== from.y };
  }

  it('a 1st-level bard restores a surge value plus its Charisma, and slides the target', () => {
    // Surge value 15 + Cha 20 (+5) = 20. BEFORE: 15 + 1d6 and no slide-bearing sentence left to run.
    const { healed, slid } = sing(1);
    assert.equal(healed, 20);
    assert.equal(slid, true);
  });

  it('a 7th-level bard adds the printed 1d6 on top, and still slides', () => {
    // Surge value 15 + d6 (forced to 4) + Cha 5 = 24. BEFORE: 15 + 2d6, no Charisma, no slide.
    const { healed, slid } = sing(7);
    assert.equal(healed, 24);
    assert.equal(slid, true);
  });
});

// ── Battle Chant: a card that was never a heal ───────────────────────────────

describe('0.8.308 — Battle Chant is not a heal and never was', () => {
  it('it grants no healing, no surge and no encounter cap it does not print', () => {
    for (const level of [1, 16]) {
      const def = compile('Battle Chant', level);
      // BEFORE: a surge heal of 1d6/4d6 the War Chanter's card has no healing on at all, plus
      // `uses: 2`/`3` and `oncePerRound` from the table rather than from any printed sentence.
      assert.equal(heal(def), undefined, `L${level} heals nobody`);
      assert.deepEqual(def.usage, { kind: 'encounter' }, `L${level} has no printed use count`);
      assert.equal(def.oncePerRound, undefined, `L${level} prints no round limit`);
    }
  });

  it('its own +2 attack bonus now COMPILES, scoped to the chosen enemy (0.8.309 closed the older gap)', () => {
    // 0.8.308 left this reported: "Choose an enemy in the burst. Each target gains a +2 power bonus to attack
    // rolls against that enemy" needed a chosen-enemy-scoped bonus the rider grammar had no word for. 0.8.309
    // gives it one — the chooser picks from the power's own area (`oneEnemyInArea`), and the bonus rides an
    // `AttackFilter.vsCreature` that resolves to the pick when the effect lands.
    const def = compile('Battle Chant', 1);
    assert.deepEqual(def.notAutomated ?? [], [], 'the whole Effect line reads');
    const choose = def.effect[0];
    assert.ok(choose.kind === 'choose' && choose.who === 'oneEnemyInArea', `expected the pick, got ${choose?.kind}`);
    const bonus = choose.then[0];
    assert.ok(bonus.kind === 'modifier');
    assert.equal(bonus.modifier.applies, 'attack');
    assert.equal(bonus.modifier.value, 2);
    assert.equal(bonus.modifier.type, 'power');
    assert.deepEqual(bonus.modifier.against, { vsCreature: 'target' }, 'scoped to the creature the sentence chose');
    // "Each target" inside the chooser is the CARD's targets, not the pick the chooser bound as `target`.
    assert.equal(bonus.who, 'eachTarget');
    assert.equal(bonus.duration, 'eont');
  });
});

// ── Healing Infusion: the card the table never actually matched ──────────────

describe('0.8.308 — the artificer\'s real heal is read too', () => {
  it('it heals a surge value plus Wisdom, and its tier bonus is added rather than dropped', () => {
    // BEFORE: from 6th level up the tier replaced the base sentence, leaving a phrase with no verb —
    // the card healed NOTHING and the phrase was reported. (The name table never matched this card:
    // its entry was the bare string "healing infusion", which is a class feature, not a power.)
    for (const [level, bonus] of [[1, undefined], [5, undefined], [6, 2], [11, 4], [16, 6], [21, 8], [26, 10]] as const) {
      const h = heal(compile('Healing Infusion: Curative Admixture', level));
      assert.ok(h, `L${level} heals`);
      assert.equal(h!.ability, 'wis', `L${level}`);
      assert.equal(h!.surge, true, `L${level} heals a surge VALUE`);
      assert.equal(h!.noSurgeSpent, true, `L${level} and spends no surge doing it`);
      assert.equal(h!.amount, bonus, `L${level} flat bonus`);
    }
  });

  it('"two Healing Infusion powers per encounter, but only one per round" is read as the card\'s usage', () => {
    // The count sits in front of the cards it counts rather than after "use this power", and the round
    // limit reads "only one per round"; neither spelling was understood, so this card had no cap at all.
    // 0.8.330: the count is of the CARDS, so the three Healing Infusion cards share it as one pool.
    assert.deepEqual(compile('Healing Infusion: Curative Admixture', 1).usage, { kind: 'encounter', uses: 2, pool: 'healing infusion' });
    assert.deepEqual(compile('Healing Infusion: Curative Admixture', 16).usage, { kind: 'encounter', uses: 3, pool: 'healing infusion' });
    assert.equal(compile('Healing Infusion: Curative Admixture', 1).oncePerRound, true);
  });
});
