/**
 * GAP HUNT (pass69) — the retained printed sources the healing probes compile.
 *
 * fixtures/gap-healing-sources.json was fetched on 2026-09-11 from the
 * read-only compendium mirror (pass62's API on 127.0.0.1:3015,
 * POST /api/builder/entry-details and GET /api/entries/:id). Nothing here
 * touches production; the fixture is the frozen text, with a SHA-256 of each
 * card's fields so a later run can tell whether the printed words moved.
 */
import fs from 'node:fs';
import type { PcPowerInput } from '../../src/combat/compilePcPower.js';

export interface RetainedEntry {
  id: string; internalId: string; name: string; category: string; level: number | null;
  sourceBook: string | null; keywords: string[]; fields: Record<string, string>; sha256: string;
}

export const SOURCES: {
  fetchedAt: string; api: string; note: string;
  entries: Record<string, RetainedEntry>;
  rules: Record<string, { name: string; text: string; sha256: string }>;
} = JSON.parse(fs.readFileSync(new URL('./fixtures/gap-healing-sources.json', import.meta.url), 'utf8'));

export function source(internalId: string): RetainedEntry {
  const e = SOURCES.entries[internalId];
  if (!e) throw new Error(`no retained source ${internalId}`);
  return e;
}

/** The printed rule text of a retained glossary / skill-usage entry. */
export function ruleText(id: string): string {
  const r = SOURCES.rules[id];
  if (!r) throw new Error(`no retained rule ${id}`);
  return r.text;
}

/**
 * A `PcPowerInput` built from a retained card's printed fields — the same keys
 * packages/client/src/proving/heroSetup.ts feeds the compiler from a live
 * sheet (id/name/usage/actionType/attackType/rangeLine/keywords/className/
 * level/target/attack/hit/miss/effect/trigger/special plus the sheet's
 * computed attack bonus and damage expression).
 */
export function cardFromSource(internalId: string, over: Partial<PcPowerInput> = {}): PcPowerInput {
  const e = source(internalId);
  const f = e.fields;
  const attackTypeLine = f['Attack Type'] ?? null;
  return {
    id: internalId.toLowerCase(),
    name: e.name,
    usage: (f['Power Usage'] ?? 'At-Will').toLowerCase().replace(/\s+/g, '-'),
    usageRaw: f['Power Usage'] ?? null,
    actionType: f['Action Type'] ?? null,
    attackType: attackTypeLine ? attackTypeLine.split(/\s+/)[0] : null,
    rangeLine: attackTypeLine,
    keywords: (e.keywords ?? []).map(k => k.toLowerCase()),
    className: null,
    level: e.level ?? null,
    target: f['Target'] ?? null,
    attackLine: f['Attack'] ?? null,
    hitLine: f['Hit'] ?? null,
    missLine: f['Miss'] ?? null,
    effectLine: f['Effect'] ?? null,
    triggerLine: f['Trigger'] ?? null,
    specialLine: f['Special'] ?? null,
    requirementLine: f['Requirement'] ?? null,
    sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    type: f['Power Type'] ?? null,
    ...over,
  } as PcPowerInput;
}
