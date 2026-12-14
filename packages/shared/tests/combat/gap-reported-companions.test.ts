/**
 * pass69 gap hunt — builds whose powers are about a creature beside them:
 * the Sentinel/Ranger hybrid with two animal companions, and the Shaman's
 * spirit companion, rebuilt above the level the reports used.
 *
 * Reported (sanitized):
 *   tracker zV0zQJ0kRwL2Y9BovH42 (acknowledged, still open) — a Sentinel/Ranger
 *     hybrid at adventurer L3 "did not start with either my Ranger companion or
 *     my Sentinel companion, of which all my powers center around".
 *   discord site-help 2026-09-05 — the same hybrid's at-will picker was empty.
 *   tracker ZCBJn9ws7J0kJ4PnW3JS / R1ewfQiXhLaBqNvGv2kW — Call Spirit Companion's
 *     "10 + one-half your level" hit points never computed; feats that ride the
 *     companion card were not shown.
 *
 * pass67 already seats BOTH companions on a level-3 build of this family. This
 * pass builds the same family at 10 and 14.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-reported-companions.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { assertSourcesIntact, build, power, probe, seat } from './gap-reported-support.js';

const HYBRID10 = build('sentinel-ranger-hybrid-10');
const HYBRID14 = build('sentinel-ranger-hybrid-14');
const SHAMAN16 = build('shaman-spirit-16');
const SHAMAN22 = build('shaman-spirit-22');

describe('pass69 — companion builds above the reported level', () => {
  it('reads only retained production rows', () => {
    for (const f of [HYBRID10, HYBRID14, SHAMAN16, SHAMAN22]) assert.ok(assertSourcesIntact(f) > 8, `${f.id}`);
  });

  it('both hybrid builds chose both companion providers and both resolved to sources', () => {
    for (const f of [HYBRID10, HYBRID14]) {
      const p = probe(f.id, 'companions-seated');
      const d = p.detail as { providers: string[]; bindings: string[]; seated: unknown[] };
      assert.deepEqual([...d.providers].sort(), ['ID_FMP_COMPANION_8', 'ID_WOG_COMPANION_2'], `${f.id}: chosen providers`);
      assert.deepEqual([...d.bindings].sort(), ['ID_FMP_COMPANION_8', 'ID_WOG_COMPANION_2'], `${f.id}: source bindings`);
    }
  });

  // GAP-2 (attempted fix): the choice survived the save/reopen and the source
  // bindings resolved, but Hero Setup seated fewer companions as the level rose
  // — one of two at 10, neither at 14 — on a build whose powers are written
  // around them. The beast was refused because the save-time stamp omits
  // `abilityIncreases`; the Sentinel animal because the Bear's tier-damage
  // printings disagree from 13th level.
  it('Sentinel/Ranger hybrid seats both companions at 10 and at 14', () => {
    assert.equal(HYBRID10.companions.length, 2, `level 10 seated ${HYBRID10.companions.map(c => c.name).join(', ') || 'none'}`);
    assert.equal(HYBRID14.companions.length, 2, `level 14 seated ${HYBRID14.companions.map(c => c.name).join(', ') || 'none'}`);
    assert.deepEqual(HYBRID14.companions.map(c => c.family).sort(), ['ranger-beast', 'sentinel-animal']);
    assert.deepEqual(HYBRID10.companions.map(c => c.family).sort(), ['ranger-beast', 'sentinel-animal']);
  });

  it('each seated companion carries its own level-scaled hit points', () => {
    // Sentinel animal HP is the owner's bloodied value; the Ranger beast's is
    // the Wolf row's own 14 + 8 per level (Martial Power p.39-41).
    const hp = (f: typeof HYBRID10, family: string) => f.companions.find(c => c.family === family)?.maxHp;
    assert.equal(hp(HYBRID10, 'sentinel-animal'), Math.floor(HYBRID10.stamp.maxHp / 2));
    assert.equal(hp(HYBRID14, 'sentinel-animal'), Math.floor(HYBRID14.stamp.maxHp / 2));
    assert.equal(hp(HYBRID10, 'ranger-beast'), 14 + 8 * 10);
    assert.equal(hp(HYBRID14, 'ranger-beast'), 14 + 8 * 14);
  });

  it('each seated companion carries its own level-scaled attack row', () => {
    // Hybrid Beast Mastery takes -1 to attacks and defenses; the Sentinel
    // animal takes no such penalty.
    const atk = (f: typeof HYBRID10, part: string) => {
      const c = (f.setup.companions ?? []).find(x => String(x.name).includes(part));
      return c?.powers?.[0]?.attack?.bonus ?? null;
    };
    assert.equal(atk(HYBRID10, 'Bear'), 5 + 10, 'Bear Companion: printed +5, plus level');
    assert.equal(atk(HYBRID14, 'Bear'), 5 + 14);
    assert.equal(atk(HYBRID10, 'Wolf'), 4 + 10 - 1, 'Wolf: printed +4, plus level, -1 hybrid');
    assert.equal(atk(HYBRID14, 'Wolf'), 4 + 14 - 1);
  });

  it('nothing about a companion is silent: every companion line names the creature', () => {
    for (const f of [HYBRID10, HYBRID14]) {
      const named = f.notAutomated.filter(t => /^(Bear Companion|Wolf):/.test(t));
      assert.ok(named.length >= 2, `${f.id}: companion notes must name the creature (saw ${named.length})`);
    }
    // pass69 adjudication: the Bear's tier damage USED to carry a "+3/+5 versus
    // +2/+4" warning here. It had no second printing behind it — its own power
    // card (ID_WOG_ANIMAL_ATTACK_2) prints the +2-at-13th / +4-at-23rd ladder
    // the seat applies — so the warning is gone and the number stands.
    for (const f of [HYBRID10, HYBRID14]) {
      assert.equal(f.notAutomated.some(t => /Tier damage bonus/.test(t)), false,
        `${f.id}: nothing is uncertain about the Bear's damage`);
    }
  });

  it('both seated companions are real combatants in the engine', () => {
    for (const [f, bearHp] of [[HYBRID10, 37], [HYBRID14, 50]] as const) {
      const r = seat(f);
      const ids = Object.keys(r.state.combatants);
      assert.ok(ids.length >= 3, `${f.id}: hero, foe and both companions are seated`);
      const bear = Object.values(r.state.combatants).find(c => String(c.name ?? '').includes('Bear'));
      const wolf = Object.values(r.state.combatants).find(c => String(c.name ?? '') === 'Wolf');
      assert.ok(bear, `${f.id}: the Bear Companion must reach the encounter (saw ${ids.join(', ')})`);
      assert.ok(wolf, `${f.id}: the Ranger beast must reach the encounter (saw ${ids.join(', ')})`);
      assert.equal(bear.maxHp, bearHp, 'the companion keeps the hit points Hero Setup derived');
    }
  });

  // ── Shaman spirit companion ─────────────────────────────────────────────
  it('Call Spirit Companion is a legal conjuration and lifts the gate on spirit-only powers', () => {
    for (const f of [SHAMAN16, SHAMAN22]) {
      const p = probe(f.id, 'stance-entry');
      assert.equal(p.verdict, 'Correct', `${f.id}: ${p.actual}`);
      const d = p.detail as { gate: { power: string; before: string[]; afterLegal: boolean } | null };
      assert.ok(d.gate, `${f.id}: no spirit-gated power to use as a negative control`);
      assert.ok(d.gate.before.some(x => /spirit companion must be present/i.test(x)),
        `${f.id}: ${d.gate.power} must be refused while the spirit is absent`);
      assert.equal(d.gate.afterLegal, true, `${f.id}: ${d.gate.power} must become legal once the spirit is conjured`);
    }
  });

  it('conjuring the spirit puts something on the board (live engine)', () => {
    for (const f of [SHAMAN16, SHAMAN22]) {
      const call = power(f, 'Call Spirit Companion');
      const r = seat(f);
      const before = Object.keys(r.state.conjurations ?? {}).length + Object.keys(r.state.combatants).length;
      // 0.8.351 (O-CONJ-A): the spirit goes in a square the use picks (within its burst, free, seen) — beside the hero here.
      const at = r.at('hero').pos;
      const free = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]].map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy }))
        .find(c => r.check({ type: 'UsePower', actorId: 'hero', powerId: call.id, origin: c } as never).legal);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: call.id, ...(free ? { origin: free } : {}) } as never);
      const after = Object.keys(r.state.conjurations ?? {}).length + Object.keys(r.state.combatants).length;
      assert.ok(after > before, `${f.id}: Call Spirit Companion added nothing to the board`);
    }
  });

  it('Elven Accuracy is an encounter free action that spends on use (positive + negative control)', () => {
    for (const f of [SHAMAN16, SHAMAN22]) {
      const p = probe(f.id, 'racial-reaction');
      assert.equal(p.verdict, 'Correct', `${f.id}: ${p.actual}`);
      const ea = power(f, 'Elven Accuracy');
      assert.equal(ea.usage.kind, 'encounter');
      assert.equal(ea.action, 'free');
      const r = seat(f);
      assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: ea.id } as never).legal, true);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: ea.id } as never);
      assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: ea.id } as never).legal, false,
        `${f.id}: Elven Accuracy fired twice in one encounter`);
    }
  });
});
