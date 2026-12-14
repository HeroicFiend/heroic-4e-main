/**
 * 0.8.353 (lane V-PERM-C, item 5): what a player's damage request will do, spelled out on the DM's approval card.
 *
 * A player's attack never writes a monster itself: its damage and the riders on its Hit / Miss / Effect lines (a
 * condition, ongoing damage, a push) go to the DM as one 'apply-damage' request, and the DM's Apply (or "Apply Rolled
 * Damage Automatically") lands them. That stays. But the card showed only the request's one-line label — clipped at 200
 * characters and naming the damage first — so the DM approved a "slowed (save ends)" or a "dominated" without seeing
 * it. These lines list who is hit for how much, then each rider by when it lands.
 *
 * Everything here comes from a player's document: text only (Vue escapes it), each rider clipped, lists capped.
 */

type Effect = { kind?: unknown; text?: unknown; conditionId?: unknown; duration?: { type?: unknown } | null; amount?: unknown; damageType?: unknown; movement?: { type?: unknown; distance?: unknown } | null };
type Target = { tokenId?: unknown; damage?: unknown; hit?: unknown };

const RIDER_MAX = 80;
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const DURATION_WORD: Record<string, string> = {
  saveEnds: 'save ends', untilEndOfNextTurn: 'until the end of the attacker\'s next turn',
  untilStartOfNextTurn: 'until the start of the attacker\'s next turn', encounter: 'until the end of the encounter',
};

/** One rider as the DM reads it: the card's own phrase when the request carries it, else built from its parts. */
export function riderText(e: Effect, conditionLabel: (id: string) => string): string | null {
  if (!e || typeof e !== 'object') return null;
  if (typeof e.text === 'string' && e.text.trim()) return clip(e.text.trim(), RIDER_MAX);
  if (e.kind === 'condition' && typeof e.conditionId === 'string') {
    const d = typeof e.duration?.type === 'string' ? DURATION_WORD[e.duration.type] : null;
    return clip(`${conditionLabel(e.conditionId)}${d ? ` (${d})` : ''}`, RIDER_MAX);
  }
  if (e.kind === 'ongoing' && typeof e.amount === 'number') {
    return clip(`ongoing ${e.amount}${typeof e.damageType === 'string' && e.damageType !== 'untyped' ? ` ${e.damageType}` : ''} damage`, RIDER_MAX);
  }
  if (e.kind === 'forcedMovement' && e.movement && typeof e.movement.type === 'string') {
    return clip(`${e.movement.type} ${typeof e.movement.distance === 'number' ? e.movement.distance : ''}`.trim(), RIDER_MAX);
  }
  return null;
}

function riderList(list: unknown, conditionLabel: (id: string) => string): string[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).map(e => riderText(e as Effect, conditionLabel)).filter((x): x is string => !!x);
}

/**
 * The approval card's lines: "Hit: Orc Raider 12, Goblin 8 · Miss: Kobold", then "On a hit: …", "On a miss: …",
 * "Either way: …". `nameOf` names a target token (null when it is no longer on the map).
 */
export function applyPromptLines(
  p: { applyTargets?: unknown; applyEffects?: unknown; alwaysEffects?: unknown; missEffects?: unknown },
  nameOf: (tokenId: string) => string | null,
  conditionLabel: (id: string) => string,
): string[] {
  const lines: string[] = [];
  const targets = Array.isArray(p.applyTargets) ? (p.applyTargets as Target[]).slice(0, 30) : [];
  const hit: string[] = [];
  const miss: string[] = [];
  for (const t of targets) {
    if (typeof t?.tokenId !== 'string') continue;
    const name = clip(nameOf(t.tokenId) ?? 'a token no longer on the map', 40);
    const dmg = typeof t.damage === 'number' && t.damage > 0 ? ` ${Math.floor(t.damage)}` : '';
    (t.hit === false ? miss : hit).push(`${name}${dmg}`);
  }
  const who = [hit.length ? `Hit: ${hit.join(', ')}` : '', miss.length ? `Miss: ${miss.join(', ')}` : ''].filter(Boolean).join(' · ');
  if (who) lines.push(who);
  const onHit = riderList(p.applyEffects, conditionLabel);
  const onMiss = riderList(p.missEffects, conditionLabel);
  const always = riderList(p.alwaysEffects, conditionLabel);
  if (onHit.length && hit.length) lines.push(`On a hit: ${onHit.join('; ')}`);
  if (onMiss.length && miss.length) lines.push(`On a miss: ${onMiss.join('; ')}`);
  if (always.length) lines.push(`Either way: ${always.join('; ')}`);
  return lines;
}

/** The riders alone, for the log line of an applied request ("… — slowed (save ends)"), or '' when it carries none. */
export function applyPromptRiderSummary(
  p: { applyTargets?: unknown; applyEffects?: unknown; alwaysEffects?: unknown; missEffects?: unknown },
  conditionLabel: (id: string) => string,
): string {
  const targets = Array.isArray(p.applyTargets) ? (p.applyTargets as Target[]) : [];
  const anyHit = targets.some(t => t?.hit !== false);
  const anyMiss = targets.some(t => t?.hit === false);
  const parts = [
    ...(anyHit ? riderList(p.applyEffects, conditionLabel) : []),
    ...(anyMiss ? riderList(p.missEffects, conditionLabel) : []),
    ...riderList(p.alwaysEffects, conditionLabel),
  ];
  return [...new Set(parts)].join('; ');
}
