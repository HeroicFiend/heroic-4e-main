/**
 * 0.8.308 — a user's bard, tracker m7DIroNMb1ex0zydnwWd.
 *
 *   "Could not target myself with either Majestic Word or Moment of Escape during the fights."
 *
 * The second half of that report, and the one that covers BOTH cards: in a delve a plain tap on the map
 * only ever marked an ENEMY. `VttPage.vue`'s tap gate was `tapIsEnemy = !token.isPlayerControlled &&
 * !token.characterId`; a tap on your own hero switched the active hero instead, and a tap on an ally did
 * nothing at all. So a card whose Target line is "You or one ally" or "One ally" could not be pointed at
 * anybody, while the panel's own instruction read "tap your target on the map, then roll from the Targets
 * panel" and `fireGate` said "Tap a target on the map." Ctrl/shift-click was the only way in — on a
 * desktop, by somebody who knew — and a phone has no modifier key.
 *
 * 0.8.285's changelog had already promised this ("tap your own token and it joins the target list"); that
 * commit changed the two target-list FILTERS and never the tap itself.
 *
 * The rule is the primed card's own compiled Target line, and it applies only while a card is primed —
 * with nothing primed, a tap on your own hero still switches the active hero.
 *
 * Run: node --import tsx --test tests/unit/delve-tap-marks-ally-20260919.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { primedTapMarks, primedTapRefusesDowned } from '../../packages/client/src/components/proving/engineUi.ts';

const BARD = 'tok-bard';
const tok = (id: string, isPlayerControlled: boolean, currentHp = 20) => ({ id, isPlayerControlled, currentHp });

const me = tok(BARD, true);
const ally = tok('tok-tank', true);
const orc = tok('tok-orc', false);

const card = (filter: string, kind: 'attack' | 'utility' | 'feature' | 'trait' = 'feature') =>
  ({ kind, targets: { filter } });

const marks = (power: ReturnType<typeof card> | null, token: typeof me): boolean =>
  primedTapMarks({ power, actorId: BARD, token });

describe('0.8.308 — a primed card decides what a tap marks', () => {
  it('Majestic Word ("You or one ally in burst") marks the bard itself and its ally', () => {
    assert.equal(marks(card('allyOrSelf'), me), true);
    assert.equal(marks(card('allyOrSelf'), ally), true);
    assert.equal(marks(card('allyOrSelf'), orc), false, 'and never an enemy');
  });

  it('Moment of Escape ("One ally") marks the ally but not the caster — RAW an ally is not you', () => {
    assert.equal(marks(card('ally'), ally), true);
    assert.equal(marks(card('ally'), me), false);
    assert.equal(marks(card('ally'), orc), false);
  });

  it('an attack still marks only enemies, and a "one creature" card marks anybody', () => {
    assert.equal(marks(card('enemy', 'attack'), orc), true);
    assert.equal(marks(card('enemy', 'attack'), ally), false);
    assert.equal(marks(card('enemy', 'attack'), me), false);
    for (const t of [me, ally, orc]) assert.equal(marks(card('creature', 'attack'), t), true);
  });

  it('a "Target: you" card marks the caster only', () => {
    assert.equal(marks(card('self', 'utility'), me), true);
    assert.equal(marks(card('self', 'utility'), ally), false);
  });

  it('with NO card primed a tap marks nothing — the hero switch keeps the tap', () => {
    for (const t of [me, ally, orc]) assert.equal(marks(null, t), false);
    // A primed card the engine compiled with no target line at all changes nothing either.
    assert.equal(primedTapMarks({ power: { kind: 'utility', targets: null }, actorId: BARD, token: me }), false);
  });
});

describe('0.8.308 — a downed creature is no target for an attack, but is for a heal', () => {
  it('an attack refuses it; a leader\'s word picks it up', () => {
    assert.equal(primedTapRefusesDowned({ kind: 'attack' }, 0), true);
    assert.equal(primedTapRefusesDowned({ kind: 'feature' }, 0), false, 'Majestic Word compiles allowUnconscious');
    assert.equal(primedTapRefusesDowned({ kind: 'utility' }, 0), false);
    // Nothing primed: the old blanket refusal stands, so an idle tap on a corpse still says so.
    assert.equal(primedTapRefusesDowned(null, 0), true);
  });

  it('a creature still standing is never refused', () => {
    for (const p of [null, { kind: 'attack' as const }, { kind: 'feature' as const }]) {
      assert.equal(primedTapRefusesDowned(p, 20), false);
      assert.equal(primedTapRefusesDowned(p, undefined), false);
    }
  });
});

describe('0.8.308 — the delve tap gate calls that rule', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n');

  it('VttPage lets a primed card widen the tap, and asks the shared rule about a downed creature', () => {
    // REPORTED shape: `isProving.value ? tapIsEnemy : …` — enemies only, forever.
    assert.ok(
      /isProving\.value \? \(tapIsEnemy \|\| primedTakes\)/.test(src),
      'the delve tap admits the primed card\'s own targets beside the enemies',
    );
    assert.ok(/primedTapRefusesDowned\(/.test(src), 'the "already down" refusal is the shared rule now');
    assert.ok(!/if \(\(token\.currentHp \?\? 1\) <= 0\) \{\n\s+toast\.info\(`\$\{token\.name\} is already down/.test(src),
      'the blanket refusal is gone');
  });
});
