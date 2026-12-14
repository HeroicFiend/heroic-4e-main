/**
 * A background's printed benefit, for the sheet (0.8.358).
 *
 * The sheet's "background benefit" line read the benefit off the background's rule bundle, which carries rules and
 * no printed fields — so the line was never shown for an official background. A benefit that is words only
 * (Adventurer's Scion: "Whenever you make a monster knowledge check, you can reroll the check …"; the Dalelands'
 * Nature reroll) was therefore nowhere on the sheet of the character that has it.
 *
 * The words come from the entry's own fields (`POST /api/builder/entry-details`, one small answer, asked once a
 * session per background). They are shown when the benefit is the character's: always for a background with
 * nothing else to pick, and — for a background that offers the printed benefit beside its skills — only when the
 * printed benefit is the pick. With a skill or a language picked in its place, the sheet does not claim it.
 */

const BASE = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
const cache = new Map<string, Promise<string | null>>();

/** The printed Benefit of the background `internalId` (an official id), or null. A failed read is not kept. */
export function loadBackgroundBenefitText(internalId: string): Promise<string | null> {
  let p = cache.get(internalId);
  if (!p) {
    p = (async () => {
      const res = await fetch(`${BASE}/api/builder/entry-details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [internalId] }) });
      if (!res.ok) throw new Error(`entry-details ${res.status}`);
      const data = await res.json() as { entries?: Array<{ internalId?: string; fields?: Record<string, unknown> }> };
      const entry = (data.entries ?? []).find(e => e.internalId === internalId);
      const text = typeof entry?.fields?.Benefit === 'string' ? entry.fields.Benefit.replace(/\s+/g, ' ').trim() : '';
      return text || null;
    })();
    p.catch(() => cache.delete(internalId));
    cache.set(internalId, p);
  }
  return p;
}

/**
 * The words the sheet shows, or null. `ownElementId`: the background's "<name> Benefit" element when it has one;
 * `hasPicks`: the background offers associated skills or languages; `pickedElementId`: the element recorded as the
 * character's benefit pick, if any.
 */
export function printedBenefitShown(o: { text: string | null; hasPicks: boolean; ownElementId: string | null; pickedElementId: string | null | undefined }): string | null {
  if (!o.text) return null;
  if (o.ownElementId && o.hasPicks && o.pickedElementId !== o.ownElementId) return null;
  return o.text;
}
