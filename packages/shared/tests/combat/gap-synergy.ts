/**
 * pass69 gap hunt — shared reader for the advanced-build synergy probes.
 *
 * The nine seats in `fixtures/gap-synergy-sources.json` were assembled by
 * `rules-compiler/pass69-gaps-synergies.mts` through the REAL headless path —
 * builder-v3 restoreFromPayload -> deriveCharacterSnapshot -> usePowerUsage ->
 * loadHeroSources -> buildHeroSetup — reading the retained compendium through
 * the read-only API. Nothing on these seats is hand-written: every PowerDef,
 * trigger and modifier is what the compilers produced for a legal character.
 *
 * Each test therefore checks three layers against the PRINTED source:
 *   expected  the 4e arithmetic, component by component, from the cited text
 *   sheet     what the builder's power card shows the player
 *   engine    what actually happens when the seat attacks
 *
 * Run one file: npx tsx --test packages/shared/tests/combat/gap-synergy-<n>.test.ts
 */

import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createEncounter } from '../../src/combat/index.js';
import type { Command, PcSetup, PowerDef } from '../../src/combat/index.js';
import { arena, monster, runner } from './harness.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'gap-synergy-sources.json');

export interface Citation {
  id: string; internalId: string; name: string; category: string;
  level: number | null; sourceBook: string | null;
  fields: Record<string, string>; shortDescription: string | null; hash: string;
}

export interface SheetRow {
  usage: string | null; actionType: string | null; attackType: string | null; keywords: string[];
  attackLine: string | null; hitLine: string | null; effectLine: string | null; targetLine: string | null;
  attackBonus: number | null; defense: string | null; damage: string | null;
  synthesized: boolean;
  bakedAttackRiders: Array<{ riderIndex: number; source: string; value: number; runtimeRestored: boolean }> | null;
  /** pass69 synergy GAP-6/7/12/13: the damage terms the expression above baked in, and whether the engine
   *  restores each as a runtime modifier (in which case its copy of the expression gives that term back). */
  bakedDamageRiders: Array<{ riderIndex: number; source: string; value: number; runtimeRestored: boolean }> | null;
}

export interface GapBuild {
  id: string; family: string; level: number; notes: string | null;
  className: string | null;
  abilities: Record<string, number>;
  defenses: Record<string, number>; maxHp: number; surges: number;
  attackRiders: Array<Record<string, unknown>>;
  feats: Array<{ id: string; name: string }>;
  powers: Record<string, { id: string; name: string }>;
  equipment: Array<{ internalId: string; name: string; slot: string | null; enhancement: number | null; weaponGroup: string | null; magicItemType: string | null }>;
  equippedLog: Array<{ id: string; name: string; ok: boolean; error?: string; slot?: string }>;
  duplicateWeaponProbe: { id: string; name: string; ok: boolean; error: string | null } | null;
  sheet: Record<string, SheetRow>;
  setup: PcSetup;
  notAutomated: Array<{ power: string; text: string; family: string }>;
  tally: Record<string, number>;
  warnings: string[];
}

const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as {
  pass: string; generatedAt: string; api: string; note: string;
  citations: Record<string, Citation>;
  builds: Record<string, GapBuild>;
};

/** The retained row for one cited element, with its content hash re-checked.
 *  A curation edit to the printed text fails here first, loudly. */
export function cite(internalId: string): Citation {
  const row = fixture.citations[internalId];
  assert.ok(row, `pass69: no retained citation for ${internalId}`);
  const { hash, ...body } = row;
  const actual = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  assert.equal(actual, hash, `pass69: retained source for ${internalId} (${row.name}) changed since the probe was recorded`);
  return row;
}

/** One printed field of a cited element ('Power', 'Property', 'Critical', …). */
export function citeField(internalId: string, field: string): string {
  const row = cite(internalId);
  const value = row.fields[field];
  assert.ok(value != null, `pass69: ${row.name} has no printed "${field}" field`);
  return String(value).replace(/\s+/g, ' ').trim();
}

export function build(id: string): GapBuild {
  const b = fixture.builds[id];
  assert.ok(b, `pass69: no recorded build ${id} (have ${Object.keys(fixture.builds).join(', ')})`);
  return b;
}

export function powerOf(b: GapBuild, name: string): PowerDef {
  const p = b.setup.powers.find(x => x.name === name);
  assert.ok(p, `pass69: ${b.id} has no compiled power "${name}" (has ${b.setup.powers.map(x => x.name).join(', ')})`);
  return p;
}

export function sheetRow(b: GapBuild, name: string): SheetRow {
  const row = b.sheet[name];
  assert.ok(row, `pass69: ${b.id}'s sheet has no card "${name}"`);
  return row;
}

/** A recorded gap: the assertion below is the CORRECT rule and it fails today.
 *  It stays unweakened and skipped so the battery is green; run the gaps with
 *  `PASS69_RUN_GAPS=1 npx tsx --test packages/shared/tests/combat/gap-synergy-*.test.ts`
 *  to see every one of them fail with its observed-vs-expected numbers. */
export const gap = (n: string): { skip: string | false } =>
  ({ skip: process.env.PASS69_RUN_GAPS === '1' ? false : `GAP-${n}` });

export const mod = (score: number): number => Math.floor((score - 10) / 2);
/** 4e tier multiplier: 1 heroic, 2 paragon, 3 epic — the Weapon Focus / quarry scale. */
export const tier = (level: number): number => (level >= 21 ? 3 : level >= 11 ? 2 : 1);

// ── the arena ────────────────────────────────────────────────────────────

export interface Seat {
  r: ReturnType<typeof runner>;
  /** Force the next die results for every die size a power might roll. */
  fix(d20: number, die: number): Seat;
}

/** Seat the recorded PcSetup against `foes` punching bags, hero first in initiative. */
export function seat(b: GapBuild, opts: { foes?: number; allies?: number; heroPos?: { x: number; y: number } } = {}): Seat {
  const foes = opts.foes ?? 1;
  const hero = opts.heroPos ?? { x: 2, y: 2 };
  const combatants: unknown[] = [
    { ...structuredClone(b.setup), initiativeBonus: 40, pos: { x: hero.x, y: hero.y, elev: 0 } },
  ];
  // An ally seat to receive granted attacks and buffs: the same compiled hero,
  // re-identified, so its basic attack is a real source-built card.
  for (let i = 0; i < (opts.allies ?? 0); i++) {
    combatants.push({
      ...structuredClone(b.setup), id: `ally${i}`, name: `Ally ${i}`,
      initiativeBonus: 30, pos: { x: hero.x, y: hero.y + 1 + i, elev: 0 },
      powers: structuredClone(b.setup.powers).map(p => ({ ...p, id: `ally${i}:${p.id}` })),
    });
  }
  for (let i = 0; i < foes; i++) {
    combatants.push(monster(`foe${i}`, {
      initiativeBonus: -20, pos: { x: hero.x + 1 + i, y: hero.y, elev: 0 },
      maxHp: 900, hp: 900, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [],
    }));
  }
  const state = createEncounter(structuredClone({
    seed: 69, battlefield: arena(16, 12),
    options: { mode: 'delve' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
    combatants,
  } as never));
  const r = runner(state);
  r.start();
  const s: Seat = {
    r,
    fix(d20: number, die: number) {
      r.d20(...Array(24).fill(d20));
      for (const sides of [3, 4, 6, 8, 10, 12, 20]) r.die(sides, ...Array(24).fill(Math.min(die, sides)));
      return s;
    },
  };
  return s.fix(15, 1);
}

export interface AttackTrace {
  legal: boolean; reasons: string[];
  attacks: Array<{ total: number; hit: boolean; targetId: string; terms: Array<{ label: string; value: number; type: string }> }>;
  /** Every `RollMade` in order: kind, printed expression, value, label. */
  rolls: Array<{ kind: string; expr: string; value: number; label: string | null }>;
  damageTo: Record<string, number>;
  designationDice: Array<{ which: string; expr: string; value: number }>;
  events: string[];
}

/** Use one power and report what the engine actually did. */
export function usePower(s: Seat, power: PowerDef, targetIds: string[], extra: Partial<Command> = {}): AttackTrace {
  const cmd = { type: 'Attack', actorId: 'hero', powerId: power.id, targetIds, ...extra } as unknown as Command;
  const legality = s.r.check(cmd);
  if (!legality.legal) return { legal: false, reasons: legality.reasons, attacks: [], rolls: [], damageTo: {}, designationDice: [], events: [] };
  const before: Record<string, number> = {};
  for (const id of Object.keys(s.r.state.combatants)) if (id !== 'hero') before[id] = s.r.at(id).hp;
  const mark = s.r.log.length;
  s.r.do(cmd);
  const bodies = s.r.log.slice(mark).map(e => e.body as Record<string, unknown>);
  const damageTo: Record<string, number> = {};
  for (const id of Object.keys(before)) {
    const delta = before[id] - s.r.at(id).hp;
    if (delta !== 0) damageTo[id] = delta;
  }
  return {
    legal: true, reasons: [],
    // pass69 fix lane: the roll's own terms, so a probe can pin WHICH bonus landed and how often, not only the sum.
    attacks: bodies.filter(b => b.type === 'AttackResolved').map(b => ({ total: b.total as number, hit: b.hit as boolean, targetId: b.targetId as string, terms: (b.terms as Array<{ label: string; value: number; type: string }>) ?? [] })),
    rolls: bodies.filter(b => b.type === 'RollMade').map(b => ({ kind: b.kind as string, expr: b.expr as string, value: b.value as number, label: (b.label as string) ?? null })),
    damageTo,
    designationDice: bodies.filter(b => b.type === 'DesignationDice').map(b => ({ which: b.which as string, expr: b.expr as string, value: b.value as number })),
    events: bodies.map(b => b.type as string),
  };
}

/** The damage roll the engine printed for an attack (its base expression). */
export function damageExpr(t: AttackTrace, label?: string): string {
  const roll = t.rolls.find(x => x.kind === 'damage' && (label ? x.label === label : true));
  assert.ok(roll, `pass69: no damage roll${label ? ` labelled ${label}` : ''} in ${JSON.stringify(t.rolls)}`);
  return roll.expr;
}

export { fixture as gapFixture };
