/**
 * 0.8.363 (lane T1, the gap lane D left): what a table run with the engine publishes for the players names each
 * creature as the players are shown it (utils/creatureView), not by its true name.
 *
 * The engine's host (the DM's tab) publishes the party's view (`engine/view`: every creature's name, the clocks and
 * zone makers written out in words, "not Orc Raider's turn"), the acting creature's name and the redacted event feed
 * (`engine/feed`), and every player's banners, decision prompts, feed lines and power cards are read from them. Those
 * carried every creature's true name. At a campaign table (not a delve — a delve has no DM and no secrets) the host now
 * passes them through this masker before they are written: a combatant whose id is a token's takes that token's shown
 * name, and every other string has each unnamed creature's true name replaced (whole words, longest first, as
 * creatureView.maskLine does) — a creature the DM hid from the players reads as "an unseen creature". The host's own
 * screen keeps the true view; only what is written for the other seats is masked.
 */
import { isSecretKeeper, nameShown, shownName, type CreatureNaming, type CreatureSubject } from './creatureView.js';

type MaskToken = CreatureSubject & { hidden?: boolean };

/** Keys whose values are identifiers or enums, never prose: left exactly as they are. */
const KEEP_KEYS = new Set(['id', 'side', 'kind', 'controller', 'type', 'usage', 'action', 'phase', 'status', 'mode', 'hand', 'weaponHand', 'variantGroup']);
const isIdKey = (k: string) => KEEP_KEYS.has(k) || /(?:Id|Ids)$/.test(k);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const UNSEEN_NAME = 'an unseen creature';

/**
 * A masker for one publish. Null when there is nothing to hide (every creature named, or none on the board): the host
 * then writes the view as it is.
 */
export function partyMasker(tokens: ReadonlyArray<MaskToken>, naming: CreatureNaming): (<T>(value: T) => T) | null {
  const shownById = new Map<string, string>();
  const byName = new Map<string, { shown: Set<string>; named: boolean; hidden: boolean; visible: boolean }>();
  for (const t of tokens) {
    if (!isSecretKeeper(t)) continue;
    const hidden = t.hidden === true;
    const named = !hidden && nameShown(t, naming);
    if (!named) shownById.set(t.id, hidden ? 'Unseen creature' : shownName(t, naming));
    const name = (t.name ?? '').trim();
    if (name.length < 2) continue;
    const cur = byName.get(name) ?? { shown: new Set<string>(), named: false, hidden: false, visible: false };
    if (hidden) cur.hidden = true;
    else { cur.visible = true; if (named) cur.named = true; else cur.shown.add(shownName(t, naming)); }
    byName.set(name, cur);
  }
  // A name some creature the players see is named by (a named twin; a hero's own) is no secret.
  for (const t of tokens) {
    if (isSecretKeeper(t)) continue;
    const e = byName.get((t.name ?? '').trim());
    if (e) e.named = true;
  }
  const secret = [...byName.entries()].filter(([, e]) => !e.named && (e.shown.size > 0 || (e.hidden && !e.visible)));
  if (shownById.size === 0 && secret.length === 0) return null;
  const to = new Map(secret.map(([name, e]) => [name, e.hidden && !e.visible ? UNSEEN_NAME : e.shown.size === 1 ? [...e.shown][0] : 'Unnamed creature']));
  const names = [...to.keys()].sort((a, b) => b.length - a.length);
  // No lookbehind (Safari 16.0-16.3 cannot parse one): the character before a name is matched and put back.
  const re = names.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${names.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'gu') : null;
  const text = (s: string) => (re ? s.replace(re, (_m: string, lead: string, w: string) => lead + (to.get(w) ?? w)) : s);

  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const ownShown = typeof o.id === 'string' ? shownById.get(o.id) : undefined;
    for (const [k, val] of Object.entries(o)) {
      if (isIdKey(k)) out[k] = val;
      else if (k === 'name' && typeof val === 'string' && ownShown !== undefined) out[k] = ownShown;
      else out[k] = walk(val);
    }
    return out;
  };
  return <T>(value: T) => walk(value) as T;
}
