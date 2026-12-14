/**
 * The recall button for a dismissed animal companion (pass69, review item 2).
 *
 * A Sentinel's animal that drops to 0 hit points "disappears as the primal
 * magic that sustains it dissipates" (HotFK, Animal Companion), so it is off
 * the board with no view row of its own — and until now nothing in the seat's
 * UI could call it back at all: only probe scripts issued RecallCompanion.
 *
 * Two halves, tested here: the engine view publishes the row and the
 * affordance on the OWNER's combatant, and the button model reads them.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { companionRecallButtons } from '../../packages/client/src/components/proving/companionRecall.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { arenaSetup } from '../../packages/shared/src/proving/sim.ts';

// ── the button model ──────────────────────────────────────────────────────

const rowView = (rows: unknown[]) => ({ combatants: [{ id: 'hero', dismissedCompanions: rows }] } as never);

describe('the recall button model', () => {
  it('shows nothing when the seat has no dismissed companion', () => {
    assert.deepEqual(companionRecallButtons({ combatants: [{ id: 'hero' }] } as never, 'hero'), []);
    assert.deepEqual(companionRecallButtons(rowView([]), 'hero'), []);
    assert.deepEqual(companionRecallButtons(null, 'hero'), []);
    assert.deepEqual(companionRecallButtons(rowView([{ id: 'pet' }]), null), []);
  });

  it('labels the button with the creature and the printed price', () => {
    const [b] = companionRecallButtons(rowView([
      { id: 'pet', label: 'Bear Companion', costLabel: 'minor action, 1 surge', canRecall: true },
    ]), 'hero');
    assert.equal(b.companionId, 'pet');
    assert.equal(b.label, 'Recall Bear Companion');
    assert.equal(b.title, 'Recall companion — minor action, 1 surge');
    assert.equal(b.enabled, true);
    assert.equal(b.whyNot, null);
  });

  it('greys with the view’s own reason', () => {
    const [b] = companionRecallButtons(rowView([
      { id: 'pet', label: 'Bear Companion', costLabel: 'minor action, 1 surge', canRecall: false, whyNot: 'Borin has no healing surge to spend' },
    ]), 'hero');
    assert.equal(b.enabled, false);
    assert.equal(b.whyNot, 'Borin has no healing surge to spend');
  });

  it('greys while a command is in flight, and says that instead', () => {
    const [b] = companionRecallButtons(rowView([
      { id: 'pet', label: 'Bear Companion', costLabel: 'minor action, 1 surge', canRecall: true },
    ]), 'hero', { inFlight: true });
    assert.equal(b.enabled, false);
    assert.match(b.whyNot ?? '', /in flight/);
  });

  it('reads only THIS seat’s row', () => {
    const v = { combatants: [
      { id: 'other', dismissedCompanions: [{ id: 'theirs', label: 'Wolf', costLabel: 'minor action, 1 surge', canRecall: true }] },
      { id: 'hero' },
    ] } as never;
    assert.deepEqual(companionRecallButtons(v, 'hero'), []);
    assert.equal(companionRecallButtons(v, 'other').length, 1);
  });
});

// ── the published field ───────────────────────────────────────────────────

function scene(over: Record<string, unknown> = {}) {
  const pet = {
    kind: 'monster', id: 'pet', name: 'Bear Companion', side: 'party', controller: 'host',
    pos: { x: 4, y: 3, elev: 0 }, level: 3, role: null, groupRole: 'standard', size: 'medium',
    maxHp: 15, hp: 15, surges: 0, surgeValue: 3, initiativeBonus: 0,
    abilities: { str: 20, con: 17, dex: 12, int: 2, wis: 16, cha: 6 },
    defenses: { ac: 16, fort: 18, ref: 14, will: 18 }, powers: [],
    ownerId: 'hero', companion: { kind: 'animal', acts: 'ownersTurn', label: 'Bear Companion', sharedMovement: 'sentinel-animal' },
  };
  const hero = {
    kind: 'pc', id: 'hero', characterId: 'h', name: 'Borin', side: 'party', controller: 'host',
    pos: { x: 3, y: 3, elev: 0 }, level: 3, className: 'Hybrid',
    maxHp: 31, surges: 7, surgeValue: 7, speed: 6, initiativeBonus: 40,
    abilities: { str: 11, con: 13, dex: 16, int: 10, wis: 14, cha: 12 },
    defenses: { ac: 18, fort: 15, ref: 18, will: 15 }, powers: [], ...over,
  };
  let state = createEncounter(arenaSetup(7, [hero as never], [pet as never]) as never);
  const rng = seededRng(7);
  state = execute(state, { type: 'StartEncounter', actorId: 'host' } as never, rng).state;
  return { state, rng };
}

interface RecallRow { id: string; label: string; costLabel: string; canRecall: boolean; whyNot?: string }
function rowsFor(state: unknown): RecallRow[] {
  const me = view(state as never, 'host').combatants.find(c => c.id === 'hero') as { dismissedCompanions?: RecallRow[] } | undefined;
  return me?.dismissedCompanions ?? [];
}

describe('the view publishes the dismissed companion on its owner', () => {
  it('nothing is published while the companion is on the board', () => {
    const { state } = scene();
    assert.deepEqual(rowsFor(state), []);
  });

  it('once it disappears the owner carries the row, with the printed price', () => {
    const s = scene();
    const state = execute(s.state, { type: 'SetHp', actorId: 'host', targetId: 'pet', hp: 0 } as never, s.rng).state;
    const rows = rowsFor(state);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'pet');
    assert.equal(rows[0].label, 'Bear Companion');
    assert.equal(rows[0].costLabel, 'minor action, 1 surge');
    assert.equal(rows[0].canRecall, true, rows[0].whyNot ?? '');
    // And the button model turns that into an enabled button.
    const [b] = companionRecallButtons(view(state as never, 'host') as never, 'hero');
    assert.equal(b.enabled, true);
    assert.equal(b.label, 'Recall Bear Companion');
  });

  it('with no healing surge the row is published but greyed, and says why', () => {
    const s = scene({ surges: 0 });
    const state = execute(s.state, { type: 'SetHp', actorId: 'host', targetId: 'pet', hp: 0 } as never, s.rng).state;
    const rows = rowsFor(state);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].canRecall, false);
    assert.match(rows[0].whyNot ?? '', /no healing surge/);
  });

  it('the enemy side never sees another seat’s recall row', () => {
    const s = scene();
    const state = execute(s.state, { type: 'SetHp', actorId: 'host', targetId: 'pet', hp: 0 } as never, s.rng).state;
    const enemy = view(state as never, 'enemy').combatants.find(c => c.id === 'hero') as { dismissedCompanions?: unknown } | undefined;
    assert.equal(enemy?.dismissedCompanions, undefined, 'the field is own-side only');
  });
});
