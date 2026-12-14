/**
 * Gap hunt (pass69) — the SOURCE-BACKED bridge.
 *
 * The probes in `gap-conditions-*.test.ts` must exercise the COMPILER as
 * well as the engine, so the powers they fire are real compendium cards,
 * not hand-written `PowerDef`s. The cards in
 * `fixtures/gap-conditions-powers.json` were pulled from the read-only
 * product API (`POST http://127.0.0.1:3015/api/builder/entry-details`) and
 * are read here exactly the way `packages/client/src/proving/heroSetup.ts`
 * reads a sheet's card: the compendium's own field keys → `PcPowerInput` →
 * `compilePcPower`. Nothing about the printed text is rewritten.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilePcPower, keyAbilitiesOf, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';

export interface SourceEntry {
  id: string;
  internalId: string;
  name: string;
  level: number | null;
  keywords: string[];
  fields: Record<string, string>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/gap-conditions-powers.json'), 'utf8')) as {
  fetchedAt: string; via: string; entries: SourceEntry[];
};

export const sourceProvenance = fixture.via;

export function sourceEntry(internalId: string): SourceEntry {
  const e = fixture.entries.find(x => x.internalId === internalId);
  if (!e) throw new Error(`[gap-conditions] no source entry ${internalId} in the fixture`);
  return e;
}

/** The printed line, verbatim (for citing the text a probe tests). */
export function printed(internalId: string, field: string): string {
  return (sourceEntry(internalId).fields[field] ?? '').replace(/\r/g, '\n');
}

export interface CompileOpts {
  level?: number;
  abilities?: Record<AbilityKey, number>;
  className?: string | null;
  weaponDieExpr?: string | null;
  /** Force the sheet's computed attack total (the drawer's number), so a probe can guarantee a hit. */
  attackBonus?: number | null;
}

const DEFAULT_ABILITIES: Record<AbilityKey, number> = { str: 18, con: 14, dex: 16, int: 20, wis: 12, cha: 18 };

/**
 * One compendium card → the engine's `PowerDef`, through the real compiler.
 * Returns the notes the compiler refused to automate beside it, so a probe
 * can tell a SILENT wrong answer from an honest diagnostic.
 */
export function compileSourcePower(internalId: string, opts: CompileOpts = {}): { def: PowerDef; notAutomated: string[]; entry: SourceEntry } {
  const entry = sourceEntry(internalId);
  const f = entry.fields;
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) { const v = f[k]; if (v != null && String(v).trim()) return String(v); }
    return null;
  };
  const className = opts.className ?? classOf(f['Display'] ?? '');
  const level = opts.level ?? 1;
  const abilities = opts.abilities ?? DEFAULT_ABILITIES;
  const input: PcPowerInput = {
    id: entry.internalId,
    name: entry.name,
    usage: f['Power Usage'] ?? null,
    usageRaw: f['Power Usage'] ?? null,
    actionType: f['Action Type'] ?? null,
    attackType: f['Attack Type'] ?? null,
    rangeLine: f['_AttackTypeDetail'] ?? f['Attack Type'] ?? null,
    keywords: entry.keywords ?? [],
    className,
    level: entry.level ?? null,
    target: pick('Targets', 'Target'),
    attackLine: pick('Attack'),
    hitLine: pick('Hit'),
    missLine: pick('Miss'),
    effectLine: pick('Effect'),
    triggerLine: pick('Trigger'),
    specialLine: pick('Special'),
    requirementLine: pick('Requirement', 'Requirements'),
    sustainLine: (() => {
      for (const k of ['Sustain Minor', 'Sustain Move', 'Sustain Standard']) { const v = pick(k, ` ${k}`); if (v) return `${k}: ${v}`; }
      return null;
    })(),
    ...stageLinesFrom(f),
    computedAttackBonus: opts.attackBonus === undefined ? null : opts.attackBonus,
    computedDamageExpression: null,
    targetDefense: null,
    type: f['Power Type'] ?? null,
  };
  const keys = keyAbilitiesOf(className);
  const compiled = compilePcPower(input, {
    level,
    abilities,
    weaponDieExpr: opts.weaponDieExpr === undefined ? '1d8' : opts.weaponDieExpr,
    ...(keys ? { primaryAbility: keys[0] ?? null, secondaryAbility: keys[1] ?? null, tertiaryAbility: keys[2] ?? null } : {}),
  });
  return { def: compiled.def, notAutomated: compiled.notAutomated, entry };
}

/** "Rogue Attack 1" → "rogue". */
function classOf(display: string): string | null {
  const m = /^([A-Za-z' ]+?)\s+(?:Attack|Utility)\b/.exec(display.trim());
  return m ? m[1].trim().toLowerCase() : null;
}

/** Raise a compiled card's attack bonus so a scripted d20 always hits. */
export function alwaysHits(def: PowerDef, bonus = 60): PowerDef {
  return def.attack ? { ...def, attack: { ...def.attack, bonus } } : def;
}
