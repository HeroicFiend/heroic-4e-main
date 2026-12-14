/**
 * GAP HUNT (pass69) — probe group 1: healing surges and what "spend a surge" means.
 *
 * Printed rules are quoted from the retained compendium (read-only API
 * http://127.0.0.1:3015, entries fetched 2026-09-11):
 *   - "Healing Surges" — sheepy_glossary_glossary160, PHB p.293 / RC p.258.
 *   - "Healing in combat" — sheepy_glossary_glossary427, PHB p.293 / RC p.257.
 *   - "Dying and Death" — sheepy_glossary_glossary341, PHB / RC.
 *   - "Dying" (condition) — sheepy_glossary_glossary136, PHB p.277 / RC p.231.
 *   - "Temporary Hit Points" — sheepy_glossary_glossary340, PHB p.293 / RC p.258.
 *
 * Setups here are DIRECT ENGINE SETUPS (labelled): each probe is a pure engine
 * rule about the surge economy, not about a card's words. Card-backed healing
 * is probed in gap-healing-leader.test.ts.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-surges.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, has, monster, noEv, pc, runner, type Runner } from './harness.js';

/** Direct setup: one hero, one orc; the orc acts first so the hero's own turn
 *  follows immediately after anything done on the orc's turn. */
function arena1(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
  ] }));
  r.start();
  return r;
}

const hurt = (r: Runner, id: string, amount: number): void => {
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });
};

describe('pass69 probe 1 — the surge economy (PHB p.293 / RC p.258)', () => {
  it('surge value defaults to one quarter of maximum hit points, rounded down (RC p.258 "normally one-quarter of his or her maximum hit points (rounded down)")', () => {
    // DIRECT SETUP. A monster without a printed surge value takes the default;
    // a PC's surge value arrives on the sheet (useCombatResources.ts computes
    // the same floor(maxHp / 4) for the seat).
    const r = runner(encounter({ combatants: [
      monster('troll', { maxHp: 47, surges: 1 }),
      pc('hero', { maxHp: 31, surgeValue: 7 }),
    ] }));
    assert.equal(r.at('troll').surgeValue, 11); // floor(47 / 4)
    assert.equal(r.at('troll').bloodiedValue, 23); // floor(47 / 2)
    assert.equal(r.at('hero').surgeValue, 7); // floor(31 / 4)
  });

  it('"spend a healing surge" pays one surge and restores exactly the surge value', () => {
    // DIRECT SETUP. RC p.258: "When a character spends a healing surge, he or
    // she regains lost hit points and adds them to his or her current hit
    // point total."
    const r = arena1();
    hurt(r, 'hero', 20); // 31 -> 11
    const before = r.at('hero').surges;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true }, label: 'surge' });
    const healed = ev(events, 'Healed');
    assert.equal(healed.amount, 7);
    assert.equal(healed.surgeSpent, true);
    assert.equal(r.at('hero').hp, 18);
    assert.equal(r.at('hero').surges, before - 1);
  });

  it('healing never carries a creature above its maximum hit points', () => {
    // DIRECT SETUP. The surge is still spent; only the hit points are capped.
    const r = arena1();
    hurt(r, 'hero', 3); // 31 -> 28, surge value 7
    const before = r.at('hero').surges;
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true }, label: 'surge' });
    assert.equal(r.at('hero').hp, 31);
    assert.equal(r.at('hero').surges, before - 1);
  });

  it('"as if you had spent a healing surge" restores the value and leaves the surge on the sheet (RC p.258)', () => {
    // DIRECT SETUP for the engine rule; the source-backed receipt for the same
    // rule through a real card is rules-compiler/pass63-leader-healing.md
    // (Miraculous Treatment, accepted — not re-proved here).
    const r = arena1();
    hurt(r, 'hero', 20);
    const before = r.at('hero').surges;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true, noSurgeSpent: true }, label: 'as if' });
    assert.equal(ev(events, 'Healed').amount, 7);
    assert.equal(ev(events, 'Healed').surgeSpent, false);
    assert.equal(r.at('hero').surges, before);
  });

  it('at zero surges a surge-spending heal is refused outright and nothing is rolled or restored', () => {
    // DIRECT SETUP. Accepted preflight receipt: pass63-leader-healing.md.
    const r = arena1({ surges: 0 });
    hurt(r, 'hero', 20);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true, dice: '1d6' }, label: 'surge' });
    noEv(events, 'Healed');
    assert.equal(r.at('hero').hp, 11);
    assert.equal(evs(events, 'RollMade').length, 0, 'no d6 is rolled for a rider the target cannot pay for');
  });

  it('at zero surges a heal that spends no surge still lands', () => {
    // DIRECT SETUP. RC p.257: "Some healing powers restore hit points without
    // requiring your character to spend a healing surge."
    const r = arena1({ surges: 0 });
    hurt(r, 'hero', 20);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', amount: 5 }, label: 'flat' });
    assert.equal(ev(events, 'Healed').amount, 5);
    assert.equal(r.at('hero').hp, 16);
  });

  it('a dying creature that receives healing is first considered to be at 0 hit points (RC "he or she is considered to have 0 hit points, and then the healing surge restores hit points as normal")', () => {
    // DIRECT SETUP. hero 31 hp, bloodied 15, surge value 7. 41 damage -> -10.
    const r = arena1();
    hurt(r, 'hero', 41);
    assert.equal(r.at('hero').hp, -10);
    assert.equal(r.at('hero').status.dying, true);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true, allowUnconscious: true }, label: 'first aid' });
    assert.equal(r.at('hero').hp, 7, 'the surge value counts from 0, not from -10');
  });

  it('healing ends dying and unconscious and leaves the creature prone (RC: "no longer dying, and he or she is conscious but still prone")', () => {
    // DIRECT SETUP. Glossary "Dying": "This condition ends immediately on the
    // creature when it regains hit points."
    const r = arena1();
    hurt(r, 'hero', 41);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true, allowUnconscious: true }, label: 'first aid' });
    const ended = evs(events, 'ConditionEnded').map(e => e.kind);
    assert.ok(ended.includes('dying'), 'dying ends');
    assert.ok(ended.includes('unconscious'), 'unconscious ends');
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(has(r.at('hero'), 'prone'), true, 'still prone');
  });

  it('healing hit points does not touch an existing pool of temporary hit points (RC p.258: temporary hit points are not healing)', () => {
    // DIRECT SETUP.
    const r = arena1();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 6 }, label: 'temp' });
    hurt(r, 'hero', 20); // 6 temp absorbed, 14 to hp -> 17
    assert.equal(r.at('hero').tempHp, 0);
    assert.equal(r.at('hero').hp, 17);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true }, label: 'surge' });
    assert.equal(r.at('hero').hp, 24);
    assert.equal(r.at('hero').tempHp, 0, 'healing never refills temporary hit points');
  });

  it('a surge spend is recorded on the encounter ledger', () => {
    // DIRECT SETUP — the delve record and the seat HUD both read this counter.
    const r = arena1();
    hurt(r, 'hero', 20);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true }, label: 'surge' });
    assert.equal(r.state.history.thisEncounter.surgesSpent, 1);
  });

  it('"as if it had spent two healing surges" heals twice the value and still spends nothing', () => {
    // DIRECT SETUP (Effect.surgeCount, ENGINE-SEMANTICS S3).
    const r = arena1();
    hurt(r, 'hero', 25); // -> 6
    const before = r.at('hero').surges;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true, noSurgeSpent: true, surgeCount: 2 }, label: 'two values' });
    assert.equal(ev(events, 'Healed').amount, 14);
    assert.equal(r.at('hero').surges, before);
  });
});
