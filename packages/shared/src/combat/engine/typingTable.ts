/**
 * 0.8.348 (D-WEAPONS, item 10 — the 0.8.331 owed "Chromatic Orb / Prismatic Miss damage types noted not applied"):
 * "Hit: 3d10 + Charisma modifier damage. Roll a d6 to determine the attack's damage type and effect. 1. Yellow: Radiant
 * damage, and the target is dazed (save ends). …" (Chromatic Orb, Prismatic Bolt; the Miss line's "Roll a d6 … as above").
 *
 * The table's rows were read (since the 0.8.331 roll-table pass) but it is rolled AFTER the damage it types, so the
 * damage landed untyped and each row's type was reported "not applied". Now a table marked `typesAttack` is rolled when
 * the untyped damage on its own line is resolved — before the damage dice — and the row's `damageType` is that damage's
 * type, so a resistance, an immunity or a vulnerability meets the type the d6 chose. When the table's own place in the
 * line is reached, it reads the roll already made (no second d6) and applies the row's other effects as before.
 *
 * The roll is kept per attack, per target, per line (`EncounterState.typingRolls`), so a hit's two reads of its damage
 * spec (the roll and the intake qualifiers) agree, and a pause between the damage and the table resumes on the same row.
 */
import type { Ctx } from './ctx.js';
import { rollDice } from './ctx.js';
import type { Combatant, Effect, PowerDef } from '../types.js';

type DamageSpec = Extract<Effect, { kind: 'damage' }>['damage'];
type RollTable = Extract<Effect, { kind: 'rollTable' }>;

interface TypingEnv { attackId?: string | null; targetId?: string | null; power?: PowerDef | null; powerName?: string | null }

function typingTableIn(list: readonly Effect[] | undefined): RollTable | null {
  return (list ?? []).find((e): e is RollTable => e.kind === 'rollTable' && !!e.typesAttack) ?? null;
}

function keyOf(env: TypingEnv, line: 'hit' | 'miss', table?: RollTable): string | null {
  // 0.8.351 (O-GRAMMAR-C item 4): a table rolled once "before the attack" is the same row for every target.
  return env.attackId ? `${env.attackId}:${table?.perAttack ? '*' : env.targetId ?? '-'}:${line}` : null;
}

/** The roll for this attack's table on this line: the one already made, or a new one (emitted as the table's roll). */
function rollFor(ctx: Ctx, actor: Combatant, table: RollTable, env: TypingEnv, line: 'hit' | 'miss'): number | null {
  const key = keyOf(env, line, table);
  if (!key) return null;
  const kept = ctx.s.typingRolls?.[key];
  if (kept != null) return kept;
  const label = env.powerName ?? env.power?.name ?? 'roll table';
  const r = rollDice(ctx, table.die, { label });
  ctx.emit({ type: 'RollMade', kind: 'other', combatantId: actor.id, expr: table.die, breakdown: r.breakdown, value: r.total, ...(env.attackId ? { attackId: env.attackId } : {}), label: `${label}: damage type`, dice: r.dice });
  (ctx.s.typingRolls ??= {})[key] = r.total;
  return r.total;
}

/**
 * The damage spec typed by its line's table: an untyped spec printed on a line whose table `typesAttack` takes the type of
 * the row the table's die lands on. Anything else comes back unchanged (the same object).
 */
export function typedByTable(ctx: Ctx, actor: Combatant, spec: DamageSpec, env: TypingEnv): DamageSpec {
  const power = env.power;
  if (!power || spec.type.length) return spec;
  const line: 'hit' | 'miss' | null = power.hit.some(e => e.kind === 'damage' && e.damage === spec) ? 'hit'
    : power.miss.some(e => e.kind === 'damage' && e.damage === spec) ? 'miss' : null;
  if (!line) return spec;
  const table = typingTableIn(line === 'hit' ? power.hit : power.miss);
  if (!table) return spec;
  const roll = rollFor(ctx, actor, table, env, line);
  const row = roll == null ? null : table.rows.find(x => roll >= x.min && roll <= x.max);
  return row?.damageType?.length ? { ...spec, type: [...row.damageType] } : spec;
}

/** The roll a `typesAttack` table already made for this attack's damage (null = roll it now, as any table does). */
export function presetTypingRoll(ctx: Ctx, e: RollTable, env: TypingEnv): number | null {
  if (!e.typesAttack || !env.power) return null;
  const line = env.power.hit.includes(e) ? 'hit' : env.power.miss.includes(e) ? 'miss' : null;
  const key = line ? keyOf(env, line, e) : null;
  return key ? ctx.s.typingRolls?.[key] ?? null : null;
}
