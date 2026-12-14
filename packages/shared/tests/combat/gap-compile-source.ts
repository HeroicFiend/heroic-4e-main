/**
 * Gap hunt (pass69) — compiler verdict audit's SOURCE-BACKED bridge.
 *
 * pass69-compile-audit-panel.md audited every power, feature, feat and item
 * on the 12 `pass67-character-panel-fixtures.json` seats by running the same
 * restore -> derive -> Hero Setup path a Proving Grounds sheet uses
 * (`rules-compiler/pass69-compile-audit-dump.mjs`), then compared each
 * compiled clause against the retained printed text fetched from the
 * read-only source API (`POST http://127.0.0.1:3015/api/builder/entry-details`).
 *
 * The rows in `fixtures/gap-compile-sources.json` are the SAME retained
 * production snapshot rows `pass67-character-panel-fixtures.json` seats
 * (`local-data/production-20260908/snapshot`), cross-checked against the
 * live API; each carries its snapshot `sourceHash` so a probe fails loudly
 * if the underlying card text ever drifts. Compiled here the ONE way
 * `packages/client/src/proving/heroSetup.ts` compiles a sheet: the
 * compendium's own field keys -> `PcPowerInput`/`FeatureInput` ->
 * `compilePcPower`/`compileFeature`. Nothing about the printed text is
 * rewritten.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPowerFieldModifications, compilePcPower, keyAbilitiesOf, stageLinesFrom, type PcPowerInput, type PowerFieldModification } from '../../src/combat/compilePcPower.js';
import { compileFeature, type CompiledFeature, type FeatureCompileCtx, type FeatureInput, type FeatureKind } from '../../src/combat/compileFeature.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';

export interface SourceEntry {
  id: string;
  internalId: string;
  name: string;
  level: number | null;
  className: string | null;
  keywords: string[];
  powerUsage: string | null;
  fields: Record<string, string>;
  description?: string;
  rules?: Array<{ tag: string; attrs?: Record<string, string> }>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/gap-compile-sources.json'), 'utf8')) as {
  fetchedAt: string; via: string; entries: Record<string, { id: string; sourceHash: string; source: SourceEntry }>;
};

export const sourceProvenance = fixture.via;

/** The retained row for one internal id, its snapshot hash asserted against the caller's expectation. */
export function sourceRow(internalId: string, expectHash: string): SourceEntry {
  const row = fixture.entries[internalId];
  if (!row) throw new Error(`[gap-compile] no retained source row for ${internalId}`);
  if (row.sourceHash !== expectHash) {
    throw new Error(`[gap-compile] ${internalId} snapshot hash drifted: expected ${expectHash}, retained row carries ${row.sourceHash}`);
  }
  return row.source;
}

/** The printed line, verbatim (for citing the exact text a probe tests against). */
export function printed(internalId: string, expectHash: string, field: string): string {
  return (sourceRow(internalId, expectHash).fields[field] ?? '').replace(/\r/g, '\n');
}

export interface CompileOpts {
  level?: number;
  abilities?: Record<AbilityKey, number>;
  className?: string | null;
  weaponDieExpr?: string | null;
  /** Force the sheet's computed attack total (the drawer's number), so a probe can assert a specific bonus. */
  attackBonus?: number | null;
  /** Override the row's own keywords (for a probe simulating a builder-side keyword modification). */
  keywords?: string[];
  /**
   * Override the card's raw Attack Type for the compile call. heroSetup.ts resolves a dual "Melee or
   * Ranged weapon" card to a single concrete mode before calling `compilePcPower`
   * (`dualAttackType ? (weapon?.ranged ? 'Ranged' : 'Melee') : p.attackType` — the sheet knows which
   * weapon is wielded; the compiler on its own does not). A probe for a dual-mode power must pass the
   * same resolved value the real seat would, or it is testing an ambiguity the real pipeline never has.
   */
  attackType?: string | null;
}

/** One retained power card -> the engine's `PowerDef`, through the real compiler (the same path heroSetup.ts uses). */
/**
 * pass69 finding 6: the `modify` rules the SEAT's own retained rows carry for this power. `heroSetup` walks every
 * root the build seats and folds each `modify` node that names a power into that card's printed fields before it
 * compiles; the retained fixture here IS that seat's rows, so the probe folds them the same way. Before the fix
 * the loop was hardcoded to one feat id and every other root's modify rules — including the elemental-choice
 * racial trait every Dragonborn carries — were skipped in silence.
 */
function modificationsFor(entry: SourceEntry): PowerFieldModification[] {
  const out: PowerFieldModification[] = [];
  for (const row of Object.values(fixture.entries)) {
    for (const rule of row.source.rules ?? []) {
      if (rule.tag !== 'modify') continue;
      const a = (rule.attrs ?? {}) as Record<string, string>;
      if ((a.type ?? a.Type ?? '').trim().toLowerCase() !== 'power') continue;
      if (a.requires ?? a.Requires ?? a.wearing ?? a.Wearing) continue;
      if ((a.name ?? a.Name ?? '').trim().toLowerCase() !== entry.name.trim().toLowerCase()) continue;
      const field = (a.Field ?? a.field ?? '').trim();
      const value = (a.value ?? a.Value ?? '').trim();
      const listAddition = (a['list-addition'] ?? a['list-add'] ?? '').trim();
      if (!field || (!value && !listAddition)) continue;
      out.push({ field, ...(value ? { value } : {}), ...(listAddition ? { listAddition } : {}), source: row.source.internalId });
    }
  }
  return out;
}

export function compileSourcePower(internalId: string, expectHash: string, opts: CompileOpts = {}): { def: PowerDef; notAutomated: string[]; entry: SourceEntry } {
  const entry = sourceRow(internalId, expectHash);
  const f = applyPowerFieldModifications(entry.fields, modificationsFor(entry));
  const pick = (...keys: string[]): string | null => { for (const k of keys) { const v = f[k]; if (v != null && String(v).trim()) return String(v); } return null; };
  const className = (opts.className ?? entry.className ?? '')?.toLowerCase() || null;
  const level = opts.level ?? entry.level ?? 1;
  const abilities = opts.abilities ?? DEFAULT_ABILITIES;
  const input: PcPowerInput = {
    id: entry.internalId, name: entry.name,
    usage: f['Power Usage'] ?? entry.powerUsage ?? null, usageRaw: f['Power Usage'] ?? entry.powerUsage ?? null,
    actionType: f['Action Type'] ?? null, attackType: opts.attackType !== undefined ? opts.attackType : (f['Attack Type'] ?? null),
    rangeLine: f['_AttackTypeDetail'] ?? f['Attack Type'] ?? null,
    // The row's own `keywords` array is the card's printed list; the Keywords FIELD is what a `modify` rule adds
    // to, so the field wins once a modification has folded into it.
    keywords: opts.keywords ?? (f['Keywords'] ? f['Keywords'].split(',').map(k => k.trim()).filter(Boolean) : entry.keywords ?? []),
    className, level: entry.level ?? null,
    target: pick('Targets', 'Target'),
    attackLine: pick('Attack'), hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'),
    triggerLine: pick('Trigger'), specialLine: pick('Special'),
    requirementLine: pick('Requirement', 'Requirements'),
    sustainLine: (() => { for (const k of ['Sustain Minor', 'Sustain Move', 'Sustain Standard']) { const v = pick(k, ` ${k}`); if (v) return `${k}: ${v}`; } return null; })(),
    ...stageLinesFrom(f),
    computedAttackBonus: opts.attackBonus === undefined ? null : opts.attackBonus,
    computedDamageExpression: null, targetDefense: null, type: 'Attack',
  };
  const keys = keyAbilitiesOf(className);
  const compiled = compilePcPower(input, {
    level, abilities,
    weaponDieExpr: opts.weaponDieExpr === undefined ? '1d8' : opts.weaponDieExpr,
    ...(keys ? { primaryAbility: keys[0] ?? null, secondaryAbility: keys[1] ?? null, tertiaryAbility: keys[2] ?? null } : {}),
  });
  return { def: compiled.def, notAutomated: compiled.notAutomated, entry };
}

/** One retained FEATURE/feat row -> `CompiledFeature`, through the real compiler. */
export function compileSourceFeature(
  internalId: string, expectHash: string, kind: FeatureKind, opts: { level?: number; abilities?: Record<AbilityKey, number>; className?: string | null } = {},
): CompiledFeature {
  const entry = sourceRow(internalId, expectHash);
  const input: FeatureInput = {
    id: entry.internalId, name: entry.name, kind,
    text: entry.description ?? null,
    hasBuilderRules: (entry.rules ?? []).length > 0,
    builderRuleTags: (entry.rules ?? []).map(r => r.tag),
    level: entry.level ?? null, owner: null,
  };
  const ctx: FeatureCompileCtx = { level: opts.level ?? 1, abilities: opts.abilities ?? DEFAULT_ABILITIES, className: opts.className ?? null };
  return compileFeature(input, ctx);
}

const DEFAULT_ABILITIES: Record<AbilityKey, number> = { str: 18, con: 14, dex: 16, int: 20, wis: 12, cha: 18 };

/** Raise a compiled card's attack bonus so a scripted d20 always hits (unused by a pure compile-shape probe, kept for parity with sibling gap lanes). */
export function alwaysHits(def: PowerDef, bonus = 60): PowerDef {
  return def.attack ? { ...def, attack: { ...def.attack, bonus } } : def;
}
