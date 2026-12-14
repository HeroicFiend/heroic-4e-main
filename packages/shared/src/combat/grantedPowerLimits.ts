/**
 * 0.8.348 D-RUNS (7WcnrZqHDahRkqzHIV0U #5, bDHernQwV4S8pTMGjkzF): a class feature that GRANTS a
 * power and narrows how often it is used — the hybrid healers:
 *
 *   "You gain the warlord power inspiring word. The power functions as normal, except that you can use it only once
 *    per encounter."                                                              (Inspiring Word (Hybrid))
 *   "You gain the cleric power healing word. …"                                    (Healing Word (Hybrid))
 *   "You gain the druid's healing word power. The power functions as normal except that you can use it only once per
 *    encounter."                                                                   (Healing Word (Hybrid Sentinel))
 *   Majestic Word (Hybrid), Ardent Surge (Hybrid), Rune of Mending (Hybrid) — the same two sentences.
 *
 * The granted card itself prints "You can use this power twice per encounter" (and "three times" at 16th level), and
 * the PC power compiler reads that onto the card — so a hybrid had the full class's two (or three) uses. The feature's
 * own limit wins: the card's usage becomes once per encounter (or per day). Read as one grammar: any feature of this
 * shape, whatever the power's name.
 */
export interface GrantedPowerLimit {
  /** The granted power's name, lowercase, as the feature prints it. */
  power: string;
  per: 'encounter' | 'day';
  uses: number;
}

const COUNT: Record<string, number> = { once: 1, twice: 2, thrice: 3, one: 1, two: 2, three: 3 };

export function grantedPowerLimit(text: string | null | undefined): GrantedPowerLimit | null {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  // 0.8.351 (O-LEADERS, the uses-per-encounter audit — Mending Spirit: "You gain the shaman power healing spirit, BUT YOU CAN
  // USE IT ONLY ONCE PER ENCOUNTER."): the limit said in the same sentence as the grant.
  const inline = /\byou gain the (?:[a-z]+(?:'s)? )?power ([a-z][a-z' -]{1,40}?),\s*but you can use it (?:only )?(once|twice|thrice|one|two|three)(?: times?)? per (encounter|day)\b/i.exec(s);
  if (inline && COUNT[inline[2].toLowerCase()]) return { power: inline[1].trim().toLowerCase(), per: inline[3].toLowerCase() as 'encounter' | 'day', uses: COUNT[inline[2].toLowerCase()] };
  // "You gain the warlord power inspiring word." / "You gain the druid's healing word power."
  const grant = /\byou gain the (?:[a-z]+(?:'s)? )?power ([a-z][a-z' -]{1,40}?)\s*\.|\byou gain the [a-z]+'s ([a-z][a-z' -]{1,40}?) power\s*\./i.exec(s);
  if (!grant) return null;
  const rest = s.slice(grant.index + grant[0].length);
  const limit = /^\s*(?:the|this) power functions as normal,? except that you can use it (?:only )?(once|twice|thrice|one|two|three)(?: times?)? per (encounter|day)\b/i.exec(rest);
  if (!limit) return null;
  const uses = COUNT[limit[1].toLowerCase()];
  if (!uses) return null;
  return { power: (grant[1] ?? grant[2]).trim().toLowerCase(), per: limit[2].toLowerCase() as 'encounter' | 'day', uses };
}
