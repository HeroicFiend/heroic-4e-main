/**
 * Item Property text → typed stat bonuses.
 *
 * Many magic items (and most homebrew) carry always-on or conditional stat
 * bonuses ONLY as free-text Property strings — no rule nodes. This parser
 * turns that text into candidate typed bonuses the character math can apply,
 * gated by user toggles (see the item-property-effects design spec).
 *
 * Design rule: FAIL CLOSED. Emit a bonus only when the text unambiguously
 * states a literal `+N <type> bonus to <known target>`. Anything dynamic
 * ("equal to this item's enhancement bonus"), ability-derived ("add your
 * Strength modifier"), or unrecognized yields nothing — the sheet falls back
 * to the book text rather than ever inventing a wrong number.
 */

import type { BonusType } from './types.js';
import { SKILL_ABILITY_MAP } from './constants.js';
import { SPLIT_AFTER_DOT_BANG } from './lookbehindFree.js';

export interface ParsedPropertyBonus {
  /** Canonical stat bucket: 'AC' | 'Fortitude Defense' | 'Reflex Defense' |
   *  'Will Defense' | 'Initiative Misc' | 'Speed' | '<Skill> Misc' |
   *  'resist:<type>' | 'attack rolls' | 'damage rolls' | 'saving throws' |
   *  'Healing Surge Value'. */
  stat: string;
  value: number;
  type: BonusType;
  /** Raw trigger clause when the bonus is conditional; null = always-on. */
  condition: string | null;
  /** Set when the condition maps to equipment state we already track, so it
   *  can be auto-evaluated instead of shown as a manual toggle. */
  equipCondition?: 'offHand' | 'mainHand' | 'dual-wielding' | 'shield';
  /** Attack-type scope for attack/damage bonuses ("melee damage rolls" →
   *  'melee'). Undefined = applies to all attacks.
   *
   *  'melee basic' / 'ranged basic' scope the bonus to BASIC attacks only
   *  (Bracers of Mighty Striking: "when you hit with a melee basic attack").
   *  Both are bucket-key tokens powerMath.bucketApplies and the VTT's
   *  attackRiders classifier already read, so naming the scope is the whole
   *  fix — the bonus reaches the card and the rider by the routes the
   *  melee/ranged scopes already use. */
  scope?: 'melee' | 'ranged' | 'close' | 'area' | 'melee basic' | 'ranged basic';
  /** Weapon-group qualifiers when the "with …" clause resolved to known
   *  groups ("with ranged attacks made with a bow" → ['bow']). Multiple
   *  groups are OR alternatives ("with axes or hammers"). Present only
   *  when the WHOLE clause resolved — otherwise the bonus stays residual
   *  (a default-off chip) exactly as before. */
  groups?: string[];
  /** The source sentence (label + tooltip). */
  sentence: string;
  /** 'high' → safe to default ON when always-on; 'low' → suggest only. */
  confidence: 'high' | 'low';
  /** Stable id derived from (stat,value,type,sentence) — lets read-time
   *  backfill be idempotent and lets toggles key by effect. */
  id: string;
}

/** A property effect as stored on an equipped item (with its user toggle). */
export interface StoredPropertyEffect {
  id: string;
  stat: string;
  value: number;
  type: BonusType;
  /** Sentence label (source text). */
  label: string;
  condition: string | null;
  equipCondition?: 'offHand' | 'mainHand' | 'dual-wielding' | 'shield';
  scope?: 'melee' | 'ranged' | 'close' | 'area' | 'melee basic' | 'ranged basic';
  /** Weapon-group qualifiers (OR alternatives) — see ParsedPropertyBonus. */
  groups?: string[];
  /** User toggle, persisted with the character. */
  enabled: boolean;
  /** 'parsed' from Property text, or 'manual' user-added. */
  origin: 'parsed' | 'manual';
  /** True when the item already has a rule node for this stat — default OFF
   *  to avoid double-applying once curation adds the node. */
  alreadyCoded?: boolean;
}

// Defense stats routed through the typed stacking engine (statBonuses).
const NUMERIC_DEFENSE_STATS = new Set(['AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense']);

/** Does this stat drive a live sheet number directly (defenses, skills,
 *  initiative, speed, resistances)? These apply as a stat bonus in recompute. */
export function isNumericEffectStat(stat: string): boolean {
  return NUMERIC_DEFENSE_STATS.has(stat)
    || stat === 'Initiative Misc'
    || stat === 'Speed'
    || stat === 'Healing Surge Value' // surgeValue reads its typed stack
    || stat.endsWith(' Misc')      // skill Misc buckets
    || stat.startsWith('resist:');
}

/** Does this stat fold into the per-power computed attack/damage cards
 *  (rather than a single sheet number)? Always-on ones are routed into the
 *  powerMath conditional buckets so the workups include them. */
export function isCardFoldStat(stat: string): boolean {
  return stat === 'attack rolls' || stat === 'damage rolls';
}

/** Is this a `<Skill> Misc` bucket for a real skill (not Initiative/HP Misc)? */
export function isSkillMiscStat(stat: string): boolean {
  return stat.endsWith(' Misc') && !!SKILL_ABILITY_MAP[stat.slice(0, -' Misc'.length)];
}

/** Does this stat route through the typed stacking engine (statBonuses)
 *  rather than the raw stats sum? Defenses do. Skill Misc buckets also do
 *  (dual-write: pool for stacking + raw for the sheet read; the raw slot is
 *  re-stacked at finalize by restackSkillMisc so same-type item bonuses take
 *  highest instead of summing — two "+1 item to Acrobatics" items gave +2).
 *  Init/speed/resist still read the raw stats sum only. */
export function isTypedEffectStat(stat: string): boolean {
  return NUMERIC_DEFENSE_STATS.has(stat) || isSkillMiscStat(stat)
    || stat === 'Healing Surge Value';
}

/**
 * Map a friendly Custom-Bonus picker label ('Fortitude', 'AC', 'Athletics',
 * 'Attack'…) to the canonical stat bucket the sheet/card math actually reads.
 *
 * The Customize panel's manual stat-bonus form historically wrote these
 * friendly labels straight into `ctx.stats`, where nothing reads them — so a
 * "+2 Fortitude" or "+1 AC" silently did nothing. Routing through this map (and
 * the same isTypedEffectStat / isCardFoldStat helpers the item-property effects
 * use) makes custom bonuses land in the real total.
 *
 * Returns null for an unrecognized label (caller falls back to the raw key so
 * legacy no-op bonuses don't crash). Idempotent: already-canonical inputs
 * ('Fortitude Defense', 'Athletics Misc', 'resist:fire') pass straight through.
 */
export function canonicalizeCustomBonusStat(friendly: string): string | null {
  const f = friendly.trim();
  const map: Record<string, string> = {
    'Attack': 'attack rolls',
    'Damage': 'damage rolls',
    'AC': 'AC',
    'Fortitude': 'Fortitude Defense',
    'Reflex': 'Reflex Defense',
    'Will': 'Will Defense',
    'HP': 'Hit Points Misc',
    'Hit Points': 'Hit Points Misc',
    'Speed': 'Speed',
    'Initiative': 'Initiative Misc',
    'Healing Surges': 'Healing Surges',
  };
  if (map[f]) return map[f];
  if (SKILL_ABILITY_MAP[f]) return `${f} Misc`;          // a skill name
  if (isNumericEffectStat(f) || isCardFoldStat(f)) return f; // already canonical
  if (f === 'Hit Points Misc' || f === 'Healing Surges') return f;
  // Friendly resistance form: "Resist fire" → the canonical resist bucket.
  const resist = /^resist[:\s]+([a-z ]+)$/i.exec(f);
  if (resist) return `resist:${resist[1].trim().toLowerCase()}`;
  return null;
}

/** Short display label for a stat bucket, e.g. 'Fortitude Defense' → 'Fort'. */
export function effectStatLabel(stat: string): string {
  const map: Record<string, string> = {
    'AC': 'AC', 'Fortitude Defense': 'Fort', 'Reflex Defense': 'Ref',
    'Will Defense': 'Will', 'Initiative Misc': 'Init', 'Speed': 'Speed',
    'attack rolls': 'attack', 'damage rolls': 'damage', 'saving throws': 'saves',
    'Healing Surge Value': 'surge value', 'Hit Points Misc': 'HP',
    'Healing Surges': 'surges',
  };
  if (map[stat]) return map[stat];
  if (stat.endsWith(' Misc')) return stat.slice(0, -' Misc'.length);
  if (stat.startsWith('resist:')) return `resist ${stat.slice('resist:'.length)}`;
  return stat;
}

// ── Internals ───────────────────────────────────────────────────────────────

/** Deterministic string hash (djb2 → base36). No Date/random — stable. */
function hashId(...parts: (string | number)[]): string {
  const s = parts.join('|');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const BONUS_TYPE_WORDS: Record<string, BonusType> = {
  item: 'item', shield: 'shield', power: 'power', enhancement: 'enhancement',
  feat: 'feat', racial: 'racial', untyped: 'untyped',
};

const DEFENSE_TARGETS: Record<string, string> = {
  ac: 'AC', fortitude: 'Fortitude Defense', reflex: 'Reflex Defense', will: 'Will Defense',
};

const SKILL_LOWER = new Map(Object.keys(SKILL_ABILITY_MAP).map(s => [s.toLowerCase(), s]));

/** Attack-type scope from a target phrase ("melee damage" → 'melee'). */
function detectScope(raw: string): 'melee' | 'ranged' | 'close' | 'area' | undefined {
  const s = raw.toLowerCase();
  if (/\bmelee\b/.test(s)) return 'melee';
  if (/\branged\b/.test(s)) return 'ranged';
  if (/\bclose\b/.test(s)) return 'close';
  if (/\barea\b/.test(s)) return 'area';
  return undefined;
}

/** 4e weapon-group words the with-clause resolver recognizes (singular and
 *  plural). In a wield clause ("with a staff") the weapon-group sense is
 *  the only reading, so 'staff' is safe here even though it's ambiguous as
 *  a bare bucket token. */
const GROUP_WORDS: Record<string, string> = {
  axe: 'axe', axes: 'axe', bow: 'bow', bows: 'bow',
  crossbow: 'crossbow', crossbows: 'crossbow',
  flail: 'flail', flails: 'flail', hammer: 'hammer', hammers: 'hammer',
  mace: 'mace', maces: 'mace', pick: 'pick', picks: 'pick',
  polearm: 'polearm', polearms: 'polearm', sling: 'sling', slings: 'sling',
  spear: 'spear', spears: 'spear', staff: 'staff', staffs: 'staff', staves: 'staff',
};

/** Resolve a "with/using …" qualifier clause into STRUCTURED qualifiers:
 *  attack kinds (melee/ranged/close/area) and weapon groups. Returns null
 *  when ANY word is unrecognized — the caller keeps today's residual
 *  (default-off chip) treatment for prose we can't verify. This is what
 *  turns "+2 to damage rolls with ranged attacks made with a bow"
 *  (Bracers of Archery) into an auto-applied per-power rider instead of
 *  ink. Trigger-clause phrasings ("Whenever you attack with a bow…") stay
 *  situational chips — only target-phrase clauses resolve here. */
function resolveQualifierClause(phrase: string): { groups: string[]; kinds: string[] } | null {
  const m = phrase.match(/\b(?:with|using)\b(?!\s+(?:this|it\b))/i);
  if (m?.index == null) return null;
  // Two-word groups become single tokens before the word walk.
  const clause = phrase.slice(m.index)
    .replace(/\bheavy blades?\b/g, 'heavy-blade')
    .replace(/\blight blades?\b/g, 'light-blade');
  const FILLER = new Set(['with', 'using', 'made', 'a', 'an', 'the', 'your',
    'or', 'and', 'attack', 'attacks', 'weapon', 'weapons']);
  const groups: string[] = [];
  const kinds: string[] = [];
  for (const word of clause.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
    const w = word.replace(/[.;:!]+$/, '');
    if (!w || FILLER.has(w)) continue;
    if (w === 'melee' || w === 'ranged' || w === 'close' || w === 'area') {
      if (!kinds.includes(w)) kinds.push(w);
    } else if (w === 'heavy-blade' || w === 'light-blade') {
      const g = w.replace('-', ' ');
      if (!groups.includes(g)) groups.push(g);
    } else if (GROUP_WORDS[w]) {
      if (!groups.includes(GROUP_WORDS[w])) groups.push(GROUP_WORDS[w]);
    } else {
      return null; // unrecognized word → whole clause stays residual
    }
  }
  return groups.length || kinds.length ? { groups, kinds } : null;
}

/** Resolve a TRIGGER-clause condition that is really a wield/attack-kind
 *  statement — "when attacking with a bow or crossbow" (Bracers of
 *  Archery's actual phrasing), "while wielding a heavy blade", "when you
 *  make a ranged attack with an axe". These are fully verifiable per
 *  power+wield, so they become structured qualifiers instead of a
 *  default-off chip. Anything beyond the tight verb grammar stays a
 *  situational condition (fail closed). */
/** "When you hit with a melee basic attack" (Bracers of Mighty Striking) and
 *  its ranged twin. The occasion is the hit; what SCOPES the bonus is the
 *  attack named after it — the same reading the engine's scopePredicate takes,
 *  so the card and the delve agree on which swings carry the bonus.
 *
 *  Returns the bucket token, or null when the clause says anything more than
 *  the basic attack (fail closed: an unread qualifier must not widen a
 *  bonus). */
function resolveBasicAttackScope(condition: string): 'melee basic' | 'ranged basic' | null {
  const c = condition.trim().replace(/[.;,]+$/, '').toLowerCase();
  const m = c.match(
    /^(?:when(?:ever)?|while|if)?\s*(?:you\s+)?(?:hit|attack|score\s+a\s+hit|make\s+an?\s+attack)?\s*(?:with|using)?\s*(?:an?\s+)?(melee|ranged)\s+basic\s+attack$/,
  );
  return m ? `${m[1]} basic` as 'melee basic' | 'ranged basic' : null;
}

function resolveTriggerQualifier(condition: string): { groups: string[]; kinds: string[] } | null {
  const c = condition.trim().replace(/[.;]+$/, '').toLowerCase();
  // "when/while/whenever [you] [are] attacking/attack/make an attack with|using <tail>"
  const attackForm = c.match(
    /^(?:when(?:ever)?|while|if)?\s*(?:you\s+)?(?:are\s+)?(?:attack(?:ing)?|mak(?:e|ing)\s+(?:an?\s+)?(?:melee\s+|ranged\s+|close\s+|area\s+)?(?:weapon\s+)?attacks?)\s+(?:with|using)\s+(.+)$/,
  );
  // "when/while [you are] wielding/armed with <tail>"
  const wieldForm = attackForm ? null : c.match(
    /^(?:when(?:ever)?|while|if)?\s*(?:you\s+)?(?:are\s+)?(?:wield(?:ing)?|armed\s+with)\s+(.+)$/,
  );
  const tail = attackForm?.[1] ?? wieldForm?.[1];
  if (!tail) return null;
  // The attack-kind words may sit in the verb phrase ("make a ranged
  // attack with…") — recover them from the whole condition, then let the
  // clause resolver consume the tail.
  const resolved = resolveQualifierClause(`with ${tail}`);
  if (!resolved) return null;
  for (const kind of ['melee', 'ranged', 'close', 'area'] as const) {
    if (new RegExp(`\\b${kind}\\b`).test(c) && !resolved.kinds.includes(kind)) resolved.kinds.push(kind);
  }
  return resolved;
}

/** Map one target phrase to a canonical stat + numeric-ness + optional scope.
 *  Returns null when the phrase isn't a recognized bonus target (fail closed). */
function mapTarget(raw: string): { stat: string; numeric: boolean; scope?: 'melee' | 'ranged' | 'close' | 'area'; groups?: string[]; resolvedQualifier?: boolean; residual?: boolean } | null {
  const t = raw.toLowerCase().trim()
    // Leading possessives/articles: "your Fortitude, Reflex, and Will
    // defenses" splits into "your fortitude", whose 'your' blocked the
    // defense map — the Fortitude third of Defensive Staff (and the
    // conditional "your AC") silently vanished (round 4).
    .replace(/^(?:your|the|a|an)\s+/, '')
    // SB2 (mZBY0ATQ): an EXCLUSION names what the bonus does not touch — "Strength ability checks
    // (but not Strength attacks)" (Gauntlets of Ogre Power) had read as a +1 to attack rolls from the word
    // inside the parenthesis. The excluded clause is dropped before the head noun is read.
    .replace(/\(\s*but\s+not\b[^)]*\)/g, '').replace(/,?\s*\bbut\s+not\b[^,;.)]*$/g, '')
    .replace(/\bdefenses?\b/g, '').replace(/\bchecks?\b/g, '')
    .replace(/\brolls?\b/g, '').replace(/\bability\b/g, '').trim();

  if (t === 'all' || raw.toLowerCase().includes('all defense')) return { stat: '__ALL_DEFENSES__', numeric: true };
  if (DEFENSE_TARGETS[t]) return { stat: DEFENSE_TARGETS[t], numeric: true };
  if (t === 'initiative') return { stat: 'Initiative Misc', numeric: true };
  if (t === 'speed') return { stat: 'Speed', numeric: true };
  if (t.includes('saving throw')) return { stat: 'saving throws', numeric: false };
  // Opportunity attacks are their own thing — can't fold into normal cards.
  if (t.includes('opportunity attack')) return { stat: 'opportunity attacks', numeric: false };
  // 0.8.344 (SsOeLwRvZhOICiNhVotn #4 — Ring of Giants: "Gain a +2 bonus to critical hit damage per
  // enhancement bonus of the weapon you wield"): damage on a CRITICAL HIT only is not a bonus to damage rolls. Read as
  // 'damage rolls' it folded a flat +2 into every hit the wearer made. It is its own reminder chip; the delve reads the
  // sentence itself (compileFeature `critDamageModifier`) and adds it to critical hits.
  if (/^(?:critical(?: hit)? damage|damage (?:on|of|for|with) critical hits?)\b/.test(t)) return { stat: 'critical hit damage', numeric: false };
  // Head-noun order decides attack vs damage: "+5 to the damage rolls of
  // Intelligence-based attacks" contains BOTH words, and checking 'attack'
  // first misfiled it as an attack bonus (a user's Ioun Stone of
  // Intellect showed +5 to hit instead of +5 damage). Whichever word
  // appears first in the phrase is what the bonus applies to.
  {
    const atkIdx = t.indexOf('attack');
    const dmgIdx = t.indexOf('damage');
    // "with <qualifier> powers" prose the parser can't verify ("attack
    // rolls with arcane charm or sleep attack powers" — Staff of Sleep
    // and Charm folded into EVERY attack, 2026-08-08). Residual →
    // the caller demotes to a situational default-off chip labeled with
    // the sentence, same treatment as scoped skill bonuses. "with this
    // weapon"/"with it" stays a silent fold — the wielded item satisfies
    // its own condition.
    const qualified = /\bwith\b(?!\s+(?:this|it\b))/.test(t) || /\busing\b(?!\s+(?:this|it\b))/.test(t);
    // A qualifier clause made of recognized weapon-group / attack-kind
    // words resolves to STRUCTURE instead of a residual chip ("with
    // ranged attacks made with a bow" → scope ranged + group bow). One
    // clause kind = that scope; several kinds ≈ "all attacks" — the
    // group gate carries the real restriction.
    const resolved = qualified ? resolveQualifierClause(t) : null;
    const qualParts = resolved
      ? {
          scope: resolved.kinds.length === 1 ? resolved.kinds[0] as 'melee' | 'ranged' | 'close' | 'area' : undefined,
          ...(resolved.groups.length ? { groups: resolved.groups } : {}),
          resolvedQualifier: true as const,
        }
      : { scope: detectScope(raw), ...(qualified ? { residual: true as const } : {}) };
    if (dmgIdx !== -1 && (atkIdx === -1 || dmgIdx < atkIdx)) {
      return { stat: 'damage rolls', numeric: false, ...qualParts };
    }
    if (atkIdx !== -1) return { stat: 'attack rolls', numeric: false, ...qualParts };
  }
  // Numeric: the sheet's surge value reads the 'Healing Surge Value'
  // typed stack directly (Belt of Vigor showed a dead toggle instead of
  // its always-on +1 — round 4).
  if (t.includes('healing surge') || t.includes('surge value')) return { stat: 'Healing Surge Value', numeric: true };

  // Skill? (may be a single skill word once "checks"/"ability" stripped)
  const skill = SKILL_LOWER.get(t) ?? SKILL_LOWER.get(raw.toLowerCase().replace(/\bchecks?\b/g, '').trim());
  if (skill) return { stat: `${skill} Misc`, numeric: true };

  // Head-word skill with trailing prose ("Arcana checks for scrying
  // rituals" — Crystal Ball family, quality-sweep pass 3): the bonus is
  // real but scoped by the remainder, so the caller demotes it to a
  // situational (default-off) chip instead of folding it always-on.
  const head = t.match(/^([a-z]+)\b/)?.[1];
  const headSkill = head ? SKILL_LOWER.get(head) : undefined;
  if (headSkill) return { stat: `${headSkill} Misc`, numeric: true, residual: true };

  return null;
}

const TRIGGER_RE = /\b(while|when|whenever|if|against|until)\b/i;
const DURATION_RE = /\buntil (the )?(end|start) of\b/i;

/** Detect an equipment-checkable condition from the sentence, if any. */
function detectEquipCondition(sentence: string): ParsedPropertyBonus['equipCondition'] | undefined {
  const s = sentence.toLowerCase();
  if (/off[-\s]?hand/.test(s) && /wield|hold|use/.test(s)) return 'offHand';
  if (/wielding two|two weapons|dual[-\s]?wield|weapon in each hand/.test(s)) return 'dual-wielding';
  if (/(using|carrying|wielding|with|wield) a (heavy |light )?shield/.test(s)) return 'shield';
  return undefined;
}

/** Split property text into sentences for independent parsing. */
function splitSentences(text: string): string[] {
  return text
    .replace(/\r/g, ' ')
    .split(SPLIT_AFTER_DOT_BANG)
    .map(s => s.trim())
    .filter(Boolean);
}

// ── Public API ────────────────────────────────────────────────────────────

/** Does a parsed bonus default to ON? Always-on high-confidence effects that
 *  apply to a number (sheet stat OR power card) and equip-gated effects start
 *  enabled; situational / low-confidence / reminder-only ones start off. */
function defaultEnabled(b: ParsedPropertyBonus): boolean {
  if (b.equipCondition) return true;            // auto-gated by the check
  if (b.confidence === 'low') return false;     // situational or reminder-only
  return (isNumericEffectStat(b.stat) || isCardFoldStat(b.stat)) && b.condition === null;
}

/** Rough set of stat names a rule-node statadd already covers, for the
 *  precedence guard. Matches on the canonical label so an existing coded
 *  bonus defaults its parsed twin OFF. */
function codedStats(rawRules: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(rawRules)) return out;
  for (const node of rawRules) {
    const n = node as { tag?: string; attrs?: Record<string, string> };
    if (n?.tag !== 'statadd') continue;
    const name = (n.attrs?.name ?? '').toLowerCase();
    if (name) out.add(name);
  }
  return out;
}

/**
 * Build the toggle-bearing stored effects for an item from its Property text.
 * `previous` (existing stored effects) preserves user toggle state across
 * read-time backfill — matched by stable id. Manual effects in `previous`
 * are carried through untouched.
 */
export function buildPropertyEffects(
  text: string | null | undefined,
  opts: { rawRules?: unknown; previous?: StoredPropertyEffect[]; enhancement?: number | null } = {},
): StoredPropertyEffect[] {
  const parsed = parseItemPropertyBonuses(text, { enhancement: opts.enhancement });
  const coded = codedStats(opts.rawRules);
  const prevById = new Map((opts.previous ?? []).map(e => [e.id, e]));

  const built: StoredPropertyEffect[] = parsed.map(b => {
    const prev = prevById.get(b.id);
    const already = coded.has(b.stat.toLowerCase()) || coded.has(effectStatLabel(b.stat).toLowerCase());
    return {
      id: b.id,
      stat: b.stat,
      value: b.value,
      type: b.type,
      label: b.sentence.slice(0, 160),
      condition: b.condition,
      ...(b.equipCondition ? { equipCondition: b.equipCondition } : {}),
      ...(b.scope ? { scope: b.scope } : {}),
      ...(b.groups?.length ? { groups: b.groups } : {}),
      // Preserve the user's prior toggle; else default.
      enabled: prev ? prev.enabled : (already ? false : defaultEnabled(b)),
      origin: 'parsed',
      ...(already ? { alreadyCoded: true } : {}),
    };
  });

  // Carry through manual effects (they aren't re-derived from text).
  for (const e of opts.previous ?? []) {
    if (e.origin === 'manual') built.push(e);
  }
  return built;
}

export function parseItemPropertyBonuses(
  text: string | null | undefined,
  opts: { enhancement?: number | null } = {},
): ParsedPropertyBonus[] {
  if (!text || typeof text !== 'string') return [];
  // Power-block text lives in the Power field, parsed separately (itemFields).
  // If a power header leaked into this text it's malformed — bail entirely
  // rather than half-parse the encounter/daily rider as an always-on bonus.
  if (/\bpower\s*\((daily|encounter|at-?will)\)/i.test(text)) return [];
  const out: ParsedPropertyBonus[] = [];
  const seen = new Set<string>();

  for (const sentence of splitSentences(text)) {
    const condition = TRIGGER_RE.test(sentence)
      ? sentence.match(new RegExp(`(${TRIGGER_RE.source}[^,]*)`, 'i'))?.[1]?.trim() ?? sentence
      : null;
    const forcedSituational = DURATION_RE.test(sentence);
    const equipCondition = detectEquipCondition(sentence);

    // Collect (value, type, targetsRaw) matches from two patterns.
    // `wieldImplicit`: the sentence's trigger clause is wield state
    // ("whenever you make an attack using this staff"), not a situational
    // condition — the bonus folds always-on.
    const matches: { value: number; type: BonusType; targetsRaw: string; wieldImplicit?: boolean; residual?: boolean }[] = [];

    // 1) "+N [type] bonus to <targets>"
    const bonusRe = /([+-]\d+)\s+(item|shield|power|enhancement|feat|racial|untyped)?\s*bonus\s+to\s+([^.;]+?)(?=\s+(?:against|equal to|while|when|whenever|until|and lasts|$)|[.;]|$)/gi;
    for (let m; (m = bonusRe.exec(sentence)); ) {
      matches.push({
        value: parseInt(m[1], 10),
        type: (m[2] && BONUS_TYPE_WORDS[m[2].toLowerCase()]) || 'untyped',
        targetsRaw: m[3],
      });
    }

    // 2) "your <type> bonus to <targets> increases by N" (Rhythm Blade).
    //    "Increases" MODIFIES your existing same-type bonus rather than adding
    //    a separate one, so it must stack additively — emit untyped (which
    //    always stacks) rather than the named type (which wouldn't).
    const incRe = /your\s+(item|shield)\s+bonus\s+to\s+([^.;]+?)\s+increases?\s+by\s+(\d+)/gi;
    for (let m; (m = incRe.exec(sentence)); ) {
      matches.push({ value: parseInt(m[3], 10), type: 'untyped', targetsRaw: m[2] });
    }

    // 2b) Reversed subject: "<Skill> checks <clause> gain a +N [type] bonus"
    //     (Belt of Resilience: "Heal checks made to aid you gain a +2 item
    //     bonus" — quality-sweep pass 3). Always situational: the clause
    //     scopes the bonus, so the chip defaults off with the sentence as
    //     its label.
    const revRe = /\b([A-Za-z]+)\s+checks\s+([^.;]*?)gain(?:s)?\s+a\s+([+-]\d+)\s*(item|power|feat|shield)?\s*bonus/gi;
    for (let m; (m = revRe.exec(sentence)); ) {
      const sk = SKILL_LOWER.get(m[1].toLowerCase());
      if (!sk) continue;
      matches.push({
        value: parseInt(m[3], 10),
        type: (m[4] && BONUS_TYPE_WORDS[m[4].toLowerCase()]) || 'untyped',
        targetsRaw: `${sk} checks scoped`,
      });
    }

    // 2c) Enhancement-scaled bonus (Staff of Ruin: "Whenever you make an
    //     attack using this staff, you gain an item bonus to the attack's
    //     damage rolls equal to the staff's enhancement bonus" — 
    //     a small family of implements/weapons shares the phrasing). The
    //     value is dynamic in TEXT but the caller knows the item's
    //     enhancement, so it resolves to a literal at parse time. Without
    //     an enhancement we fail closed exactly as before.
    if (opts.enhancement != null && opts.enhancement > 0) {
      const enhRe = /gain\s+an?\s+(item|power|untyped)?\s*bonus\s+to\s+(?:the\s+attack's\s+|that\s+attack's\s+)?([a-z' ]+?)\s+equal\s+to\s+(?:the|this|its|that)\s+[a-z]+'?s?\s+enhancement\s+bonus/gi;
      for (let m; (m = enhRe.exec(sentence)); ) {
        matches.push({
          value: opts.enhancement,
          type: (m[1] && BONUS_TYPE_WORDS[m[1].toLowerCase()]) || 'item',
          targetsRaw: m[2],
          wieldImplicit: /\b(?:with|using)\s+(?:this|the)\b/i.test(sentence),
        });
      }
    }

    // 3) "resist N <type>" / "gain resist N <type>"
    const resistRe = /\bresist(?:ance)?\s+(\d+)\s+(?:to\s+)?([a-z]+)/gi;
    for (let m; (m = resistRe.exec(sentence)); ) {
      const dmgType = m[2].toLowerCase();
      if (!['all', 'necrotic', 'radiant', 'fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'psychic', 'force'].includes(dmgType)) continue;
      // 0.8.330 (lane pn-wrong-auto-3): what follows "resist N to all" is part of the resistance. "…to all damage FROM
      // RANGED ATTACKS AND AREA ATTACKS" (Shield of Deflection, Focused Shield, Bradley's Barrier of Steel) is resistance
      // to those attacks alone — the stats the Character Builder's own rules write (`resist:ranged`, `resist:area`);
      // any other scope ("…on attacks from aquatic creatures", "…to all attacks of dragons", "…from the attacks of
      // tieflings or devils") is a condition the chip says, off by default. All three had folded as resist N to ALL
      // damage, on by default. A resistance a thing other than you has ("The case has resist 30 to all damage" —
      // Invulnerable Case) is not the wearer's.
      const before = sentence.slice(0, m.index);
      if (/\b(?:has|have)\s+$/i.test(before) && !/\byou\s+(?:also\s+|still\s+)?(?:has|have)\s+$/i.test(before)) continue;
      const tail = sentence.slice(m.index + m[0].length);
      if (dmgType === 'all') {
        const KIND = String.raw`(?:melee|ranged|close|area)(?:\s+attacks?)?`;
        const scoped = new RegExp(String.raw`^\s*(?:damage\s+)?(?:from|against|dealt by)\s+(${KIND}(?:\s*(?:,\s*(?:and\s+|or\s+)?|\s+and\s+|\s+or\s+)${KIND})*)\s*(?:[.;]|$)`, 'i').exec(tail);
        if (scoped) {
          for (const k of new Set(scoped[1].toLowerCase().match(/melee|ranged|close|area/g) ?? [])) {
            matches.push({ value: parseInt(m[1], 10), type: 'item', targetsRaw: `resist:${k}` });
          }
          continue;
        }
        if (!/^\s*(?:damage\s*)?(?:[.;,]|$|\b(?:while|when|whenever|until|if|as long as|and)\b)/i.test(tail)) {
          matches.push({ value: parseInt(m[1], 10), type: 'item', targetsRaw: `resist:${dmgType}`, residual: true });
          continue;
        }
      }
      matches.push({ value: parseInt(m[1], 10), type: 'item', targetsRaw: `resist:${dmgType}` });
    }

    for (const mt of matches) {
      // resist:<type> is pre-canonicalized; otherwise map target phrases.
      type Target = { stat: string; numeric: boolean; scope?: 'melee' | 'ranged' | 'close' | 'area'; groups?: string[]; resolvedQualifier?: boolean; residual?: boolean };
      const targets: Target[] = mt.targetsRaw.startsWith('resist:')
        ? [{ stat: mt.targetsRaw, numeric: true, ...(mt.residual ? { residual: true } : {}) }]
        : mt.targetsRaw
          .split(/,|\band\b/i)
          .map(mapTarget)
          .filter((x): x is Target => !!x);

      for (const tgt of targets) {
        const stats = tgt.stat === '__ALL_DEFENSES__'
          ? ['AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense']
          : [tgt.stat];
        for (const stat of stats) {
          const numeric = tgt.stat === '__ALL_DEFENSES__' ? true : tgt.numeric;
          // attack/damage fold into per-power cards; treat as "applies to a
          // number" for confidence so always-on ones default ON.
          const appliesToNumber = numeric || stat === 'attack rolls' || stat === 'damage rolls';
          // residual: the target phrase carried trailing scope prose the
          // parser can't verify — never fold it silently.
          let effCondition = mt.wieldImplicit ? null : condition;
          let scope: ParsedPropertyBonus['scope'] = tgt.scope;
          let groups = tgt.groups;
          let resolvedQualifier = !!tgt.resolvedQualifier;
          // Trigger-clause qualifiers: "when attacking with a bow or
          // crossbow" (Bracers of Archery's actual phrasing) is a wield
          // statement, not a situation — it resolves to structured
          // qualifiers and the effect becomes automatic per power.
          if (effCondition && !groups?.length && !forcedSituational
            && (stat === 'attack rolls' || stat === 'damage rolls')) {
            // Landed engine-side only until now: the delve applied the +2 to
            // melee basic attacks while the card read 1d6+7 for a 1d6+9 swing.
            const basicScope = resolveBasicAttackScope(effCondition);
            if (basicScope) {
              effCondition = null;
              resolvedQualifier = true;
              scope = basicScope;
            }
            const trig = (basicScope || !effCondition) ? null : resolveTriggerQualifier(effCondition);
            if (trig) {
              effCondition = null;
              resolvedQualifier = true;
              if (trig.groups.length) groups = trig.groups;
              if (!scope && trig.kinds.length === 1) scope = trig.kinds[0] as 'melee' | 'ranged' | 'close' | 'area';
            }
          }
          const situational = !!effCondition || forcedSituational || !!tgt.residual;
          const confidence: 'high' | 'low' =
            appliesToNumber && !forcedSituational && !tgt.residual && (!situational || !!equipCondition) ? 'high' : 'low';
          // A resolved qualifier gets a DISTINCT id: the old residual chip
          // defaulted OFF, and read-time backfill preserves toggle state by
          // id — keeping the id would pin every existing save to the stale
          // OFF default. Unqualified effects keep byte-identical ids.
          const id = resolvedQualifier
            ? hashId(stat, mt.value, mt.type, sentence, `q:${scope ?? ''}:${(groups ?? []).join('+')}`)
            : hashId(stat, mt.value, mt.type, sentence);
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({
            stat, value: mt.value, type: mt.type,
            condition: equipCondition ? effCondition : (situational ? effCondition ?? sentence : null),
            ...(equipCondition ? { equipCondition } : {}),
            ...(scope ? { scope } : {}),
            ...(groups?.length ? { groups } : {}),
            sentence, confidence, id,
          });
        }
      }
    }
  }

  return out;
}
