/**
 * 0.8.363 (zkYg1hhH — "If the character is a hybrid, selecting paragon multiclassing brings up the same
 * selection as paragon hybrid, i.e., you can select a hybrid talent feat instead of switching an at-will power").
 *
 * The two choices share a pick because the DATA says so: Paragon Multiclassing (prod
 * ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING, 2026-12-05) carries
 *   grant ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT type=Feat Level=11 requires=ID_INTERNAL_CLASS_HYBRID
 * and Paragon Hybrid Talent's rule is `select type="Class Feature" Category="$$HYBRID"` — the Paragon Hybrid option's
 * hybrid talent. The printed options:
 *   Paragon Multiclassing, PHB p.209: "At 11th level, you can choose to replace one of your at-will powers with an
 *     at-will power from your second class." (and the encounter 7 / utility 10 / daily 19 picks) — no Hybrid Talent.
 *   Paragon Tier Hybrids, PHB3 p.135 / RC p.87: "At 11th level, you gain Hybrid Talent as a bonus feat, even if you
 *     already have it." — that option alone.
 * Migration 099 drops the one grant. Not applied here (no DB in unit tests): this test pins the shape the migration
 * removes, shows with the interpreter that the grant is the only source of the hybrid talent pick, and that what is
 * left still gives the at-will swap and the three picks.
 * The headless probe scripts/qa-tmp/r363/b1-paragon-step-probe.mjs shows the Paragon step before (Hybrid Talent
 * Option asked, the reporter's human bard|cleric 11) and with the bundle served as 099 leaves it (not asked; the swap offered).
 *
 * Run: node --import tsx --test tests/unit/paragon-multiclassing-hybrid-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { evaluateEntry } from '../../packages/shared/src/interpreter/evaluator.ts';
import { createContext } from '../../packages/shared/src/interpreter/context.ts';
import type { EntryWithRules } from '../../packages/shared/src/interpreter/types.ts';

const PHT_ID = 'ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT';
const PMC_PROD: EntryWithRules = {
  internalId: 'ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING', name: 'Paragon Multiclassing', elementType: 'Paragon Path',
  rules: [
    { tag: 'replace', attrs: { name: 'at-will paragon multiclassing swap', Level: '11', optional: 'true', requires: '!Psionic First Class|Psionic Second Class', multiclass: 'At-Will' } },
    { tag: 'grant', attrs: { name: PHT_ID, type: 'Feat', Level: '11', requires: 'ID_INTERNAL_CLASS_HYBRID' } },
    { tag: 'select', attrs: { type: 'Power', number: '1', Category: '$$MULTICLASS,encounter,7', requires: '!Psionic First Class|Psionic Second Class' } },
    { tag: 'select', attrs: { type: 'Power', Level: '12', number: '1', Category: '$$MULTICLASS,utility,10' } },
    { tag: 'select', attrs: { type: 'Power', Level: '20', number: '1', Category: '$$MULTICLASS,daily,19' } },
  ],
} as EntryWithRules;
const PHT: EntryWithRules = { internalId: PHT_ID, name: 'Paragon Hybrid Talent', elementType: 'Feat',
  rules: [{ tag: 'select', attrs: { type: 'Class Feature', number: '1', Category: '$$HYBRID' } }] } as EntryWithRules;

/** What migration 099's UPDATE leaves: every node but a grant of Paragon Hybrid Talent. */
const asMigrated = (e: EntryWithRules): EntryWithRules =>
  ({ ...e, rules: e.rules.filter(r => !(r.tag === 'grant' && r.attrs?.name === PHT_ID)) });

function hybridAt11(entry: EntryWithRules) {
  const ctx = createContext(11);
  ctx.grantedIds.add('ID_INTERNAL_CLASS_HYBRID');
  const resolver = (id: string) => (id === PHT_ID ? PHT : null);
  evaluateEntry(entry, ctx, resolver);
  if (ctx.grantedIds.has(PHT_ID)) evaluateEntry(PHT, ctx, resolver);
  return ctx;
}

test('as prod serves it today, a hybrid taking Paragon Multiclassing is asked for a $$HYBRID talent', () => {
  const ctx = hybridAt11(PMC_PROD);
  assert.ok(ctx.grantedIds.has(PHT_ID));
  assert.ok(ctx.pendingSelections.some(s => s.selectionType === 'Class Feature' && s.category === '$$HYBRID'));
});

test('as migration 099 leaves it: no hybrid talent, and the at-will swap and the three picks stay', () => {
  const ctx = hybridAt11(asMigrated(PMC_PROD));
  assert.ok(!ctx.grantedIds.has(PHT_ID));
  assert.ok(!ctx.pendingSelections.some(s => s.category === '$$HYBRID'), 'no Paragon Hybrid choice');
  assert.ok(ctx.replacements.some(r => String(r.multiclass).toLowerCase() === 'at-will'), 'the at-will swap');
  const cats = ctx.pendingSelections.filter(s => s.selectionType === 'Power').map(s => s.category);
  assert.deepEqual(cats, ['$$MULTICLASS,encounter,7'], 'the encounter pick at 11 (utility at 12, daily at 20)');
});

test('migration 099 removes exactly that grant, guarded, plus its display text and graph row', () => {
  const sql = fs.readFileSync('packages/db/migrations/099_paragon_multiclassing_no_hybrid_talent_1205.sql', 'utf8');
  assert.match(sql, /WHERE NOT \(r->>'tag' = 'grant' AND r->'attrs'->>'name' = 'ID_INTERNAL_FEAT_PARAGON_HYBRID_TALENT'\)/);
  assert.match(sql, /WHERE internal_id = 'ID_INTERNAL_PARAGON_PATH_PARAGON_MULTICLASSING'\s+AND EXISTS/);
  assert.match(sql, /DELETE FROM entry_relationships/);
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
  // Paragon Hybrid itself is not touched.
  assert.doesNotMatch(sql, /internal_id = 'ID_INTERNAL_PARAGON_PATH_PARAGON_HYBRID'/);
});
