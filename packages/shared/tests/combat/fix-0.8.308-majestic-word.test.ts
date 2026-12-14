/**
 * 0.8.308 — a user's bard, tracker m7DIroNMb1ex0zydnwWd (veteran L7 delve).
 *
 *   "Could not target myself with either Majestic Word or Moment of Escape during the fights."
 *
 * Moment of Escape (Bard Utility 2, ID_FMP_POWER_6610) targets "One ally", and RAW an ally is not you —
 * refusing the caster there is CORRECT. This file pins that, and pins that the refusal says which creature
 * and which side, rather than failing silently.
 *
 * Majestic Word (Bard Feature, ID_FMP_POWER_2339) is the bug: Minor, "Encounter (Special)",
 * "Close burst 5 (10 at 11th level, 15 at 21st level)", Target "You or one ally in burst". 0.8.286 had
 * already made "you or one ally" powers admit the caster, so this is a RECURRENCE — and the compiler and
 * the engine turn out to be right: the card compiles to `targets.filter: 'allyOrSelf'` and the engine
 * accepts, and resolves, a bard healing itself. The bypass is on the CLIENT, and it is not about this card
 * at all: a bar card the ENGINE supplies (rather than the sheet's own power list) carried no printed
 * Target line, and every targeting surface re-reads that line to decide who a template preselects and
 * whether the caster may pick itself. With nothing to read, `parseTargetLine` falls back to "enemies,
 * never yourself" — so such a card offers its own caster no chip. That half is pinned in
 * tests/unit/engine-bar-target-line-20260919.test.ts.
 *
 * Contract: ENGINE-SEMANTICS.md § 0.8.308.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.308-majestic-word.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, mba, monster, pc, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Command, PowerDef } from '../../src/combat/index.js';

const BARD = { str: 10, con: 13, dex: 12, int: 14, wis: 11, cha: 20 };

/** The printed card exactly as the compendium carries it (ID_FMP_POWER_2339). */
const MAJESTIC_WORD: Record<string, string> = {
  'Power Usage': 'Encounter (Special)',
  'Action Type': 'Minor Action',
  'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)',
  'Power Type': 'Feature',
  Keywords: 'Arcane, Healing',
  Target: 'You or one ally in burst',
  Effect: 'The target can spend a healing surge and regain additional hit points equal to your Charisma modifier. You also slide the target 1 square.Level 6: 1d6 + Charisma modifier additional hit points.Level 11: 2d6 + Charisma modifier additional hit points.Level 16: 3d6 + Charisma modifier additional hit points.Level 21: 4d6 + Charisma modifier additional hit points.Level 26: 5d6 + Charisma modifier additional hit points.',
  Special: 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter, but only once per round.',
};

/** Moment of Escape (ID_FMP_POWER_6610). */
const MOMENT_OF_ESCAPE: Record<string, string> = {
  'Power Usage': 'Encounter',
  'Action Type': 'Move Action',
  'Attack Type': 'Ranged 10',
  'Power Type': 'Utility',
  Keywords: 'Arcane',
  Target: 'One ally',
  Effect: 'You slide the target 4 squares.',
};

function compile(id: string, name: string, fields: Record<string, string>, level: number): PowerDef {
  const input = {
    id, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: fields.Keywords.split(',').map(s => s.trim()),
    className: 'Bard', level,
    target: fields.Target,
    attackLine: null, hitLine: null, missLine: null,
    effectLine: fields.Effect ?? null,
    triggerLine: null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities: BARD, className: 'bard' } as never) as { def: PowerDef }).def;
}

const majestic = (level = 7): PowerDef => compile('pw-mw', 'Majestic Word', MAJESTIC_WORD, level);
const escape = (): PowerDef => compile('pw-moe', 'Moment of Escape', MOMENT_OF_ESCAPE, 7);

/** A bard at 3,3 with a wounded ally beside it and an orc across the room. */
function table(powers: PowerDef[]): Runner {
  const bard = pc('bard', { name: 'Lyric', abilities: BARD, maxHp: 50, surges: 8, surgeValue: 12, powers: [mba(7), ...powers], pos: cell(3, 3) });
  const ally = pc('ally', { name: 'Tank', maxHp: 60, surges: 8, surgeValue: 15, powers: [mba(7)], pos: cell(4, 3) });
  const orc = monster('orc', { pos: cell(8, 8) });
  const r = runner(encounter({ battlefield: arena(), combatants: [bard, ally, orc] }));
  r.start();
  r.untilTurn('bard');
  return r;
}

const use = (powerId: string, targetIds: string[]): Command =>
  ({ type: 'UsePower', actorId: 'bard', powerId, targetIds }) as Command;

describe('0.8.308 — Majestic Word admits the bard who sings it', () => {
  it('"You or one ally in burst" compiles to allyOrSelf, not ally', () => {
    const def = majestic();
    assert.equal(def.targets.filter, 'allyOrSelf');
    assert.equal(def.targets.count, 'one');
    assert.equal(def.targets.text, 'You or one ally in burst');
  });

  it('the level-stepped burst is read at the character\'s level, and the card stays a close burst', () => {
    // The printed range carries its own steps; a card whose range line failed to parse would stop being a
    // burst at all, which is one way a seat can find itself unable to pick anybody.
    for (const [level, size] of [[1, 5], [7, 5], [10, 5], [11, 10], [20, 10], [21, 15]] as const) {
      const area = majestic(level).area;
      assert.equal(area.kind, 'closeBurst', `L${level}`);
      assert.equal((area as { size: number }).size, size, `L${level}`);
    }
  });

  it('"Encounter (Special)" is twice per encounter, three times from 16th, on a minor action', () => {
    assert.deepEqual(majestic(7).usage, { kind: 'encounter', uses: 2 });
    assert.deepEqual(majestic(16).usage, { kind: 'encounter', uses: 3 });
    assert.equal(majestic(7).action, 'minor');
  });

  it('the engine offers the bard itself as a legal target, and resolves the self-heal', () => {
    const def = majestic();
    const r = table([def]);
    r.state.combatants['bard'].hp = 20;

    const offered = r.check(use(def.id, []));
    assert.equal(offered.legal, true, offered.reasons.join('; '));
    const legalTargets = (offered as { preview?: { legalTargets?: string[] } }).preview?.legalTargets ?? [];
    assert.ok(legalTargets.includes('bard'), `the caster is offered: ${JSON.stringify(legalTargets)}`);
    assert.ok(legalTargets.includes('ally'), 'and so is the ally');

    assert.equal(r.check(use(def.id, ['bard'])).legal, true);
    assert.equal(r.check(use(def.id, ['ally'])).legal, true);

    const before = r.at('bard').hp;
    const res = r.tryDo(use(def.id, ['bard']));
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    assert.ok(r.at('bard').hp > before, 'the bard is healed by its own word');
    assert.equal(r.at('bard').surges, 7, 'and spends its own surge doing it');
  });
});

describe('0.8.308 — Moment of Escape refuses the caster, by design', () => {
  it('"One ally" is ally-only: RAW an ally is not you', () => {
    assert.equal(escape().targets.filter, 'ally');
    assert.equal(escape().targets.text, 'One ally');
  });

  it('the refusal names the creature and the side it wanted', () => {
    const def = escape();
    const r = table([def]);
    const offered = r.check(use(def.id, []));
    const legalTargets = (offered as { preview?: { legalTargets?: string[] } }).preview?.legalTargets ?? [];
    assert.deepEqual(legalTargets, ['ally'], 'the bard is not among its own legal targets');
    const self = r.check(use(def.id, ['bard']));
    assert.equal(self.legal, false);
    assert.equal(self.reasons[0], 'Lyric is not a legal target (ally)');
  });
});
