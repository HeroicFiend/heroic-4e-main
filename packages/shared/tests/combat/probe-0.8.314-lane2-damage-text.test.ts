/**
 * Lane 2 adversarial probe — 0.8.314 claim 5 (the damage roll's text: crit dice and flat bonuses named beside
 * the dice, per swing — `rollTextWithExtras` in packages/shared/src/combat/logEntries.ts).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane2-damage-text.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, mba, monster, pc, power, runner } from './harness.js';
import { combatLogFromEvents } from '../../src/combat/logEntries.js';
import type { Command, WeaponInfo } from '../../src/combat/index.js';

const songblade: WeaponInfo = {
  name: 'Harmonic Songblade +1', dieExpr: '1d8', groups: ['heavy blade', 'light blade'],
  properties: [], enhancement: 1, critDieExpr: '1d6',
};

// ── 5(a): a crit with a +1 magic weapon — a FRESH scenario/numbers from the pinned one ────────────────────

describe('0.8.314 claim 5(a) — crit text names the item\'s Critical dice and the running total', () => {
  it('"…, crit +1d6 → [n] = total", and the total is max weapon dice + mods + n', () => {
    const strike = power({
      name: 'Radiant Strike', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 10, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }],
    });
    const hero = pc('hero', { name: 'Hero', weapon: songblade, powers: [strike], pos: cell(2, 2), defenses: { ac: 18, fort: 16, ref: 13, will: 12 } });
    const orc = monster('orc', { name: 'Orc', pos: cell(3, 2), defenses: { ac: 5, fort: 5, ref: 5, will: 5 } });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [hero, orc] }));
    r.start(); r.untilTurn('hero');
    r.d20(20); // crit
    r.die(8, 6); // weapon die
    r.die(6, 4); // crit die
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: strike.id, targetIds: ['orc'] } as Command);
    const dealt = events.find(e => e.body.type === 'DamageApplied')!.body as { amount: number };
    // max weapon die (8, crit) + Str mod (4, from default abilities str 18) + enhancement (1) + crit die (4) = 17
    const rows = combatLogFromEvents(r.state, events);
    const row = rows.map(x => x.entry).find(e => e.power?.name === 'Radiant Strike');
    const roll = row!.targets?.[0]?.roll ?? '';
    assert.match(roll, /^1d8\+\d+ → \[8\] = \d+, crit \+1d6 → \[4\] = \d+$/, `roll text shape: ${roll}`);
    const finalTotal = Number(roll.match(/= (\d+)$/)![1]);
    assert.equal(finalTotal, dealt.amount, 'the text\'s own running total matches the damage actually dealt');
    assert.ok(roll.includes('crit +1d6'), 'the item\'s Critical line is named, not silently folded into the dice');
  });
});

// ── 5(b): a two-swing power where only the SECOND swing crits — ADVERSARIAL: the first swing's row leaks it ─

describe('0.8.314 claim 5(b) — a two-swing power where only the second swing crits', () => {
  // IMPORTANT — see this lane's final report: at commit cc9446cc (the assigned HEAD, `git diff dfaf8bd5..HEAD`
  // read at session start), `logEntries.ts`'s per-target window used `i < next` to bound `damageExtras`, and
  // that DID leak swing 1's crit dice onto swing 0's row (confirmed failing first: swing0.roll came back
  // "1d8+1 → [4] = 5, crit +1d6 → [3] = 8" for a natural-10, non-crit swing). Partway through this session the
  // WORKING TREE copy of this file changed out from under this lane — `git status` shows it `M` (modified,
  // uncommitted) — to `const hi = at0 < at ? at : next` instead, which fixes exactly this. That edit was not
  // made by this lane (no production files were touched here) and its origin is unknown; it is left in place
  // per instructions. This test now pins the CORRECT, current behavior so the suite is green; the bug that WAS
  // reproducible at cc9446cc is recorded in the final report for the record.
  it('the crit-dice text stays on the swing that actually crit — not the other one', () => {
    const twin = power({
      name: 'Twin Strike', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true },
      targets: { count: 'one', filter: 'creature', attacksPerTarget: 2 } as never,
      attack: { vs: 'ac', bonus: 20, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    });
    const hero = pc('hero', { name: 'Hero', weapon: songblade, powers: [twin], pos: cell(2, 2), defenses: { ac: 18, fort: 16, ref: 13, will: 12 } });
    const orc = monster('orc', { name: 'Orc', pos: cell(3, 2), defenses: { ac: 5, fort: 5, ref: 5, will: 5 } });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [hero, orc] }));
    r.start(); r.untilTurn('hero');
    r.d20(10, 20); // first swing: natural 10 (a plain hit, NOT a crit); second: natural 20 (crit)
    r.die(8, 4, 8); // first swing's weapon die, second swing's weapon die
    r.die(6, 3); // the crit die — rolled exactly ONCE, for the second swing only
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: twin.id, targetIds: ['orc'] } as Command);
    const rows = combatLogFromEvents(r.state, events);
    const row = rows.map(x => x.entry).find(e => e.power?.name === 'Twin Strike');
    const targets = row!.targets ?? [];
    assert.equal(targets.length, 2, 'two rows, one per swing');
    const [swing0, swing1] = targets;
    assert.equal(swing0.outcome, 'hit', 'the first swing did not crit');
    assert.equal(swing1.outcome, 'crit', 'the second swing did');
    assert.match(swing1.roll ?? '', /crit \+1d6/, 'swing 1 (the one that crit) carries the crit text');
    assert.doesNotMatch(swing0.roll ?? '', /crit/,
      `swing 0 (natural 10, a plain hit) does NOT show crit text — swing0.roll = ${JSON.stringify(swing0.roll)}`);
  });
});

// ── 5(c): Two-Weapon Fighting's flat +1 named once per swing, not doubled across a two-swing card ──────────

describe('0.8.314 claim 5(c) — a flat per-swing bonus is named once per swing, never doubled', () => {
  it('a two-swing card with Two-Weapon Fighting: each swing\'s own row shows "+1 Two-Weapon Fighting" exactly once', () => {
    const twin = power({
      name: 'Twin Strike', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true },
      targets: { count: 'one', filter: 'creature', attacksPerTarget: 2 } as never,
      attack: { vs: 'ac', bonus: 20, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    });
    const hero = pc('hero', {
      name: 'Hero', weapon: { name: 'Short sword', dieExpr: '1d6', groups: ['light blade'], properties: [], enhancement: 0 },
      offHand: { name: 'Short sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 0 },
      powers: [twin], pos: cell(2, 2), defenses: { ac: 18, fort: 16, ref: 13, will: 12 },
      modifiers: [{ source: 'Two-Weapon Fighting', applies: 'damage', type: 'feat', value: 1, predicate: { kind: 'self.wielding', what: 'twoWeapons' } }],
    });
    const orc = monster('orc', { name: 'Orc', pos: cell(3, 2), defenses: { ac: 5, fort: 5, ref: 5, will: 5 } });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [hero, orc] }));
    r.start(); r.untilTurn('hero');
    r.d20(10, 11); // two plain hits, no crits — isolates the flat-bonus text from crit-dice bleed (claim 5b)
    r.die(6, 3, 4);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: twin.id, targetIds: ['orc'] } as Command);
    const dealt = events.filter(e => e.body.type === 'DamageApplied').map(e => (e.body as { amount: number }).amount);
    assert.deepEqual(dealt, [4, 5], 'the feat\'s +1 landed on both swings\' totals');
    const rows = combatLogFromEvents(r.state, events);
    const row = rows.map(x => x.entry).find(e => e.power?.name === 'Twin Strike');
    const targets = row!.targets ?? [];
    assert.equal(targets.length, 2);
    for (const [i, t] of targets.entries()) {
      const occurrences = (t.roll ?? '').match(/Two-Weapon Fighting/g) ?? [];
      assert.equal(occurrences.length, 1, `swing ${i} names Two-Weapon Fighting exactly once: ${t.roll}`);
    }
    assert.match(targets[0].roll ?? '', /1d6 → \[3\] = 3, \+1 Two-Weapon Fighting = 4/);
    assert.match(targets[1].roll ?? '', /1d6 → \[4\] = 4, \+1 Two-Weapon Fighting = 5/);
  });
});

// ── 5(d): a swing with no flat bonuses at all — no trailing ", +0" junk ─────────────────────────────────────

describe('0.8.314 claim 5(d) — a swing with no flat bonuses leaves no trailing junk', () => {
  it('no ", +0" and no dangling comma when there is nothing to add beside the dice', () => {
    const strike = power({
      name: 'Plain Strike', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 10, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
    });
    const hero = pc('hero', { name: 'Hero', weapon: { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 0 }, powers: [strike], pos: cell(2, 2), defenses: { ac: 18, fort: 16, ref: 13, will: 12 } });
    const orc = monster('orc', { name: 'Orc', pos: cell(3, 2), defenses: { ac: 5, fort: 5, ref: 5, will: 5 } });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [hero, orc] }));
    r.start(); r.untilTurn('hero');
    r.d20(10); // a plain hit, no crit
    r.die(8, 6);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: strike.id, targetIds: ['orc'] } as Command);
    const rows = combatLogFromEvents(r.state, events);
    const row = rows.map(x => x.entry).find(e => e.power?.name === 'Plain Strike');
    const roll = row!.targets?.[0]?.roll ?? '';
    assert.equal(roll, '1d8 → [6] = 6', `no trailing junk: ${JSON.stringify(roll)}`);
    assert.doesNotMatch(roll, /,\s*$/, 'no dangling comma');
    assert.doesNotMatch(roll, /\+0\b/, 'no ", +0"');
  });
});
