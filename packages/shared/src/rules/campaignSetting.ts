/**
 * Which campaign setting a theme or background belongs to (
 * cBOm1MGLDPOHpLsToO6l, 0.8.326: "filter Themes by setting — or pick a
 * setting when creating the character, with an option to show all").
 *
 * Read from the entry itself, strongest signal first:
 *   1. a background's own "Campaign" field (the Character Builder's: Dark
 *      Sun, Eberron, Forgotten Realms, Neverwinter, City of Waterdeep…);
 *   2. its source book when the whole book is one world (the Dark Sun
 *      Campaign Setting, the Neverwinter Campaign Guide, the Eberron Player's
 *      Guide…);
 *   3. place names in its text that belong to one world only (Athas and its
 *      sorcerer-kings; Faerûn, Menzoberranzan, Waterdeep; Khorvaire, Sharn;
 *      Barovia; Sigil). "Realms" and "Tyr" are left out on purpose — the
 *      word is common English and Tyr is a Faerûnian god as well as an
 *      Athasian city;
 *   4. a Dragon issue whose theme article was one world (402, 404, 405, 407,
 *      409 and 413 are Forgotten Realms; 414 is Sigil's factions).
 * Nothing marks it → 'any' (usable in every world, the core themes).
 */

/** 'nentir' (MPiISatL): the Nentir Vale, 4e's default "points of light" world. No book or background
 *  is filed under it (the core books ARE its material), so choosing it keeps the setting-neutral material and drops
 *  the other worlds'. */
export type CampaignSetting = 'any' | 'nentir' | 'realms' | 'eberron' | 'darksun' | 'ravenloft' | 'planescape';

export const CAMPAIGN_SETTINGS: Array<{ id: Exclude<CampaignSetting, 'any'>; label: string }> = [
  { id: 'nentir', label: 'Nentir Vale (the default world)' },
  { id: 'realms', label: 'Forgotten Realms' },
  { id: 'eberron', label: 'Eberron' },
  { id: 'darksun', label: 'Dark Sun' },
  { id: 'ravenloft', label: 'Ravenloft' },
  { id: 'planescape', label: 'Planescape (Sigil)' },
];

export const SETTING_LABEL: Record<CampaignSetting, string> = {
  any: 'Any setting',
  nentir: 'Nentir Vale',
  realms:'Forgotten Realms',
  eberron: 'Eberron',
  darksun: 'Dark Sun',
  ravenloft: 'Ravenloft',
  planescape: 'Planescape',
};

const CAMPAIGN_FIELD: Array<[RegExp, CampaignSetting]> = [
  [/^dark sun$/i, 'darksun'],
  [/^eberron$/i, 'eberron'],
  [/^(forgotten realms|neverwinter|city of waterdeep|menzoberranzan)$/i, 'realms'],
  [/^ravenloft$/i, 'ravenloft'],
];

const SOURCE_BOOK: Array<[RegExp, CampaignSetting]> = [
  [/^dark sun\b/i, 'darksun'],
  // "Living Forgotten Realms" (the organized-play campaign) and "Player Essentials: Neverwinter Campaign Guide" too.
  [/^(living |player essentials: )?(forgotten realms|neverwinter campaign|menzoberranzan|city of waterdeep)\b/i, 'realms'],
  [/^eberron\b/i, 'eberron'],
];

const TEXT: Array<[RegExp, Exclude<CampaignSetting, 'any'>]> = [
  [/\b(athas\w*|sorcerer-kings?)\b/gi, 'darksun'],
  [/\b(eberron|khorvaire|sharn|dragonmark\w*|mournland)\b/gi, 'eberron'],
  [/\b(faer[uû]n\w*|toril|menzoberranzan|neverwinter|waterdeep|netheril\w*|thay|myth drannor|cormyr\w*|moonshae\w*|kara-tur|luskan|baldur's gate)\b/gi, 'realms'],
  [/\b(ravenloft|barovia\w*|domains? of dread)\b/gi, 'ravenloft'],
  [/\b(sigil|planescape|lady of pain)\b/gi, 'planescape'],
];

const DRAGON_ISSUE: Record<number, Exclude<CampaignSetting, 'any'>> = {
  402: 'realms', 404: 'realms', 405: 'realms', 407: 'realms', 409: 'realms', 413: 'realms',
  414: 'planescape',
};

export function settingOf(e: {
  sourceBook?: string | null;
  campaign?: string | null;
  text?: string | null;
}): CampaignSetting {
  const camp = (e.campaign ?? '').trim();
  if (camp) {
    for (const [re, s] of CAMPAIGN_FIELD) if (re.test(camp)) return s;
    // "General", "Build Your Story", an adventure path: a campaign field that
    // names no world is a statement that the entry fits any.
    if (/^(general|build your story)$/i.test(camp)) return 'any';
  }
  const books = String(e.sourceBook ?? '').split(',').map(b => b.trim()).filter(Boolean);
  for (const b of books) for (const [re, s] of SOURCE_BOOK) if (re.test(b)) return s;
  const text = String(e.text ?? '');
  if (text) {
    let best: Exclude<CampaignSetting, 'any'> | null = null;
    let bestN = 0;
    for (const [re, s] of TEXT) {
      const n = (text.match(re) ?? []).length;
      if (n > bestN) { best = s; bestN = n; }
    }
    if (best) return best;
  }
  for (const b of books) {
    const m = /^Dragon Magazine (\d+)$/i.exec(b);
    if (m && DRAGON_ISSUE[parseInt(m[1], 10)]) return DRAGON_ISSUE[parseInt(m[1], 10)];
  }
  return 'any';
}

/** Does an entry of `entrySetting` show for a character set in `chosen`? A
 *  setting-free entry shows everywhere; no chosen setting shows everything. */
export function fitsSetting(entrySetting: CampaignSetting | null | undefined, chosen: CampaignSetting | null | undefined): boolean {
  if (!chosen || chosen === 'any') return true;
  const s = entrySetting ?? 'any';
  return s === 'any' || s === chosen;
}

/** fitsSetting for a character played across several worlds (Dark Sun and Eberron material at once). */
export function fitsSettings(entrySetting: CampaignSetting | null | undefined, chosen: readonly CampaignSetting[] | null | undefined): boolean {
  const worlds = (chosen ?? []).filter(c => c && c !== 'any');
  if (!worlds.length) return true;
  const s = entrySetting ?? 'any';
  return s === 'any' || worlds.includes(s);
}

/** The world ONE source book belongs to, when the whole book is that world's (the Eberron Player's Guide, the Dark Sun
 *  Campaign Setting, Living Forgotten Realms…); 'any' for every other book, a Dragon issue included. */
export function bookSetting(book: string | null | undefined): CampaignSetting {
  const b = String(book ?? '').trim();
  if (!b) return 'any';
  for (const [re, s] of SOURCE_BOOK) if (re.test(b)) return s;
  return 'any';
}

/**
 * "Only show material for my setting(s)" (Discord, 2026-11): the source books to leave out
 * of every builder list — each world book whose world is not chosen. The compendium's source field is a comma list
 * (an entry printed in two books names both); the server's excludeSources keeps an entry when ANY of its books is
 * still allowed, so an entry also printed in a core book ("Eberron Player's Guide,Player's Handbook 3") stays, and so
 * does one also printed in a Dragon issue. An empty choice excludes nothing.
 */
export function settingExcludedBooks(sourceNames: readonly string[], chosen: readonly CampaignSetting[] | null | undefined): string[] {
  const worlds = new Set((chosen ?? []).filter(c => c && c !== 'any'));
  if (!worlds.size) return [];
  const out = new Set<string>();
  for (const name of sourceNames) {
    for (const part of String(name ?? '').split(',')) {
      const p = part.trim();
      const s = bookSetting(p);
      if (s !== 'any' && !worlds.has(s)) out.add(p);
    }
  }
  return [...out].sort();
}
