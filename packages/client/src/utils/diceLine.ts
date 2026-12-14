/**
 * 0.8.363 (mx8S7Tzl): a roll reads with its dice — "1d20+8 = [12]+8 = 20" — wherever the table shows one
 * (the session log, the dice panel's history, a roll posted to chat). The shared dice log has always stored every kept
 * die (`results`, in expression order); the lines printed only "1d20+8 = 20", so a player had to subtract to learn
 * what the d20 showed.
 *
 * The breakdown walks the expression term by term and hands each dice term the next kept dice in order ("2d6+1d4+3"
 * with [5, 2, 4] reads "[5, 2]+[4]+3"); a keep-highest/lowest term takes as many as it keeps. When the dice and the
 * printed terms do not add up to the total (a writer that folded a situational bonus into the total but not the
 * expression, an expression this reader cannot parse), the dice are still shown, in one bracket, and the total stands.
 */

interface Term { sign: 1 | -1; dice?: { count: number; sides: number; keep: number | null }; flat?: number }

function termsOf(expression: string): Term[] | null {
  const normalized = String(expression ?? '').replace(/\s+/g, '').toLowerCase();
  if (!normalized) return null;
  const parts = normalized.replace(/^([^+-])/, '+$1').match(/[+-][^+-]*/g);
  if (!parts || parts.join('') !== normalized.replace(/^([^+-])/, '+$1')) return null;
  const out: Term[] = [];
  for (const part of parts) {
    const sign: 1 | -1 = part[0] === '-' ? -1 : 1;
    const body = part.slice(1);
    const m = body.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/);
    if (m) {
      const count = Math.min(parseInt(m[1] || '1', 10), 100);
      const keep = m[4] ? Math.min(parseInt(m[4], 10), count) : null;
      out.push({ sign, dice: { count, sides: parseInt(m[2], 10), keep } });
      continue;
    }
    if (/^\d+$/.test(body)) { out.push({ sign, flat: parseInt(body, 10) }); continue; }
    return null;
  }
  return out;
}

/** The middle of the line — "[12]+8" — or null when the roll has no dice to show. */
export function diceBreakdown(expression: string, results: readonly number[] | null | undefined, total: number): string | null {
  const dice = (results ?? []).filter(n => typeof n === 'number' && Number.isFinite(n));
  if (dice.length === 0) return null;
  const terms = termsOf(expression);
  const fallback = `[${dice.join(', ')}]`;
  if (!terms) return fallback;
  let at = 0;
  let sum = 0;
  const bits: string[] = [];
  for (const t of terms) {
    if (t.dice) {
      const n = t.dice.keep ?? t.dice.count;
      const mine = dice.slice(at, at + n);
      if (mine.length !== n) return fallback;
      at += n;
      sum += t.sign * mine.reduce((s, v) => s + v, 0);
      bits.push(`${t.sign < 0 ? '-' : bits.length ? '+' : ''}[${mine.join(', ')}]`);
    } else if (t.flat != null) {
      sum += t.sign * t.flat;
      bits.push(`${t.sign < 0 ? '-' : bits.length ? '+' : ''}${t.flat}`);
    }
  }
  if (at !== dice.length || sum !== total) return fallback;
  return bits.join('');
}

/** The whole line: "1d20+8 = [12]+8 = 20"; a roll with no dice stored reads "1d20+8 = 20" as before. */
export function diceLine(expression: string, results: readonly number[] | null | undefined, total: number): string {
  const mid = diceBreakdown(expression, results, total);
  return mid ? `${expression} = ${mid} = ${total}` : `${expression} = ${total}`;
}
