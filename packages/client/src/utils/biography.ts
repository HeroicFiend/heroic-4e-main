/**
 * The character's biography (qfGa8GHw: "The normal sheet includes Age, Size, Height and Weight as well as
 * PERSONALITY TRAITS, MANNERISMS AND APPEARANCE, and COMPANIONS AND ALLIES"; "a sizeable space for typing
 * in the character's backstory … a list of chosen Background items").
 *
 * Kept with the character (builder store `biography`, saved in the payload). Size is the race's, never typed. The
 * .dnd4e export writes these into the Character Builder's own <Details> fields (Gender, Age, Height, Weight, Traits,
 * Appearance, Companions, Notes) and the import reads them back. Pure.
 */

export interface Biography {
  gender: string;
  age: string;
  height: string;
  weight: string;
  /** Personality traits. */
  traits: string;
  /** Mannerisms and appearance. */
  appearance: string;
  /** Companions and allies. */
  companions: string;
  backstory: string;
}

export type BiographyKey = keyof Biography;

/** How long each field may grow (a Firestore character doc carries all of them). */
export const BIOGRAPHY_LIMITS: Record<BiographyKey, number> = {
  gender: 40, age: 40, height: 40, weight: 40,
  traits: 4000, appearance: 4000, companions: 4000, backstory: 20000,
};

export const BIOGRAPHY_KEYS = Object.keys(BIOGRAPHY_LIMITS) as BiographyKey[];

/** The printed sheet's labels. */
export const BIOGRAPHY_LABELS: Record<BiographyKey, string> = {
  gender: 'Gender', age: 'Age', height: 'Height', weight: 'Weight',
  traits: 'Personality traits', appearance: 'Mannerisms and appearance', companions: 'Companions and allies',
  backstory: 'Backstory',
};

export function emptyBiography(): Biography {
  return { gender: '', age: '', height: '', weight: '', traits: '', appearance: '', companions: '', backstory: '' };
}

/**
 * One field's value, clamped. The short fields are one line; the long ones keep their paragraphs.
 * `editing` is for a keystroke (the store's setBiographyField): a short field keeps its spaces as typed. The input is
 * re-rendered from the store on every keystroke, so trimming there swallowed each space the moment it was typed
 * ("87 winters" became "87winters", "180 lb." became "180lb." — V2 verify, qfGa8GHw). Loads, saves and the sheets
 * read the trimmed value.
 */
export function clampBiographyField(key: BiographyKey, value: unknown, opts: { editing?: boolean } = {}): string {
  const s = typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  const limit = BIOGRAPHY_LIMITS[key];
  const text = limit > 40 ? s.replace(/\r\n?/g, '\n')
    : opts.editing ? s.replace(/[\r\n\t]+/g, ' ')
    : s.replace(/\s+/g, ' ').trim();
  return text.slice(0, limit);
}

/** A saved value (anything: an older save has none) as a clean Biography. */
export function normalizeBiography(raw: unknown): Biography {
  const out = emptyBiography();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  for (const k of BIOGRAPHY_KEYS) out[k] = clampBiographyField(k, r[k]);
  return out;
}

export function biographyIsEmpty(b: Biography | null | undefined): boolean {
  return !b || BIOGRAPHY_KEYS.every(k => !String(b[k] ?? '').trim());
}

/** The gender words a race's name lists can tell apart ("Male" / "Female"), else ''. */
export function sexOfGender(gender: string): 'male' | 'female' | '' {
  const g = gender.trim().toLowerCase();
  if (/^(?:m|male|man|boy|he|he\/him)$/.test(g)) return 'male';
  if (/^(?:f|female|woman|girl|she|she\/her)$/.test(g)) return 'female';
  return '';
}
