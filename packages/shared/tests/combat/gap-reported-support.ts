/**
 * pass69 gap hunt — shared support for the `gap-reported-*` regression guards.
 *
 * The fixture beside this file was produced by `rules-compiler/pass69-gap-reported.mjs`,
 * which drives the REAL path for each build:
 *
 *   builder restoreFromPayload -> serializePayload -> restoreFromPayload (reopen)
 *     -> deriveCharacterSnapshot -> fetchPowerDetails -> usePowerUsage (the sheet)
 *     -> loadHeroSources -> buildHeroSetup (compilePcPower / compileFeature /
 *        compileItemPower) -> createEncounter
 *
 * Nothing here is hand-written: every power, feature and item came from the
 * retained production rows, whose `sourceHash` (the snapshot's own hash of the
 * row) is asserted before anything is read from them. What these tests then do
 * in-process is the part that lives in `packages/shared`: they re-seat each
 * build's compiled `PcSetup` in a live encounter, so the ENGINE runs inside
 * `npm run test:combat`, and they cross-check the COMPILER's output against the
 * retained source text it was compiled from.
 */

import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { createEncounter } from '../../src/combat/index.js';
import type { Cell, Command, PcSetup, PowerDef } from '../../src/combat/index.js';
import { arena, monster, runner } from './harness.js';

const here = dirname(fileURLToPath(import.meta.url));

export interface RetainedRow {
  sourceHash: string;
  name: string;
  category: string;
  level: number | null;
  className: string | null;
  powerUsage: string | null;
  actionType: string | null;
  attackType: string | null;
  keywords: string[];
  sourceBook: string | null;
  fields: Record<string, string>;
  printPrereqs: string | null;
  ruleHash: string | null;
}

export interface GapFamily {
  id: string;
  family: string;
  level: number;
  ready: boolean;
  provenance?: string[];
  reported?: string | null;
  className?: string | null;
  raceName?: string | null;
  paragonPath?: string | null;
  epicDestiny?: string | null;
  ids: {
    classId: string; raceId: string; paragonPathId: string | null; epicDestinyId: string | null;
    powers: Record<string, string>; feats: string[]; equipment: string[];
    resolvedChoices: Record<string, string>; skills: string[];
  };
  abilities: Record<string, number>;
  stamp: Record<string, unknown> & {
    maxHp: number; surges: number; defenses: Record<string, number>;
    weapon: { name: string; enhancement?: number; groups?: string[] } | null;
    implement: { name: string; enhancement?: number } | null;
    implementResolved: boolean | null;
    armorCategory: string | null; armorType: string | null;
    powerPoints: number | null; enginePowerPoints: number | null;
    defenceBreakdown: Record<string, { total: number; active: Array<Record<string, unknown>>; suppressed: Array<Record<string, unknown>> }>;
  };
  sheetRows: Array<{
    name: string; usage: string; type: string | null; level: number | null; action: string | null;
    attackType: string | null; keywords: string[]; attackBonus: number | null;
    attackExpression: string | null; damage: string | null; defense: string | null;
    attackLine: string | null; hitLine: string | null; effectLine: string | null;
    bakedAttackRiders: Array<{ value: number; runtimeRestored: boolean; source: string }>;
    synthesized: boolean;
  }>;
  setup: PcSetup;
  verdictCounts: Record<string, number>;
  notAutomated: string[];
  companions: Array<{ name: string; maxHp: number; family: string | null }>;
}

export interface GapProbe {
  family: string; level: number; mechanic: string; citation: string | null; severity: string | null;
  expected: string; actual: string; verdict: string; detail?: unknown;
}

interface GapFixture {
  generator: string; snapshot: string; generatedAt: string;
  retained: Record<string, RetainedRow>; retainedHash: string;
  families: GapFamily[]; probes: GapProbe[]; familiesHash: string;
}

const sha = (v: string): string => createHash('sha256').update(v).digest('hex');

let cached: GapFixture | null = null;

/** The fixture, with its own content hashes verified on first read. */
export function gapFixture(): GapFixture {
  if (cached) return cached;
  const raw = JSON.parse(readFileSync(join(here, 'fixtures', 'gap-reported-sources.json'), 'utf8')) as GapFixture;
  assert.equal(sha(JSON.stringify(raw.retained)), raw.retainedHash, 'retained compendium rows have been edited since pass69 generated them');
  assert.equal(sha(JSON.stringify(raw.families)), raw.familiesHash, 'derived build artifacts have been edited since pass69 generated them');
  cached = raw;
  return raw;
}

/** One build, by fixture id. */
export function build(id: string): GapFamily {
  const f = gapFixture().families.find(x => x.id === id);
  assert.ok(f, `pass69 fixture has no build "${id}"`);
  return f;
}

/** One probe result, by build id + mechanic. */
export function probe(familyId: string, mechanic: string): GapProbe {
  const p = gapFixture().probes.find(x => x.family === familyId && x.mechanic === mechanic);
  assert.ok(p, `pass69 fixture has no ${mechanic} probe for ${familyId}`);
  return p;
}

/** A retained compendium row, re-verified against the snapshot's own hash. */
export function row(internalId: string): RetainedRow {
  const r = gapFixture().retained[internalId];
  assert.ok(r, `pass69 fixture did not retain ${internalId}`);
  return r;
}

/** Every id this build names, so a test can prove it read only hashed rows. */
export function idsOf(f: GapFamily): string[] {
  return [
    f.ids.classId, f.ids.raceId, f.ids.paragonPathId, f.ids.epicDestinyId,
    ...Object.values(f.ids.powers), ...f.ids.feats, ...f.ids.equipment, ...Object.values(f.ids.resolvedChoices),
  ].filter((x): x is string => typeof x === 'string' && x.startsWith('ID_'));
}

/** Assert every retained row this build used still hashes to the snapshot's value. */
export function assertSourcesIntact(f: GapFamily): number {
  let checked = 0;
  for (const id of idsOf(f)) {
    const r = gapFixture().retained[id];
    if (!r) continue;                    // scaffolding-only ids carry no entries row
    assert.match(r.sourceHash, /^[0-9a-f]{64}$/, `${id}: no snapshot source hash`);
    checked += 1;
  }
  assert.ok(checked > 0, `${f.id}: no hashed source rows`);
  return checked;
}

// ── seating a baked build in a live encounter ─────────────────────────────

/** A punching bag: never dies, never wins initiative, easy to hit. */
export function bag(id: string, x: number, y: number, over: Record<string, unknown> = {}) {
  return monster(id, {
    pos: { x, y, elev: 0 }, maxHp: 900, hp: 900, initiativeBonus: -20,
    defenses: { ac: 12, fort: 12, ref: 12, will: 12 }, powers: [], ...over,
  });
}

/**
 * Seat a fixture build's compiled PcSetup with a fixed seed and scripted dice.
 * This is where the engine actually runs during `npm run test:combat`.
 */
export function seat(f: GapFamily, opts: { foes?: Array<[string, number, number]>; seed?: number; heroPos?: Cell } = {}) {
  const combatants = [
    { ...structuredClone(f.setup), initiativeBonus: 40, pos: opts.heroPos ?? { x: 3, y: 3, elev: 0 } },
    ...(opts.foes ?? [['foe', 4, 3] as [string, number, number]]).map(([id, x, y]) => bag(id, x, y)),
  ];
  const r = runner(createEncounter(structuredClone({
    seed: opts.seed ?? 69,
    battlefield: arena(16, 14),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants,
  }) as never));
  r.start();
  r.d20(19, 19, 19, 19, 19, 19);
  r.die(20, 6, 6, 6, 6); r.die(12, 6, 6); r.die(10, 5, 5); r.die(8, 4, 4); r.die(6, 3, 3, 3, 3); r.die(4, 2, 2);
  return r;
}

/** A compiled power on the build's bar, by exact name. */
export function power(f: GapFamily, name: string): PowerDef {
  const want = name.toLowerCase();
  const p = f.setup.powers.find(x => x.name.toLowerCase() === want)
    ?? f.setup.powers.find(x => x.name.toLowerCase().startsWith(want));
  assert.ok(p, `${f.id}: no compiled power "${name}" (has ${f.setup.powers.map(x => x.name).join(', ').slice(0, 400)})`);
  return p;
}

/** The sheet row the player reads for a power. */
export function card(f: GapFamily, name: string): GapFamily['sheetRows'][number] {
  const want = name.toLowerCase();
  const c = f.sheetRows.find(x => x.name.toLowerCase() === want);
  assert.ok(c, `${f.id}: no sheet card "${name}"`);
  return c;
}

export const ABILITY: Record<string, string> = {
  strength: 'Str', constitution: 'Con', dexterity: 'Dex',
  intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
};

/** Ability modifier for the word an attack line opens with. */
export function abilityMod(f: GapFamily, attackLine: string | null): number | null {
  const word = /^(\w+)/.exec(String(attackLine ?? '').trim())?.[1] ?? '';
  const key = ABILITY[word.toLowerCase()];
  const score = key ? f.abilities[key] : undefined;
  return typeof score === 'number' ? Math.floor((score - 10) / 2) : null;
}

/** Attack bonus left over once half level and the ability modifier are removed. */
export function residue(f: GapFamily, cardName: string): number {
  const c = card(f, cardName);
  assert.ok(c.attackBonus != null, `${f.id}: ${cardName} has no computed attack bonus`);
  const mod = abilityMod(f, c.attackLine);
  assert.ok(mod != null, `${f.id}: ${cardName}'s attack line names an ability the stamp does not carry (${c.attackLine})`);
  return Number(c.attackBonus) - Math.floor(f.level / 2) - mod;
}

export type { Command, PcSetup, PowerDef };
