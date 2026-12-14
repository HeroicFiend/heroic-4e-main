/**
 * pass69 gap hunt — the psionic, rage, form and wild-shape builds, rebuilt
 * above the level their reports used, plus the cross-family checks every one
 * of the twenty-one builds goes through.
 *
 * Reported (sanitized):
 *   tracker TJbtWZbiN6Q0t9rGEg4U (veteran L10) / rPmi2is7M06MbSvOXkFg /
 *     YZILRPszfIUx0fjAgD52 (level 30) / TpFDZROGaDt8Z5MMvSHi (adventurer L1) —
 *     psionic builds: no way to augment inside a delve, the power-point pool
 *     not shown, at-will swaps not registering.
 *   tracker 0tzBnRmYuL6SP9RaR7eQ / FpEwntQeCzR61319qS9o (veteran L5) and
 *     discord general 2026-08-05 — Thri-Kreen Barbarian Lvl 5; Rageblood Vigor
 *     absent from the sheet.
 *   tracker GTIH9ZmfBlJEMIFy3car (REPORTED, still open) — Enlarged Dragon
 *     Breath does not grow the breath from blast 3 to blast 5.
 *   tracker fY0bO6GX33IMkJcIAjHq (level 23 Warden) and discord bug-reports
 *     2026-08-23/25/26 — the daily form's attack not offered separately.
 *   tracker 2tthG43kOqPCPYOENahc — a 16th-level druid with wild shape could not
 *     see a level-6 utility whose only prerequisite was the wild shape power.
 *   discord site-help 2026-08-30 — Eladrin race benefits not used in skills.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-reported-tiers.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { assertSourcesIntact, build, card, gapFixture, power, probe, seat } from './gap-reported-support.js';

const ARDENT12 = build('ardent-augment-12');
const ARDENT16 = build('ardent-augment-16');
const BARB10 = build('barbarian-rage-10');
const BARB14 = build('barbarian-rage-14');
const WARDEN12 = build('warden-form-12');
const WARDEN24 = build('warden-form-24');
const DRUID18 = build('druid-wildshape-18');
const DRUID22 = build('druid-wildshape-22');

describe('pass69 — psionic, rage, form and wild-shape builds above the reported level', () => {
  it('reads only retained production rows', () => {
    for (const f of [ARDENT12, ARDENT16, BARB10, BARB14, WARDEN12, WARDEN24, DRUID18, DRUID22]) {
      assert.ok(assertSourcesIntact(f) > 8, f.id);
    }
  });

  // ── psionic power points ────────────────────────────────────────────────
  it('TJbtWZbiN6Q0t9rGEg4U: the power-point pool reaches the engine and the at-wills carry augment tiers', () => {
    for (const [f, pool] of [[ARDENT12, 8], [ARDENT16, 9]] as const) {
      assert.equal(f.stamp.powerPoints, pool, `${f.id}: the sheet's pool`);
      assert.equal(f.stamp.enginePowerPoints, pool, `${f.id}: PcSetup.powerPoints`);
      const augmentable = f.setup.powers.filter(p => Array.isArray((p as { augments?: unknown[] }).augments) && ((p as { augments: unknown[] }).augments).length);
      assert.ok(augmentable.length >= 4, `${f.id}: only ${augmentable.length} powers arrived with augment tiers`);
      const pooled = f.setup.powers.filter(p => p.usage.pool === 'pp');
      assert.ok(pooled.length >= 4, `${f.id}: only ${pooled.length} powers spend from the point pool`);
      assert.equal(probe(f.id, 'power-points').verdict, 'Correct');
    }
  });

  it('an Ardent at-will executes and its arithmetic is half level + Charisma + enhancement', () => {
    for (const f of [ARDENT12, ARDENT16]) {
      const p = power(f, 'Energizing Strike');
      const half = Math.floor(f.level / 2), cha = Math.floor((f.abilities.Cha - 10) / 2);
      const c = card(f, 'Energizing Strike');
      assert.equal(c.attackBonus, half + cha + 3, `${f.id}: ${c.attackExpression}`);
      const r = seat(f);
      const before = r.state.combatants['foe'].hp;
      r.do({ type: 'Attack', actorId: 'hero', powerId: p.id, targetIds: ['foe'] } as never);
      assert.ok(r.state.combatants['foe'].hp < before, `${f.id}: Energizing Strike dealt no damage on a 19`);
    }
  });

  // ── Dragonborn breath, above the level of the open report ───────────────
  it('GTIH9ZmfBlJEMIFy3car does not recur at 10 or 14: Enlarged Dragon Breath still offers both blast sizes', () => {
    for (const f of [BARB10, BARB14]) {
      const breaths = f.setup.powers.filter(p => /^Dragon Breath/i.test(p.name));
      assert.deepEqual(breaths.map(p => p.area.size).sort(), [3, 5], `${f.id}: breath sizes`);
      const pools = [...new Set(breaths.map(p => p.usage.pool))];
      assert.equal(pools.length, 1, `${f.id}: both sizes must share one encounter use`);
      assert.ok(pools[0], `${f.id}: the shared pool must be named`);
      assert.equal(card(f, 'Dragon Breath').attackType, 'Close blast 3 or 5', `${f.id}: the card must offer the choice`);
      // Spending one size must spend the other (live engine).
      const blast5 = breaths.find(p => p.area.size === 5)!;
      const r = seat(f);
      r.do({ type: 'Attack', actorId: 'hero', powerId: blast5.id, targetIds: ['foe'], origin: { x: 4, y: 2 } } as never);
      for (const b of breaths) {
        const again = r.check({ type: 'Attack', actorId: 'hero', powerId: b.id, targetIds: ['foe'], origin: { x: 4, y: 2 } } as never);
        assert.equal(again.legal, false, `${f.id}: ${b.name} is still available after the shared use was spent`);
      }
      assert.equal(probe(f.id, 'dragon-breath-sizes').verdict, 'Correct');
    }
  });

  it('Rageblood Vigor is the chosen Feral Might and the rage powers are on the bar', () => {
    for (const f of [BARB10, BARB14]) {
      assert.equal(f.ids.resolvedChoices['Class Feature:ID_FMP_CLASS_FEATURE_1051'], 'ID_FMP_CLASS_FEATURE_1061');
      power(f, 'Rage Strike');
      power(f, 'Always Falling Rage');
    }
  });

  it('entering a rage changes the barbarian’s state (live engine)', () => {
    const p = probe('barbarian-rage-10', 'stance-entry');
    assert.equal(p.verdict, 'Correct', p.actual);
    const f = BARB10;
    const rage = power(f, 'Always Falling Rage');
    const r = seat(f);
    const before = JSON.stringify(r.state.combatants['hero']);
    r.do({ type: 'Attack', actorId: 'hero', powerId: rage.id, targetIds: ['foe'] } as never);
    assert.notEqual(JSON.stringify(r.state.combatants['hero']), before, 'entering the rage left the hero unchanged');
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: rage.id, targetIds: ['foe'] } as never).legal, false,
      'a daily rage must not be usable twice in one encounter');
  });

  // ── Warden forms ────────────────────────────────────────────────────────
  it('fY0bO6GX33IMkJcIAjHq context: the daily form AND its separate attack are both on the bar at 12 and 24', () => {
    for (const f of [WARDEN12, WARDEN24]) {
      const forms = f.setup.powers.filter(p => /^Form of /i.test(p.name) && !/ Attack$/.test(p.name));
      assert.ok(forms.length >= 1, `${f.id}: no guardian form`);
      for (const form of forms) {
        const stripped = `${form.name.replace(/^Form of the /i, '')} Attack`;
        const full = `${form.name} Attack`;
        assert.ok(f.setup.powers.some(p => p.name === stripped || p.name === full),
          `${f.id}: ${form.name} has no separate "${stripped}" or "${full}" card`);
      }
      power(f, "Warden's Fury");
      power(f, "Warden's Grasp");
      assert.equal(probe(f.id, 'stance-entry').verdict, 'Correct');
    }
  });

  // ── Druid wild shape ────────────────────────────────────────────────────
  it('2tthG43kOqPCPYOENahc: beast-form powers are refused out of form and legal in it (negative + positive control)', () => {
    for (const f of [DRUID18, DRUID22]) {
      const p = probe(f.id, 'stance-entry');
      assert.equal(p.verdict, 'Correct', `${f.id}: ${p.actual}`);
      const d = p.detail as { gate: { power: string; before: string[]; afterLegal: boolean } | null };
      assert.ok(d.gate, `${f.id}: no beast-form power to gate on`);
      assert.ok(d.gate.before.some(x => /requires beast form/i.test(x)), `${f.id}: ${d.gate.power} refusal reason`);
      assert.equal(d.gate.afterLegal, true, `${f.id}: ${d.gate.power} stayed refused after Wild Shape`);
    }
  });

  it('Eladrin Fey Step is an encounter move action that spends on use', () => {
    for (const f of [DRUID18, DRUID22]) {
      const fs = power(f, 'Fey Step');
      assert.equal(fs.usage.kind, 'encounter');
      assert.equal(fs.action, 'move');
      const r = seat(f);
      assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: fs.id } as never).legal, true);
      r.do({ type: 'UsePower', actorId: 'hero', powerId: fs.id } as never);
      assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: fs.id } as never).legal, false,
        `${f.id}: Fey Step fired twice in one encounter`);
    }
  });

  // ── cross-family ────────────────────────────────────────────────────────
  it('every build in the pass is structurally complete', () => {
    for (const f of gapFixture().families) assert.equal(f.ready, true, `${f.id} left a slot unanswered`);
  });

  it('across all twenty-one builds the sheet and the engine agree on attack bonus and defence', () => {
    for (const p of gapFixture().probes.filter(x => x.mechanic === 'sheet-engine-parity')) {
      assert.equal(p.verdict, 'Correct', `${p.family}: ${p.actual}`);
    }
  });

  it('across all twenty-one builds every defence decomposes with at most one bonus per type', () => {
    for (const p of gapFixture().probes.filter(x => x.mechanic === 'defense-arithmetic')) {
      assert.equal(p.verdict, 'Correct', `${p.family}: ${p.actual}`);
    }
    for (const f of gapFixture().families) {
      assert.deepEqual(f.stamp.defenses, {
        ac: f.stamp.defenceBreakdown.AC.total,
        fort: f.stamp.defenceBreakdown['Fortitude Defense'].total,
        ref: f.stamp.defenceBreakdown['Reflex Defense'].total,
        will: f.stamp.defenceBreakdown['Will Defense'].total,
      }, `${f.id}: engine defences differ from the sheet's`);
    }
  });

  it('across all twenty-one builds no power the sheet shows is refused by the engine without a printed reason', () => {
    for (const p of gapFixture().probes.filter(x => x.mechanic === 'usage-sweep')) {
      const rows = (p.detail as { rows: Array<{ power: string | null; legal: boolean; gated: string[]; reasons: string[] }> }).rows;
      for (const r of rows) {
        if (!r?.power || r.legal) continue;
        assert.ok(r.gated.length > 0, `${p.family}: ${r.power} refused with no printed gate — ${r.reasons.join('; ')}`);
      }
    }
  });

  it('NOTED: the sheet prints no Augment line on a psionic card even though the engine carries the tiers', () => {
    // tracker jLsaou0y2LwBV6008HqB / V3V7hGHSnsXBA8AzTFRg described augment
    // lines rendered as loose notes. Here the engine has them and the card
    // text does not — a player reading the card cannot see what a point buys.
    for (const f of [ARDENT12, ARDENT16]) {
      const d = probe(f.id, 'power-points').detail as { cardsPrintingAugments: string[] };
      assert.equal(d.cardsPrintingAugments.length, 0, `${f.id}: augment text has started appearing on cards — retighten this guard`);
    }
  });
});
