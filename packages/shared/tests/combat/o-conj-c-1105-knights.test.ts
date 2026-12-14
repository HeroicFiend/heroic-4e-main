/**
 * Lane O-CONJ-C (0.8.351; O-CONJ-B's "Knights of Unyielding Valor prints no range"): the prod entry's own "Attack Type"
 * field holds "Ranged 10" — the importer overwrote the range column with the mis-keyed " Attack Type" (the card's move
 * line). Migration 093 restores the range and re-keys the move line " Move Action" (as Guardian Archons' is). This file
 * compiles the card as the patched entry serves it, and pins the migration's guards.
 *
 * Prod (heroic4e.com/api/entries/821ee63a-2db1-4bfe-972c-066998bc7a5e, read 2026-11-05): fields { Effect: "You conjure four
 * ghostly knights, each occupying a different square within range. …", "Attack Type": "Ranged 10", " Attack Type": "You move
 * each knights up to 2 squares." }, attackType (base) null, attackTypeDetail "You move each knights up to 2 squares.".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-c-1105-knights.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compilePcPower, companionLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Effect } from '../../src/combat/index.js';
import { PROD_CARDS } from './o-conj-b-1105-cards.js';

const AB = { str: 10, con: 12, dex: 12, int: 10, wis: 18, cha: 14 };
const prod = PROD_CARDS['Knights of Unyielding Valor'];
type Conjure = Extract<Effect, { kind: 'conjure' }>;

function compile(fields: Record<string, string>, rangeLine: string | null, attackType: string | null) {
  const input = {
    id: prod.id, name: 'Knights of Unyielding Valor', usage: prod.usage, usageRaw: prod.usage, actionType: prod.actionType, attackType, rangeLine,
    keywords: [...prod.keywords], className: prod.className, level: prod.level, target: null, attackLine: null, hitLine: null, missLine: null,
    effectLine: fields.Effect, requirementLine: null, triggerLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    ...companionLinesFrom(fields),
  } as PcPowerInput;
  const out = compilePcPower(input, { level: 10, abilities: AB });
  const cj = [...(out.def.before ?? []), ...out.def.effect].find((e): e is Conjure => e.kind === 'conjure')!;
  return { def: out.def, cj, notes: out.notAutomated };
}

describe('O-CONJ-C — Knights of Unyielding Valor after migration 094', () => {
  it('as prod serves it today: no range — one conjuration, said', () => {
    const { cj, notes } = compile(prod.fields as Record<string, string>, prod.rangeLine, prod.attackType);
    assert.ok(!cj.count || cj.count === 1);
    assert.ok(notes.some(n => /prints no range/.test(n)), notes.join(' | '));
  });
  it('patched (range Ranged 10, the move line keyed " Move Action"): four knights, each placed within 10, moved 2 by a move action, cover for the side', () => {
    const fields: Record<string, string> = { Level: '10', Effect: (prod.fields as Record<string, string>).Effect, 'Attack Type': 'Ranged 10', ' Move Action': 'You move each knights up to 2 squares.' };
    const { def, cj, notes } = compile(fields, 'Ranged 10', 'Ranged');
    assert.equal(def.area.kind, 'ranged');
    assert.equal(cj.count, 4);
    assert.equal(cj.placement?.range, 10);
    assert.deepEqual(cj.move, { squares: 2, cost: 'move' });
    assert.equal(cj.coverFor, 'allies');
    assert.deepEqual(notes, []);
  });
  it('the migration: entries only, guarded on the old values (idempotent), the range taken from the entry\'s own field', () => {
    const sql = readFileSync(new URL('../../../db/migrations/094_knights_range_1105.sql', import.meta.url), 'utf8');
    const statements = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
    assert.ok(!/raw_elements/.test(statements), 'entries only');
    assert.equal((statements.match(/UPDATE entries/g) ?? []).length, 2);
    assert.match(statements, /AND attack_type = 'You move each knights up to 2 squares\.'/);
    assert.match(statements, /AND fields->>'Attack Type' = 'Ranged 10'/);
    assert.match(statements, /AND NOT fields \? ' Move Action'/);
    assert.match(statements, /WHERE internal_id = 'ID_FMP_POWER_957'/);
  });
});
