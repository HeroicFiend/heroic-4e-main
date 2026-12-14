/**
 * Options for a "choose one of your EXISTING powers" selection (Arcane Admixture: `select type="Power"
 * Category="Arcane" existing="true"`).
 *
 * (Discord, 2026-09-12): a user's Binder's admixture offered every pick but none of the Binder's at-wills. A
 * Binder's at-wills (Echoing Dirge, Shadow Claws) are GRANTED by its pact and never sit in a slot, and the
 * old list was built from the slot picks alone — so the class whose whole at-will row is granted could not
 * admix an at-will at all. The same held for every class's granted powers (Eldritch Blast, Shadow Claws).
 *
 * The candidates are the character's picks plus its granted powers; when the rule names a keyword
 * ("Arcane") and the keywords of the candidates are known, only powers carrying it stay. A pick already
 * saved for the group always stays, so an older choice never vanishes from its own picker.
 */
export interface ExistingPowerCandidate { id: string; name: string }

export interface ExistingPowerSources {
  /** Slot picks: internal id + name. */
  selected: Array<{ internalId?: string | null; name?: string | null }>;
  /** Every granted id the context holds; only power ids are considered. */
  grantedIds: Iterable<string>;
  /** Display names by internal id (the interpreter's name map). */
  nameMap: Record<string, string>;
}

const POWER_ID = /_POWER_/;
const NOT_A_POWER = /POWER_SOURCE/;

/** The union of picks and granted powers, deduplicated by internal id, picks first. */
export function existingPowerCandidates(src: ExistingPowerSources): ExistingPowerCandidate[] {
  const out: ExistingPowerCandidate[] = [];
  const seen = new Set<string>();
  for (const p of src.selected) {
    if (!p?.internalId || !p.name || seen.has(p.internalId)) continue;
    seen.add(p.internalId);
    out.push({ id: p.internalId, name: p.name });
  }
  for (const id of src.grantedIds) {
    if (!POWER_ID.test(id) || NOT_A_POWER.test(id) || seen.has(id)) continue;
    const name = src.nameMap[id];
    if (!name || name === id) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

/** A Category that is one keyword ("Arcane", "Divine") — not an id, a pipe list, or a macro. */
export function isKeywordCategory(category: string | null | undefined): category is string {
  return !!category && /^[A-Za-z][A-Za-z ]{1,30}$/.test(category.trim()) && !/\bclass$/i.test(category.trim());
}

/**
 * Keep the candidates carrying `keyword`. `keywordsById` is what entry-details returned; a candidate the
 * lookup does not know is KEPT (fail open — a missing row must not hide a real power), and the saved pick
 * is kept regardless.
 */
export function filterExistingPowersByKeyword(
  candidates: ExistingPowerCandidate[],
  keyword: string,
  keywordsById: Record<string, string[] | undefined>,
  keepId?: string | null,
): ExistingPowerCandidate[] {
  const want = keyword.trim().toLowerCase();
  return candidates.filter(c => {
    if (keepId && c.id === keepId) return true;
    const kws = keywordsById[c.id];
    if (!kws) return true;
    return kws.some(k => k.trim().toLowerCase() === want);
  });
}

// ── 0.8.354: the whole rule, not just a single keyword ───────────────────────────────────────────────────────────
//
// Found while auditing every pick the builder counts (WVnUP6qJFzmSsTNJPHEz): the "choose a power you know"
// picks of paragon paths and epic destinies name more than a keyword — "Utility,Daily Usage" (Lorekeeper's
// Revelation: a daily UTILITY you know), "daily,arcane" (Archspell), "Encounter usage,weapon" (Sword of Kings),
// "ID_FMP_CLASS_53,encounter" (Spellsword Perfection: a swordmage encounter power), a pipe list of three power ids
// (Warlord's Chains). The Powers step read only "at-will / encounter / daily" off the text and listed the SLOT of
// that name: for Lorekeeper's Revelation that was every daily ATTACK and no utility at all, so the right answer was
// not in the list; the inline picker read a rule only when it was one bare keyword.

/** What a "choose a power you know" rule asks of the power, token by token. */
export interface ExistingPowerRule {
  /** Exactly these powers (the rule is a list of power ids). */
  powerIds: string[] | null;
  usage: 'at-will' | 'encounter' | 'daily' | null;
  /** An attack power or a utility power; null = either. */
  kind: 'attack' | 'utility' | null;
  /** The power's class is one of these ids. */
  classIds: string[];
  /** Every one of these keywords (power sources included: "arcane", "martial", "weapon"). */
  keywords: string[];
  /** The power's action ("standard action" — Quickened Spellcasting's "arcane,at-will,standard action"). */
  action: string | null;
  /** Tokens no fact here answers (a named category, a macro, a level, "!miss"): the list is not narrowed by them. */
  unread: string[];
}

/** What is known about a candidate power (entry-details: fields "Power Usage", "Power Type", "Class", the keywords). */
export interface ExistingPowerFacts {
  usage?: 'at-will' | 'encounter' | 'daily' | null;
  kind?: 'attack' | 'utility' | null;
  classId?: string | null;
  keywords?: string[] | null;
  /** "standard action", "minor action" … as the compendium prints it, lower-cased. */
  action?: string | null;
}

const RULE_KEYWORDS = new Set(['arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'elemental', 'weapon', 'implement',
  'fire', 'cold', 'lightning', 'thunder', 'acid', 'necrotic', 'radiant', 'psychic', 'force', 'poison', 'fear', 'charm', 'illusion',
  'healing', 'teleportation', 'polymorph', 'conjuration', 'zone', 'summoning', 'stance', 'rattling', 'invigorating', 'sleep',
  'rage', 'beast form', 'reliable', 'spirit', 'runic', 'aura', 'augmentable', 'full discipline']);

function usageWord(s: string): ExistingPowerRule['usage'] {
  const m = /^(at[- ]?will|encounter|daily)(?:\s+usage)?$/.exec(s);
  return m ? (m[1].startsWith('at') ? 'at-will' : m[1] as 'encounter' | 'daily') : null;
}

/** Read a rule's Category ("Utility,Daily Usage", "martial,encounter", "Arcane", "ID_…_POWER_1|ID_…_POWER_2"). */
export function parseExistingPowerCategory(category: string | null | undefined): ExistingPowerRule {
  const rule: ExistingPowerRule = { powerIds: null, usage: null, kind: null, classIds: [], keywords: [], action: null, unread: [] };
  for (const raw of String(category ?? '').split(',')) {
    const tok = raw.trim();
    if (!tok) continue;
    const parts = tok.split('|').map(p => p.trim()).filter(Boolean);
    if (parts.length && parts.every(p => /^ID_[A-Z0-9]+_POWER_[A-Z0-9_-]+$/i.test(p) && !/POWER_SOURCE/i.test(p))) { rule.powerIds = [...(rule.powerIds ?? []), ...parts]; continue; }
    if (parts.length && parts.every(p => /^ID_[A-Z0-9]+_(?:HYBRID_)?CLASS_[A-Z0-9_]+$/i.test(p))) { rule.classIds.push(...parts); continue; }
    const low = tok.toLowerCase();
    const usage = usageWord(low);
    if (usage) { rule.usage = usage; continue; }
    if (low === 'utility' || low === 'attack') { rule.kind = low; continue; }
    if (RULE_KEYWORDS.has(low)) { rule.keywords.push(low); continue; }
    if (/^(?:standard|move|minor|free|no|opportunity|immediate interrupt|immediate reaction) action$/.test(low) || /^immediate (?:interrupt|reaction)$/.test(low)) { rule.action = low; continue; }
    rule.unread.push(tok);
  }
  return rule;
}

/** Whether the rule names anything a power's facts can be checked against. */
export function ruleNarrows(rule: ExistingPowerRule): boolean {
  return !!rule.powerIds || !!rule.usage || !!rule.kind || !!rule.action || rule.classIds.length > 0 || rule.keywords.length > 0;
}
/** …and whether checking it needs the powers' details (a list of ids does not). */
export function ruleNeedsFacts(rule: ExistingPowerRule): boolean {
  return !rule.powerIds && ruleNarrows(rule);
}

/** The facts of one entry-details row. */
export function existingPowerFactsOf(row: { keywords?: string[] | null; fields?: Record<string, string> | null }): ExistingPowerFacts {
  const f = row.fields ?? {};
  const usage = usageWord(String(f['Power Usage'] ?? '').trim().toLowerCase());
  const type = String(f['Power Type'] ?? '').trim().toLowerCase();
  const keywords = Array.isArray(row.keywords) && row.keywords.length
    ? row.keywords
    : String(f['Keywords'] ?? '').split(',').map(k => k.trim()).filter(Boolean);
  return {
    usage,
    kind: type === 'utility' ? 'utility' : type === 'attack' ? 'attack' : null,
    classId: String(f['Class'] ?? '').trim() || null,
    keywords,
    action: String(f['Action Type'] ?? '').trim().toLowerCase() || null,
  };
}

/**
 * Keep the candidates the rule allows. A list of ids is exact. Anything else is checked fact by fact, and a fact
 * that is NOT KNOWN never drops a power (fail open — a missing row must not hide a real power); the saved pick
 * always stays, so an older choice never vanishes from its own picker.
 */
export function filterExistingPowersByRule(
  candidates: ExistingPowerCandidate[],
  rule: ExistingPowerRule,
  factsById: Record<string, ExistingPowerFacts | undefined>,
  keepId?: string | null,
): ExistingPowerCandidate[] {
  if (!ruleNarrows(rule)) return candidates;
  const ids = rule.powerIds ? new Set(rule.powerIds) : null;
  return candidates.filter(c => {
    if (keepId && c.id === keepId) return true;
    if (ids) return ids.has(c.id);
    const facts = factsById[c.id];
    if (!facts) return true;
    if (rule.usage && facts.usage && facts.usage !== rule.usage) return false;
    if (rule.kind && facts.kind && facts.kind !== rule.kind) return false;
    if (rule.classIds.length && facts.classId && !rule.classIds.includes(facts.classId)) return false;
    if (rule.action && facts.action && facts.action !== rule.action) return false;
    if (rule.keywords.length && facts.keywords) {
      const have = new Set(facts.keywords.map(k => k.trim().toLowerCase()));
      if (!rule.keywords.every(k => have.has(k))) return false;
    }
    return true;
  });
}

/** A pick's slot says its usage and kind before any lookup answers ("Daily:1", "Utility:0", "At-Will:0"). */
export function factsFromSlotKey(slotKey: string): ExistingPowerFacts {
  const head = slotKey.split(':')[0].toLowerCase();
  if (head === 'utility') return { kind: 'utility' };
  const usage = usageWord(head);
  return usage ? { usage, kind: 'attack' } : {};
}
