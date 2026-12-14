/**
 * 0.8.351 (lane O-ITEMS — owed since 0.8.331: Sonic Burst's move-on). "You shift twice your speed and make the following
 * attack at any point during this movement." (Sonic Burst; the corpus's "… at any point during this movement" family, and
 * the "You can fly up to your speed. At any point during this movement, you can make the following attack" spelling) — the
 * grammar reads the move BEFORE the attack; what the card leaves to the mover after the attack is the rest of that move.
 * The card gains that rest on its Effect line (`remainder`: the move's count less the squares the before-walk took), and
 * the note that said it was not offered goes.
 */
import type { Effect } from '../types.js';
import type { CompiledPcPower } from '../compilePcPower.js';

const NOTE = 'the attack is made where the movement ends; moving on after the attack is not offered';

/**
 * Spike Wire (Artificer Attack 1; the Diamond Wand's daily since 0.8.351): "Hit: 1d8 + Intelligence modifier force damage.
 * Until the end of your next turn, any attack deals extra damage to the target equal to your Wisdom modifier." The second
 * sentence had been read as N extra damage dealt NOW by this hit (and "any attack … the target" left as a note). It is a
 * standing rider on the target: every attack's damage to it is N more until the end of the user's next turn — a
 * vulnerability N to all damage held to attacks (`VulnerableScope {}`: only an attack's damage, not ongoing damage).
 */
export function readAnyAttackExtra(out: CompiledPcPower, hitLine: string | null | undefined, abilities: Record<string, number> | undefined): CompiledPcPower {
  const m = /\bUntil the end of your next turn, any attack deals extra damage to the target equal to your (Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) modifier\.?/i.exec(hitLine ?? '');
  const ni = out.notAutomated.findIndex(n => /^any attack to the target$/i.test(n.trim()));
  if (!m || ni < 0 || !abilities) return out;
  const key = m[1].slice(0, 3).toLowerCase();
  const n = Math.max(0, Math.floor(((abilities[key] ?? 10) - 10) / 2));
  const at = out.def.hit.findIndex(e => e.kind === 'damage' && e.damage.extra && e.damage.auto && e.damage.flat === n && !e.damage.dice);
  if (at < 0) return out;
  out.def.hit.splice(at, 1, { kind: 'vulnerable', value: n, type: 'all', duration: 'eont', who: 'target', scope: {} } as Effect);
  out.notAutomated.splice(ni, 1);
  if (out.def.notAutomated) { out.def.notAutomated = out.def.notAutomated.filter(x => !/^any attack to the target$/i.test(x.trim())); if (!out.def.notAutomated.length) delete out.def.notAutomated; }
  return out;
}

export function readMoveOnAfterAttack(out: CompiledPcPower): CompiledPcPower {
  const i = out.notAutomated.indexOf(NOTE);
  if (i < 0) return out;
  const before = (out.def.before ?? []).filter((e): e is Extract<Effect, { kind: 'shift' | 'move' }> => e.kind === 'shift' || e.kind === 'move');
  if (before.length !== 1 || (before[0].who ?? 'self') !== 'self') return out;
  const { timing: _t, ...rest } = before[0] as typeof before[0] & { timing?: unknown };
  void _t;
  out.def.effect = [...out.def.effect, { ...rest, remainder: true } as Effect];
  out.notAutomated.splice(i, 1);
  if (out.def.notAutomated) { out.def.notAutomated = out.def.notAutomated.filter(n => n !== NOTE); if (!out.def.notAutomated.length) delete out.def.notAutomated; }
  return out;
}
