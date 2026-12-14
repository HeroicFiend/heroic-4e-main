/**
 * How the offline WotC Character Builder nests a saved character's build tree — read off saves the
 * builder wrote itself (tests/parity/files/CB_Gold_L25_Witch.dnd4e, CB_Gold_L1_Human_Fighter.dnd4e):
 *
 *   element
 *     Grants (one child per `grant` rule of the element, each laid out the same way, recursively)
 *     then ONE CHILD PER `select` RULE, in the element's own rule order — the chosen element (laid out
 *     recursively) or an empty `name="" type=""` placeholder when nothing was chosen.
 *
 * The builder fills those select slots BY POSITION. A Witch has two at-will selects and no Build select;
 * a Fighter has two at-wills, a Build and three Skill Trainings; a Human's Bonus Skill trait carries six
 * requires-gated selects (one filled, five placeholders in the golden save). Hand-writing the class
 * children as "at-wills, Build, skills" shifted every later pick for any class whose rules differ, and the
 * builder then threw the whole level-1 build away (no race, no class, HP = Con score). The first real
 * character exported from our builder failed exactly that way (0.8.315).
 *
 * Inputs are the interpreter's entry bundles (`/api/interpreter/entry-bundle/:id` — an element, its grant
 * closure, each with `elementType` and raw `rules`) plus the builder store's resolved choices. Nothing here
 * is invented: a select we cannot answer from the character's own picks is a placeholder, which is what
 * the builder writes for an unmade choice, and it asks the player on load.
 */

export interface BundleRule { tag?: string; attrs?: Record<string, string> }
export interface BundleEntry { internalId: string; name: string; elementType?: string; rules?: BundleRule[] }

export interface LayoutNode {
  name: string;
  type: string;
  internalId: string | null;
  children: LayoutNode[];
  /** 0.8.351 (E-EXPORT2): a grant the character does not have — its `requires` unmet (the Storm domain's channel
   *  divinity under a Sun-domain warpriest) or its `Level` above the character's. Written in the <Level> tree bare, as
   *  the builder writes it, and left out of the RulesElementTally, as the builder leaves it (CB_Gold_L11_Warpriest:
   *  no "Channel Divinity (Storm)", no "Level 13 Domain Encounter Power" in its tally). */
  inactive?: boolean;
}

/** `powerType` ("Attack", "Feature", …) when known: a class's at-will attack slots take attack powers, and a
 *  feature's own power list (Witch Cantrips: Ghost Sound, "Feature") takes the rest. */
export interface LayoutPick { name: string; internalId: string | null; powerType?: string | null }

export interface LayoutInput {
  /** Bundle entries by internal id — the race, class, path, destiny, theme, background closures, plus the
   *  entries every resolved choice points at (a chosen racial trait or class-feature option is not in
   *  its parent's grant closure). */
  entries: Map<string, BundleEntry>;
  /** `store.resolvedChoices`: `${selectionType}:${sourceEntryId}[:slot]` → chosen id or ability key. */
  choices: Record<string, string>;
  /** Name lookup for ids the bundles do not carry (chosen options, builds). */
  nameOf: (id: string) => string | undefined;
  /** The class's at-will picks in slot order; the class's select consumes the first N, a race's bonus
   *  at-will select the next. */
  atWills: LayoutPick[];
  /** Trainings the player PICKED (not race/feat/background-granted), consumed by Skill Training selects
   *  in order: the class's select first, then the race's bonus-skill select, then feats'. */
  chosenTrainings: string[];
  /** The character's feats in schedule order; a race's Bonus Feat select consumes the first. */
  feats: LayoutPick[];
  /** Languages beyond the granted one(s), for a race's Language select. */
  extraLanguages: string[];
  /** Full ability names the race raised (Race Ability Bonus selects). */
  raceAbilityBonuses: string[];
  classBuild: LayoutPick | null;
  /** The class name, for selects gated with `requires="Binder|Knight"` / `requires="!Binder|…"` (a Human's
   *  Bonus Skill carries six such alternatives; the builder fills the one that applies and writes the other
   *  five as placeholders). */
  className?: string;
  /** Skill Training select Category → the skills it allows (null = any skill). Categories absent from the map
   *  are treated as "any" — the plan still fills them, only less choosily. */
  skillCategories?: Record<string, string[] | null>;
  /** Filled by `planTrainings`: which trained skill each Skill Training slot holds, keyed `slotKey()`. A slot
   *  missing from the plan is a placeholder (the builder asks). */
  trainingPlan?: Map<string, string>;
  /** The character's slot powers beyond the level-1 at-wills, for a class feature's own power slot: an
   *  Essentials class hangs its level-gained picks on features (`$$CLASS,ID_INTERNAL_CATEGORY_UTILITY,2` on
   *  "Level 2 Slayer Utility Power"), and the builder's save nests the pick there. */
  slotPowers?: Array<LayoutPick & { usage: string; level: number }>;
  /** 0.8.318: the names of every element the character has (the interpreter's `grantedNames`, lowercased) — what a
   *  `requires` naming an element reads: `requires="Sun Domain"` gates a warpriest's Level 3 Sun Domain Encounter
   *  Power on the domain the character chose. Absent: only the class name answers a name. */
  names?: ReadonlySet<string>;
  /** 0.8.318: the ids of every element the character has (the interpreter's `grantedIds`), for an id-gated `requires`
   *  on an element the character was granted rather than chose. */
  ids?: ReadonlySet<string>;
  /** 0.8.318: the character's level. An element granted at a higher level (`grant Level="13"`) is written with no
   *  children at all — no grants, no select slots: the builder's own save of a level-11 warpriest has "Level 13 Domain
   *  Encounter Power" and "Level 15 Warpriest Daily Power" bare, a level-21 hexblade "Level 29 Hexblade Daily Power",
   *  a level-15 slayer "Slayer's Defiance" without its power. Absent: every grant is laid out in full, as before. */
  level?: number;
  /** 0.8.349: the caller put the store's answer for every race bonus select into `choices` (its record, else the one
   *  default the Feats and Skills steps show — utils/raceBonusPicks.ts). A Human's Bonus Feat or Bonus Skill select
   *  still unanswered then has nothing the player saw in it, and is written as the empty slot the builder asks for —
   *  never the layout's own guess (the next feat in the schedule, whatever training the matching left over), which
   *  could put a pick there the player never put there. Absent (a headless caller, the tests' fixtures): the guess,
   *  as before. */
  bonusPicksAnswered?: boolean;
}

/** A race's bonus select (the Human's Bonus Feat / Bonus Skill): an uncategorized Feat select, or a Skill Training
 *  select from the class list (`$$CLASS` or a class id), on a Racial Trait — utils/raceBonusPicks.ts's own test. */
function isRaceBonusSelect(input: LayoutInput, sourceId: string, a: Record<string, string>): boolean {
  if (input.entries.get(sourceId)?.elementType !== 'Racial Trait') return false;
  const cat = (a.Category ?? a.category ?? '').trim();
  if (a.type === 'Feat') return !cat && !(a.default ?? '').trim();
  if (a.type === 'Skill Training') return cat === '$$CLASS' || /^ID_[A-Z0-9_]*CLASS_\d+$/.test(cat);
  return false;
}

/** The level a grant's `Level` attribute starts at ("13", "3-16"), or null. */
function grantLevel(a: Record<string, string>): number | null {
  const m = /^\s*(\d+)/.exec(a.Level ?? a.level ?? '');
  return m ? parseInt(m[1], 10) : null;
}

/** Is this element name the character's? The class, or (0.8.318) any element it has by name. */
function hasName(name: string, className: string | undefined, names: ReadonlySet<string> | undefined): boolean {
  const t = name.trim().toLowerCase();
  if (!t) return false;
  return t === (className ?? '').trim().toLowerCase() || !!names?.has(t);
}

/** Does a select's `requires` (a `|`-separated list of element names — class names, mostly — `!`-prefixed to negate)
 *  apply to this character? No `requires` always applies; a name the character does not have applies only to the
 *  negated form. `names` (0.8.318): the character's element names, beyond its class. */
export function requiresApplies(requires: string | undefined, className: string | undefined, names?: ReadonlySet<string>): boolean {
  if (!requires) return true;
  const negated = requires.startsWith('!');
  const listed = requires.replace(/^!/, '').split('|').some(t => hasName(t, className, names));
  return negated ? !listed : listed;
}

/** A grant's `requires`: `|`-separated ids or element names, `!`-negated as a whole. An id is met when the character
 *  picked it (any resolved choice) or has it (`ids`); a name is met when it is the class or (0.8.318) the name of an
 *  element the character has (`names`) — the builder's Level N Domain features read "Sun Domain" by name, and with
 *  only the class to compare against every domain's grant was written bare (no Resurgent Sun under a Sun-domain
 *  warpriest's Level 3 Sun Domain Encounter Power, CB_Gold_L11_Warpriest.dnd4e). */
export function grantRequirementMet(requires: string, input: Pick<LayoutInput, 'choices' | 'className' | 'names' | 'ids'> & Partial<Pick<LayoutInput, 'entries' | 'nameOf'>>): boolean {
  const negated = requires.startsWith('!');
  const picked = new Set(Object.values(input.choices ?? {}).map(String));
  // The chosen elements' own names answer too, with or without the store's names (the domain a warpriest chose).
  const names = new Set(input.names ?? []);
  for (const id of picked) {
    if (!/^ID_/.test(id)) continue;
    const n = input.entries?.get(id)?.name ?? input.nameOf?.(id);
    if (n) names.add(n.trim().toLowerCase());
  }
  const any = requires.replace(/^!/, '').split('|').map(t => t.trim()).filter(Boolean)
    .some(t => /^ID_/.test(t) ? picked.has(t) || !!input.ids?.has(t) : hasName(t, input.className, names));
  return negated ? !any : any;
}

/** One child slot of a `<Level>` element, in the Level element's own rule order (0.8.318). */
export type LevelSlot =
  | { kind: 'grant'; id: string; type: string | null }
  | { kind: 'select'; type: string; category: string; applies: boolean }
  | { kind: 'swap'; usage: string; applies: boolean }
  | { kind: 'empty' };

/**
 * The children the builder writes under `<Level N>`: one per `grant`, one per `select` slot and one per `replace` of
 * the Level element (ID_INTERNAL_LEVEL_N), in rule order — read off the builder's own saves (CB_Gold_L25_Witch.dnd4e:
 * level 3 is the encounter select then the retrain; level 4 the feat, two ability increases, the retrain; level 13 the
 * encounter swap then the retrain; level 11 the tier, the feat, the paragon path, the retrain; level 1 the race, the
 * class, the feat, the encounter and daily selects, the deity). A select or swap gated off (`requires="!No Level 3
 * Encounter Power"` — an Essentials class takes that pick under a class feature) is still a slot, written empty.
 * `met` answers a `requires`.
 */
export function levelSlots(entry: BundleEntry, met: (requires: string) => boolean): LevelSlot[] {
  const out: LevelSlot[] = [];
  for (const r of entry.rules ?? []) {
    const a = ruleAttrs(r);
    const req = a.requires ?? a.Requires;
    if (r.tag === 'grant') {
      if (a.name) out.push({ kind: 'grant', id: a.name, type: a.type ?? null });
    } else if (r.tag === 'select') {
      const count = Math.max(1, parseInt(a.number ?? '1', 10) || 1);
      for (let i = 0; i < count; i++) out.push({ kind: 'select', type: a.type ?? '', category: (a.Category ?? a.category ?? '').trim(), applies: !req || met(req) });
    } else if (r.tag === 'replace') {
      const swap = /\$\$CLASS,(?:ID_INTERNAL_CATEGORY_)?([A-Za-z-]+),\d+/i.exec(a.powerswap ?? '');
      out.push(swap ? { kind: 'swap', usage: swap[1].toLowerCase(), applies: !req || met(req) } : { kind: 'empty' });
    }
  }
  return out;
}

/** The usage a `$$CLASS,<usage>,<level>` power select names ("encounter"), or null. */
export function powerSelectUsage(category: string): string | null {
  const m = /\$\$CLASS,(?:ID_INTERNAL_CATEGORY_)?([A-Za-z-]+),\d+/i.exec(category);
  return m ? m[1].toLowerCase() : null;
}

/** What the layout consumed, so the caller keeps those picks out of the Level-level lists. */
export interface LayoutConsumed {
  atWills: Set<LayoutPick>;
  trainings: Set<string>;
  feats: Set<LayoutPick>;
  slotPowers?: Set<LayoutPick>;
  /** Picks beyond the level's own that a feature slot holds (a Wizard's extra spellbook powers). */
  extraPowers?: Set<LayoutPick>;
  /** Planning pass only: every Skill Training slot met, in tree order (`pinned`: the skill the store recorded). */
  skillSlots?: Array<{ key: string; category: string; pinned?: string }>;
  /** 0.8.351: race bonus feat slots written empty because the store had no answer for them (see bonusPicksAnswered). */
  unansweredBonusFeats?: number;
  /** How many times each Skill Training slot key has been met in this pass (see the Skill Training case). */
  slotKeys?: Map<string, number>;
}

/** A Skill Training slot's identity: the element, which of its Skill Training selects, which slot of it. */
export function slotKey(sourceId: string, selectIndex: number, slot: number): string {
  return `${sourceId}#${selectIndex}:${slot}`;
}

/**
 * Assign the character's chosen trainings to the Skill Training slots the tree has, so that every slot holds
 * a skill its category allows. The builder keeps one flat list of trained skills, not which select each came
 * from; filling slots in list order put a Warrior of the Wild's Nature in a Human's bonus-skill slot and left a
 * class skill with nowhere to go but the <Level> root — where it cost a multiclass fighter his class in the
 * offline Character Builder (0.8.317). This is a maximum bipartite matching (augmenting paths), slots in tree
 * order, trainings in the character's own order, so the result is deterministic. A training no slot can take
 * is left out of the tree (the builder asks for the choice); it is never written at the root.
 */
export function planTrainings(
  allSlots: ReadonlyArray<{ key: string; category: string; pinned?: string }>,
  allTrainings: readonly string[],
  categories: Record<string, string[] | null> = {},
): Map<string, string> {
  const allows = (cat: string, skill: string): boolean => {
    const list = categories[cat];
    return list == null || list.some(n => n.toLowerCase() === skill.toLowerCase());
  };
  /** The maximum matching of these trainings to these slots (augmenting paths, in the given orders). */
  const match = (slots: ReadonlyArray<{ key: string; category: string }>, trainings: readonly string[]): Map<string, string> => {
    const holder = new Map<number, number>(); // training index -> slot index
    const tryAssign = (si: number, seen: Set<number>): boolean => {
      for (let ti = 0; ti < trainings.length; ti++) {
        if (seen.has(ti) || !allows(slots[si].category, trainings[ti])) continue;
        seen.add(ti);
        const cur = holder.get(ti);
        if (cur === undefined || tryAssign(cur, seen)) { holder.set(ti, si); return true; }
      }
      return false;
    };
    for (let si = 0; si < slots.length; si++) tryAssign(si, new Set());
    const out = new Map<string, string>();
    for (const [ti, si] of holder) out.set(slots[si].key, trainings[ti]);
    return out;
  };
  const around = (pins: Map<string, string>): Map<string, string> => match(
    allSlots.filter(s => !pins.has(s.key)),
    allTrainings.filter(t => ![...pins.values()].includes(t)),
  );
  // A slot the store recorded an answer for (a Human's Bonus Skill) holds that skill and the rest are matched
  // around it — when the slot's category allows the skill, and when holding it there leaves no other slot without
  // a skill it could have had (a narrower class slot that only that skill fits). A pin that fails either test is
  // dropped and the matching places the skill (0.8.318 review).
  const best = match(allSlots, allTrainings).size;
  const pins = new Map<string, string>();
  for (const s of allSlots) {
    const p = s.pinned;
    if (!p || !allTrainings.includes(p) || pins.has(s.key) || [...pins.values()].includes(p) || !allows(s.category, p)) continue;
    const trial = new Map(pins).set(s.key, p);
    if (trial.size + around(trial).size >= best) pins.set(s.key, p);
  }
  return new Map([...pins, ...around(pins)]);
}

const PLACEHOLDER = (): LayoutNode => ({ name: '', type: '', internalId: null, children: [] });

function ruleAttrs(r: BundleRule): Record<string, string> { return r.attrs ?? {}; }

/** The element type the builder writes for an id when the bundle does not say. */
function typeFromId(id: string): string {
  if (/^ID_INTERNAL_GRANTS_/.test(id)) return 'Grants';
  if (/^ID_FMP_CLASS_FEATURE_|_CLASS_FEATURE_/.test(id)) return 'Class Feature';
  if (/^ID_FMP_RACIAL_TRAIT_|_RACIAL_TRAIT_/.test(id)) return 'Racial Trait';
  if (/_POWER_/.test(id)) return 'Power';
  if (/_FEAT_/.test(id)) return 'Feat';
  if (/^ID_INTERNAL_PROFICIENCY_/.test(id)) return 'Proficiency';
  if (/^ID_INTERNAL_SKILL_TRAINING_/.test(id)) return 'Skill Training';
  if (/^ID_INTERNAL_SIZE_/.test(id)) return 'Size';
  if (/^ID_INTERNAL_VISION_/.test(id)) return 'Vision';
  if (/_LANGUAGE_/.test(id)) return 'Language';
  if (/_ROLE_/.test(id)) return 'Role';
  if (/_POWER_SOURCE_/.test(id)) return 'Power Source';
  if (/_BUILD_/.test(id)) return 'Build';
  if (/^ID_INTERNAL_COUNTSASCLASS_/.test(id)) return 'CountsAsClass';
  if (/_PARAGON_PATH_/.test(id)) return 'Paragon Path';
  if (/_EPIC_DESTINY_/.test(id)) return 'Epic Destiny';
  if (/_FAMILIAR_/.test(id)) return 'Familiar';
  return 'Internal';
}

const ABILITY_FULL: Record<string, string> = {
  str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};
export function abilityFullName(v: string): string {
  const k = v.trim().toLowerCase();
  return ABILITY_FULL[k] ?? ABILITY_FULL[k.slice(0, 3)] ?? v;
}

/**
 * 0.8.351 (E-EXPORT2): the id a `grant` names. Most grants name an id; a few name an element by NAME, which the builder
 * resolves itself — Shield Proficiency (Light) grants "Shield Proficiency (Spiked)" (type Proficiency), and every
 * golden save writes it as ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(SPIKED). Written name-only, it went into our
 * tree and tally with no internal-id at all. An entry of that name and type in the bundles answers first; a Proficiency
 * takes the builder's own id form (ID_INTERNAL_PROFICIENCY_ + the name, spaces as underscores); anything else stays the
 * name, as before.
 */
export function grantTargetId(name: string | undefined, type: string | undefined, input: Pick<LayoutInput, 'entries'>): string | undefined {
  if (!name || /^ID_/.test(name)) return name;
  const t = (type ?? '').trim();
  const n = name.trim().toLowerCase();
  for (const e of input.entries.values()) {
    if (e.name.trim().toLowerCase() === n && (!t || (e.elementType ?? '') === t)) return e.internalId;
  }
  // Armour and shield proficiencies only: the builder's set of those is closed (sixteen, all ID_INTERNAL_PROFICIENCY_*),
  // while our data grants weapon proficiencies by name that the 2010 builder has never heard of ("Weapon Proficiency
  // (Arytoth)" under Weapon Group (Axe)) — an id made up for one of those is an id the builder cannot resolve, and one
  // of those refuses the whole file. Those stay name-only, as before.
  if (t === 'Proficiency' && /^(?:Shield|Armor) Proficiency \(/i.test(name.trim())) {
    return `ID_INTERNAL_PROFICIENCY_${name.trim().toUpperCase().replace(/\s+/g, '_')}`;
  }
  return name;
}

/** Lay out one element and everything under it. `consumed` is shared across calls so the class's at-will
 *  select and the race's bonus at-will select never claim the same power. */
export function layoutElement(
  id: string,
  input: LayoutInput,
  consumed: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set() },
  seen: Set<string> = new Set(),
  /** 0.8.318: the element is granted above the character's level (see LayoutInput.level): written with no children. */
  unreached = false,
): LayoutNode {
  const entry = input.entries.get(id);
  const node: LayoutNode = {
    name: entry?.name ?? input.nameOf(id) ?? id,
    type: entry?.elementType ?? typeFromId(id),
    internalId: /^ID_/.test(id) ? id : null,
    children: [],
  };
  if (seen.has(id)) return node; // a grant cycle in the data; the builder regenerates closures anyway
  if (unreached) { node.inactive = true; return node; }
  seen.add(id);
  const rules = entry?.rules ?? [];

  let skillSelectIndex = 0;
  // One child per `grant` and per `select` slot, IN RULE ORDER. A grant names the granted element (the
  // bundle closure usually carries it); a select slot holds the chosen element or a placeholder. The order
  // is interleaved, not grants-then-selects: the Hybrid Cleric's Grants block selects its Lore between the
  // proficiencies and the Healing Word grant, and the builder's own save writes the chosen Healer's Lore in
  // exactly that position (CB_Gold_L1_Hybrid_FC.dnd4e, 0.8.317). For a class or race, whose grant block
  // comes first in the rules, this is the same shape as before.
  for (const r of rules) {
    if (r.tag === 'grant') {
      const a = ruleAttrs(r);
      const gid = grantTargetId(a.name, a.type, input);
      if (!gid) continue;
      // A grant gated on something the character does not have (`requires="ID_FMP_TRAIT_PACKAGE_707"`: the
      // Storm domain's channel divinity, for a Sun-domain warpriest) is written bare, element only, as the
      // builder writes it (CB_Gold_L11_Warpriest.dnd4e).
      if (a.requires && !grantRequirementMet(a.requires, input)) {
        const e = input.entries.get(gid);
        node.children.push({ name: e?.name ?? input.nameOf(gid) ?? (gid !== a.name ? a.name ?? gid : gid), type: e?.elementType ?? a.type ?? typeFromId(gid), internalId: gid, children: [], inactive: true });
        continue;
      }
      const at = grantLevel(a);
      const child = layoutElement(gid, input, consumed, seen, input.level != null && at != null && at > input.level);
      if (!input.entries.has(gid) && a.type) child.type = a.type;
      // A grant by name (grantTargetId): the element keeps the name the rule gave it.
      if (gid !== a.name && child.name === gid) child.name = a.name ?? gid;
      node.children.push(child);
    } else if (r.tag === 'select') {
      const a = ruleAttrs(r);
      const count = Math.max(1, parseInt(a.number ?? '1', 10) || 1);
      const applies = requiresApplies(a.requires, input.className, input.names);
      const skillSelect = a.type === 'Skill Training' ? skillSelectIndex++ : -1;
      for (let slot = 0; slot < count; slot++) {
        node.children.push((applies ? resolveSelect(id, a, slot, count, input, consumed, seen, skillSelect) : null) ?? PLACEHOLDER());
      }
    }
  }
  return node;
}

function chosenId(input: LayoutInput, type: string, sourceId: string, slot: number, count: number): string | undefined {
  const c = input.choices;
  // Single-slot selects are keyed without an index; multi-slot ones carry `:slot`.
  return c[`${type}:${sourceId}:${slot}`] ?? (count === 1 || slot === 0 ? c[`${type}:${sourceId}`] : undefined);
}

/** The values the store RECORDED for a type's bonus selects (utils/raceBonusPicks.ts: which taken feat fills a
 *  Human's Bonus Feat, which trained skill its Bonus Skill), except the select being filled — a default pick for
 *  one select must never take what the player recorded for another. Skill records are names, feat records ids. */
function recordedElsewhere(input: LayoutInput, type: 'Feat' | 'Skill Training', ownKeys: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(input.choices ?? {})) {
    if (!k.startsWith(`${type}:`) || ownKeys.includes(k) || typeof v !== 'string') continue;
    if (type === 'Skill Training' ? !/^ID_|^homebrew:/.test(v) : input.feats.some(f => f.internalId === v)) out.add(v);
  }
  return out;
}

function resolveSelect(
  sourceId: string,
  a: Record<string, string>,
  slot: number,
  count: number,
  input: LayoutInput,
  consumed: LayoutConsumed,
  seen: Set<string>,
  skillSelect = -1,
): LayoutNode | null {
  const type = a.type ?? '';
  switch (type) {
    case 'Power': {
      // A power the store recorded as this element's pick (a Slayer's stance, a pact boon): lay it out.
      const picked = chosenId(input, type, sourceId, slot, count);
      // An id our data does not know is the empty slot, as in the default case: one internal-id the builder
      // cannot resolve refuses the whole file.
      if (picked && /^ID_/.test(picked)) {
        if (!input.entries.has(picked) && !input.nameOf(picked)) return null;
        const child = layoutElement(picked, input, consumed, seen);
        if (!input.entries.has(picked)) child.type = 'Power';
        return child;
      }
      // A class's at-will select, or a race's bonus at-will: the next unconsumed at-will in slot order.
      // A feature's own usage/level slot: the character's power of that usage gained at that level.
      const slotCat = /\$\$CLASS,(?:ID_INTERNAL_CATEGORY_)?(AT-?WILL|ENCOUNTER|DAILY|UTILITY),(\d+)/i.exec(a.Category ?? '');
      if (slotCat && !/at-?will/i.test(slotCat[1])) {
        const usage = slotCat[1].toLowerCase();
        const lvl = parseInt(slotCat[2], 10);
        // Only when the class switched the level's own slot off ("No Level 2 Utility Power", granted by every
        // Essentials class): the Wizard's Spellbook carries the same `$$CLASS,utility,2` selects for the EXTRA
        // spellbook powers, and filling those with the level's pick cost a Wizard 6 her class (0.8.317).
        const gateName = `no level ${lvl} ${usage} power`;
        const gated = [...input.entries.values()].some(e => e.name.trim().toLowerCase() === gateName);
        const used = (consumed.slotPowers ??= new Set());
        const extras = (consumed.extraPowers ??= new Set());
        const open = (input.slotPowers ?? []).filter(p => !used.has(p) && !extras.has(p) && p.usage.toLowerCase() === usage && p.level === lvl);
        let pick: (typeof open)[number] | undefined;
        if (gated) { pick = open[0]; if (pick) used.add(pick); }
        // The level keeps its own pick; a spellbook-style slot holds the one beyond it (Shield beside
        // Moonstride at level 2 in ShadarKai_Wizard6.dnd4e).
        else if (open.length >= 2) { pick = open[open.length - 1]; extras.add(pick); }
        if (!pick) return null;
        return { name: pick.name, type: 'Power', internalId: pick.internalId, children: [] };
      }
      // A feature's own power list (`Category="ID_FMP_CLASS_FEATURE_2870"`, the Mage Cantrips list the Witch
      // Cantrips select reads): the character's at-will picks that are not attack powers, in pick order.
      if (/^ID_/.test((a.Category ?? '').trim())) {
        const pick = input.atWills.find(p => !consumed.atWills.has(p) && !!p.powerType && !/^attack$/i.test(p.powerType));
        if (!pick) return null;
        consumed.atWills.add(pick);
        return { name: pick.name, type: 'Power', internalId: pick.internalId, children: [] };
      }
      if (!/at-?will/i.test(a.Category ?? '')) return null;
      // Hybrid halves included: the builder fills each half's `$$CLASS,at-will,1` slot in pick order, NOT by
      // class — its own save of a Fighter/Cleric has Astral Seal under Hybrid Fighter and Cleave under Hybrid
      // Cleric (CB_Gold_L1_Hybrid_FC.dnd4e, 0.8.317).
      // Attack powers first: a cantrip (a "Feature" at-will) in a class slot made the builder throw the class
      // away (0.8.317, a Witch whose cantrips were picked before her attacks).
      // Untyped next (a fixture or name-only pick), then anything: Combat Agility, a feature power with no
      // type, took a Fighter's Tide of Iron slot and the builder dropped the class.
      const open = input.atWills.filter(p => !consumed.atWills.has(p));
      const next = open.find(p => /^attack$/i.test(p.powerType ?? ''))
        ?? open.find(p => !p.powerType) ?? open[0];
      if (!next) return null;
      consumed.atWills.add(next);
      return { name: next.name, type: 'Power', internalId: next.internalId, children: [] };
    }
    case 'Build': {
      const b = input.classBuild;
      return b ? { name: b.name, type: 'Build', internalId: b.internalId, children: [] } : null;
    }
    case 'Skill Training': {
      // The same element laid out twice (granted in two places) gets a key per appearance, so its second slot
      // does not overwrite the first in the plan. Both passes walk the same trees, and two appearances of one
      // element share a category, so the numbering only has to be consistent, not in tree order.
      const base = slotKey(sourceId, skillSelect, slot);
      const seenKeys = (consumed.slotKeys ??= new Map());
      const nth = seenKeys.get(base) ?? 0;
      seenKeys.set(base, nth + 1);
      const key = nth ? `${base}@${nth}` : base;
      // The skill the store recorded for this select (a Human's Bonus Skill, utils/raceBonusPicks.ts), when it is
      // still a pick, pins the slot: the plan gives it that skill before matching the rest.
      const recorded = chosenId(input, type, sourceId, slot, count);
      // 0.8.363 (H7cvmyZ4): a training chosen where its entry was taken (Binding Initiate's binder skill
      // on the Feats step) is recorded as the training's own id. It is the slot's answer, and no Skills-step pick: the
      // slot holds it outright, outside the plan (the sheet counts it as granted, so it is not among chosenTrainings).
      if (recorded && /^ID_INTERNAL_SKILL_TRAINING_/.test(recorded)) {
        if (consumed.skillSlots) return null;
        const skill = input.entries.get(recorded)?.name ?? input.nameOf(recorded)
          ?? recorded.slice('ID_INTERNAL_SKILL_TRAINING_'.length).toLowerCase().replace(/(^|_)(\w)/g, (_, s: string, c: string) => (s ? ' ' : '') + c.toUpperCase());
        if (consumed.trainings.has(skill)) return null;
        consumed.trainings.add(skill);
        return { name: skill, type: 'Skill Training', internalId: recorded, children: [] };
      }
      const pinned = recorded && input.chosenTrainings.includes(recorded) ? recorded : undefined;
      // 0.8.349: an unanswered race bonus skill is no slot for the plan to fill (see LayoutInput.bonusPicksAnswered).
      if (!pinned && input.bonusPicksAnswered && isRaceBonusSelect(input, sourceId, a)) return null;
      if (consumed.skillSlots) {
        consumed.skillSlots.push({ key, category: (a.Category ?? a.category ?? '').trim(), ...(pinned ? { pinned } : {}) });
        return null;
      }
      // With a plan (see planTrainings) the slot holds exactly what the plan gave it. Without one (a caller that
      // skipped planning): the record, else the next pick no other select recorded — the class is laid out first
      // and must not take the race's record.
      let next: string | undefined;
      if (input.trainingPlan) next = input.trainingPlan.get(key);
      else {
        const reserved = recordedElsewhere(input, 'Skill Training', [`${type}:${sourceId}:${slot}`, `${type}:${sourceId}`]);
        next = pinned && !consumed.trainings.has(pinned) ? pinned : input.chosenTrainings.find(s => !consumed.trainings.has(s) && !reserved.has(s));
      }
      if (!next || consumed.trainings.has(next)) return null;
      consumed.trainings.add(next);
      return { name: next, type: 'Skill Training', internalId: `ID_INTERNAL_SKILL_TRAINING_${next.toUpperCase()}`, children: [] };
    }
    case 'Feat': {
      const recorded = chosenId(input, type, sourceId, slot, count);
      const takenRecord = recorded ? input.feats.find(f => f.internalId === recorded && !consumed.feats.has(f)) : undefined;
      // A feat select with a category or a default (Ritual Casting: Category "Ritual Casting", default "Ritual
      // Caster") is the feature's own bonus feat, not a slot for one of the character's feats. It takes its
      // recorded answer or its default and never the next feat in the schedule: a Wizard's or Cleric's first
      // feat used to be laid out under Ritual Casting and gone from its level (0.8.317 review).
      const restricted = !!((a.Category ?? a.category ?? '').trim() || (a.default ?? '').trim());
      if (restricted && !takenRecord) {
        if (recorded && /^ID_/.test(recorded) && (input.entries.has(recorded) || input.nameOf(recorded))) {
          const child = layoutElement(recorded, input, consumed, seen);
          if (!input.entries.has(recorded)) child.type = 'Feat';
          return child;
        }
        const dflt = (a.default ?? '').trim().toLowerCase();
        const e = dflt ? [...input.entries.values()].find(x => x.name.trim().toLowerCase() === dflt && (x.elementType ?? 'Feat') === 'Feat') : undefined;
        if (!e) return null;
        // 0.8.318: the default is the feature's bonus feat — when the character's feat list carries it too (an imported
        // wizard's Ritual Caster), it is this select's, not the next feat slot's: left in the schedule it pushed every
        // later feat one level up (ShadarKai_Wizard6.dnd4e: Reaper's Touch at 2, Shade Heritage out of the tree).
        const pick = input.feats.find(f => !consumed.feats.has(f) && (f.internalId === e.internalId || f.name.trim().toLowerCase() === dflt));
        if (pick) consumed.feats.add(pick);
        return { name: e.name, type: 'Feat', internalId: e.internalId, children: [] };
      }
      // 0.8.349: an unanswered race bonus feat is the empty slot (see LayoutInput.bonusPicksAnswered).
      // 0.8.351: counted, so the feat schedule keeps the level-1 place the slot holds (exportDnd4eXml.ts).
      if (!takenRecord && input.bonusPicksAnswered && isRaceBonusSelect(input, sourceId, a)) {
        consumed.unansweredBonusFeats = (consumed.unansweredBonusFeats ?? 0) + 1;
        return null;
      }
      // The feat the store recorded for this select (a Human's Bonus Feat), when it is still taken; else the first
      // feat in schedule order no other select recorded — the old guess.
      const reserved = recordedElsewhere(input, 'Feat', [`${type}:${sourceId}:${slot}`, `${type}:${sourceId}`]);
      const next = takenRecord ?? input.feats.find(f => !consumed.feats.has(f) && !(f.internalId && reserved.has(f.internalId)));
      if (!next) return null;
      consumed.feats.add(next);
      // Laid out in full when its rules are in hand: a Human's bonus feat can be a multiclass feat with its own
      // skill select and grants.
      if (next.internalId && input.entries.has(next.internalId)) return layoutElement(next.internalId, input, consumed, seen);
      return { name: next.name, type: 'Feat', internalId: next.internalId, children: [] };
    }
    case 'Race Ability Bonus': {
      const chosen = chosenId(input, type, sourceId, slot, count);
      const name = chosen ? abilityFullName(chosen) : input.raceAbilityBonuses[slot];
      if (!name) return null;
      return { name, type, internalId: `ID_INTERNAL_RACE_ABILITY_BONUS_${name.toUpperCase()}`, children: [] };
    }
    case 'Language': {
      // The store's own answer first (a Human's "one other language" is `Language:<race>` = the language's
      // id); the name list is the fallback for characters saved before languages were answered that way.
      const picked = chosenId(input, type, sourceId, slot, count);
      if (picked && /^ID_/.test(picked)) {
        const name = input.entries.get(picked)?.name ?? input.nameOf(picked);
        if (name) return { name, type: 'Language', internalId: picked, children: [] };
      }
      const lang = input.extraLanguages[slot];
      return lang ? { name: lang, type: 'Language', internalId: null, children: [] } : null;
    }
    default: {
      // Racial Trait, Class Feature, Familiar, Background Choice… — the store records the chosen id under
      // `${type}:${sourceId}`; the chosen element is laid out in full so its own selects (a chosen
      // Bonus At-Will Power trait's power, a coven's grants) nest under it.
      const chosen = chosenId(input, type, sourceId, slot, count);
      if (!chosen || !/^ID_/.test(chosen)) return null;
      // An element our data does not know (an older pack's id the import could not match) is written as the
      // empty slot: one internal-id the builder cannot resolve refuses the whole file.
      if (!input.entries.has(chosen) && !input.nameOf(chosen)) return null;
      const child = layoutElement(chosen, input, consumed, seen);
      if (!input.entries.has(chosen)) child.type = type;
      return child;
    }
  }
}

/** Flatten a laid-out tree to `type: name` lines (placeholders as `(placeholder)`), for tests and diffs. */
export function layoutLines(node: LayoutNode, depth = 0, skip: Set<string> = new Set(['Proficiency'])): string[] {
  const out: string[] = [];
  for (const c of node.children) {
    if (skip.has(c.type)) continue;
    out.push('  '.repeat(depth) + (c.type || c.name ? `${c.type}: ${c.name}` : '(placeholder)'));
    out.push(...layoutLines(c, depth + 1, skip));
  }
  return out;
}
