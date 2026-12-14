/**
 * homebrewResolve — turns Firestore homebrew entries into interpreter bundles.
 *
 * Homebrew ids use the scheme `homebrew:<packId>:<entryId>`. The interpreter
 * data layer (api/interpreter.ts) routes those ids here instead of the server
 * API, so homebrew flows through the exact same RuleNode pipeline as official
 * content — no server or Postgres involvement.
 *
 * Mechanics come from two places, in priority order:
 *   1. entry.rules (RuleNode[]) if the entry carries authored rules
 *   2. synthesis from the structured editor fields (Ability Bonuses, Speed,
 *      Size, Vision, Skill Bonuses, HP…) using the same node idioms official
 *      data uses (verified against live bundles: statadd Speed +5,
 *      grant ID_INTERNAL_SIZE_MEDIUM, select Category "Strength|Wisdom"…)
 *
 * Anything we can't synthesize stays display-only ("table rules") — it still
 * renders on sheets, cards, and the VTT; the DM adjudicates at the table.
 *
 * V3-only by design: this module targets the interpreter path exclusively.
 */

import { ref } from 'vue';
import type { RuleNode, FirestoreHomebrewEntry } from '@heroic4e/shared';
import type { EntryWithRules } from '@heroic4e/shared/interpreter';
import { usePreferencesStore } from '../stores/preferences.js';
import { groupSnapshotEntries, SNAPSHOT_ROOT_FIELD } from './homebrewSnapshotSources.js';
import { countsAsId, registerCountsAsName, splitCountsAs } from './countsAs.js';
import { homebrewMundaneWeapon } from './homebrewWeapon.js';
import { withOfficialWeaponTie } from './homebrewWeaponTie.js';

// ── ID scheme ────────────────────────────────────────────────

export const HOMEBREW_ID_PREFIX = 'homebrew:';

export function isHomebrewId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(HOMEBREW_ID_PREFIX);
}

export function makeHomebrewId(packId: string, entryId: string): string {
  return `${HOMEBREW_ID_PREFIX}${packId}:${entryId}`;
}

export function parseHomebrewId(id: string): { packId: string; entryId: string } | null {
  if (!isHomebrewId(id)) return null;
  const rest = id.slice(HOMEBREW_ID_PREFIX.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep === rest.length - 1) return null;
  // Synthetic child ids look like homebrew:pack:entry#trait0 — strip the hash
  const entryId = rest.slice(sep + 1).split('#')[0];
  return { packId: rest.slice(0, sep), entryId };
}

// ── Field parsers (pure, unit-tested) ────────────────────────

const ABILITIES = ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma'];

/**
 * Parse an "Ability Bonuses" string like:
 *   "+2 Dexterity, +2 Intelligence"
 *   "+2 Constitution, +2 Strength or +2 Wisdom"
 * Fixed bonuses become statadd nodes; an "or" group becomes the official
 * select idiom (type "Race Ability Bonus", Category "Strength|Wisdom") whose
 * option entries live in scaffolding as ID_INTERNAL_RACE_ABILITY_BONUS_*.
 */
export function parseAbilityBonuses(text: string): RuleNode[] {
  const nodes: RuleNode[] = [];
  for (const rawSegment of text.split(/[,;]/)) {
    const segment = rawSegment.trim();
    if (!segment) continue;
    // "+2 to one ability score of your choice" — the Human idiom: a
    // Race Ability Bonus select with NO Category means "any ability"
    // (InlineChoices and AbilitiesStep both offer all six for that shape).
    if (/one ability (?:score|of)/i.test(segment) || /any (?:one )?ability/i.test(segment)) {
      nodes.push({
        tag: 'select',
        attrs: { type: 'Race Ability Bonus', number: '1' },
      } as RuleNode);
      continue;
    }
    if (/\bor\b/i.test(segment)) {
      const options = ABILITIES.filter(a => new RegExp(`\\b${a}\\b`, 'i').test(segment));
      if (options.length >= 2) {
        nodes.push({
          tag: 'select',
          attrs: { type: 'Race Ability Bonus', number: '1', Category: options.join('|') },
        } as RuleNode);
      }
      continue;
    }
    const m = segment.match(/([+-]\d+)\s*(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)/i);
    if (m) {
      const ability = ABILITIES.find(a => a.toLowerCase() === m[2].toLowerCase())!;
      nodes.push({ tag: 'statadd', attrs: { name: ability, value: m[1] } } as RuleNode);
    }
  }
  return nodes;
}

/** "+2 Acrobatics, +2 Stealth" → statadd "Acrobatics Misc" type Racial. */
export function parseSkillBonuses(text: string): RuleNode[] {
  const nodes: RuleNode[] = [];
  for (const rawSegment of text.split(/[,;]/)) {
    const m = rawSegment.trim().match(/([+-]\d+)\s+([A-Za-z ]+)/);
    if (!m) continue;
    const skill = m[2].trim();
    if (!skill) continue;
    nodes.push({
      tag: 'statadd',
      attrs: { name: `${skill} Misc`, type: 'Racial', value: m[1] },
    } as RuleNode);
  }
  return nodes;
}

/** "6", "6 squares", "Speed 7" → the leading integer, or null. */
export function parseSpeed(text: string): number | null {
  const m = text.match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

const SKILLS_17 = [
  'Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
  'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature',
  'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery',
];

/**
 * "Athletics, Endurance, Heal" → scaffolding skill-training ids
 * (ID_INTERNAL_SKILL_TRAINING_ATHLETICS…) whose rules apply the official
 * "<Skill> Trained +5" statadd when chosen.
 */
export function parseClassSkillIds(text: string): string[] {
  const ids: string[] = [];
  for (const raw of text.split(/[,;]/)) {
    // 0.8.342: the book's own format names the ability too — "Acrobatics (Dex), Athletics (Str), and Thievery (Dex)".
    const token = raw.replace(/\([^)]*\)/g, ' ').replace(/^\s*and\s+/i, '').replace(/\.$/, '').trim().toLowerCase();
    const skill = SKILLS_17.find(s => s.toLowerCase() === token);
    if (skill) ids.push(`ID_INTERNAL_SKILL_TRAINING_${skill.toUpperCase()}`);
  }
  return ids;
}

/** "+2 Fortitude" / "+1 Reflex, +1 Will" → class defense bonus statadds. */
export function parseDefenseBonuses(text: string): RuleNode[] {
  const nodes: RuleNode[] = [];
  for (const raw of text.split(/[,;]/)) {
    const m = raw.trim().match(/([+-]\d+)\s*(Fortitude|Reflex|Will|AC)/i);
    if (!m) continue;
    const def = m[2].toUpperCase() === 'AC' ? 'AC'
      : m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
    nodes.push({
      tag: 'statadd',
      attrs: { name: `${def} Defense Class Bonus`, value: m[1] },
    } as RuleNode);
  }
  return nodes;
}

// Proficiency text → scaffolding grant ids (verified naming: armor/shield use
// "X_PROFICIENCY_(Y)", weapon groups are bare "SIMPLE_MELEE" etc.)
const ARMOR_TYPES = ['cloth', 'leather', 'hide', 'chainmail', 'scale', 'plate'];
const WEAPON_GROUPS: Record<string, string> = {
  'simple melee': 'ID_INTERNAL_PROFICIENCY_SIMPLE_MELEE',
  'military melee': 'ID_INTERNAL_PROFICIENCY_MILITARY_MELEE',
  'simple ranged': 'ID_INTERNAL_PROFICIENCY_SIMPLE_RANGED',
  'military ranged': 'ID_INTERNAL_PROFICIENCY_MILITARY_RANGED',
  'simple one-handed melee': 'ID_INTERNAL_PROFICIENCY_SIMPLE_ONE-HANDED_MELEE',
  'military one-handed melee': 'ID_INTERNAL_PROFICIENCY_MILITARY_ONE-HANDED_MELEE',
};

/**
 * Parse a Proficiencies textarea ("Cloth, leather, hide; simple melee,
 * military melee; light shield") into scaffolding proficiency grant ids.
 * Unrecognized tokens are simply skipped — the raw text still displays.
 */
export function parseProficiencyIds(text: string): string[] {
  const ids: string[] = [];
  const lower = text.toLowerCase();
  for (const armor of ARMOR_TYPES) {
    if (new RegExp(`\\b${armor}\\b`).test(lower)) {
      ids.push(`ID_INTERNAL_PROFICIENCY_ARMOR_PROFICIENCY_(${armor.toUpperCase()})`);
    }
  }
  if (/\blight shield/.test(lower)) ids.push('ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(LIGHT)');
  if (/\bheavy shield/.test(lower)) ids.push('ID_INTERNAL_PROFICIENCY_SHIELD_PROFICIENCY_(HEAVY)');
  for (const [phrase, id] of Object.entries(WEAPON_GROUPS)) {
    if (lower.includes(phrase)) ids.push(id);
  }
  // One-handed grants imply nothing extra; dedupe overlapping matches
  return [...new Set(ids)];
}

/** Leading integer of "15 + Constitution score" / "9 + Con modifier" style text. */
export function parseLeadingNumber(text: string): number | null {
  const m = text.trim().match(/^\d+/);
  return m ? parseInt(m[0], 10) : null;
}

const VISION_GRANTS: Record<string, string> = {
  'low-light vision': 'ID_INTERNAL_VISION_LOW-LIGHT',
  'low-light': 'ID_INTERNAL_VISION_LOW-LIGHT',
  darkvision: 'ID_INTERNAL_VISION_DARKVISION',
};

/**
 * Split a features textarea into named blocks. Understands both
 * "Name: description" lines and paragraph blocks whose first line is a name.
 * A "(Level N)" suffix on the name becomes a level gate — the official
 * paragon-path idiom (grant nodes carry Level: "16").
 */
export function parseFeatureBlocks(text: string): Array<{ name: string; text: string; level?: number }> {
  const blocks: Array<{ name: string; text: string; level?: number }> = [];
  const pushNamed = (name: string, body: string) => {
    const lvl = name.match(/\(\s*Level\s+(\d+)\s*\)\s*$/i);
    blocks.push({
      name: lvl ? name.slice(0, lvl.index).trim() : name,
      text: body,
      ...(lvl ? { level: parseInt(lvl[1], 10) } : {}),
    });
  };
  for (const rawBlock of text.split(/\n\s*\n/)) {
    const block = rawBlock.trim();
    if (!block) continue;
    for (const line of block.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const colon = trimmed.indexOf(':');
      if (colon > 0 && colon < 60) {
        pushNamed(trimmed.slice(0, colon).trim(), trimmed.slice(colon + 1).trim());
      } else if (blocks.length > 0 && !/^[A-Z]/.test(trimmed)) {
        // Continuation line — append to the previous block
        blocks[blocks.length - 1].text += ` ${trimmed}`;
      } else {
        pushNamed(trimmed.slice(0, 60), trimmed);
      }
    }
  }
  return blocks;
}

/**
 * Parse a feat "Bonuses" mini-list into typed feat-bonus statadds:
 *   "+2 Fortitude, +1 Athletics, +1 initiative, +1 speed, +1 healing surge"
 * Targets: defenses (Fortitude/Reflex/Will/AC), the 17 skills, initiative,
 * speed, healing surges. Unrecognized tokens are skipped (display text still
 * shows on the sheet — DM adjudicates).
 */
export function parseFeatBonuses(text: string): RuleNode[] {
  const nodes: RuleNode[] = [];
  for (const raw of text.split(/[,;]/)) {
    const m = raw.trim().match(/([+-]\d+)\s+(.+)/);
    if (!m) continue;
    const value = m[1];
    const target = m[2].trim().toLowerCase();
    const push = (name: string) =>
      nodes.push({ tag: 'statadd', attrs: { name, type: 'Feat', value } } as RuleNode);

    if (/^(ac)$/.test(target)) { push('AC'); continue; }
    if (/^fort/.test(target)) { push('Fortitude Defense'); continue; }
    if (/^ref/.test(target)) { push('Reflex Defense'); continue; }
    if (/^will/.test(target)) { push('Will Defense'); continue; }
    if (/^init/.test(target)) { push('Initiative Misc'); continue; }
    if (/^speed/.test(target)) { push('Speed'); continue; }
    if (/^(healing )?surges?$/.test(target)) { push('Healing Surges'); continue; }
    const skill = SKILLS_17.find(s => s.toLowerCase() === target);
    if (skill) { push(`${skill} Misc`); continue; }
  }
  return nodes;
}

// ── Prose → rules (racial traits, feat benefits) ─────────────

const DAMAGE_TYPES = [
  'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic',
  'poison', 'psychic', 'radiant', 'thunder',
];

/** Marker for a grant whose target is a NAME inside the same pack rather
 *  than an id. resolveHomebrewBundle rewrites these to real homebrew ids
 *  once it has the pack's siblings; unresolved ones are dropped (the trait
 *  text still displays). Lets an author write "You can use Quill
 *  Mending as an encounter power" and get the pack's own power granted. */
export const GRANT_BY_NAME_PREFIX = '$$BYNAME:';

/** Skill-bonus list inside prose. Unlike parseSkillBonuses (which trusts a
 *  dedicated field), this only accepts the 17 real skill names — prose is
 *  full of "+1 to attack rolls" and similar that must not become stats. */
function parseProseSkillBonuses(text: string): RuleNode[] {
  const nodes: RuleNode[] = [];
  // "+2 Religion" and the longhand the books actually use, "you gain a +2
  // bonus to your Religion checks".
  const re = /([+-]\d+)\s+(?:bonus\s+)?(?:to\s+)?(?:your\s+)?([A-Za-z]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const skill = SKILLS_17.find(s => s.toLowerCase() === m![2].toLowerCase());
    if (!skill) continue;
    nodes.push({
      tag: 'statadd',
      attrs: { name: `${skill} Misc`, type: 'Racial', value: m[1] },
    } as RuleNode);
  }
  return nodes;
}

/**
 * Synthesize rule nodes from ONE racial-trait or feat-benefit sentence.
 *
 * What is recognised today (everything else stays display-only text — it
 * renders on the sheet and card, and the DM adjudicates):
 *   - "resistance to psychic damage equal to 5 + one-half your level"
 *     and "resist 5 fire" / "resistance to 10 cold"
 *   - a skill-bonus list using real skill names ("+2 Religion, +2 Heal")
 *   - "You can use <Power> as an encounter power" → grant that power
 *
 * The level-scaled resistance uses the official accumulator idiom rather
 * than an expression, because rule-node values have no arithmetic: two
 * statadds sum into a private named stat, which a third statadd references
 * into the resist:<type> bucket. This is exactly how the compendium encodes
 * a Deva's Astral Resistance (ID_FMP_RACIAL_TRAIT_1138).
 *
 * `scope` keeps the accumulator private to this trait so two "5 + half
 * level" traits on one character don't add into each other.
 */
export function parseTraitRules(
  scope: string,
  text: string,
  opts: { skills?: boolean } = {},
): RuleNode[] {
  const nodes: RuleNode[] = [];
  if (!text) return nodes;
  const accumulator = `_HB ${scope} Resist`;
  const resisted = new Set<string>();
  let scaled = false;

  const damageAlt = DAMAGE_TYPES.join('|');

  // "resistance to psychic damage equal to 5 + one-half your level"
  const scaledRe = new RegExp(
    `resist(?:ance)?\\s+(?:to\\s+)?(${damageAlt})\\b[^.]*?\\b(\\d+)\\s*\\+\\s*(?:one[-\\s]?half|1/2|half)\\s+(?:your\\s+)?level`,
    'gi',
  );
  let m: RegExpExecArray | null;
  while ((m = scaledRe.exec(text)) !== null) {
    if (!scaled) {
      nodes.push({ tag: 'statadd', attrs: { name: accumulator, value: `+${m[2]}` } } as RuleNode);
      nodes.push({ tag: 'statadd', attrs: { name: accumulator, value: '+HALF-LEVEL' } } as RuleNode);
      scaled = true;
    }
    const type = m[1].toLowerCase();
    if (!resisted.has(type)) {
      resisted.add(type);
      nodes.push({
        tag: 'statadd',
        attrs: { name: `resist:${type}`, type: 'resist', value: `+${accumulator}` },
      } as RuleNode);
    }
  }

  // Flat "resist 5 fire" / "resistance to fire 5" — only when the scaled
  // form didn't already claim that damage type.
  const flatRe = new RegExp(
    `resist(?:ance)?\\s+(?:to\\s+)?(?:(\\d+)\\s+(${damageAlt})|(${damageAlt})\\s+(?:damage\\s+)?(\\d+))`,
    'gi',
  );
  while ((m = flatRe.exec(text)) !== null) {
    const type = (m[2] ?? m[3]).toLowerCase();
    const value = m[1] ?? m[4];
    if (resisted.has(type)) continue;
    resisted.add(type);
    nodes.push({
      tag: 'statadd',
      attrs: { name: `resist:${type}`, type: 'resist', value: `+${value}` },
    } as RuleNode);
  }

  // Prose skill bonuses are OFF wherever the entry has a dedicated skill
  // field: "Skill Bonuses: +2 Religion" plus a trait line that restates it
  // would apply the +2 twice.
  if (opts.skills !== false) nodes.push(...parseProseSkillBonuses(text));

  // "You can use Quill Mending as an encounter power"
  const powerRe = /\buse\s+(.+?)\s+as\s+(?:an?\s+)?(?:encounter|daily|at[-\s]?will|utility)\s+power/gi;
  while ((m = powerRe.exec(text)) !== null) {
    const name = m[1].replace(/^(?:the|your)\s+/i, '').trim();
    if (!name || name.length > 60) continue;
    nodes.push({
      tag: 'grant',
      attrs: { name: `${GRANT_BY_NAME_PREFIX}${name}`, type: 'Power' },
    } as RuleNode);
  }

  return nodes;
}

/**
 * Identity of a rule node for "authored beats synthesized" merging.
 * statadd/textstring/grant collide on their target name; select nodes
 * collide on their selection type (one Race Ability Bonus pick per entry).
 */
/**
 * The race facts a hand-written .part leaves in `<specific>` instead of in
 * `<rules>`: Size, Vision, Speed and Languages. Returns rule nodes for the
 * ones the import's OWN rules do not already provide — never an override.
 *
 * Ability and skill bonuses are deliberately NOT synthesized here: CBLoader
 * always writes those as statadds (a user's file does), and reading the
 * "Ability Scores" prose beside them is how a race would end up with +4
 * Strength.
 */
export function importedRaceGapRules(
  fields: Record<string, string>,
  authored: readonly RuleNode[],
): RuleNode[] {
  const out: RuleNode[] = [];
  const has = (pred: (n: RuleNode) => boolean) => authored.some(pred);
  const attrName = (n: RuleNode) => (n.attrs?.name ?? '').toLowerCase();
  const attrType = (n: RuleNode) => (n.attrs?.type ?? n.attrs?.Type ?? '').toLowerCase();

  if (fields.Size
    && !has(n => n.tag === 'grant' && attrType(n) === 'size')
    && !has(n => n.tag === 'textstring' && attrName(n) === 'size')) {
    out.push({ tag: 'textstring', attrs: { name: 'Size', value: fields.Size } } as RuleNode);
    out.push({ tag: 'grant', attrs: { name: `ID_INTERNAL_SIZE_${fields.Size.trim().toUpperCase()}`, type: 'Size' } } as RuleNode);
  }
  const visionGrant = fields.Vision ? VISION_GRANTS[fields.Vision.trim().toLowerCase()] : null;
  if (visionGrant && !has(n => n.tag === 'grant' && attrType(n) === 'vision')) {
    out.push({ tag: 'grant', attrs: { name: visionGrant, type: 'Vision' } } as RuleNode);
  }
  const speed = fields.Speed ? parseSpeed(fields.Speed) : null;
  if (speed != null && !has(n => n.tag === 'statadd' && attrName(n) === 'speed')) {
    out.push({ tag: 'statadd', attrs: { name: 'Speed', value: `+${speed}` } } as RuleNode);
  }
  if (fields.Languages && !has(n => n.tag === 'textstring' && attrName(n) === 'languages')) {
    out.push({ tag: 'textstring', attrs: { name: 'Languages', value: fields.Languages } } as RuleNode);
  }
  // 0.8.347 (#homebrew — "on custom races the ability modifiers aren't working"): a race exported from
  // here and loaded back carries its bonuses only in the "Ability Bonuses" text (the editor never wrote them as rule
  // nodes), and a hand-written .part can do the same. When the import's own rules carry no ability statadd and no
  // Race Ability Bonus select, the text is read — the +4 Strength worry above was a file that had BOTH; this never
  // adds to rules that already say. Skill bonuses likewise.
  const hasAbilityRule = has(n => (n.tag === 'statadd' && ABILITY_NAME_SET.has(attrName(n)))
    || (n.tag === 'select' && attrType(n) === 'race ability bonus'));
  const abilityText = fields['Ability Bonuses'] ?? fields['Ability Scores'];
  if (abilityText && !hasAbilityRule) out.push(...parseAbilityBonuses(abilityText));
  if (fields['Skill Bonuses'] && !has(n => n.tag === 'statadd' && attrName(n).endsWith(' misc'))) {
    out.push(...parseSkillBonuses(fields['Skill Bonuses']));
  }
  return out;
}

const ABILITY_NAME_SET = new Set(['strength', 'constitution', 'dexterity', 'intelligence', 'wisdom', 'charisma']);

/** A .part import: its rule set is CBLoader's own and its fields are CB bookkeeping. The xml the importer keeps is
 *  the marker — an Internal ID alone is not (0.8.347). */
export function isPartImport(entry: Pick<FirestoreHomebrewEntry, 'sourceXml'>): boolean {
  return !!entry.sourceXml;
}

/** "ID_FMP_CLASS_FEATURE_452, ID_FMP_CLASS_FEATURE_453" — a field holding internal ids rather than text. */
export function looksLikeIdList(text: string | null | undefined): boolean {
  return /^(ID_[A-Z0-9_()'-]+)(\s*,\s*ID_[A-Z0-9_()'-]+)*\s*$/i.test((text ?? '').trim());
}

export function splitIdList(text: string): string[] {
  return text.split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
}

/**
 * 0.8.349: the official paragon path / epic destiny a pre-0.8.347 copy was started from, read off the feature ids it
 * kept in its "Class Features" box: the compendium says which path grants the first of them, and that path's own
 * feature list must hold every id the copy names. Null when the box is not an id list, the copy already names its
 * template, or the compendium cannot answer — the copy then stands as it is.
 */
export async function inferPathTemplateSource(
  entry: Pick<FirestoreHomebrewEntry, 'category' | 'fields'>,
): Promise<{ templateId: string; featureIds: string[] } | null> {
  const r = await inferPathTemplateSourceStatus(entry);
  return r.status === 'found' ? { templateId: r.templateId, featureIds: r.featureIds } : null;
}

/** inferPathTemplateSource, telling "not a pre-0.8.347 copy" apart from "the compendium could not be asked"
 *  (0.8.351, B-HBW2: the sheet then says to re-save once it can). */
export type PathTemplateInference =
  | { status: 'found'; templateId: string; featureIds: string[] }
  | { status: 'none' }
  | { status: 'unreachable' };

export async function inferPathTemplateSourceStatus(
  entry: Pick<FirestoreHomebrewEntry, 'category' | 'fields'>,
): Promise<PathTemplateInference> {
  if (entry.category !== 'paragonPath' && entry.category !== 'epicDestiny') return { status: 'none' };
  if ((entry.fields?.['_Template Source'] ?? '').trim()) return { status: 'none' };
  const text = entry.fields?.['Class Features'] ?? '';
  if (!looksLikeIdList(text)) return { status: 'none' };
  const featureIds = splitIdList(text);
  const wanted = entry.category === 'paragonPath' ? 'paragon-path' : 'epic-destiny';
  try {
    const { api } = await import('../api/client.js');
    const first = await api.getEntry(featureIds[0]);
    const candidates = (first.relationships ?? [])
      .filter(r => r.relationship === 'grants' && r.direction === 'to' && r.entry?.category === wanted && r.entry.internalId)
      .map(r => r.entry.internalId as string);
    for (const id of candidates) {
      const path = await api.getEntry(id);
      const own = new Set(splitIdList(String((path.entry.fields as Record<string, unknown> | null)?.['Class Features'] ?? '')));
      if (featureIds.every(f => own.has(f))) return { status: 'found', templateId: id, featureIds };
    }
    return { status: 'none' };
  } catch (err) {
    // A 4xx is an answer (the id is not the compendium's); no answer at all, or a server error, is "unreachable".
    const status = (err as { status?: number } | null)?.status;
    return typeof status === 'number' && status >= 400 && status < 500 ? { status: 'none' } : { status: 'unreachable' };
  }
}

/** The counts-as grants a race's or class's "Counts As" field names (utils/countsAs). */
export function countsAsRules(kind: 'race' | 'class', text: string | null | undefined): RuleNode[] {
  return splitCountsAs(text).map(name => {
    const id = countsAsId(kind, name);
    registerCountsAsName(id, name);
    return { tag: 'grant', attrs: { name: id, type: kind === 'race' ? 'CountsAsRace' : 'CountsAsClass' } } as RuleNode;
  });
}

export function ruleCollisionKey(node: RuleNode): string {
  const a = node.attrs ?? {};
  if (node.tag === 'select') return `select|${a.type ?? a.category ?? ''}`;
  return `${node.tag}|${a.name ?? ''}`;
}

// ── Category → CB element type ───────────────────────────────

const ELEMENT_TYPES: Record<string, string> = {
  power: 'Power',
  feat: 'Feat',
  item: 'Magic Item',
  race: 'Race',
  class: 'Class',
  paragonPath: 'Paragon Path',
  epicDestiny: 'Epic Destiny',
  background: 'Background',
  theme: 'Theme',
  ritual: 'Ritual',
  companion: 'Familiar',
};

// ── Conversion ───────────────────────────────────────────────

/** Marker key in specifics identifying homebrew entries to display layers. */
export const HOMEBREW_MARKER = '_Homebrew Pack';

function buildSpecifics(entry: FirestoreHomebrewEntry, packName: string): Record<string, string> {
  const s: Record<string, string> = {};
  for (const [k, v] of Object.entries(entry.fields ?? {})) {
    if (v) s[k] = v;
  }
  if (entry.flavor) s.Flavor = entry.flavor;
  if (entry.description && !s.Description) s.Description = entry.description;
  if (entry.level != null) s.Level = String(entry.level);
  if (entry.powerUsage) s['Power Usage'] = entry.powerUsage;
  if (entry.actionType) s['Action Type'] = entry.actionType;
  if (entry.attackType) s['Attack Type'] = entry.attackType;
  if (entry.className) s.Class = entry.className;
  if (entry.keywords?.length) s.Keywords = entry.keywords.join(', ');
  if (entry.printPrereqs) s.Prerequisite = entry.printPrereqs;
  // 0.8.349: a mundane .part weapon imported before then carries the importer's made-up "Weapon" type — no magic
  // item type of its own (utils/homebrewWeapon.ts), so its card does not claim one.
  if (entry.magicItemType && !homebrewMundaneWeapon(entry)) s['Magic Item Type'] = entry.magicItemType;
  if (entry.itemSlot) s['Item Slot'] = entry.itemSlot;
  if (entry.rarity) s.Rarity = entry.rarity;
  if (entry.goldCost != null) s.Gold = String(entry.goldCost);
  s[HOMEBREW_MARKER] = packName;
  return s;
}

/**
 * Convert one homebrew entry into an interpreter bundle:
 * the root entry plus synthetic granted feature/trait entries.
 * Authored entry.rules win; otherwise mechanics are synthesized from fields.
 */
export function homebrewEntryToBundle(
  entry: FirestoreHomebrewEntry,
  packName: string,
): EntryWithRules[] {
  const rootId = makeHomebrewId(entry.packId, entry.id);
  const fields = entry.fields ?? {};
  const bundle: EntryWithRules[] = [];
  const rules: RuleNode[] = [];
  // Field synthesis runs for every hand-authored entry, including ones that
  // ALSO carry authored rule nodes: it used to be all-or-nothing, so adding
  // a single Grant row in the rules editor silently dropped the race's
  // ability bonuses, speed, size, vision, languages and racial traits
  // (a user's races pack — they added a grant to make the +2 work and lost
  // everything else). Authored nodes still WIN on collisions, below.
  // Part-file imports are the exception: they carry a complete CBLoader rule
  // set and their fields hold CB bookkeeping, not editor input.
  // 0.8.347 (#homebrew): the IMPORT is the exception, not the Internal ID — a race typed into the editor
  // with an id in that box lost its ability bonuses, speed, size and traits, because the id alone read as an import.
  // The xml the importer keeps is the marker (isPartImport); an import whose fields say more than its rules gets the
  // gaps filled below (importedRaceGapRules).
  const synthesize = !isPartImport(entry);

  const addFeatureEntries = (
    text: string,
    elementType: string,
    keyPrefix: string,
    traitOpts: { skills?: boolean } = {},
  ) => {
    // 0.8.347 (LBfYWOB1vtCekiS0AseJ): an id list — "ID_FMP_CLASS_FEATURE_1203, ID_FMP_CLASS_FEATURE_1204"
    // is what a path copied from an official one kept in this field — is a set of GRANTS, not feature text (read as
    // text it made one feature named by the whole id list).
    if (looksLikeIdList(text)) {
      for (const id of splitIdList(text)) {
        rules.push({ tag: 'grant', attrs: { name: id, type: elementType } } as RuleNode);
      }
      return;
    }
    // A bare names list beside authored grants of the same kind is bookkeeping (an import's "Racial Traits" specific
    // names the traits its rules grant) — not a second set of traits.
    const colonless = text.split('\n').map(l => l.trim()).filter(Boolean).every(l => !l.includes(':'));
    const authoredOfKind = (entry.rules ?? []).some(n => n.tag === 'grant'
      && String(n.attrs?.type ?? '').toLowerCase() === elementType.toLowerCase());
    if (colonless && authoredOfKind) return;
    parseFeatureBlocks(text).forEach((block, i) => {
      const childId = `${rootId}#${keyPrefix}${i}`;
      rules.push({
        tag: 'grant',
        attrs: {
          name: childId,
          type: elementType,
          ...(block.level ? { Level: String(block.level) } : {}),
        },
      } as RuleNode);

      // "Name: Option A | Option B" — the feature is a CHOICE between options.
      // Each option becomes its own child entry; the feature carries the
      // official select idiom with the option ids pipe-joined as Category
      // (same shape as Fighter Talents' select on its option entries).
      const optionTexts = block.text.includes('|')
        ? block.text.split('|').map(s => s.trim()).filter(Boolean)
        : [];
      if (optionTexts.length >= 2) {
        const optionIds = optionTexts.map((_, j) => `${childId}o${j}`);
        bundle.push({
          internalId: childId,
          name: block.name,
          elementType,
          rules: [{
            tag: 'select',
            attrs: { type: elementType, number: '1', Category: optionIds.join('|') },
          } as RuleNode],
          specifics: { Description: `Choose one: ${optionTexts.map(t => t.split(':')[0].trim()).join(', ')}.`, [HOMEBREW_MARKER]: packName },
        });
        optionTexts.forEach((optText, j) => {
          const colon = optText.indexOf(':');
          const optName = colon > 0 && colon < 60 ? optText.slice(0, colon).trim() : optText.slice(0, 60);
          const optDesc = colon > 0 && colon < 60 ? optText.slice(colon + 1).trim() : optText;
          bundle.push({
            internalId: optionIds[j],
            name: optName,
            elementType,
            rules: parseTraitRules(optionIds[j], optDesc, traitOpts),
            specifics: { Description: optDesc, [HOMEBREW_MARKER]: packName },
          });
        });
        return;
      }

      bundle.push({
        internalId: childId,
        name: block.name,
        elementType,
        // A trait line that states a recognisable stat rule (a resistance, a
        // skill-bonus list, "you can use <power> as an encounter power")
        // applies mechanically; the rest of the line still renders as text.
        rules: parseTraitRules(childId, block.text, traitOpts),
        specifics: { Description: block.text, [HOMEBREW_MARKER]: packName },
      });
    });
  };

  if (synthesize) {
    if (entry.category === 'race') {
      const speed = fields.Speed ? parseSpeed(fields.Speed) : null;
      if (speed != null) rules.push({ tag: 'statadd', attrs: { name: 'Speed', value: `+${speed}` } } as RuleNode);
      if (fields.Size) {
        rules.push({ tag: 'textstring', attrs: { name: 'Size', value: fields.Size } } as RuleNode);
        const sizeId = `ID_INTERNAL_SIZE_${fields.Size.toUpperCase()}`;
        rules.push({ tag: 'grant', attrs: { name: sizeId, type: 'Size' } } as RuleNode);
      }
      const visionGrant = fields.Vision ? VISION_GRANTS[fields.Vision.toLowerCase()] : null;
      if (visionGrant) rules.push({ tag: 'grant', attrs: { name: visionGrant, type: 'Vision' } } as RuleNode);
      // The editor writes 'Ability Bonuses'; the compendium (and anything
      // templated from a real race, or imported) writes 'Ability Scores'.
      // The editor already loads both — synthesis has to read both too, or a
      // race started from a compendium template silently had no bonuses.
      const abilityText = fields['Ability Bonuses'] ?? fields['Ability Scores'];
      if (abilityText) rules.push(...parseAbilityBonuses(abilityText));
      if (fields['Skill Bonuses']) rules.push(...parseSkillBonuses(fields['Skill Bonuses']));
      if (fields.Languages) rules.push({ tag: 'textstring', attrs: { name: 'Languages', value: fields.Languages } } as RuleNode);
      if (fields['Racial Traits']) addFeatureEntries(fields['Racial Traits'], 'Racial Trait', 'trait', { skills: !fields['Skill Bonuses'] });
    } else if (entry.category === 'class') {
      rules.push({ tag: 'textstring', attrs: { name: '_CLASSNAME', value: rootId } } as RuleNode);
      // Level-1 at-will picks live on the class root in official data
      // (encounter/daily/utility slots come from class-agnostic Level
      // scaffolding, so homebrew classes inherit those for free).
      // 0.8.342: a class started from an official one keeps that class's own at-will picks in its rules (the
      // Warlock's two) — a second synthesized pair would double them.
      // A copy with a parent class takes its at-will picks from the parent's own rules (wherever they live: the Rogue's
      // class root, the Warlock's pact grants), so it never gets the synthesized pair.
      const authoredAtWills = !!fields['_ParentClass'] || (entry.rules ?? []).some(n => n.tag === 'select' && /at-will/i.test(String(n.attrs?.Category ?? '')));
      if (!authoredAtWills) rules.push({ tag: 'select', attrs: { type: 'Power', number: '2', Category: '$$CLASS,at-will,1' } } as RuleNode);
      if (fields.Role) rules.push({ tag: 'textstring', attrs: { name: 'Role', value: fields.Role } } as RuleNode);
      if (fields['Power Source']) rules.push({ tag: 'textstring', attrs: { name: 'Power Source', value: fields['Power Source'] } } as RuleNode);
      const hp1 = fields['HP at 1st Level'] ? parseLeadingNumber(fields['HP at 1st Level']) : null;
      if (hp1 != null) rules.push({ tag: 'statadd', attrs: { name: '_LEVEL-ONE-HPS', value: `+${hp1}` } } as RuleNode);
      const hpLvl = fields['HP per Level'] ? parseLeadingNumber(fields['HP per Level']) : null;
      if (hpLvl != null) rules.push({ tag: 'statadd', attrs: { name: '_PER-LEVEL-HPS', value: `+${hpLvl}` } } as RuleNode);
      // The editor writes 'Healing Surges per Day' — accept both keys.
      const surgesText = fields['Healing Surges'] ?? fields['Healing Surges per Day'];
      const surges = surgesText ? parseLeadingNumber(surgesText) : null;
      if (surges != null) rules.push({ tag: 'statadd', attrs: { name: 'Healing Surges', value: `+${surges}` } } as RuleNode);
      // Class defenses: "+2 Fortitude" → the official class-bonus statadd
      if (fields['Defense Bonuses']) rules.push(...parseDefenseBonuses(fields['Defense Bonuses']));
      // Trained skills: pick N from the class skill list — the select's
      // options are scaffolding ID_INTERNAL_SKILL_TRAINING_* entries whose
      // rules apply the "<Skill> Trained +5" statadd when resolved.
      if (fields['Class Skills']) {
        const skillIds = parseClassSkillIds(fields['Class Skills']);
        const n = fields['Skill Choices'] ? parseLeadingNumber(fields['Skill Choices']) : null;
        if (skillIds.length > 0 && n != null && n > 0) {
          rules.push({
            tag: 'select',
            attrs: { type: 'Skill Training', number: String(Math.min(n, skillIds.length)), Category: skillIds.join('|') },
          } as RuleNode);
        }
      }
      // Armor/weapon proficiencies: grant matching scaffolding entries so the
      // AC and attack math recognize what the class can wear and wield.
      // The editor writes 'Armor and Weapon Proficiencies' — accept both keys.
      const profText = fields.Proficiencies ?? fields['Armor and Weapon Proficiencies'];
      if (profText) {
        for (const pid of parseProficiencyIds(profText)) {
          rules.push({ tag: 'grant', attrs: { name: pid, type: 'Proficiency' } } as RuleNode);
        }
      }
      if (fields['Class Features']) addFeatureEntries(fields['Class Features'], 'Class Feature', 'feature');
    } else if (entry.category === 'paragonPath' || entry.category === 'epicDestiny') {
      // Official idiom: Class Feature grants with Level attrs (11/11/16 for
      // paths, 21/24/30 for destinies) — authors write "(Level 16)" on the
      // feature name. Path powers are attached by resolveHomebrewBundle
      // (powers in the same pack whose Class matches the path name).
      // 0.8.347: a copy of an official path carries `_Template Source`; resolveHomebrewBundle takes the official
      // root's own grants (features AND powers, each at its level), so an id list left in the field is not read twice.
      if (fields['Class Features'] && !(fields['_Template Source'] && looksLikeIdList(fields['Class Features']))) {
        addFeatureEntries(fields['Class Features'], 'Class Feature', 'feature');
      }
      if (fields.Powers && looksLikeIdList(fields.Powers) && !fields['_Template Source']) {
        for (const id of splitIdList(fields.Powers)) {
          rules.push({ tag: 'grant', attrs: { name: id, type: 'Power' } } as RuleNode);
        }
      }
    } else if (entry.category === 'feat' && fields['_Template Source'] && (entry.rules?.length ?? 0) > 0) {
      // 0.8.349: a copy of an official feat that asks for a choice (Hybrid Talent) saved the official
      // feat's rules as its own (HomebrewEditorPage adoptOfficialFeatChoices) — those ARE its mechanics. The Benefit
      // text it was copied with only renders; read as rules too it would give the official bonuses twice.
    } else if (entry.category === 'feat') {
      // Typed feat bonuses ("+2 Fortitude, +1 Athletics") apply mechanically;
      // the Benefit prose renders on the sheet either way.
      if (fields.Bonuses) rules.push(...parseFeatBonuses(fields.Bonuses));
      // Benefit prose gets the same treatment racial traits do, so a feat
      // whose whole mechanic is "resistance to Radiant equal to 5 +
      // one-half your level" applies without hand-authored rule nodes
      // ("Resist the light"). Feat resistances are typed 'Feat' by
      // the accumulator's consumer; the prose still renders in full.
      const benefit = fields.Benefit ?? fields.Benefits;
      if (benefit) rules.push(...parseTraitRules(rootId, benefit, { skills: !fields.Bonuses }));
    }
    // power / item / background / theme / ritual etc.: display-only — their
    // text renders everywhere; items apply enhancement/armor numbers via
    // equipment fields rather than rule nodes (see EquipmentStep).
  }

  // Part-imported RACES: the facts CBLoader normally writes as rule nodes
  // (Size, Vision, Speed, Languages) are frequently only in `<specific>` in a
  // hand-written .part — a user's file says `<specific name="Size">Medium`
  // and never grants ID_INTERNAL_SIZE_MEDIUM. Synthesis is off for imports
  // (their rule set is the source of truth), so those four facts were simply
  // lost: the race had no size, no vision, no speed and no languages.
  //
  // Filled in ONLY where the import's own rules say nothing of that kind —
  // an import that DOES grant a size keeps its own, always.
  if (!synthesize && entry.category === 'race') {
    rules.push(...importedRaceGapRules(fields, entry.rules ?? []));
  }
  // 0.8.347 ("how do you make a new class or race part of the prerequisites for an existing one"): the
  // "Counts As" field mints the engine's own counts-as grants, for an editor entry and an import alike. Authored rows
  // of the same id win on the merge below.
  if (entry.category === 'race' || entry.category === 'class') {
    rules.push(...countsAsRules(entry.category, fields['Counts As']));
  }

  const authored = entry.rules?.length ? [...entry.rules] : [];
  // Authored rows win over the field-synthesized node they duplicate — an
  // authored `statadd Speed +7` replaces the Speed field's node rather than
  // stacking with it, and an authored Race Ability Bonus select replaces the
  // one parsed from the Ability Bonuses text.
  const authoredKeys = new Set(authored.map(ruleCollisionKey));
  const rootRules = [
    ...rules.filter(n => !authoredKeys.has(ruleCollisionKey(n))),
    ...authored,
  ];
  // Part-file imports carry their original CBLoader internal-id. A grant of
  // that id marks it granted in the context (the evaluator adds the target to
  // grantedIds even when no entry resolves), so `requires="ID_X"` checks on
  // the original id pass while the root stays addressable by its homebrew id.
  if (entry.sourceInternalId) {
    rootRules.push({ tag: 'grant', attrs: { name: entry.sourceInternalId, type: 'Alias' } } as RuleNode);
  }

  bundle.unshift({
    internalId: rootId,
    name: entry.name,
    elementType: partElementType(entry) ?? ELEMENT_TYPES[entry.category] ?? entry.category,
    rules: rootRules,
    specifics: buildSpecifics(entry, packName),
  });
  return bundle;
}

/** Original CB element type for part-imported entries ("Class Feature",
 *  "Build", "Weapon") — preserved in fields by the part importer. */
function partElementType(entry: FirestoreHomebrewEntry): string | null {
  if (!entry.sourceInternalId) return null;
  return entry.fields?.['Element Type'] ?? null;
}

/** Convert a part-imported sibling to a bundle entry under its ORIGINAL
 *  internal-id, so grant chains and requires checks inside the pack resolve
 *  exactly like official content. */
function partSiblingToEntry(sib: FirestoreHomebrewEntry, packName: string): EntryWithRules {
  return {
    internalId: sib.sourceInternalId!,
    name: sib.name,
    elementType: partElementType(sib) ?? ELEMENT_TYPES[sib.category] ?? sib.category,
    rules: sib.rules ?? [],
    specifics: buildSpecifics(sib, packName),
  };
}

// ── AppendNodes overlays ─────────────────────────────────────
// Overlay entries (category 'overlay') append rules/specifics to an EXISTING
// element, keyed by sourceInternalId. Registered per pack — by the builder
// homebrew bridge on load and by the sibling scan below — and merged into
// bundles by api/interpreter.ts, which gates on the homebrew preference so
// toggling homebrew off leaves official bundles untouched.

interface OverlayRecord {
  targetId: string;
  /** 0.8.342: the categories an AppendNodes adds to its target (a CBLoader class adding its class id to an official
   *  skill's Category — "Acrobatics is a Soulknife class skill"). From the import's `_Overlay Category` field, or, for
   *  packs imported before that field existed, read back out of the element's kept source XML. */
  categories: string[];
  rules: RuleNode[];
  /** Whether the overlay DOCUMENT carried a `rules` key at all.
   *
   *  Only meaningful for 'replace', where an explicit `rules: []` means
   *  "this element has no rules" but a MISSING key means the author never
   *  said — and coercing the two together wiped the official element's
   *  rules for any hand-edited or imported replace document that simply
   *  omitted the field. Missing now keeps the official rules; only an
   *  explicit empty array empties them. */
  hasRules: boolean;
  specifics: Record<string, string>;
  /** 'append' (AppendNodes, the original overlay), 'remove' (RemoveNodes),
   *  'delete' (DeleteElement), 'obsolete' (Obsolete), 'replace' (a full
   *  element re-definition under an official id — CBLoader's multi-pass
   *  last-wins semantics; a user's fix/rewind brews). */
  kind: 'append' | 'remove' | 'delete' | 'obsolete' | 'replace';
}

const overlaysByPack = new Map<string, Map<string, OverlayRecord>>();

/** Bumped whenever overlay registrations change — lets Vue components derive
 *  a reactive override summary from this module's plain Maps. */
export const overridesRegistryVersion = ref(0);

/** Destructive-override master gate (the maintainer's policy, 2026-07-23): removes/
 *  deletes/obsoletes apply own-view only AND must be easy to toggle off.
 *  Reads the persisted preference lazily (same Pinia guard pattern as the
 *  interpreter's withOverlays) — default ON. Appends are NOT gated here;
 *  they're additive homebrew under the existing showHomebrew toggle. */
function overridesActive(): boolean {
  try {
    // Guarded like interpreter.ts's withOverlays — callers without an active
    // Pinia (tests, tools) default to ON.
    return usePreferencesStore().overridesEnabled !== false;
  } catch {
    return true;
  }
}

/** (Re)register a pack's overlay entries. Non-overlay entries are ignored;
 *  the pack's previous registration is replaced wholesale so reloads and
 *  deletions don't leave stale overlays behind. */
export function registerOverlayEntries(packId: string, entries: FirestoreHomebrewEntry[]): void {
  const packOverlays = new Map<string, OverlayRecord>();
  for (const e of entries) {
    if (e.category !== 'overlay' || !e.sourceInternalId) continue;
    const kindRaw = e.fields?.['_Overlay Kind'];
    const kind: OverlayRecord['kind'] =
      kindRaw === 'remove' || kindRaw === 'delete' || kindRaw === 'obsolete' || kindRaw === 'replace'
        ? kindRaw : 'append';
    packOverlays.set(e.id, {
      targetId: e.sourceInternalId,
      categories: overlayCategories(e),
      kind,
      rules: e.rules ?? [],
      hasRules: Array.isArray(e.rules),
      specifics: e.fields ?? {},
    });
  }
  if (packOverlays.size > 0) overlaysByPack.set(packId, packOverlays);
  else overlaysByPack.delete(packId);
  overridesRegistryVersion.value++;
}

/** The categories an overlay adds (see OverlayRecord.categories). */
function overlayCategories(e: FirestoreHomebrewEntry): string[] {
  const field = e.fields?.['_Overlay Category'];
  const raw: string[] = [];
  if (typeof field === 'string' && field.trim()) raw.push(field);
  else {
    const xml = (e as { sourceXml?: string }).sourceXml;
    if (typeof xml === 'string') {
      for (const m of xml.matchAll(/<Category>([^<]*)<\/Category>/gi)) raw.push(m[1]);
    }
  }
  return raw.flatMap(x => x.split(',')).map(x => x.trim()).filter(Boolean);
}

/**
 * 0.8.342 (Discord #homebrew — the Soulknife and Scythe and Shroud classes): the class skills a homebrew class's
 * "Skill Training" pick names by category. A CBLoader class asks for skills in its own class id's category
 * (`<select type="Skill Training" Category="ID_SRJ_CLASS_654">`) and adds that id to each official skill it lists
 * with an AppendNodes; the server has never heard of the id, so the Skills step listed nothing. Returns the skill
 * training ids (ID_INTERNAL_SKILL_TRAINING_*) whose registered append overlays carry the category. Not gated by the
 * destructive-override toggle: an append is additive.
 */
export function homebrewSkillTrainingIdsInCategory(categoryId: string): string[] {
  const want = categoryId.trim().toUpperCase();
  if (!want) return [];
  const out = new Set<string>();
  for (const pack of overlaysByPack.values()) {
    for (const o of pack.values()) {
      if (o.kind !== 'append' || !/^ID_INTERNAL_SKILL_TRAINING_/i.test(o.targetId)) continue;
      if (o.categories.some(c => c.toUpperCase() === want)) out.add(o.targetId.toUpperCase());
    }
  }
  return [...out].sort();
}

/** Last-registered REPLACE overlay for an official id — CBLoader multi-pass
 *  semantics: the latest loaded definition of an id wins wholesale. Gated by
 *  the destructive-override master toggle like removes/deletes. */
export function getReplacementForId(internalId: string): OverlayRecord | null {
  if (!overridesActive()) return null;
  let last: OverlayRecord | null = null;
  for (const pack of overlaysByPack.values()) {
    for (const o of pack.values()) {
      if (o.targetId === internalId && o.kind === 'replace') last = o;
    }
  }
  return last;
}

/** All registered APPEND overlay rule nodes targeting the given internal-id. */
export function getOverlaysForId(internalId: string): RuleNode[] {
  const out: RuleNode[] = [];
  for (const pack of overlaysByPack.values()) {
    for (const o of pack.values()) {
      if (o.targetId === internalId && o.kind === 'append') out.push(...o.rules);
    }
  }
  return out;
}

/** Does a remove-directive node match a target rule node? Tag must match and
 *  every attribute the remove node specifies must equal the target's —
 *  CBLoader's subset semantics, so `<statadd name="AC"/>` strips every AC
 *  statadd while a fully-specified node strips only its exact twin. */
function removeNodeMatches(remove: RuleNode, target: RuleNode): boolean {
  if (remove.tag !== target.tag) return false;
  for (const [k, v] of Object.entries(remove.attrs ?? {})) {
    if ((target.attrs?.[k] ?? undefined) !== v) return false;
  }
  return true;
}

/** Remove-directives for a target: rule matchers + specific names to strip. */
function getRemovalsForId(internalId: string): { rules: RuleNode[]; specificNames: string[] } {
  const rules: RuleNode[] = [];
  const specificNames: string[] = [];
  for (const pack of overlaysByPack.values()) {
    for (const o of pack.values()) {
      if (o.targetId !== internalId || o.kind !== 'remove') continue;
      rules.push(...o.rules);
      for (const k of Object.keys(o.specifics)) {
        if (!k.startsWith('_')) specificNames.push(k);
      }
    }
  }
  return { rules, specificNames };
}

/** Suppression level for an official id from delete/obsolete overrides.
 *  'delete' hides everywhere and inerts the element's rules; 'obsolete' only
 *  hides it from pickers (existing characters keep working). Gated by the
 *  master override toggle. */
export function getElementSuppression(internalId: string): 'delete' | 'obsolete' | null {
  if (!overridesActive()) return null;
  let level: 'delete' | 'obsolete' | null = null;
  for (const pack of overlaysByPack.values()) {
    for (const o of pack.values()) {
      if (o.targetId !== internalId) continue;
      if (o.kind === 'delete') return 'delete';
      if (o.kind === 'obsolete') level = 'obsolete';
    }
  }
  return level;
}

/** Should this official id be hidden from pickers? (delete OR obsolete). */
export function isElementSuppressed(internalId: string): boolean {
  return getElementSuppression(internalId) !== null;
}

/** Active-override summary for the Sources UI: counts by kind + the packs
 *  responsible. Counts registered directives regardless of the toggle (the
 *  UI shows the row + toggle whenever overrides EXIST; the warning state
 *  reflects whether they're currently applied). */
export function getOverrideSummary(): {
  appends: number; removes: number; deletes: number; obsoletes: number;
  replaces: number; destructive: number; packIds: string[]; enabled: boolean;
} {
  let appends = 0, removes = 0, deletes = 0, obsoletes = 0, replaces = 0;
  const packIds: string[] = [];
  for (const [packId, pack] of overlaysByPack) {
    let packHasAny = false;
    for (const o of pack.values()) {
      packHasAny = true;
      if (o.kind === 'append') appends++;
      else if (o.kind === 'remove') removes++;
      else if (o.kind === 'delete') deletes++;
      else if (o.kind === 'replace') replaces++;
      else obsoletes++;
    }
    if (packHasAny) packIds.push(packId);
  }
  return {
    appends, removes, deletes, obsoletes, replaces,
    destructive: removes + deletes + obsoletes + replaces,
    packIds,
    enabled: overridesActive(),
  };
}

/** APPEND-overlay specifics for a target. Underscore-prefixed bookkeeping keys
 *  (_Overlay Target, _Overlay Kind, _Source) never merge into the target
 *  entry; remove-directive records list specifics to STRIP, not to add. */
function getOverlaySpecificsForId(internalId: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pack of overlaysByPack.values()) {
    for (const o of pack.values()) {
      if (o.targetId !== internalId || o.kind !== 'append') continue;
      for (const [k, v] of Object.entries(o.specifics)) {
        if (!k.startsWith('_')) out[k] = v;
      }
    }
  }
  return out;
}

/**
 * Merge registered overlays into a bundle: entries whose internalId has
 * overlays get a COPY with the overlay rules appended and any overlay
 * specifics the entry doesn't already define. Never mutates its input
 * (bundles are cached); returns the input array when nothing matches.
 */
export function applyHomebrewOverlays(entries: EntryWithRules[]): EntryWithRules[] {
  if (overlaysByPack.size === 0) return entries;
  const destructiveOn = overridesActive();
  let changed = false;
  const out = entries.map((e) => {
    // DeleteElement: the element goes inert in the user's view — kept in the
    // bundle (so grant chains don't dangle) but contributes no rules. Pickers
    // additionally hide it via isElementSuppressed.
    if (destructiveOn && getElementSuppression(e.internalId) === 'delete') {
      changed = true;
      return { ...e, rules: [] };
    }

    // REPLACE first: a re-defined official element swaps its rules and
    // specifics wholesale (multi-pass last-wins), then appends/removes from
    // other packs still compose on top of the replacement.
    const replacement = destructiveOn ? getReplacementForId(e.internalId) : null;
    if (replacement) {
      changed = true;
      const replSpecifics: Record<string, string> = {};
      for (const [k, v] of Object.entries(replacement.specifics)) {
        if (!k.startsWith('_')) replSpecifics[k] = v;
      }
      // A replace document with NO `rules` key never said anything about
      // rules — keep the official ones. Only an explicit `rules: []`
      // inerts the element, which is what an author who cleared every rule
      // in the editor meant.
      e = {
        ...e,
        rules: replacement.hasRules ? replacement.rules : e.rules,
        specifics: replSpecifics,
      };
    }

    const appends = getOverlaysForId(e.internalId);
    const specifics = getOverlaySpecificsForId(e.internalId);
    const removals = destructiveOn ? getRemovalsForId(e.internalId) : { rules: [], specificNames: [] };

    const hasChanges = appends.length > 0 || Object.keys(specifics).length > 0
      || removals.rules.length > 0 || removals.specificNames.length > 0;
    if (!hasChanges) return e;
    changed = true;

    // RemoveNodes first (against the entry's own rules), then appends — so a
    // fix-file can strip a bad official node and append its replacement.
    let rules = e.rules;
    if (removals.rules.length > 0) {
      rules = rules.filter(r => !removals.rules.some(rm => removeNodeMatches(rm, r)));
    }
    let ownSpecifics = e.specifics;
    if (removals.specificNames.length > 0 && ownSpecifics) {
      ownSpecifics = { ...ownSpecifics };
      for (const name of removals.specificNames) delete (ownSpecifics as Record<string, string>)[name];
    }

    return {
      ...e,
      rules: [...rules, ...appends],
      // Appends never clobber — the entry's own specifics win
      specifics: { ...specifics, ...ownSpecifics },
    };
  });
  return changed ? out : entries;
}

// ── Cross-pack conflict recording (observability only) ───────
// When two packs attach an entry under the same original internal-id, the
// last-attached pack wins in the resolver lookup. Precedence is unchanged —
// this only records the situation so it can be surfaced.

const sourceAttachments = new Map<string, string[]>();

function recordSourceAttachment(internalId: string, packId: string): void {
  const packs = sourceAttachments.get(internalId) ?? [];
  const idx = packs.indexOf(packId);
  if (idx !== -1) packs.splice(idx, 1);
  packs.push(packId);
  sourceAttachments.set(internalId, packs);
}

/**
 * 0.8.342: the cached homebrew bundle that carries a part-imported entry under its ORIGINAL CBLoader id
 * ("ID_SRJ_CLASS_FEATURE_6" — the Soulknife's Pure Blade build). A pick of such an entry is stored by that id (its
 * requires and grants are written against it), and the official bundle API has never heard of it. Null when no
 * loaded homebrew bundle attached it.
 */
export function bundleForAttachedSource(internalId: string): EntryWithRules[] | null {
  if (!sourceAttachments.has(internalId)) return null;
  for (const bundle of homebrewBundleCache.values()) {
    if (bundle.some(e => e.internalId === internalId)) return bundle;
  }
  return null;
}

/** Original internal-ids attached from more than one pack this session. */
export function getHomebrewConflicts(): Array<{ internalId: string; packs: string[]; winner: string }> {
  const out: Array<{ internalId: string; packs: string[]; winner: string }> = [];
  for (const [internalId, packs] of sourceAttachments) {
    if (packs.length > 1) {
      out.push({ internalId, packs: [...packs], winner: packs[packs.length - 1] });
    }
  }
  return out;
}

// ── Cross-pack part sources (0.8.342) ─────────────────────
// CBLoader content is often split across .part files that name each other's elements: Forgotten Heroes' Necromancer
// (Scythe and Shroud) grants two class features defined in a separate file. Each import is its own pack, and a
// part-imported bundle attaches only its OWN pack's siblings, so those grants found nothing. The homebrew bridge
// registers every loaded pack's part-imported entries here by their ORIGINAL id; a bundle's grants that name one
// another pack defines attach it under that id (and what it grants in turn). The bundle's own pack wins on a clash.

const partSourcesByPack = new Map<string, { packName: string; byId: Map<string, FirestoreHomebrewEntry> }>();
let partSourcesLoading: Promise<void> | null = null;

/** Register (or replace) one pack's part-imported entries by original id. Overlays never register. */
export function registerPartSources(packId: string, packName: string, entries: FirestoreHomebrewEntry[]): void {
  const byId = new Map<string, FirestoreHomebrewEntry>();
  for (const e of entries) {
    if (e.sourceInternalId && e.category !== 'overlay') byId.set(e.sourceInternalId, e);
  }
  if (byId.size > 0) partSourcesByPack.set(packId, { packName, byId });
  else partSourcesByPack.delete(packId);
}

/** The bridge is (re)loading the user's packs: packs no longer loaded are dropped now, and resolves wait (briefly)
 *  for the load to finish so a bundle is not built against a half-filled registry. Call the returned function when
 *  the load ends, whether or not it succeeded. */
export function beginPartSourcesLoad(loadedPackIds: readonly string[]): () => void {
  const keep = new Set(loadedPackIds);
  for (const id of [...partSourcesByPack.keys()]) if (!keep.has(id)) partSourcesByPack.delete(id);
  let finish: () => void = () => {};
  const pending = new Promise<void>(resolve => { finish = resolve; });
  partSourcesLoading = pending;
  return () => {
    finish();
    if (partSourcesLoading === pending) partSourcesLoading = null;
  };
}

/** Whether a bundle grants a fan-content id it does not hold — the only case another pack could supply. Official ids
 *  (ID_FMP_…, ID_INTERNAL_…) come from the compendium, so an ordinary bundle never waits on the pack load. */
function grantsForeignId(bundle: EntryWithRules[]): boolean {
  const have = new Set(bundle.map(e => e.internalId));
  for (const e of bundle) {
    for (const r of e.rules ?? []) {
      const n = r.attrs?.name;
      if (r.tag !== 'grant' || typeof n !== 'string' || !n.startsWith('ID_') || r.attrs?.type === 'Alias' || have.has(n)) continue;
      if (!/^ID_(FMP|INTERNAL)_/.test(n)) return true;
    }
  }
  return false;
}

async function partSourcesReady(bundle: EntryWithRules[]): Promise<void> {
  const pending = partSourcesLoading;
  if (!pending || !grantsForeignId(bundle)) return;
  await Promise.race([pending, new Promise<void>(resolve => setTimeout(resolve, 8000))]);
}

/**
 * Attach, under their original ids, the elements of the user's OTHER loaded packs that this bundle's grants name, and
 * what those grant in turn. Ids the bundle already holds are left alone. Mutates the bundle; safe to call again (it
 * only adds what is still missing), which is how a cached bundle picks up a pack imported after it was built.
 */
export function attachCrossPackGrants(bundle: EntryWithRules[], ownPackId: string): void {
  if (partSourcesByPack.size === 0) return;
  const have = new Set(bundle.map(e => e.internalId));
  const queue: EntryWithRules[] = [...bundle];
  let added = 0;
  while (queue.length > 0 && added < 1000) {
    const e = queue.pop()!;
    for (const r of e.rules ?? []) {
      const n = r.attrs?.name;
      // An Alias grant is a part import marking its own original id as present — nothing to attach.
      if (r.tag !== 'grant' || typeof n !== 'string' || !n.startsWith('ID_') || r.attrs?.type === 'Alias' || have.has(n)) continue;
      for (const [packId, src] of partSourcesByPack) {
        if (packId === ownPackId) continue;
        const sib = src.byId.get(n);
        if (!sib) continue;
        const attached = partSiblingToEntry(sib, src.packName);
        recordSourceAttachment(n, packId);
        bundle.push(attached);
        have.add(n);
        queue.push(attached);
        added++;
        break;
      }
    }
  }
}

// ── Fetch + cache layer ──────────────────────────────────────

// Converted-bundle cache, keyed by root homebrew id. Snapshot seeding writes
// here too, which is what lets characters load when the pack is private,
// deleted, or the viewer isn't subscribed.
const homebrewBundleCache = new Map<string, EntryWithRules[]>();

/** 0.8.342: roots seeded from a save whose entry is part-imported (its root aliases its original CBLoader id). A save
 *  keeps only the pack elements the character uses (homebrewSnapshotEntries); the first resolve of such a root tops its
 *  bundle up from the live pack, so a pick made after reopening still finds its option. The value is the fill in flight. */
const seededPartRoots = new Map<string, Promise<void> | null>();

function aliasesOriginalId(bundle: EntryWithRules[], rootId: string): boolean {
  const root = bundle.find(e => e.internalId === rootId);
  return !!root?.rules?.some(r => r.tag === 'grant' && r.attrs?.type === 'Alias');
}

/** Seed converted entries from a character's saved homebrew snapshot. */
export function seedHomebrewCache(entries: EntryWithRules[]): void {
  // 0.8.342: grouped as saved — a part-imported root keeps the pack elements its bundle carried under their original
  // ids (grouping by id alone filed each under its own id, and a reopened class lost its features).
  const { byRoot, carrierOf } = groupSnapshotEntries(entries);
  for (const [rootId, group] of byRoot) {
    // Never clobber a fresher live fetch with snapshot data
    if (homebrewBundleCache.has(rootId)) continue;
    homebrewBundleCache.set(rootId, group);
    if (aliasesOriginalId(group, rootId)) seededPartRoots.set(rootId, null);
  }
  // A pick stored by an original id (a part class's build) is found in the bundle that carries it.
  for (const [id, rootId] of carrierOf) {
    if (homebrewBundleCache.get(rootId)?.some(e => e.internalId === id)) {
      recordSourceAttachment(id, parseHomebrewId(rootId)?.packId ?? rootId);
    }
  }
}

/** The live pack's part-imported elements a seeded bundle does not hold, added under their original ids; the save's
 *  own copies stand. An unreadable pack (private, deleted, offline) leaves the save's copy as it is. */
async function fillSeededPartBundle(rootId: string, bundle: EntryWithRules[]): Promise<void> {
  const parsed = parseHomebrewId(rootId);
  if (!parsed) return;
  try {
    const { listHomebrewEntries } = await import('../firebaseHomebrew.js');
    const siblings = await listHomebrewEntries(parsed.packId);
    const packName = bundle[0]?.specifics?.[HOMEBREW_MARKER] || 'Homebrew';
    const have = new Set(bundle.map(e => e.internalId));
    for (const sib of siblings) {
      if (!sib.sourceInternalId || sib.id === parsed.entryId || sib.category === 'overlay') continue;
      recordSourceAttachment(sib.sourceInternalId, parsed.packId);
      if (have.has(sib.sourceInternalId)) continue;
      bundle.push(partSiblingToEntry(sib, packName));
      have.add(sib.sourceInternalId);
    }
    registerOverlayEntries(parsed.packId, siblings);
  } catch { /* the save's copy stands */ }
}

/**
 * 0.8.342: the entries a save embeds for its homebrew roots. A homebrew entry's own bundle is saved whole, as before.
 * A part-imported root's bundle also carries every other element of its pack under the original ids (673 for Forgotten
 * Heroes: Scythe and Shroud, about 700 KB, which put one class close to Firestore's 1 MB document limit). Of those the
 * save keeps what the character uses: what the bundle's own entries grant, the picks the payload names (`used`), and
 * what those grant in turn. Each is marked with its root, so a reopened save files it back (groupSnapshotEntries).
 */
export function homebrewSnapshotEntries(ids: string[], used: ReadonlySet<string>): EntryWithRules[] {
  const out: EntryWithRules[] = [];
  const savedHomebrew = new Set<string>();
  for (const id of ids) {
    const rootId = id.split('#')[0];
    const bundle = homebrewBundleCache.get(rootId);
    if (!bundle) continue;
    const byId = new Map(bundle.map(e => [e.internalId, e] as const));
    const keep = new Set<string>();
    const queue: EntryWithRules[] = [];
    const visit = (e: EntryWithRules | undefined) => {
      if (!e || keep.has(e.internalId)) return;
      keep.add(e.internalId);
      queue.push(e);
    };
    for (const e of bundle) if (isHomebrewId(e.internalId) || used.has(e.internalId)) visit(e);
    while (queue.length > 0) {
      const e = queue.pop()!;
      for (const r of e.rules ?? []) {
        const n = r.attrs?.name;
        if (r.tag === 'grant' && typeof n === 'string' && r.attrs?.type !== 'Alias') visit(byId.get(n));
      }
    }
    for (const e of bundle) {
      if (!keep.has(e.internalId)) continue;
      if (isHomebrewId(e.internalId)) {
        if (savedHomebrew.has(e.internalId)) continue;
        savedHomebrew.add(e.internalId);
        out.push(e);
      } else {
        out.push({ ...e, [SNAPSHOT_ROOT_FIELD]: rootId } as EntryWithRules);
      }
    }
  }
  return out;
}

/** Every string a payload holds (and each part of a comma or pipe list), the snapshot itself excepted: the ids a
 *  save's picks name, for homebrewSnapshotEntries. */
export function payloadIdTokens(payload: unknown): Set<string> {
  const out = new Set<string>();
  const walk = (value: unknown, key: string) => {
    if (key === 'homebrewSnapshot') return;
    if (typeof value === 'string') {
      out.add(value);
      for (const part of value.split(/[,|]/)) if (part.trim()) out.add(part.trim());
    } else if (Array.isArray(value)) value.forEach(v => walk(v, key));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, k);
  };
  walk(payload, '');
  return out;
}

/** Read every cached entry for the given root ids (for snapshot building). */
export function getCachedHomebrewEntries(ids: string[]): EntryWithRules[] {
  const out: EntryWithRules[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const rootId = id.split('#')[0];
    for (const e of homebrewBundleCache.get(rootId) ?? []) {
      if (!seen.has(e.internalId)) {
        seen.add(e.internalId);
        out.push(e);
      }
    }
  }
  return out;
}

/** 0.8.349: the unleveled id grants a pre-0.8.347 copy carried (its feature ids, and a Powers id list) step aside for
 *  the official path's own leveled grants. */
function dropHealedIdGrants(bundle: EntryWithRules[], featureIds: string[], powers: string | null | undefined): void {
  const healedIds = new Set([...featureIds, ...(looksLikeIdList(powers) ? splitIdList(powers!) : [])]);
  bundle[0].rules = bundle[0].rules.filter(r => !(r.tag === 'grant' && !r.attrs?.Level
    && healedIds.has(String(r.attrs?.name ?? '').toUpperCase())));
}

/** 0.8.347: the official root's own grants — its features and powers, each at its level — come along verbatim, with
 *  the official entries they name. False when the official bundle could not be read (the copy stands as it is). */
async function attachPathTemplate(bundle: EntryWithRules[], templateSource: string): Promise<boolean> {
  try {
    const { loadEntryBundle } = await import('../api/interpreter.js');
    const official = await loadEntryBundle(templateSource);
    const root = official.find(e => e.internalId === templateSource);
    if (!root) return false;
    const have = new Set(bundle[0].rules.filter(r => r.tag === 'grant').map(r => String(r.attrs?.name ?? '')));
    for (const r of root.rules ?? []) {
      if (r.tag === 'grant' && !have.has(String(r.attrs?.name ?? ''))) bundle[0].rules.push(r);
    }
    const present = new Set(bundle.map(e => e.internalId));
    for (const e of official) {
      if (e.internalId !== templateSource && !present.has(e.internalId)) bundle.push(e);
    }
    return true;
  } catch { return false; /* the official bundle is unreachable — the copy still stands as text */ }
}

/**
 * 0.8.351 (B-HBW2, OWED-1105 item 34): pre-0.8.347 path / destiny copies whose bundle came from a SAVE (the snapshot a
 * character embeds — the delve seat's, a reader's who cannot open the pack, or the builder's before the pack loads)
 * while the compendium could not be reached to heal them: root id → the copy's name. The sheet says "re-save to
 * refresh". A root leaves this list the moment a later read heals it.
 */
export const stalePathCopies = ref<Record<string, string>>({});
/** Roots of seeded bundles already healed or found not to need it; and when an unreachable compendium may be asked again. */
let pathCopyChecked = new WeakSet<EntryWithRules[]>();
const pathCopyRetryAt = new Map<string, number>();

function noteStalePathCopy(rootId: string, name: string): void {
  pathCopyRetryAt.set(rootId, Date.now() + PATH_COPY_RETRY_MS);
  stalePathCopies.value = { ...stalePathCopies.value, [rootId]: name };
}

/**
 * 0.8.351 (B-RULES3, B-HBW2's leftover): a heal mid-session reaches everyone holding the copy, without a reload.
 *  - The interpreter's session cache (api/interpreter `bundleCache`) keeps its OWN array of a resolved bundle — the heal
 *    mutated only this module's copy, and the attached official entries never reached the interpreter's, so a seat or a
 *    builder kept the stale grants until the next page load. Listeners (the interpreter registers one) hear each heal
 *    and drop what they hold; the builder store watches `stalePathCopies` and reloads its path/destiny bundle.
 *  - Nothing asked again: the cached branch of resolveHomebrewBundle is the only caller of the heal, and the
 *    interpreter's cache meant it was never reached a second time. A stale copy is retried on a timer while it is the
 *    bundle this cache holds (every PATH_COPY_RETRY_MS, at most PATH_COPY_RETRY_LIMIT times).
 */
const PATH_COPY_RETRY_MS = 60_000;
const PATH_COPY_RETRY_LIMIT = 10;
const pathCopyHealListeners = new Set<(rootId: string) => void>();
const pathCopyRetryTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; tries: number }>();

/** Hear each seeded path copy healed in place (its root id). Returns an unsubscribe function. */
export function onPathCopyHealed(fn: (rootId: string) => void): () => void {
  pathCopyHealListeners.add(fn);
  return () => { pathCopyHealListeners.delete(fn); };
}

function announcePathCopyHealed(rootId: string): void {
  for (const fn of [...pathCopyHealListeners]) {
    try { fn(rootId); } catch { /* one bad listener must not block the rest */ }
  }
}

function scheduleStalePathCopyRetry(rootId: string, bundle: EntryWithRules[]): void {
  const prev = pathCopyRetryTimers.get(rootId);
  const tries = (prev?.tries ?? 0) + 1;
  if (prev) clearTimeout(prev.timer);
  if (tries > PATH_COPY_RETRY_LIMIT) { pathCopyRetryTimers.delete(rootId); return; }
  const timer = setTimeout(() => { void retryStalePathCopy(rootId, bundle); }, PATH_COPY_RETRY_MS);
  (timer as { unref?: () => void }).unref?.();
  pathCopyRetryTimers.set(rootId, { timer, tries });
}

async function retryStalePathCopy(rootId: string, bundle: EntryWithRules[]): Promise<void> {
  if (homebrewBundleCache.get(rootId) !== bundle || !stalePathCopies.value[rootId]) { pathCopyRetryTimers.delete(rootId); return; }
  pathCopyRetryAt.delete(rootId);
  await healSeededPathCopy(rootId, bundle);
}

/** Test seam: run every pending stale-copy retry now (as if its timer fired). */
export async function __retryStalePathCopiesNow(): Promise<void> {
  const pending = [...pathCopyRetryTimers.keys()];
  for (const rootId of pending) {
    const t = pathCopyRetryTimers.get(rootId);
    if (t) clearTimeout(t.timer);
    const bundle = homebrewBundleCache.get(rootId);
    if (bundle) await retryStalePathCopy(rootId, bundle);
  }
}

/** Does this bundle root look like a pre-0.8.347 copy that still carries its unleveled feature-id grants? */
function seededPathCopyNeedsHeal(root: EntryWithRules | undefined): root is EntryWithRules {
  if (!root || !isHomebrewId(root.internalId)) return false;
  if (root.elementType !== 'Paragon Path' && root.elementType !== 'Epic Destiny') return false;
  const sp = root.specifics ?? {};
  if ((sp['_Template Source'] ?? '').trim() || !looksLikeIdList(sp['Class Features'])) return false;
  const ids = new Set(splitIdList(sp['Class Features']));
  return (root.rules ?? []).some(r => r.tag === 'grant' && !r.attrs?.Level && ids.has(String(r.attrs?.name ?? '').toUpperCase()));
}

/** Heal a seeded (snapshot) bundle of a pre-0.8.347 copy in place, as a live read does — when the compendium answers.
 *  When it does not, the copy keeps the grants it was saved with and is listed in `stalePathCopies`. */
async function healSeededPathCopy(rootId: string, bundle: EntryWithRules[]): Promise<void> {
  if (pathCopyChecked.has(bundle)) return;
  const root = bundle.find(e => e.internalId === rootId) ?? bundle[0];
  if (!seededPathCopyNeedsHeal(root)) { pathCopyChecked.add(bundle); return; }
  const retryAt = pathCopyRetryAt.get(rootId);
  if (retryAt && Date.now() < retryAt) return;
  const category = root.elementType === 'Paragon Path' ? 'paragonPath' : 'epicDestiny';
  const inferred = await inferPathTemplateSourceStatus(
    { category, fields: root.specifics ?? {} } as Pick<FirestoreHomebrewEntry, 'category' | 'fields'>);
  const markStale = () => { noteStalePathCopy(rootId, root.name); scheduleStalePathCopyRetry(rootId, bundle); };
  if (inferred.status === 'unreachable') { markStale(); return; }
  if (inferred.status === 'none') { pathCopyChecked.add(bundle); return; }
  // If the official bundle cannot be read, the saved grants stay rather than leaving the copy with none.
  const kept = bundle[0].rules;
  dropHealedIdGrants(bundle, inferred.featureIds, root.specifics?.Powers);
  if (!(await attachPathTemplate(bundle, inferred.templateId))) { bundle[0].rules = kept; markStale(); return; }
  // The re-saved snapshot names its template, so nothing has to be inferred again.
  root.specifics = { ...(root.specifics ?? {}), '_Template Source': inferred.templateId };
  pathCopyChecked.add(bundle);
  pathCopyRetryAt.delete(rootId);
  const retry = pathCopyRetryTimers.get(rootId);
  if (retry) { clearTimeout(retry.timer); pathCopyRetryTimers.delete(rootId); }
  // 0.8.351 (B-RULES3): whoever holds an older array of this bundle drops it (before the stale list changes, so a
  // watcher of the list re-reads a fresh one).
  announcePathCopyHealed(rootId);
  if (stalePathCopies.value[rootId]) {
    const rest = { ...stalePathCopies.value };
    delete rest[rootId];
    stalePathCopies.value = rest;
  }
}

/**
 * Resolve a homebrew id to its interpreter bundle.
 * Cache → Firestore → labeled placeholder (never throws): a missing or
 * revoked pack must degrade to "missing homebrew", not a broken character.
 */
export async function resolveHomebrewBundle(id: string): Promise<EntryWithRules[]> {
  const rootId = id.split('#')[0];
  const cached = homebrewBundleCache.get(rootId);
  if (cached) {
    if (seededPartRoots.has(rootId)) {
      let fill = seededPartRoots.get(rootId);
      if (!fill) {
        fill = fillSeededPartBundle(rootId, cached);
        seededPartRoots.set(rootId, fill);
      }
      await fill;
      seededPartRoots.delete(rootId);
    }
    // 0.8.342: a pack imported after this bundle was built may define what its grants name.
    if (partSourcesByPack.size > 0 || partSourcesLoading) {
      await partSourcesReady(cached);
      attachCrossPackGrants(cached, parseHomebrewId(rootId)?.packId ?? '');
    }
    // 0.8.351 (B-HBW2): a bundle seeded from a save of a pre-0.8.347 path copy is healed here too, not only a live read.
    await healSeededPathCopy(rootId, cached);
    return cached;
  }

  const parsed = parseHomebrewId(rootId);
  if (!parsed) return [placeholderEntry(rootId)];

  try {
    const [{ getHomebrewEntry, getHomebrewPack }] = await Promise.all([
      import('../firebaseHomebrew.js'),
    ]);
    const read = await getHomebrewEntry(parsed.packId, parsed.entryId);
    if (!read) {
      const bundle = [placeholderEntry(rootId)];
      homebrewBundleCache.set(rootId, bundle);
      return bundle;
    }
    // 0.8.351 (B-HBW2): a plain custom weapon carries its official weapon's category and proficiency on its card
    // (utils/homebrewWeaponTie.ts) — the card the delve's weapon reads.
    const entry = await withOfficialWeaponTie(read).catch(() => read);
    let packName = 'Homebrew';
    try {
      const pack = await getHomebrewPack(parsed.packId);
      if (pack?.name) packName = pack.name;
    } catch { /* pack unreadable — keep generic label */ }
    const bundle = homebrewEntryToBundle(entry, packName);

    // "You can use <Power> as an encounter power" in a racial trait or class
    // feature grants the pack's own power of that name.
    await resolveByNameGrants(bundle, parsed.packId, packName);

    // A Grant row the author added in the rules editor names another homebrew entry by id (a theme granting the
    // pack's own power). Bring that entry along, like an official bundle carries its grant chain.
    await attachGrantedHomebrew(bundle, rootId);

    // 0.8.347 (LBfYWOB1vtCekiS0AseJ): a path or destiny started from an official one names it in
    // `_Template Source`; the official root's own grants — its features and powers, each at its level — come along
    // verbatim, with the official entries they name, so the copy plays like the original plus whatever is added.
    let templateSource = (entry.fields?.['_Template Source'] ?? '').trim();
    // 0.8.349 (the 0.8.347 owed item): a copy made BEFORE 0.8.347 has no `_Template Source`, only the official
    // feature ids left in its Features box — granted at the path's first level, without the official powers. The
    // official path those ids belong to is read off the compendium and the copy is treated as started from it; the
    // unleveled id grants step aside for the official ones, each at its level.
    if ((entry.category === 'paragonPath' || entry.category === 'epicDestiny') && !templateSource) {
      const inferred = await inferPathTemplateSourceStatus(entry);
      if (inferred.status === 'found') {
        templateSource = inferred.templateId;
        dropHealedIdGrants(bundle, inferred.featureIds, entry.fields?.Powers);
      } else if (inferred.status === 'unreachable') {
        noteStalePathCopy(rootId, entry.name);
      }
    }
    if ((entry.category === 'paragonPath' || entry.category === 'epicDestiny') && templateSource) {
      await attachPathTemplate(bundle, templateSource);
    }

    // Paragon paths / epic destinies auto-attach their powers: powers in the
    // same pack whose Class matches the path name are GRANTED at their level
    // (official paths grant fixed powers at 11/12/20 — they aren't picked).
    if ((entry.category === 'paragonPath' || entry.category === 'epicDestiny') && !entry.rules?.length) {
      try {
        const { listHomebrewEntries } = await import('../firebaseHomebrew.js');
        const siblings = await listHomebrewEntries(parsed.packId);
        const defaultLevel = entry.category === 'paragonPath' ? 11 : 21;
        for (const sib of siblings) {
          if (sib.category !== 'power') continue;
          if ((sib.className ?? '').toLowerCase() !== entry.name.toLowerCase()) continue;
          const powerBundle = homebrewEntryToBundle(sib, packName);
          bundle[0].rules.push({
            tag: 'grant',
            attrs: {
              name: powerBundle[0].internalId,
              type: 'Power',
              Level: String(sib.level ?? defaultLevel),
            },
          } as RuleNode);
          bundle.push(...powerBundle);
        }
      } catch { /* siblings unreadable — path still works without powers */ }
    }

    // Part-file imports: attach every OTHER part-imported entry in the pack
    // under its ORIGINAL internal-id. Part elements reference each other by
    // those ids (class grants its features, features grant powers, requires
    // checks) — with the siblings in the bundle, the grant walker resolves
    // the chains exactly like official content. Packs are small; the bundle
    // is cached per root.
    if (entry.sourceInternalId) {
      try {
        const { listHomebrewEntries } = await import('../firebaseHomebrew.js');
        const siblings = await listHomebrewEntries(parsed.packId);
        for (const sib of siblings) {
          if (!sib.sourceInternalId || sib.id === entry.id) continue;
          // Overlays never attach as entries — an entry under the official id
          // would shadow the official element in the resolver lookup.
          if (sib.category === 'overlay') continue;
          recordSourceAttachment(sib.sourceInternalId, parsed.packId);
          bundle.push(partSiblingToEntry(sib, packName));
        }
        registerOverlayEntries(parsed.packId, siblings);
      } catch { /* siblings unreadable — root still evaluates alone */ }
    }

    // 0.8.342: grants naming elements another of the user's packs defines (a class split across .part files).
    await partSourcesReady(bundle);
    attachCrossPackGrants(bundle, parsed.packId);

    homebrewBundleCache.set(rootId, bundle);
    return bundle;
  } catch {
    // Permission denied / offline — do NOT cache, a later snapshot seed or
    // retry may succeed.
    return [placeholderEntry(rootId)];
  }
}

/**
 * Resolve `$$BYNAME:<name>` grants against the pack's other entries.
 *
 * A racial trait that reads "You can use Quill Mending as an encounter
 * power" should grant the pack's own power of that name — authors reference
 * their content by name, not by the `homebrew:<pack>:<entry>` id they never
 * see. Names are matched case-insensitively within the SAME pack only.
 * A name with no match is dropped rather than left dangling: the trait text
 * still tells the player (and the DM) what the trait does.
 */
async function resolveByNameGrants(
  bundle: EntryWithRules[],
  packId: string,
  packName: string,
): Promise<void> {
  const wanted = new Set<string>();
  for (const e of bundle) {
    for (const r of e.rules) {
      const n = r.attrs?.name;
      if (r.tag === 'grant' && typeof n === 'string' && n.startsWith(GRANT_BY_NAME_PREFIX)) {
        wanted.add(n.slice(GRANT_BY_NAME_PREFIX.length).toLowerCase());
      }
    }
  }
  if (wanted.size === 0) return;

  const byName = new Map<string, string>();
  try {
    const { listHomebrewEntries } = await import('../firebaseHomebrew.js');
    for (const sib of await listHomebrewEntries(packId)) {
      const key = (sib.name ?? '').toLowerCase();
      if (!wanted.has(key) || byName.has(key) || sib.category === 'overlay') continue;
      const sibBundle = homebrewEntryToBundle(sib, packName);
      byName.set(key, sibBundle[0].internalId);
      bundle.push(...sibBundle);
    }
  } catch { /* pack unreadable — every by-name grant drops below */ }

  for (const e of bundle) {
    e.rules = e.rules.flatMap((r): RuleNode[] => {
      const n = r.attrs?.name;
      if (r.tag !== 'grant' || typeof n !== 'string' || !n.startsWith(GRANT_BY_NAME_PREFIX)) return [r];
      const id = byName.get(n.slice(GRANT_BY_NAME_PREFIX.length).toLowerCase());
      return id ? [{ ...r, attrs: { ...r.attrs, name: id } } as RuleNode] : [];
    });
  }
}

/**
 * 0.8.342 (pnalRjKbWYh8qmq1uXdO): a homebrew theme whose Grant row names the pack's own power
 * (`homebrew:<pack>:<entry>`, type Power) granted nothing the builder could show. Official bundles arrive with their
 * whole grant chain; a homebrew bundle held only its own entry, so the granted power had no entry to evaluate or to
 * name, and the sheet dropped it. Each homebrew id a bundle's grant nodes name is resolved (its own cache root, so the
 * sheet can name it) and its entries join the bundle. Roots being resolved are skipped, so two entries that grant
 * each other cannot loop. A missing or unreadable target attaches nothing; the grant stays on the character as before.
 */
const attachInFlight = new Set<string>();
export async function attachGrantedHomebrew(
  bundle: EntryWithRules[],
  rootId: string,
  resolve: (id: string) => Promise<EntryWithRules[]> = resolveHomebrewBundle,
): Promise<void> {
  const have = new Set(bundle.map(e => e.internalId));
  const wanted = new Set<string>();
  for (const e of bundle) {
    for (const r of e.rules ?? []) {
      const n = r.attrs?.name;
      if (r.tag !== 'grant' || typeof n !== 'string' || !isHomebrewId(n)) continue;
      const target = n.split('#')[0];
      if (target === rootId || have.has(n) || have.has(target) || attachInFlight.has(target)) continue;
      wanted.add(target);
    }
  }
  if (wanted.size === 0) return;
  attachInFlight.add(rootId);
  try {
    for (const id of wanted) {
      let sub: EntryWithRules[] = [];
      try { sub = await resolve(id); } catch { continue; }
      for (const e of sub) {
        if (have.has(e.internalId) || e.name === PLACEHOLDER_NAME) continue;
        bundle.push(e);
        have.add(e.internalId);
      }
    }
  } finally {
    attachInFlight.delete(rootId);
  }
}

const PLACEHOLDER_NAME = 'Missing homebrew content';

function placeholderEntry(rootId: string): EntryWithRules {
  return {
    internalId: rootId,
    name: 'Missing homebrew content',
    elementType: 'Homebrew',
    rules: [],
    specifics: {
      Description: 'This homebrew entry could not be loaded — the pack may have been deleted or made private. The character still works; ask the pack owner to re-share it.',
      [HOMEBREW_MARKER]: 'Unavailable',
    },
  };
}

/**
 * Resolve a homebrew id to the `/api/entries/:id` response shape, so display
 * consumers (VTT power cards, sheet detail modals, entry drawer, power card
 * studio) can treat homebrew like any compendium entry. Uses the raw
 * Firestore entry when readable, else falls back to the converted bundle
 * cache (snapshot-seeded), else a labeled placeholder.
 */
export async function getHomebrewEntryDetail(id: string): Promise<{
  entry: Record<string, unknown>;
  relationships: never[];
  enrichments: never[];
}> {
  const rootId = id.split('#')[0];
  const parsed = parseHomebrewId(rootId);
  let raw: FirestoreHomebrewEntry | null = null;
  if (parsed) {
    try {
      const { getHomebrewEntry } = await import('../firebaseHomebrew.js');
      raw = await getHomebrewEntry(parsed.packId, parsed.entryId);
    } catch { /* unreadable — snapshot fallback below */ }
  }
  // 0.8.351 (B-HBW2): the Equipment step, the sheet's weapon math and the delve's held-weapon cards read this — a plain
  // custom weapon arrives tied to the official weapon it is a kind of (utils/homebrewWeaponTie.ts).
  if (raw) { const r = raw; raw = await withOfficialWeaponTie(r).catch(() => r); }

  if (raw) {
    return {
      entry: {
        id: rootId,
        internalId: rootId,
        category: raw.category,
        name: raw.name,
        level: raw.level,
        tier: raw.tier,
        sourceBook: `Homebrew`,
        keywords: raw.keywords ?? [],
        actionType: raw.actionType,
        powerUsage: raw.powerUsage,
        powerType: raw.powerType,
        attackType: raw.attackType,
        attackTypeDetail: null,
        className: raw.className,
        displayText: raw.displayText,
        magicItemType: raw.magicItemType,
        rarity: raw.rarity,
        itemSlot: raw.itemSlot,
        goldCost: raw.goldCost,
        shortDescription: raw.shortDescription,
        printPrereqs: raw.printPrereqs,
        prereqs: raw.printPrereqs,
        flavor: raw.flavor,
        fields: raw.fields ?? {},
        description: raw.description ?? '',
        rulesText: raw.rulesText,
        isHomebrew: true,
      },
      relationships: [],
      enrichments: [],
    };
  }

  // Snapshot / cache fallback — specifics double as fields
  const cached = (homebrewBundleCache.get(rootId) ?? []).find(e => e.internalId === (id.includes('#') ? id : rootId))
    ?? homebrewBundleCache.get(rootId)?.[0];
  const specifics = cached?.specifics ?? {};
  return {
    entry: {
      id: rootId,
      internalId: rootId,
      category: 'homebrew',
      name: cached?.name ?? 'Missing homebrew content',
      fields: specifics,
      description: specifics.Description ?? '',
      powerUsage: specifics['Power Usage'] ?? null,
      actionType: specifics['Action Type'] ?? null,
      flavor: specifics.Flavor ?? null,
      keywords: [],
      rulesText: null,
      isHomebrew: true,
    },
    relationships: [],
    enrichments: [],
  };
}

/**
 * Evict a pack's converted bundles so the next resolve fetches live data.
 * Used by the "pack updated — refresh" flow in the builder.
 */
export function evictHomebrewPack(packId: string): void {
  const prefix = `${HOMEBREW_ID_PREFIX}${packId}:`;
  for (const key of [...homebrewBundleCache.keys()]) {
    if (key.startsWith(prefix)) homebrewBundleCache.delete(key);
  }
  for (const key of [...seededPartRoots.keys()]) {
    if (key.startsWith(prefix)) seededPartRoots.delete(key);
  }
  // Overlays and part sources re-register on the next load of the pack's entries
  overlaysByPack.delete(packId);
  partSourcesByPack.delete(packId);
}

/**
 * Check which of a character's snapshot packs have been updated since the
 * snapshot was taken. Unreadable packs are skipped (snapshot still serves).
 */
export async function findUpdatedPacks(
  packs: Array<{ id: string; name: string }>,
  snapshotAt: number | undefined,
): Promise<Array<{ id: string; name: string }>> {
  if (!snapshotAt || !packs?.length) return [];
  const { getHomebrewPack } = await import('../firebaseHomebrew.js');
  const updated: Array<{ id: string; name: string }> = [];
  await Promise.all(packs.map(async (p) => {
    try {
      const pack = await getHomebrewPack(p.id);
      const ts = (pack?.updatedAt as { seconds?: number } | undefined)?.seconds;
      if (ts && ts * 1000 > snapshotAt) updated.push({ id: p.id, name: pack?.name ?? p.name });
    } catch { /* not readable — keep using the snapshot */ }
  }));
  return updated;
}

/** Test hook: reset module cache. */
export function __clearHomebrewCache(): void {
  pathCopyChecked = new WeakSet();
  pathCopyRetryAt.clear();
  for (const t of pathCopyRetryTimers.values()) clearTimeout(t.timer);
  pathCopyRetryTimers.clear();
  stalePathCopies.value = {};
  homebrewBundleCache.clear();
  overlaysByPack.clear();
  sourceAttachments.clear();
  partSourcesByPack.clear();
  partSourcesLoading = null;
  seededPartRoots.clear();
}
