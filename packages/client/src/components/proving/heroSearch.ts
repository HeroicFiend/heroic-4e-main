/**
 * 0.8.349 (U-ROUTE; D-SIGHT item 8's client half): the hero's Search — an active Perception check (RC p.186, a minor
 * action) against the Stealth each creature hidden from the searcher rolled when it hid; a success finds it for that
 * searcher alone (D-SIGHT's `Search` command). The engine has had it since 0.8.348 and the monsters use it; the seat had
 * no button. The view now says, for an enemy this side sees, which of the side's own creatures it is hidden from
 * (`ViewCombatant.status.hiddenFrom`), and how many enemies the side watched slip out of sight altogether
 * (`PlayerView.lostToHiding`). These read only that — the engine still rules on the command.
 */
import type { ViewCombatant } from '@heroic4e/shared/combat/types.js';

type Seen = Pick<ViewCombatant, 'id' | 'name' | 'side' | 'kind' | 'wound' | 'status'>;

/** The enemies in the view that are hidden from this hero (the side sees them through another of its creatures). */
export function hiddenFromHero(heroId: string, heroSide: ViewCombatant['side'], combatants: readonly Seen[]): Seen[] {
  return combatants.filter(c => c.side !== heroSide && c.kind !== 'object' && c.wound !== 'dead'
    && c.status.hidden && (c.status.hiddenFrom ?? []).includes(heroId));
}

/**
 * The hero card's Search button: shown when an enemy in the view is hidden from this hero, or when the side has watched
 * an enemy slip out of sight altogether (`lostToHiding`). Null otherwise — nothing to search for that the seat knows of.
 */
export function searchButtonModel(hero: { id: string; side: ViewCombatant['side']; perception?: number | null },
  combatants: readonly Seen[], lostToHiding: number | null | undefined): { label: string; hint: string } | null {
  const named = hiddenFromHero(hero.id, hero.side, combatants).map(c => c.name);
  const lost = Math.max(0, lostToHiding ?? 0);
  if (!named.length && !lost) return null;
  const what = [
    ...(named.length ? [named.join(', ')] : []),
    ...(lost ? [`${lost === 1 ? 'one enemy' : `${lost} enemies`} none of you can see`] : []),
  ].join(', and ');
  const mod = hero.perception != null ? ` (Perception ${hero.perception >= 0 ? '+' : ''}${hero.perception})` : '';
  return {
    label: 'Search (minor)',
    hint: `Minor action: a Perception check${mod} against the Stealth of each creature hidden from you — ${what}. One you match or beat is found, for you alone; the others it fooled still do not see it.`,
  };
}

/** The target pane's line for an enemy hidden from the acting hero ("hidden from you"), or from others of the side. */
export function hiddenFromLine(target: Seen, heroId: string | null, nameOf: (id: string) => string): string | null {
  if (!target.status.hidden) return null;
  const from = target.status.hiddenFrom ?? [];
  if (!from.length) return null;
  if (heroId && from.includes(heroId)) return 'Hidden from you — Search (minor) to find it';
  return `Hidden from ${from.map(nameOf).join(', ')}`;
}
