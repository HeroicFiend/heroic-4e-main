/**
 * 0.8.308 — a user's bard, tracker m7DIroNMb1ex0zydnwWd.
 *
 *   "Could not target myself with either Majestic Word or Moment of Escape during the fights."
 *
 * Moment of Escape targets "One ally" and refusing the caster is correct. Majestic Word ("Close burst 5 …
 * Target: You or one ally in burst") is not: 0.8.286 had already made "you or one ally" powers admit the
 * caster. The compiler and the engine are both right — the card compiles to `targets.filter: 'allyOrSelf'`
 * and the engine accepts and resolves a bard healing itself (pinned in
 * packages/shared/tests/combat/fix-0.8.308-majestic-word.test.ts). The bypass is here, on the client, and
 * it is not about this card at all:
 *
 *   A card the ENGINE puts on the delve bar — a class-feature power, an item power, a consumable, the
 *   temporary card a granted action raises — was built by `vttPowerFromEngine` with `target: null`. Every
 *   targeting surface re-reads that printed line to decide who a template preselects and whether the
 *   caster may tick itself (`parseTargetLine` → `selfEligible`), and with nothing to read the fall-back is
 *   "enemies, and never yourself". So any such card offered its own caster no chip, and an ALLY-only card
 *   preselected the caster's enemies.
 *
 * The engine already knows both answers, so the bar card now carries them: its compiled Target line, and
 * the filter it compiled to, which the chip row trusts for the self question and the side.
 *
 * Run: node --import tsx --test tests/unit/engine-bar-target-line-20260919.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import { engineBarPowers, type EngineBarPower } from '../../packages/client/src/components/proving/engineUi.ts';
import { useVttTargeting, type TargetingTokenRef } from '../../packages/client/src/composables/useVttTargeting.ts';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';

/** Majestic Word as the engine's view carries it to a seat. */
const MAJESTIC_VIEW = {
  id: 'pw-mw', name: 'Majestic Word',
  usage: { kind: 'encounter' as const, uses: 2 },
  expended: false, usesLeft: 2,
  action: 'minor', kind: 'feature' as const,
  usable: true, whyNot: null,
  area: { kind: 'closeBurst' as const, size: 5 },
  targets: { count: 'one' as const, filter: 'allyOrSelf' as const, text: 'You or one ally in burst' },
  keywords: ['Arcane', 'Healing'],
};

/** Moment of Escape, for contrast: ally-only, and the caster stays out. */
const ESCAPE_VIEW = {
  ...MAJESTIC_VIEW,
  id: 'pw-moe', name: 'Moment of Escape',
  action: 'move', kind: 'utility' as const,
  area: { kind: 'ranged' as const, range: 10 },
  targets: { count: 'one' as const, filter: 'ally' as const, text: 'One ally' },
};

const bar = (view: unknown): EngineBarPower => engineBarPowers([view as never])[0];

describe('0.8.308 — an engine-supplied bar card carries its own Target line', () => {
  it('the printed line and the compiled filter both reach the bar', () => {
    const mw = bar(MAJESTIC_VIEW);
    assert.equal(mw.targetText, 'You or one ally in burst');
    assert.equal(mw.targetFilter, 'allyOrSelf');
    const moe = bar(ESCAPE_VIEW);
    assert.equal(moe.targetText, 'One ally');
    assert.equal(moe.targetFilter, 'ally');
  });

  it('a card the engine compiled with no target line at all carries nulls, not a guess', () => {
    const { targets, ...noTargets } = MAJESTIC_VIEW;
    void targets;
    const b = bar(noTargets);
    assert.equal(b.targetText, null);
    assert.equal(b.targetFilter, null);
  });
});

// ── the chip row ─────────────────────────────────────────────────────────────

/** A bard at 3,3 with an ally beside it and an orc two squares off — all three inside a burst 5. */
const TOKENS: TargetingTokenRef[] = [
  { id: 'bard', name: 'Lyric', x: 3, y: 3, isPlayerControlled: true },
  { id: 'ally', name: 'Tank', x: 4, y: 3, isPlayerControlled: true },
  { id: 'orc', name: 'Orc', x: 5, y: 3, isPlayerControlled: false },
];

/** The VttPower the bar hands the targeting surface for an engine card. */
function engineCard(b: EngineBarPower, area: 'burst'): VttPower {
  return {
    id: b.id, name: b.name, usage: b.group, usageRaw: b.usageWord,
    type: b.kind === 'attack' ? 'Attack' : 'Utility', level: null,
    actionType: 'Minor', attackType: null, keywords: [...b.keywords], className: null,
    displayText: b.label,
    target: b.targetText,
    targetFilter: b.targetFilter,
    attackLine: null, hitLine: null, missLine: null, effectLine: null,
    triggerLine: null, specialLine: null, flavor: null,
    computedAttackBonus: null, computedAttackExpression: null, computedDamageExpression: null,
    targetDefense: null, engineOnly: true,
  } as VttPower & { targetFilter: string | null } satisfies VttPower;
}

function chipRow(power: VttPower): { selfEligible: boolean; affected: string[]; selected: string[] } {
  const t = useVttTargeting({
    tokens: () => TOKENS,
    showTemplate: () => undefined,
    clearTemplate: () => undefined,
  });
  const ok = t.startTargeting(power, 'Close burst 5', TOKENS[0]);
  assert.ok(ok, 'the burst places and locks at once');
  const s = t.state.value!;
  return { selfEligible: s.selfEligible, affected: [...s.affectedIds], selected: [...s.selectedIds] };
}

describe('0.8.308 — the close-burst chip row offers the caster its own heal', () => {
  it('Majestic Word from the engine bar: the caster is eligible and preselected', () => {
    const row = chipRow(engineCard(bar(MAJESTIC_VIEW), 'burst'));
    // REPORTED: no chip for the bard at all, because the card carried no printed line and the fall-back
    // was "enemies, never yourself".
    assert.equal(row.selfEligible, true);
    assert.ok(row.affected.includes('bard'), 'a close burst covers its own caster');
    assert.deepEqual(row.selected.sort(), ['ally', 'bard'], 'the heal preselects the party, not the orc');
  });

  it('an ally-only card from the engine bar leaves the caster out but still picks the party', () => {
    const row = chipRow(engineCard(bar(ESCAPE_VIEW), 'burst'));
    assert.equal(row.selfEligible, false);
    assert.deepEqual(row.selected, ['ally']);
  });

  it('an enemy card from the engine bar is unchanged — the caster is never ticked into it', () => {
    const enemyView = { ...MAJESTIC_VIEW, id: 'pw-thunder', name: 'Thunder Burst', kind: 'attack' as const,
      targets: { count: 'each' as const, filter: 'enemy' as const, text: 'Each enemy in burst' } };
    const row = chipRow(engineCard(bar(enemyView), 'burst'));
    assert.equal(row.selfEligible, false);
    assert.deepEqual(row.selected, ['orc']);
  });

  it('a sheet card whose compendium detail has not landed still answers, from the engine', () => {
    // The delve's `loadPowerDetails` is async and unawaited, and a granted power's row can fail on its own.
    // Until it lands the sheet card has no printed Target line AND suppresses the engine's copy by name,
    // so before this it was the same "enemies, never yourself" fall-back with no card to blame.
    const build = ref({
      id: 'b1', name: 'Lyric', className: 'Bard', version: 3, level: 7,
      selectedPowers: { 'utility-2': { id: 'pw-mw', name: 'Majestic Word' } },
      selectedFeats: {}, selectedEquipment: [], trainedSkills: [],
    } as never);
    const u = usePowerUsage(
      build,
      ref(new Map() as never),                                  // no detail for it yet
      ref({ Str: 10, Con: 13, Dex: 12, Int: 14, Wis: 11, Cha: 20 } as never),
      undefined, undefined,
      ref({ powers: [MAJESTIC_VIEW] } as never),                // but the engine has the card
    );
    const mw = u.sheetPowers.value.find(p => p.name === 'Majestic Word')!;
    assert.equal(mw.target, 'You or one ally in burst', 'the engine\'s compiled line fills the gap');
    assert.equal(mw.targetFilter, 'allyOrSelf');
    assert.equal(chipRow(mw).selfEligible, true);
  });

  it('a SHEET card is read from its printed line exactly as before', () => {
    const sheet = { ...engineCard(bar(MAJESTIC_VIEW), 'burst'), targetFilter: undefined, engineOnly: undefined } as VttPower;
    const row = chipRow(sheet);
    assert.equal(row.selfEligible, true, 'the printed "You or one ally" still answers on its own');
    assert.deepEqual(row.selected.sort(), ['ally', 'bard']);
  });
});
