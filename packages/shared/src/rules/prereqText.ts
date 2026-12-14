/**
 * PRINTED prerequisite text → {eligible, reasons}.
 *
 * Two different things used to read a feat's prerequisites and neither could
 * read a homebrew one:
 *
 *  - The server's `checkFeatEligibility` works off the compendium's
 *    machine-readable `prereqs` column, and its race branch keys on a ~50-name
 *    allowlist of OFFICIAL races. A feat whose prerequisite names a homebrew
 *    race ("Upland Quillfolk" — a user's pack) matched nothing in that set, fell
 *    through as unchecked, and the feat showed as takeable by anyone.
 *  - The client merges homebrew feats into the list AFTER the server has
 *    answered (`homebrewToListItem` never sets `eligible`), so a homebrew
 *    feat's `printPrereqs` was decoration: printed under the row, enforced by
 *    nothing. A dwarf could take a Quillfolk-only feat.
 *
 * This module is the one evaluator both sides use. It reads the PRINTED
 * grammar the official feats already use, because that is the only thing a
 * homebrew author writes:
 *
 *    "Eladrin"                          race
 *    "11th level"  "Level 11"           level
 *    "Str 13"  "Dex 15 or Int 15"       ability thresholds
 *    "Trained in Stealth"               trained skill
 *    "Fighter"  "Wizard or sorcerer"    class / hybrid / multiclass
 *    "Fighter class"                    the same (the homebrew path editor's wording)
 *    "Kensei" (paragon path name)       paragon path / epic destiny
 *    "Sneak Attack class feature"       class feature by name
 *    "Fey Step racial power"            racial power / trait by name
 *    "Weapon Expertise feat"            another feat by name
 *    "A, B, or C"  /  "A or B"          alternatives
 *    "A; B"  /  "A, B"                  all of them
 *
 * DESIGN
 *
 *  - It answers about NAMES the character actually has, never about an
 *    allowlist of official content. A homebrew race is a race like any other.
 *  - A clause it cannot read is UNCHECKED, not failed: the feat stays
 *    takeable and the clause is reported so the row can say "couldn't verify".
 *    A prerequisite grammar this loose will always have a tail, and refusing
 *    on the tail would block more real builds than it caught.
 *  - A clause it CAN read and that fails is a hard block with the sentence
 *    that failed, which is what the row greys itself with.
 *  - `vocabulary` is what makes a miss legible. "Upland Quillfolk" is only known
 *    to be a RACE (and so a hard block on a dwarf) when the caller says which
 *    race names exist — the official list plus the pack's own. Without it the
 *    clause degrades to unchecked, never to a false pass on a name we invented
 *    and never to a false block.
 */

/** What the character has. Everything is a name; nothing is an id. */
export interface PrereqCharacter {
  level: number;
  /** Race names: the chosen race, its subrace parents, counts-as races. */
  raceNames?: readonly string[];
  /** Class names: primary, hybrid halves, counts-as, multiclass targets. */
  classNames?: readonly string[];
  /** Paragon path and epic destiny names. */
  pathNames?: readonly string[];
  /** Ability scores keyed by the three-letter abbreviation or the full name. */
  abilities?: Record<string, number>;
  /** Trained skill names. */
  trainedSkills?: readonly string[];
  /** Every other name the character carries: feats, class features, racial
   *  traits, powers, themes, backgrounds. One bag — the printed grammar does
   *  not reliably say which kind a name is. */
  featureNames?: readonly string[];
}

/** The names that EXIST, so a clause that names one the character lacks can be
 *  reported as a real miss instead of an unreadable clause. Each list is
 *  merged with the official one below. */
export interface PrereqVocabulary {
  races?: Iterable<string>;
  classes?: Iterable<string>;
  /** Paragon path / epic destiny names. */
  paths?: Iterable<string>;
  /** Feat, feature, trait and power names — a named prerequisite that exists
   *  in this vocabulary and is not on the character is a real miss. */
  features?: Iterable<string>;
}

export interface PrereqResult {
  /** False only when a clause was READ and failed. */
  eligible: boolean;
  /** One sentence per failed clause, in printed order. */
  reasons: string[];
  /** Clauses that could not be read — shown as "couldn't verify". */
  unchecked: string[];
  /** 'full' = every clause read. 'partial' = something was left unchecked. */
  confidence: 'full' | 'partial';
}

// ── Vocabulary the corpus ships with ─────────────────────────────────────
// Lifted from the server's checkFeatEligibility and the FeatsStep row
// categorizer, which each had their own drifting copy.

export const OFFICIAL_RACE_NAMES: readonly string[] = [
  'dragonborn', 'dwarf', 'eladrin', 'elf', 'halfling', 'half-elf', 'half-orc',
  'human', 'tiefling', 'genasi', 'goliath', 'deva', 'gnome', 'changeling', 'warforged',
  'shifter', 'kalashtar', 'minotaur', 'githzerai', 'shardmind', 'wilden', 'revenant',
  'shade', 'vryloka', 'pixie', 'satyr', 'hamadryad', 'drow', 'kobold', 'bugbear', 'goblin',
  'longtooth shifter', 'razorclaw shifter', 'mul', 'thri-kreen', 'bullywug', 'kenku',
  'bladeling', 'hobgoblin', 'orc', 'githyanki', 'duergar', 'gnoll',
  'shadar-kai', 'svirfneblin', 'tinker gnome', 'deep gnome',
  'bozak', 'kapak', 'baaz', 'aurak', 'sivak', 'draconian',
];

export const OFFICIAL_CLASS_NAMES: readonly string[] = [
  'fighter', 'wizard', 'cleric', 'rogue', 'ranger', 'paladin', 'warlock',
  'warlord', 'barbarian', 'bard', 'druid', 'sorcerer', 'avenger', 'invoker', 'shaman',
  'warden', 'ardent', 'battlemind', 'monk', 'psion', 'runepriest', 'seeker', 'artificer',
  'assassin', 'swordmage', 'vampire', 'blackguard', 'cavalier', 'hexblade', 'knight',
  'sentinel', 'scout', 'hunter', 'mage', 'warpriest', 'slayer', 'berserker', 'skald',
  'binder', 'executioner', 'bladesinger', "sha'ir",
];

const SKILL_NAMES: readonly string[] = ['acrobatics', 'arcana', 'athletics', 'bluff',
  'diplomacy', 'dungeoneering', 'endurance', 'heal', 'history', 'insight',
  'intimidate', 'nature', 'perception', 'religion', 'stealth', 'streetwise', 'thievery'];

const ABILITY_WORDS: Record<string, string> = {
  str: 'Str', strength: 'Str',
  con: 'Con', constitution: 'Con',
  dex: 'Dex', dexterity: 'Dex',
  int: 'Int', intelligence: 'Int',
  wis: 'Wis', wisdom: 'Wis',
  cha: 'Cha', charisma: 'Cha',
};

// ── Normalisation ────────────────────────────────────────────────────────

/** Lowercase, fold smart apostrophes, collapse whitespace, drop end stops.
 *  9 prereq rows write "Warlock’s Curse" with U+2019 while the entries use a
 *  straight quote (the server hit this in wave-2). */
function norm(s: string): string {
  return String(s).replace(/[‘’]/g, "'").replace(/[–—]/g, '-')
    .toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
}

const setOf = (xs: Iterable<string> | undefined): Set<string> =>
  new Set([...(xs ?? [])].map(norm).filter(Boolean));

/** "Longtooth Shifter" IS a shifter for "Prerequisite: Shifter" (PHB2), and a
 *  homebrew "Upland Quillfolk" is a Quillfolk the same way. Word-boundary suffix
 *  only, so Half-Elf never counts as Elf. */
function raceSatisfies(have: Set<string>, wanted: string): boolean {
  if (have.has(wanted)) return true;
  for (const h of have) if (h.endsWith(' ' + wanted)) return true;
  return false;
}

/**
 * Does a printed clause name one of THESE race names (exactly, or as the
 * parent of a subrace)? The trailing " race" suffix the data sometimes writes
 * is stripped first.
 *
 * The server's eligibility checker calls this to decide whether a clause it
 * does not recognise from its official allowlist is nevertheless a race — a
 * homebrew race is a race. It is deliberately narrow: it answers only about
 * the names it is handed, so it can never claim a class or a feat name.
 */
export function matchesRaceName(raceNames: Iterable<string>, clause: string): boolean {
  const wanted = norm(clause).replace(/\s+race$/, '');
  if (!wanted) return false;
  return raceSatisfies(setOf(raceNames), wanted);
}

/** A named requirement is met when the character carries that name, or carries
 *  a name that ends with it ("Warlock's Curse" for "Curse"? no — exact or a
 *  parenthetical variant: "Weapon Expertise (Heavy Blade)" meets "Weapon
 *  Expertise"). */
function nameSatisfies(have: Set<string>, wanted: string): boolean {
  if (have.has(wanted)) return true;
  for (const h of have) {
    if (h === wanted) return true;
    if (h.startsWith(wanted + ' (')) return true;
  }
  return false;
}

// ── Splitting ────────────────────────────────────────────────────────────

/** Split printed prerequisites into AND parts and OR groups.
 *
 *  ";" always separates AND parts. Inside a section, commas separate AND parts
 *  UNLESS the last comma part starts with "or " — then the whole section is
 *  one group of alternatives ("Dwarf, elf, or halfling"). A part containing a
 *  bare " or " is its own group. */
export function splitPrereqClauses(printed: string): Array<{ alternatives: string[]; printed: string }> {
  const out: Array<{ alternatives: string[]; printed: string }> = [];
  const body = printed.replace(/^\s*prerequisites?\s*:\s*/i, '');
  for (const section of body.split(';').map(s => s.trim()).filter(Boolean)) {
    const commaParts = section.split(',').map(s => s.trim()).filter(Boolean);
    if (commaParts.length > 1 && /^or\s+/i.test(commaParts[commaParts.length - 1])) {
      out.push({
        alternatives: commaParts.map(c => c.replace(/^or\s+/i, '').trim()).filter(Boolean),
        printed: section,
      });
      continue;
    }
    for (const part of commaParts) {
      const alts = part.split(/\s+or\s+/i).map(s => s.trim()).filter(Boolean);
      out.push({ alternatives: alts, printed: part });
    }
  }
  return out;
}

// ── One clause ───────────────────────────────────────────────────────────

type ClauseVerdict = 'met' | 'missing' | 'unreadable';

interface Resolved {
  races: Set<string>; classes: Set<string>; paths: Set<string>; features: Set<string>;
  skills: Set<string>; abilities: Record<string, number>;
  vocabRaces: Set<string>; vocabClasses: Set<string>; vocabPaths: Set<string>; vocabFeatures: Set<string>;
  level: number;
}

function judgeClause(raw: string, r: Resolved): ClauseVerdict {
  const c = norm(raw);
  if (!c) return 'met';

  // "any X" / "an X" free text and the tildes/bangs the data uses for
  // machine-only atoms are not printed-grammar clauses.
  if (c.startsWith('!') || c.startsWith('~')) return 'unreadable';

  // Level: "11th level", "11th-level", "level 11", "character level 11".
  const lvl = /^(?:(?:character\s+)?level\s+)?(\d+)(?:st|nd|rd|th)?[- ]?level$/.exec(c)
    ?? /^(?:character\s+)?level\s+(\d+)\+?$/.exec(c);
  if (lvl) return r.level >= parseInt(lvl[1], 10) ? 'met' : 'missing';

  // Tier — the slot itself enforces the level; the word alone is satisfied.
  if (/^(heroic|paragon|epic) tier$/.test(c)) {
    if (/^paragon/.test(c)) return r.level >= 11 ? 'met' : 'missing';
    if (/^epic/.test(c)) return r.level >= 21 ? 'met' : 'missing';
    return 'met';
  }

  // A CBLoader internal id — what `<Prereqs>` holds ("ID_SAMPLE_RACE_1"). The
  // character carries the ids it has been granted (part-imported entries are
  // aliased under their original id by the homebrew resolve layer), so an id
  // the character holds is met. One it does not hold is a real miss only when
  // the vocabulary knows the id exists; otherwise it stays unreadable rather
  // than blocking on an id this checker has never heard of.
  if (/^id_[a-z0-9_]+$/.test(c)) {
    if (r.features.has(c) || r.races.has(c) || r.classes.has(c) || r.paths.has(c)) return 'met';
    return r.vocabFeatures.has(c) ? 'missing' : 'unreadable';
  }

  // Ability threshold: "Str 13", "Strength 13", "Wisdom 15".
  const ab = /^([a-z]+)\s+(\d+)$/.exec(c);
  if (ab && ABILITY_WORDS[ab[1]]) {
    const key = ABILITY_WORDS[ab[1]];
    const score = r.abilities[key];
    if (score == null) return 'unreadable';
    return score >= parseInt(ab[2], 10) ? 'met' : 'missing';
  }

  // Trained skill: "trained in Stealth", "training in Nature",
  // "you must be trained in Acrobatics".
  const trained = /^(?:you must (?:be|have) )?(?:trained|training) in (.+)$/.exec(c);
  if (trained) {
    const wanted = trained[1].split(/\s+or\s+/).map(s => s.trim()).filter(Boolean);
    if (!wanted.every(w => SKILL_NAMES.includes(w))) return 'unreadable';
    return wanted.some(w => r.skills.has(w)) ? 'met' : 'missing';
  }
  // A bare skill name is a training requirement too (the data's short form).
  if (SKILL_NAMES.includes(c)) return r.skills.has(c) ? 'met' : 'missing';

  // Typed-name clauses: "<name> class feature", "<name> racial trait",
  // "<name> racial power", "<name> power", "<name> feat", "<name> feature".
  const typed = /^(.+?)\s+(class feature|racial trait|racial power|paragon path|epic destiny|feat|power|feature)$/.exec(c);
  if (typed) {
    const wanted = typed[1].trim();
    if (nameSatisfies(r.features, wanted) || nameSatisfies(r.paths, wanted)) return 'met';
    // "any martial class", "any arcane power" and friends are class-wide,
    // not a name — the server's own machine path handles those.
    if (/^(any|an|a|one)\b/.test(wanted)) return 'unreadable';
    return 'missing';
  }

  // "Fighter class" — the wording the homebrew paragon-path editor suggests ("e.g. Fighter class, 11th level").
  // Read like the bare class name; a class-wide "any martial class" stays unread (not a name).
  const classWord = /^(.+?)\s+class$/.exec(c);
  if (classWord && !/^(any|an|a|one)\b/.test(classWord[1])) {
    const wanted = classWord[1].trim();
    if (r.classes.has(wanted)) return 'met';
    if (r.vocabClasses.has(wanted)) return 'missing';
  }

  // Race — plain name, or with a " race" suffix.
  const raceWord = c.replace(/\s+race$/, '');
  if (raceSatisfies(r.races, raceWord)) return 'met';
  if (r.vocabRaces.has(raceWord)) return 'missing';

  // Class — the character's own, a hybrid half, a counts-as or an MC target.
  if (r.classes.has(c)) return 'met';
  if (r.vocabClasses.has(c)) return 'missing';

  // Paragon path / epic destiny by name.
  if (nameSatisfies(r.paths, c)) return 'met';
  if (r.vocabPaths.has(c)) return 'missing';

  // A bare name the character carries (feat, feature, trait, power, theme).
  if (nameSatisfies(r.features, c)) return 'met';
  if (r.vocabFeatures.has(c)) return 'missing';

  return 'unreadable';
}

/**
 * Read a feat's (or any entry's) printed prerequisites against a character.
 *
 * Empty prerequisites are eligible with full confidence — most feats have
 * none, and they must stay exactly as takeable as they were.
 */
export function evaluatePrintedPrereqs(
  printed: string | null | undefined,
  char: PrereqCharacter,
  vocabulary: PrereqVocabulary = {},
): PrereqResult {
  const text = (printed ?? '').trim();
  if (!text) return { eligible: true, reasons: [], unchecked: [], confidence: 'full' };

  const abilities: Record<string, number> = {};
  for (const [k, v] of Object.entries(char.abilities ?? {})) {
    const canon = ABILITY_WORDS[norm(k)];
    if (canon && typeof v === 'number') abilities[canon] = v;
  }

  const r: Resolved = {
    level: char.level,
    races: setOf(char.raceNames),
    classes: setOf(char.classNames),
    paths: setOf(char.pathNames),
    features: setOf(char.featureNames),
    skills: setOf(char.trainedSkills),
    abilities,
    // The character's OWN names are always part of the vocabulary: a clause
    // naming the race you are is a race clause whether or not anyone listed it.
    vocabRaces: new Set([...setOf(vocabulary.races), ...OFFICIAL_RACE_NAMES.map(norm), ...setOf(char.raceNames)]),
    vocabClasses: new Set([...setOf(vocabulary.classes), ...OFFICIAL_CLASS_NAMES.map(norm), ...setOf(char.classNames)]),
    vocabPaths: new Set([...setOf(vocabulary.paths), ...setOf(char.pathNames)]),
    vocabFeatures: setOf(vocabulary.features),
  };

  const reasons: string[] = [];
  const unchecked: string[] = [];

  for (const clause of splitPrereqClauses(text)) {
    const verdicts = clause.alternatives.map(a => judgeClause(a, r));
    if (verdicts.some(v => v === 'met')) continue;
    if (verdicts.some(v => v === 'unreadable')) { unchecked.push(clause.printed); continue; }
    reasons.push(clause.alternatives.length > 1
      ? `Requires ${clause.alternatives.join(' or ')}`
      : `Requires ${clause.alternatives[0]}`);
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    unchecked,
    confidence: unchecked.length > 0 ? 'partial' : 'full',
  };
}
