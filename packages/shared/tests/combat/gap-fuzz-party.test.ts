/**
 * pass69 gap hunt — PART B: a seeded multi-hero fuzz with engine invariants
 * and replay determinism. The machinery is in `gap-fuzz-harness.ts`.
 *
 * The four compiled heroes (gap-team-party.ts) fight the delve generator's own
 * level-1 room-1 garrison (`delveSlotPlans` + `quickMonsterSetup`, the offline
 * path `buildSyntheticDelve` and `net-delve-gen.mjs` take). Every actor —
 * heroes and monsters alike — plays by picking a RANDOM LEGAL command from the
 * engine's own legality API (`propose`), and every pending decision is answered
 * with a random legal option.
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-fuzz-party.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { execute, playbackRng, type EncounterState } from '../../src/combat/index.js';
import { replay } from '../../src/combat/replay.js';
import { coverageOf, fuzzSetup, runEncounter, SEEDS, DETERMINISM_SEEDS } from './gap-fuzz-harness.js';

// ── Tests ────────────────────────────────────────────────────────────────

describe('gap-fuzz B — 200 seeded encounters, four compiled heroes vs the generator\'s level-1 room', () => {
  const runs = SEEDS.map(seed => runEncounter(seed));

  it('the fuzz actually played: every seed reached combat and issued commands', () => {
    for (const r of runs) {
      assert.ok(r.issued > 5, `seed ${r.seed} issued only ${r.issued} commands`);
    }
    const total = runs.reduce((n, r) => n + r.issued, 0);
    assert.ok(total > 200 * 20, `the whole sweep issued ${total} commands`);
  });

  it('the sweep reached the parts of the engine a party actually uses', () => {
    const cov = coverageOf(runs);
    const n = (k: string): number => cov.commandTypes[k] ?? 0;
    const e = (k: string): number => cov.eventTypes[k] ?? 0;
    assert.ok(n('Attack') > 1500, `attacks issued: ${n('Attack')}`);
    assert.ok(e('DamageApplied') > 1500, `damage packets: ${e('DamageApplied')}`);
    assert.ok(e('Healed') > 300, `heals: ${e('Healed')}`);
    assert.ok(e('OAProvoked') > 50, `opportunity attacks provoked: ${e('OAProvoked')}`);
    assert.ok(e('MarkApplied') > 100, `marks: ${e('MarkApplied')}`);
    assert.ok(e('Died') > 100, `deaths: ${e('Died')}`);
    assert.ok(e('Dying') > 20, `heroes dropped: ${e('Dying')}`);
    assert.ok(e('ZoneTicked') > 50, `zone ticks: ${e('ZoneTicked')}`);
    assert.ok(e('DecisionOpened') > 200, `decisions opened: ${e('DecisionOpened')}`);
    assert.ok(n('ChooseTarget') + n('ChooseMoveDestination') + n('KnockOut') + n('TakeOA') + n('DeclineOA') > 150,
      `decisions answered by their owner: ${JSON.stringify(cov.commandTypes)}`);
    // pass69 fix lane (threshold corrected, with the fixes): this sweep plays RANDOM legal commands, so a
    // cleared room was always a coin flip — 4 of 200 before. The party now deals the damage its CARDS say
    // (stamped riders are paid once, the off-hand dagger rolls its own 1d4, Deep Freeze lands no immediate
    // packet), about 14% less across the sweep (3,933 -> 3,392 damage packets, 749 -> 650 deaths), and no
    // random walk reaches a clear. What this test is for — that the sweep REACHES the engine a party uses — is
    // pinned by the counts above; the outcome of random play is not a coverage property.
    assert.ok((cov.eventTypes.Died ?? 0) > 100, `monsters killed across the sweep: ${cov.eventTypes.Died ?? 0}`);
  });

  // NOTED-HONESTLY: across the sweep the ONLY `reaction` window that ever opens
  // for a hero is the empty-payload Combat Challenge trigger of GAP-1
  // (`enemyShiftsFrom`, `then: { effects: [] }`). Every other trigger the
  // compiler gave these four level-1 heroes is `auto: true`, and `needsDecision`
  // (triggers.ts:475) requires `!trigger.auto` — so the reaction-window path is
  // barely exercised here, and what it does exercise is the defect.
  it('NOTED: the only reaction window this party can open is the empty Combat Challenge trigger (GAP-1)', () => {
    const labels = new Set<string>();
    for (const r of runs) {
      for (const e of r.log) {
        if (e.body.type === 'DecisionOpened' && e.body.decision.kind === 'reaction') {
          labels.add(`${e.body.decision.trigger}:${e.body.decision.options.map(o => o.label).join(',')}`);
        }
      }
    }
    // pass69 team GAP-1 (corrected, with the fix): the ONE window this party could open came from Combat
    // Challenge's empty granted trigger, which cost the Fighter its immediate action and did nothing. That
    // trigger is gone (the class feature's own two answer the events), and the engine now refuses to make a
    // candidate of any trigger whose response is empty — so no window at all is opened for nothing.
    assert.deepEqual([...labels], [],
      `observed reaction windows: ${JSON.stringify([...labels])}`);
    const triggers = runs[0].state.combatants['fighter'].passives.triggers ?? [];
    assert.equal(triggers.every(t => t.auto === true), true,
      `and the seat's compiled feature triggers all fire automatically: ${JSON.stringify(triggers.map(t => ({ when: t.when, auto: t.auto })))}`);
  });

  // NOTED-HONESTLY: `MarkPunished` is declared (types.ts:2047) and rendered
  // (describe.ts:479) but nothing in the engine ever emits it, so the combat log
  // never carries a "mark punished" line — the feed shows the basic attack alone.
  it('NOTED: the MarkPunished event is never emitted, though marks are applied and punished', () => {
    const cov = coverageOf(runs);
    assert.ok((cov.eventTypes.MarkApplied ?? 0) > 100, 'marks were applied');
    assert.equal(cov.eventTypes.MarkPunished ?? 0, 0, 'observed: the event type is dead code');
  });

  it('no engine invariant was violated', () => {
    const all = runs.flatMap(r => r.violations);
    const byKind = new Map<string, number>();
    for (const v of all) byKind.set(v.kind, (byKind.get(v.kind) ?? 0) + 1);
    assert.deepEqual([...byKind.entries()], [],
      `violations: ${JSON.stringify([...byKind.entries()])}\nfirst five: ${JSON.stringify(all.slice(0, 5), null, 1)}`);
  });

  it('every command propose() called legal was accepted by execute()', () => {
    const bad = runs.filter(r => r.legalButRefused > 0);
    assert.deepEqual(bad.map(r => ({ seed: r.seed, n: r.legalButRefused })), []);
  });

  it('every refusal carried a reason', () => {
    const bad = runs.filter(r => r.refusedWithoutReason > 0);
    assert.deepEqual(bad.map(r => ({ seed: r.seed, n: r.refusedWithoutReason })), []);
  });

  it('replaying the recorded command log from the setup reproduces the final state byte-for-byte', () => {
    for (const seed of DETERMINISM_SEEDS) {
      const live = runs.find(r => r.seed === seed);
      assert.ok(live, `seed ${seed} in the sweep`);
      const again = replay(structuredClone(fuzzSetup(seed)), live.commands, live.state.rngLog);
      assert.deepEqual(again.rejected, [], `seed ${seed}: replay rejected commands the live run accepted`);
      assert.equal(JSON.stringify(again.state), JSON.stringify(live.state), `seed ${seed}: replay diverged`);
    }
  });

  it('serialize -> deserialize -> continue equals uninterrupted play', () => {
    for (const seed of DETERMINISM_SEEDS) {
      const live = runs.find(r => r.seed === seed)!;
      const cut = Math.floor(live.commands.length / 2);
      const head = live.commands.slice(0, cut);
      const tail = live.commands.slice(cut);
      const first = replay(structuredClone(fuzzSetup(seed)), head, live.state.rngLog);
      // The JSON round trip is exactly what the host does when it publishes the
      // state and a seat reloads it.
      let resumed = JSON.parse(JSON.stringify(first.state)) as EncounterState;
      assert.equal(JSON.stringify(resumed), JSON.stringify(first.state), `seed ${seed}: the state is not JSON-stable`);
      const rng = playbackRng(live.state.rngLog.slice(first.rolls.used));
      for (const cmd of tail) resumed = execute(resumed, cmd, rng).state;
      assert.equal(JSON.stringify(resumed), JSON.stringify(live.state), `seed ${seed}: resuming from a serialized state diverged`);
    }
  });

  it('the same seed replayed twice gives the same command log (no hidden randomness)', () => {
    for (const seed of DETERMINISM_SEEDS.slice(0, 3)) {
      const a = runEncounter(seed);
      const b = runEncounter(seed);
      assert.equal(JSON.stringify(a.commands), JSON.stringify(b.commands), `seed ${seed}: the fuzz itself is not deterministic`);
      assert.equal(JSON.stringify(a.state), JSON.stringify(b.state), `seed ${seed}: the engine is not deterministic`);
    }
  });
});
