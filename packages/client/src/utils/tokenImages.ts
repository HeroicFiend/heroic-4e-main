/**
 * 0.8.363 (Discord D-1: "I just can't find a way to give *enemies* images").
 *
 * A DM gives a token a picture, or every copy of a monster in the campaign one ("all Hobgoblin Grunts"). The campaign
 * remembers the choice per monster in `campaigns/{cid}/tokenImages/{key}`; a monster placed later wears it, and the
 * picture reaches the players through the token's own imageUrl, which every seat already draws.
 *
 * The key: a monster from the compendium or the DM's own monsters has an id, and that id is the key (a flavoured name
 * such as "Angry Kobold" or "Kobold 3" still finds it). A plain token with no stat block is keyed by its name with a
 * trailing number taken off, which is how the table already matches a pre-placed token to an encounter's monster.
 */

/** What a token or a monster offers for keying. */
export interface MonsterKeySource {
  /** The monster's id (compendium or homebrew), when there is one. */
  id?: string | number | null;
  name?: string | null;
}

/** A Firestore document id cannot hold "/", be "." or "..", or run past 1500 bytes. */
function safeDocId(raw: string): string {
  const cleaned = raw.replace(/\//g, '_').replace(/\s+/g, ' ').trim().slice(0, 300);
  return cleaned === '.' || cleaned === '..' || cleaned === '' ? '_' : cleaned;
}

/** "Hobgoblin Grunt 3" → "hobgoblin grunt" — the table's own same-monster test (VttPage onPlaceEncounterMonsters). */
export function baseMonsterName(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+\d+$/, '').trim().toLowerCase();
}

/** The keys a monster is remembered under: its id when it has one, and its base name. */
export function monsterImageKeys(src: MonsterKeySource): { idKey: string | null; nameKey: string | null } {
  const id = src.id == null ? '' : String(src.id).trim();
  const base = baseMonsterName(src.name);
  return {
    idKey: id ? safeDocId(`id:${id}`) : null,
    nameKey: base ? safeDocId(`name:${base}`) : null,
  };
}

/** The key a choice is saved under: the id when there is one, else the name. */
export function monsterImageKey(src: MonsterKeySource): string | null {
  const { idKey, nameKey } = monsterImageKeys(src);
  return idKey ?? nameKey;
}

/** The remembered picture for a monster: by its id first, then by its name. */
export function rememberedImageFor(images: Readonly<Record<string, string>>, src: MonsterKeySource): string | null {
  const { idKey, nameKey } = monsterImageKeys(src);
  return (idKey && images[idKey]) || (nameKey && images[nameKey]) || null;
}

/** The picture a newly placed monster wears: the campaign's choice, else the monster's own portrait, else none. */
export function placementImage(images: Readonly<Record<string, string>>, monster: MonsterKeySource & { portraitUrl?: string | null }): string | undefined {
  return rememberedImageFor(images, monster) ?? monster.portraitUrl ?? undefined;
}

/** A token as the table holds it (only what keying reads). */
export interface TokenKeySource {
  id: string;
  name?: string | null;
  characterId?: string | null;
  trapData?: unknown;
  /** The stat block, as the JSON string the token doc stores. */
  monsterData?: string | null;
}

/** A token's monster (id and name), read from its stat block, else its own name. Null for a character or a trap. */
export function tokenMonsterSource(t: TokenKeySource): MonsterKeySource | null {
  if (t.characterId || t.trapData) return null;
  if (t.monsterData) {
    try {
      const m = JSON.parse(t.monsterData) as { id?: string | number; name?: string };
      if (m && (m.id != null || m.name)) return { id: m.id ?? null, name: m.name ?? t.name ?? null };
    } catch { /* a malformed stat block: fall back to the name */ }
  }
  return t.name ? { id: null, name: t.name } : null;
}

/** The tokens on the map that are the same monster as `src`: the same id when both have one, else the same base name
 *  (a token pre-placed in the map editor, which has no stat block yet, is matched by name as the table adopts it). */
export function tokensOfSameMonster<T extends TokenKeySource>(tokens: ReadonlyArray<T>, src: MonsterKeySource): T[] {
  const want = monsterImageKeys(src);
  return tokens.filter((t) => {
    const s = tokenMonsterSource(t);
    if (!s) return false;
    const k = monsterImageKeys(s);
    if (want.idKey && k.idKey) return want.idKey === k.idKey;
    return !!want.nameKey && want.nameKey === k.nameKey;
  });
}

/** Only an image the campaign may remember: an https URL the rule accepts (and a token can load); the local emulators
 *  serve their files over http on localhost, which the rule also accepts. */
export function isRememberableImageUrl(url: unknown): url is string {
  return typeof url === 'string' && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)[:/])/.test(url) && url.length < 2048;
}

/** A material that is a picture (the campaign's uploads include PDFs and handouts). */
export function isImageMaterial(m: { contentType?: string | null; fileName?: string | null }): boolean {
  if (m.contentType && m.contentType.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif)$/i.test(m.fileName ?? '');
}
