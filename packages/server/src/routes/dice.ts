/**
 * Dice routes — stateless dice expression evaluation.
 * No auth required: the client handles saving results to Firestore.
 *
 * The route is public, so every expression is checked against fixed limits BEFORE anything is rolled or
 * allocated (validateDiceExpression). GET and POST share that one path.
 */

import type { FastifyInstance } from 'fastify';

interface DieResult {
  value: number;
  dropped: boolean;
}

interface RollResult {
  expression: string;
  groups: GroupResult[];
  total: number;
  label: string | null;
}

interface GroupResult {
  dice: DieResult[];
  sides: number;
  modifier: number;
  keepHighest: number | null;
  keepLowest: number | null;
  subtotal: number;
}

/** Limits for a public expression. */
export const DICE_LIMITS = {
  /** Characters in the raw expression, whitespace included. */
  maxLength: 100,
  /** Dice groups plus flat modifiers. */
  maxTerms: 20,
  /** Dice in one group (the X of XdY). */
  maxCount: 100,
  /** Faces on one die (the Y of XdY). */
  maxSides: 1000,
  /** Absolute value of one flat modifier. */
  maxModifier: 1_000_000,
} as const;

/** One validated term: a dice group or a flat modifier, sign already applied to `sign`. */
export type DiceTerm =
  | { kind: 'dice'; sign: 1 | -1; count: number; sides: number; keepDir: 'h' | 'l' | null; keepCount: number | null }
  | { kind: 'flat'; sign: 1 | -1; value: number };

export type DiceValidation =
  | { ok: true; normalized: string; terms: DiceTerm[] }
  | { ok: false; error: string };

const DICE_TERM = /^(\d*)d(\d+)(?:k([hl])(\d+))?$/;
const FLAT_TERM = /^\d+$/;

/**
 * Check an expression against DICE_LIMITS and parse it into terms. Allocates nothing proportional to the dice
 * counts: no die is rolled here.
 */
export function validateDiceExpression(expr: unknown): DiceValidation {
  if (typeof expr !== 'string' || expr.trim() === '') {
    return { ok: false, error: 'expression is required' };
  }
  if (expr.length > DICE_LIMITS.maxLength) {
    return { ok: false, error: `expression too long (at most ${DICE_LIMITS.maxLength} characters)` };
  }
  const normalized = expr.replace(/\s+/g, '').toLowerCase();

  // Split by + and - while keeping the sign
  // e.g. "2d6+1d4+3" → ["+2d6", "+1d4", "+3"] (leading + added for simplicity)
  const withSign = /^[+-]/.test(normalized) ? normalized : `+${normalized}`;
  const parts = withSign.match(/[+-][^+-]*/g) ?? [];
  if (parts.length === 0) return { ok: false, error: 'invalid dice expression' };
  if (parts.length > DICE_LIMITS.maxTerms) {
    return { ok: false, error: `too many terms (at most ${DICE_LIMITS.maxTerms})` };
  }

  const terms: DiceTerm[] = [];
  for (const part of parts) {
    const sign: 1 | -1 = part[0] === '-' ? -1 : 1;
    const body = part.slice(1);

    const diceMatch = body.match(DICE_TERM);
    if (diceMatch) {
      const count = parseInt(diceMatch[1] || '1', 10);
      const sides = parseInt(diceMatch[2], 10);
      const keepDir = (diceMatch[3] as 'h' | 'l' | undefined) ?? null;
      const keepCount = diceMatch[4] !== undefined ? parseInt(diceMatch[4], 10) : null;
      if (!(count >= 1 && count <= DICE_LIMITS.maxCount)) {
        return { ok: false, error: `dice count must be between 1 and ${DICE_LIMITS.maxCount}` };
      }
      if (!(sides >= 1 && sides <= DICE_LIMITS.maxSides)) {
        return { ok: false, error: `die sides must be between 1 and ${DICE_LIMITS.maxSides}` };
      }
      if (keepCount !== null && !(keepCount >= 1 && keepCount <= count)) {
        return { ok: false, error: 'keep count must be between 1 and the number of dice' };
      }
      terms.push({ kind: 'dice', sign, count, sides, keepDir, keepCount });
      continue;
    }

    if (FLAT_TERM.test(body)) {
      const value = parseInt(body, 10);
      if (!(value <= DICE_LIMITS.maxModifier)) {
        return { ok: false, error: `modifier must be at most ${DICE_LIMITS.maxModifier} either way` };
      }
      terms.push({ kind: 'flat', sign, value });
      continue;
    }

    return { ok: false, error: 'invalid dice expression' };
  }

  return { ok: true, normalized, terms };
}

function rollDie(sides: number): number {
  return Math.floor(Math.random() * sides) + 1;
}

/** Roll already-validated terms. */
function rollTerms(normalized: string, terms: DiceTerm[]): RollResult {
  const groups: GroupResult[] = [];

  for (const term of terms) {
    if (term.kind === 'flat') {
      groups.push({
        dice: [],
        sides: 0,
        modifier: term.sign * term.value,
        keepHighest: null,
        keepLowest: null,
        subtotal: term.sign * term.value,
      });
      continue;
    }

    const { sign, count, sides, keepDir, keepCount } = term;
    const dice: DieResult[] = Array.from({ length: count }, () => ({
      value: rollDie(sides),
      dropped: false,
    }));

    if (keepDir && keepCount !== null) {
      // Sort to find which dice to drop
      const sorted = [...dice].sort((a, b) =>
        keepDir === 'h' ? b.value - a.value : a.value - b.value,
      );
      const toKeep = new Set(sorted.slice(0, keepCount));
      for (const d of dice) {
        if (!toKeep.has(d)) d.dropped = true;
      }
    }

    const subtotal = sign * dice.filter(d => !d.dropped).reduce((s, d) => s + d.value, 0);
    groups.push({
      dice,
      sides,
      modifier: 0,
      keepHighest: keepDir === 'h' ? keepCount : null,
      keepLowest: keepDir === 'l' ? keepCount : null,
      subtotal,
    });
  }

  const total = groups.reduce((s, g) => s + g.subtotal, 0);
  return { expression: normalized, groups, total, label: null };
}

/**
 * Parse and roll a dice expression.
 * Supports: XdY, XdYkh/klZ, +/- modifiers, chained groups (2d6+1d4+3)
 * Examples:
 *   "1d20+5"       → roll 1d20, add 5
 *   "2d6+3"        → roll 2d6, add 3
 *   "4d6kh3"       → roll 4d6 keep highest 3
 *   "4d6kl3"       → roll 4d6 keep lowest 3
 *   "1d20+1d6+2"   → roll 1d20 + 1d6 + 2
 * Throws on an expression validateDiceExpression refuses.
 */
export function parseDiceExpression(expr: string): RollResult {
  const checked = validateDiceExpression(expr);
  if (!checked.ok) throw new Error(checked.error);
  return rollTerms(checked.normalized, checked.terms);
}

export async function diceRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: { expression: string; label?: string } }>(
    '/api/dice/roll',
    async (req, reply) => {
      const { expression, label } = req.body ?? {};
      const checked = validateDiceExpression(expression);
      if (!checked.ok) return reply.code(400).send({ error: checked.error });
      const result = rollTerms(checked.normalized, checked.terms);
      result.label = label ?? null;
      return result;
    },
  );

  app.get<{ Querystring: { expression?: string } }>(
    '/api/dice/roll',
    async (req, reply) => {
      const checked = validateDiceExpression(req.query.expression);
      if (!checked.ok) return reply.code(400).send({ error: checked.error });
      return rollTerms(checked.normalized, checked.terms);
    },
  );
}
