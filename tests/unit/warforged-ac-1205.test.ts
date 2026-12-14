/**
 * 0.8.363 (wzKseSf5 — "Warforged erroneously receive +1 AC bonus"; the reporter names Living Construct).
 *
 * Where the +1 comes from: prod's Living Construct (ID_FMP_RACIAL_TRAIT_406) carries `statadd AC +1 type=Racial`, added
 * by migration 011 (2026-04-07, "missing +1 AC racial bonus that all Warforged get per PHB"). The printed trait (EPG /
 * PHB3, as prod serves its text): "You are a living construct. You do not need to eat, drink, breathe, or sleep. You
 * never make Endurance checks to resist the effect of starvation, thirst, or suffocation. All other conditions and
 * effects affect you normally." The race's other traits (Warforged Mind +1 Will, Warforged Resilience, +2 Endurance and
 * Intimidate, Warforged Resolve) print no AC either. The interpreter reads the node correctly; the node is wrong.
 * Migration 098 removes it (and 011's other unprinted addition, the goliath Powerful Athlete's Oversized grant).
 *
 * The fixture tests/data/bundles/ID_FMP_RACE_28.json is prod's warforged bundle as recorded (with the node).
 *
 * Run: node --import tsx --test tests/unit/warforged-ac-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import { createContext, getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.ts';
import type { EntryWithRules } from '../../packages/shared/src/interpreter/types.ts';

const bundle = (JSON.parse(fs.readFileSync('tests/data/bundles/ID_FMP_RACE_28.json', 'utf8')) as { entries: EntryWithRules[] }).entries;
const LIVING_CONSTRUCT = 'ID_FMP_RACIAL_TRAIT_406';

/** What migration 098's first UPDATE leaves: Living Construct without its AC statadd. */
const asMigrated = (entries: EntryWithRules[]) => entries.map(e => e.internalId !== LIVING_CONSTRUCT ? e
  : { ...e, rules: e.rules.filter(r => !(r.tag === 'statadd' && r.attrs?.name === 'AC')) });

function warforged(entries: EntryWithRules[]) {
  const ctx = createContext(1, { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 10, Cha: 10 });
  const byId = new Map(entries.map(e => [e.internalId, e]));
  const resolver = (id: string) => byId.get(id) ?? null;
  const done = new Set<string>();
  ctx.grantedIds.add('ID_FMP_RACE_28');
  for (let changed = true; changed;) {
    changed = false;
    for (const id of [...ctx.grantedIds]) {
      if (done.has(id)) continue;
      done.add(id);
      const e = byId.get(id);
      if (e) { evaluateEntry(e, ctx, resolver); changed = true; }
    }
  }
  return ctx;
}

test('prod today: the warforged\'s only AC bonus is Living Construct\'s racial +1', () => {
  const lc = bundle.find(e => e.internalId === LIVING_CONSTRUCT)!;
  assert.ok(lc.rules.some(r => r.tag === 'statadd' && r.attrs?.name === 'AC' && r.attrs?.value === '+1'), 'the node 011 added');
  const ctx = warforged(bundle);
  const ac = getStackedStatBreakdown(ctx, 'AC');
  assert.equal(ac.total, 1);
  assert.deepEqual(ac.active.map(b => b.type), ['racial']);
});

test('as migration 098 leaves it: no AC bonus; Living Construct still lets the warforged use components, and Will keeps +1', () => {
  const ctx = warforged(asMigrated(bundle));
  assert.equal(getStackedStatBreakdown(ctx, 'AC').total, 0, 'no warforged trait prints an AC bonus');
  assert.ok(ctx.grantedIds.has('ID_INTERNAL_INTERNAL_CAN_USE_COMPONENTS'));
  assert.equal(getStackedStatBreakdown(ctx, 'Will Defense').total, 1, 'Warforged Mind');
});

test('migration 098 removes exactly those two unprinted rules, guarded', () => {
  const sql = fs.readFileSync('packages/db/migrations/098_warforged_goliath_unprinted_011_1205.sql', 'utf8');
  assert.match(sql, /WHERE NOT \(r->>'tag' = 'statadd' AND r->'attrs'->>'name' = 'AC'\)\s*\)\s*WHERE internal_id = 'ID_FMP_RACIAL_TRAIT_406'\s+AND EXISTS/);
  assert.match(sql, /WHERE NOT \(r->>'tag' = 'grant' AND r->'attrs'->>'name' = 'ID_INTERNAL_INTERNAL_OVERSIZED'\)\s*\)\s*WHERE internal_id = 'ID_FMP_RACIAL_TRAIT_1144'\s+AND EXISTS/);
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
});
