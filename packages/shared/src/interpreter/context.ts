/**
 * CharacterEvalContext factory and query helpers.
 *
 * The context is the accumulated character state that the interpreter
 * builds up as entries are evaluated in dependency order.
 */

import type { AbilityScores } from '../rules/types.js';
import { resolveTypedBonuses } from '../rules/bonusStacking.js';
import { isSkillMiscStat } from '../rules/itemProperties.js';
import { resolveMasterworkArmor } from '../rules/masterworkArmor.js';
import { isArmorProficient, isShieldProficient, isWeaponProficient, uncategorisedArmorProficient, type ProficiencyLookup } from '../rules/equipmentProficiency.js';
import { SKILL_ABILITY_MAP } from '../rules/constants.js';
import type { CharacterEvalContext, EquippedItem, EquipmentState } from './types.js';
import { checkWearing as checkWearingFn, checkNotWearing as checkNotWearingFn, checkRequires, leavesHandFree, heldWeaponNamed } from './requires-checker.js';

/**
 * Create a fresh evaluation context for a character at a given level.
 */
export function createContext(
  level: number,
  abilities?: Partial<AbilityScores>,
): CharacterEvalContext {
  const ctx: CharacterEvalContext = {
    level,
    raceName: null,
    className: null,
    hybridClassName: null,
    stats: new Map(),
    statBonuses: new Map(),
    grantedIds: new Set(),
    grantedNames: new Set(),
    grantedFeatNames: new Set(),
    pendingSelections: [],
    resolvedSelections: [],
    textProperties: new Map(),
    keyAbilityChannels: [],
    droppedIds: new Set(),
    droppedSelects: new Set(),
    replacements: [],
    modifications: [],
    abilities: {
      Str: abilities?.Str ?? 10,
      Con: abilities?.Con ?? 10,
      Dex: abilities?.Dex ?? 10,
      Int: abilities?.Int ?? 10,
      Wis: abilities?.Wis ?? 10,
      Cha: abilities?.Cha ?? 10,
    },
    equipment: {},
    trainedSkills: new Set(),
    featNames: new Set(),
    appliedEntries: [],
  };
  // "<Ability> modifier" stats must exist from the start so eager stat-ref
  // values ("+Strength modifier") resolve during evaluation.
  syncAbilityModifierStats(ctx);
  return ctx;
}

// ── Weapliment Resolution ────────────────────────────────────

/**
 * Resolve weapliment modifications — weapons that double as implements.
 *
 * Scans ctx.modifications for _ImplementEquiv, _ImplementAsClass,
 * _ImplementForPower, and _ImplementForClass entries. When a weapon
 * in ctx.equipment matches a modification target, mark it as also
 * being an implement (set implementType on the equipped item).
 *
 * This allows:
 * - wearing:implement:X checks to match weapons with _ImplementEquiv = X
 * - Implement-keyword power bonuses to use the weapon's enhancement bonus
 *
 * Call this after buildEquipmentState and after all entries are evaluated.
 */
export function resolveWeapliments(ctx: CharacterEvalContext): void {
  const { equipment, modifications } = ctx;
  // NOTE: no early return on empty modifications — the _WeaponsAsImplements
  // statadd pass at the bottom must run even when no modify rules exist.

  for (const mod of modifications) {
    if (!mod.field) continue;
    const field = mod.field;

    if (field === '_ImplementEquiv') {
      // "This weapon IS equivalent to implement type X"
      // target: weapon name or "this" (self-referencing magic item)
      // value: implement type (e.g., "Wand", "Holy Symbol", "Rod, Staff, Wand")
      if (!mod.value) continue;
      const implTypes = mod.value.split(',').map(s => s.trim().toLowerCase());

      if (mod.targetName === 'this') {
        applyImplToWeapon(equipment.mainHand, mod.sourceEntryId, implTypes, equipment);
        applyImplToWeapon(equipment.offHand, mod.sourceEntryId, implTypes, equipment);
      } else {
        applyImplByName(equipment.mainHand, mod.targetName, implTypes, equipment);
        applyImplByName(equipment.offHand, mod.targetName, implTypes, equipment);
      }
    }

    if (field === '_ImplementAsClass') {
      // "These weapons ARE implements for class X"
      // target: weapon internal ID (e.g., ID_FMP_WEAPON_30)
      // The class is determined by which entry granted this modification
      // For now: mark the weapon as a generic implement if equipped
      if (equipment.mainHand && equipment.mainHand.internalId === mod.targetName) {
        // 0.8.345 (zseqlZRf0FILnC7bxjMM — Staff of Defense's "+1 AC while wielding a staff"): a weapon the
        // class uses as an implement is the implement TYPE its weapon group names when the group is one — a
        // quarterstaff (Staff group) is the staff implement, so `wearing="implement:staff"` finds it. Other weapons
        // keep the generic marker as before.
        const groupType = (equipment.mainHand.weaponGroups ?? []).includes('staff') ? 'staff' : null;
        if (!equipment.mainHand.implementType) {
          equipment.mainHand.implementType = groupType ?? 'weapon-as-implement';
        }
        if (groupType && !(equipment.mainHand.implementTypes ?? []).includes(groupType)) {
          equipment.mainHand.implementTypes = [...(equipment.mainHand.implementTypes ?? []), groupType];
        }
        // Also set as the implement if no separate implement is equipped
        if (!equipment.implement) {
          equipment.implement = equipment.mainHand;
        }
      }
    }

    if (field === '_PowerstatKeywords' && mod.listAddition && mod.targetName && mod.targetName !== 'this') {
      // Feat-granted keyword adds naming a weapon (Eladrin Sword Wizardry:
      // your longswords are wand implements, wizard-scoped). Items' own
      // rules go through the raw-rule pass below instead.
      const implType = parseImplementKeyword(mod.listAddition, ctx);
      if (implType) {
        for (const item of [equipment.mainHand, equipment.offHand]) {
          if (item && item.name.toLowerCase().includes(mod.targetName.toLowerCase())) {
            markAsImplement(item, [implType], equipment);
          }
        }
      }
    }

    if (field === '_ImplementForClass' || field === '_ImplementForPower') {
      // These mark items as implements for specific classes/powers.
      // target: "this" (the item itself) OR a weapon NAME — Moonbow
      // Dedicate writes `modify Shortbow _ImplementForPower` and the
      // name-targeted form was ignored, so the shortbow never counted as
      // an implement (users' Skald). Promote a wielded weapon of
      // that name; it keeps its weapon groups, so group-scoped expertise
      // ("Bow group:attack") reaches implement attacks through it too.
      if (mod.targetName === 'this' && equipment.mainHand) {
        if (!equipment.implement) {
          equipment.implement = equipment.mainHand;
        }
      } else if (mod.targetName?.startsWith('ID_')) {
        // …or a weapon's INTERNAL ID. The Shaman's Totem Blade is written
        // this way: the class feature grants an Internal element carrying one
        // unscoped `_ImplementForPower` per light/heavy blade, targeted by id
        // (ID_FMP_WEAPON_19 = Longsword) — 34 of them, which is every named
        // blade in the corpus. Matched by NAME it reached none of them, so a
        // shaman's blade was never his implement anywhere.
        for (const item of [equipment.mainHand, equipment.offHand]) {
          if (item && item.internalId === mod.targetName) {
            markAsImplement(item, ['weapon-as-implement'], equipment);
          }
        }
      } else if (mod.targetName) {
        for (const item of [equipment.mainHand, equipment.offHand]) {
          // includes(), not exact equality: the wielded item is usually an
          // ENCHANTED composite ("Magic Shortbow +1"), which the exact match
          // rejected — Moonbow Dedicate only ever worked on mundane bows
          // (a user's Bard, round 2).
          if (item && item.name.toLowerCase().includes(mod.targetName.toLowerCase())) {
            markAsImplement(item, [mod.targetName.toLowerCase()], equipment);
          }
        }
      }
    }
  }

  // _PowerstatKeywords / WeaponEquiv live on the ITEM's own rule nodes, which
  // the safe-tag filter keeps out of ctx.modifications — read the raw rules
  // directly. _PowerstatKeywords adds implement-type keywords, class-source
  // scoped ("totem implement" requires=Primal on Unforgettable Cudgel, "holy
  // symbol implement" requires=Divine on Ioun-Blessed Symbols); WeaponEquiv is
  // the reverse weapliment — an implement wieldable as a standard weapon
  // ("mace:weapon" on Battle-Pact Rods / Iron Wands). Both were encoded in the
  // data (50 + 34 rules) but read by nothing until the 2026-08 W5 sweep.
  const seenItems = new Set<string>();
  for (const item of [equipment.mainHand, equipment.offHand, equipment.implement]) {
    if (!item?.rawRules || seenItems.has(item.internalId)) continue;
    seenItems.add(item.internalId);
    for (const n of item.rawRules) {
      if (n.tag !== 'modify') continue;
      const field = (n.attrs?.['Field'] ?? n.attrs?.['field'] ?? '').trim();
      const req = n.attrs?.['requires'] ?? n.attrs?.['Requires'];
      if (req && !checkRequires(req, ctx)) continue;
      if (field === '_PowerstatKeywords') {
        const implType = parseImplementKeyword(n.attrs?.['list-addition'] ?? '', ctx);
        if (implType) markAsImplement(item, [implType], equipment);
      } else if (field === '_ImplementForPower' || field === '_ImplementForClass') {
        // Bard's Songblade/Songbow: `modify name="this" _ImplementForPower
        // value="ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)"` lives on the
        // item's OWN rules, which the safe-tag filter keeps out of
        // ctx.modifications — so the mod-loop handling above only ever saw
        // feat-sourced forms and these weapliments were read by nothing
        // (a user's Bard). The value scopes the entitlement to a class:
        // promote only when this character has it, so a fighter holding a
        // songblade gains nothing.
        if (implementScopeMatches(n.attrs?.['value'] ?? '', ctx)) {
          markAsImplement(item, ['weapon-as-implement'], equipment);
        }
      } else if (field === 'WeaponEquiv') {
        // "<group-or-weapon-name>[:weapon]" — mace:weapon (Battle-Pact
        // Rods), self-referencing shield-weapons ("Dragontooth Shield
        // (heroic tier):weapon"), and bare weapon names (Boar Tusk Helm →
        // "Boar Tusk", Feral Armor → "Feral Armor Claw"). The client's
        // WEAPON_EQUIV_STATS table carries the named weapons' RAW stats.
        const v = (n.attrs?.['value'] ?? '').replace(/:weapon$/i, '').trim().toLowerCase();
        if (/^magic orb/.test(v)) {
          // Tome of Shadow: "can be used as a Magic Orb +4" — an implement
          // equivalence, not a weapon.
          markAsImplement(item, ['orb'], equipment);
        } else if (v) {
          item.weaponEquiv = v;
        }
      }
    }
  }

  // 0.8.345 (zseqlZRf0FILnC7bxjMM — Staff of Defense: "your wizard is supposed to gain a +1 AC bonus … The
  // AC bonus does not take effect"): a staff IS a quarterstaff (PHB p.? "Staff": the staff implement is a quarterstaff;
  // "Staff" is both a weapon group and an implement type), and the Wizard's data grants only the implement
  // PROFICIENCY — no rule marks the held quarterstaff as the implement, so a wizard whose staff sat in the weapon hand
  // (the common case: nothing in the implement slot) had no staff implement at all. `wearing="implement:staff"` found
  // nothing and the +1 never landed. A Staff-group weapon in either hand is the staff implement of a character
  // proficient with the staff implement; markAsImplement also makes it the implement when the slot is empty, so the
  // staff's own enhancement reaches implement attacks the way a slotted staff's does.
  if (ctx.grantedIds.has('ID_INTERNAL_PROFICIENCY_IMPLEMENT_PROFICIENCY_(STAFF)')) {
    for (const item of [equipment.mainHand, equipment.offHand]) {
      if (item && (item.weaponGroups ?? []).includes('staff') && !(item.implementTypes ?? []).includes('staff')) {
        markAsImplement(item, ['staff'], equipment);
      }
    }
  }

  // _WeaponsAsImplements (statadd on Monk, Assassin, their hybrids, and the
  // Noble Indoctrination feat — "Ki focuses, weapons with which you're
  // proficient"): the character can use wielded weapons as implements.
  // Promote equipped weapons so implement powers keep the weapon's
  // enhancement bonus and "ki focus implement" buckets can match. This was
  // encoded in the data but read by NOTHING — a user's "a monk
  // using their primary weapon with implement powers" ask.
  if ((ctx.stats.get('_WeaponsAsImplements') ?? 0) > 0) {
    for (const item of [equipment.mainHand, equipment.offHand]) {
      if (item && !item.implementType) {
        markAsImplement(item, ['ki focus'], equipment);
      }
    }
  }

  // Classes whose weapon-as-implement rule is class-card PROSE, not rules
  // data (an enchanted longsword drove Eldritch Strike's numbers
  // but Sword Burst had no enhancement at all): Swordmage "your blade"
  // (FRPG p.26 — enhancement + properties flow, proficiency bonus does
  // NOT, which the implement workup already models via proficiencyBonus 0),
  // Sorcerer "any dagger can function as a sorcerer implement" (PHB2
  // p.137; staffs already carry implement typing as items). Wielded
  // weapons in the listed groups promote exactly like _WeaponsAsImplements.
  // className substring match covers "Hybrid Swordmage" and synthetic
  // hybrid names.
  const CLASS_GROUP_IMPLEMENTS: Array<{ cls: string; groups: string[] }> = [
    { cls: 'swordmage', groups: ['light blade', 'heavy blade'] },
    { cls: 'sorcerer', groups: ['dagger'] },
  ];
  const classBlob = (ctx.className ?? '').toLowerCase();
  for (const { cls, groups } of CLASS_GROUP_IMPLEMENTS) {
    if (!classBlob.includes(cls)) continue;
    for (const item of [equipment.mainHand, equipment.offHand]) {
      if (!item || item.implementType) continue;
      const g = (item.weaponGroups ?? []).map(x => x.toLowerCase());
      // 0.8.361 (nMG2SnXcuTVeqQSkmjB7 — a sorcerer's Frost Weapon +1 dagger gave Acid Orb nothing): "dagger"
      // is a WEAPON, not a weapon group — a dagger's group is Light Blade — so the sorcerer's row matched no dagger
      // anyone equipped (the test fed it a made-up group). The weapon's own name is what the rule names: the base
      // row's name ("Dagger" under any enchantment), never a parrying dagger, which is another weapon.
      const base = String((item as { baseName?: string }).baseName ?? item.name ?? '').toLowerCase().replace(/\s*\+\d+\s*$/, '').trim();
      const matched = groups.filter(req => g.includes(req) || base === req || (/(?:^|\s)dagger$/.test(base) && req === 'dagger' && !/parrying/.test(base)));
      if (matched.length) markAsImplement(item, matched, equipment);
    }
  }

  // Weapons whose implement typing arrived pre-set from the _ImplementEquiv
  // SPECIFIC (buildEquipmentState — Shrieking Songbow's "Instrument"; no
  // rules node exists, so none of the passes above fire): finish the
  // weapliment promotion so implement powers pick the wielded weapon up.
  for (const item of [equipment.mainHand, equipment.offHand]) {
    if (item?.implementTypes?.length && !equipment.implement) {
      equipment.implement = item;
    }
  }
}

/** Does an item-own _ImplementForPower/_ImplementForClass value scope-match
 *  this character? Values list class ids and display names, comma-separated
 *  ("ID_FMP_CLASS_104,PP ID_FMP_CLASS_104(Bard)"). Class entry names land in
 *  grantedNames when evaluated; hybrid halves live in hybridClassName.
 *  Unscoped values match any wielder. (Known gap: subclass variants — a
 *  Skald never evaluates the Bard entry — will under-match; acceptable until
 *  a report proves otherwise.) */
function implementScopeMatches(value: string, ctx: CharacterEvalContext): boolean {
  const v = value.trim();
  if (!v) return true;
  const hybridHalves = (ctx.hybridClassName ?? '').split('|').map(s => s.trim()).filter(Boolean);
  for (const seg of v.split(',')) {
    const id = seg.match(/ID_[A-Z0-9_-]+/)?.[0];
    if (id && ctx.grantedIds.has(id)) return true;
    const name = seg.match(/\(([^)]+)\)/)?.[1]?.trim();
    if (!name) continue;
    if (ctx.grantedNames.has(name)) return true;
    if (hybridHalves.includes(name)) return true;
  }
  return false;
}

/** Parse a _PowerstatKeywords list-addition into an implement type:
 *  "holy symbol implement" → 'holy symbol'; "wand implement?ID_FMP_CLASS_9"
 *  scopes to the class after the '?' (checked via checkRequires). Returns
 *  null when it isn't an implement keyword or the scope isn't met. */
function parseImplementKeyword(addition: string, ctx: CharacterEvalContext): string | null {
  let add = addition;
  const q = add.indexOf('?');
  if (q >= 0) {
    const scope = add.slice(q + 1).trim();
    add = add.slice(0, q);
    if (scope && !checkRequires(scope, ctx)) return null;
  }
  const m = add.trim().match(/^(.*?)\s+implement$/i);
  return m?.[1] ? m[1].toLowerCase() : null;
}

/** Merge implement types onto a weapliment. implementType keeps the first
 *  (wearing:implement:X compatibility); implementTypes accumulates ALL so
 *  typed conditional buckets ("wand implement:attack") match any of them. */
function markAsImplement(
  item: import('./types.js').EquippedItem,
  implTypes: string[],
  equipment: import('./types.js').EquipmentState,
): void {
  if (!item.implementType) {
    item.implementType = implTypes[0];
  }
  item.implementTypes = [...new Set([...(item.implementTypes ?? []), ...implTypes])];
  if (!equipment.implement) {
    equipment.implement = item;
  }
}

function applyImplToWeapon(
  item: import('./types.js').EquippedItem | undefined,
  sourceEntryId: string,
  implTypes: string[],
  equipment: import('./types.js').EquipmentState,
): void {
  if (!item) return;
  markAsImplement(item, implTypes, equipment);
}

function applyImplByName(
  item: import('./types.js').EquippedItem | undefined,
  targetName: string,
  implTypes: string[],
  equipment: import('./types.js').EquipmentState,
): void {
  if (!item) return;
  if (item.name.toLowerCase().includes(targetName.toLowerCase())) {
    markAsImplement(item, implTypes, equipment);
  }
}

// ── Context Query Helpers ─────────────────────────────────────

/** Map full ability names to AbilityScores keys. */
const ABILITY_STAT_NAMES: Record<string, keyof AbilityScores> = {
  Strength: 'Str', Constitution: 'Con', Dexterity: 'Dex',
  Intelligence: 'Int', Wisdom: 'Wis', Charisma: 'Cha',
};

/**
 * Apply accumulated ability score modifiers from ctx.stats to ctx.abilities.
 *
 * All ability modifications in the data (racial bonuses, level 11/21 boosts,
 * player ability increases, epic destiny features) use statadd nodes targeting
 * ability names like "Strength", "Dexterity", etc. This function reads those
 * accumulated stat values and adds them to the context's ability scores.
 *
 * Call this after evaluating entries whose statadd effects should modify abilities.
 */
/**
 * Rebuild ability scores from base values + accumulated stat bonuses.
 * Idempotent — can be called multiple times safely. Resets to base
 * values stored in _baseAbilities, then adds current stat bonuses.
 */
export function applyAbilityBonuses(ctx: CharacterEvalContext): void {
  // Store base abilities on first call
  if (!(ctx as any)._baseAbilities) {
    (ctx as any)._baseAbilities = { ...ctx.abilities };
  }
  const base = (ctx as any)._baseAbilities as AbilityScores;

  for (const [statName, abilityKey] of Object.entries(ABILITY_STAT_NAMES)) {
    const bonus = ctx.stats.get(statName) ?? 0;
    ctx.abilities[abilityKey] = base[abilityKey] + bonus;
  }
  syncAbilityModifierStats(ctx);
}

/**
 * Publish the six `<Ability> modifier` stats ("Strength modifier" = +10 …)
 * from the current ctx.abilities. CB data references these by name — e.g.
 * Strong-Arm Tactics' skill substitution is
 * `statadd name="Intimidate" type="Ability" value="+Strength modifier"`.
 * Call whenever abilities change (createContext, applyAbilityBonuses, the
 * parity harness's ability pinning) so eager stat-ref resolution sees them.
 *
 * Known limit: a substitution that references an ability raised by an ITEM
 * resolves against the pre-item modifier (items fold in at the final
 * applyAbilityBonuses, after deferred-ref resolution). No corpus case yet.
 */
export function syncAbilityModifierStats(ctx: CharacterEvalContext): void {
  for (const [statName, abilityKey] of Object.entries(ABILITY_STAT_NAMES)) {
    ctx.stats.set(`${statName} modifier`, Math.floor((ctx.abilities[abilityKey] - 10) / 2));
  }
}

/**
 * Governing ability modifier for a skill, honoring Ability-typed pool entries
 * on the skill's own stat — the CB substitution idiom (Strong-Arm Tactics
 * puts an Ability-typed "+Str modifier" bonus on "Intimidate"; same-type
 * rules take the highest, so the substitute wins only when better). Mirrors
 * the Initiative composition the sheet already uses.
 */
export function getSkillAbilityMod(
  ctx: CharacterEvalContext,
  skill: string,
  baseAbilityKey: keyof AbilityScores,
): number {
  const base = Math.floor(((ctx.abilities[baseAbilityKey] ?? 10) - 10) / 2);
  const entries = (ctx.statBonuses.get(skill) ?? []).filter(b => b.type === 'ability' && !b.conditional);
  return entries.reduce((m, b) => Math.max(m, b.value), base);
}

/** Get the accumulated value of a stat (raw sum, no stacking).
 *  Floored: hybrid half-point values can leave a lone .5 (PHB3 rounds down). */
export function getStat(ctx: CharacterEvalContext, statName: string): number {
  return Math.floor(ctx.stats.get(statName) ?? 0);
}

/**
 * Get the properly-stacked value of a stat using typed bonus rules.
 * Same-type bonuses take highest (except untyped, which stack).
 * Conditional bonuses are included if their wearing/equipment condition
 * is currently met by the character's equipment state.
 */
export function getStackedStat(ctx: CharacterEvalContext, statName: string): number {
  const bonuses = ctx.statBonuses.get(statName);
  if (!bonuses || bonuses.length === 0) return 0;

  // Build active conditions from equipment state
  const activeConditions = withNamedWeaponGates(buildActiveConditions(ctx), bonuses, ctx);

  const resolved = resolveTypedBonuses(bonuses, activeConditions);
  return Math.floor(resolved.total);
}

/** A named-weapon gate (`wearing="weapon:HYRSAM FIDDLESTICK +1"`) cannot be listed ahead of time the way groups and
 *  armor types are: one holds when a held item is called that (heldWeaponNamed). Without this the Hyrsam Fiddle's
 *  shield bonus sat in the pool and never joined AC (0.8.318 review). */
function withNamedWeaponGates(
  active: Set<string>,
  bonuses: readonly import('../rules/types.js').TypedBonus[],
  ctx: CharacterEvalContext,
): Set<string> {
  for (const b of bonuses) {
    for (const part of (b.conditional ?? '').split(';').map(s => s.trim())) {
      if (active.has(part) || !/^wearing:weapon:[^,]*\s/i.test(part)) continue;
      if (heldWeaponNamed(part.slice('wearing:weapon:'.length), ctx)) active.add(part);
    }
  }
  return active;
}

/** Same resolution as getStackedStat, itemized for breakdown UIs (sheet
 *  "where does my AC come from" — Reddit launch thread).
 *  `suppressed` = bonuses that lost same-type stacking, shown so the reader
 *  learns WHY their second enhancement isn't counting. */
export function getStackedStatBreakdown(ctx: CharacterEvalContext, statName: string): {
  total: number;
  active: import('../rules/types.js').TypedBonus[];
  suppressed: import('../rules/types.js').TypedBonus[];
} {
  const bonuses = ctx.statBonuses.get(statName) ?? [];
  const resolved = resolveTypedBonuses(bonuses, withNamedWeaponGates(buildActiveConditions(ctx), bonuses, ctx));
  return { total: Math.floor(resolved.total), active: resolved.active, suppressed: resolved.suppressed };
}

/**
 * Build a set of active conditional strings from the current equipment state.
 * These map to the `conditional` field on TypedBonus objects.
 */
function buildActiveConditions(ctx: CharacterEvalContext): Set<string> {
  const active = new Set<string>();
  const eq = ctx.equipment;

  // Armor wearing conditions
  if (eq.armor) {
    const at = eq.armor.armorType?.toLowerCase() || '';
    active.add(`wearing:armor:${at}`);
    // Untyped armor (magic armor entries carry no Armor Type field) counts
    // as light — same rule as checkWearing; losing the light-armor ability
    // mod silently broke Int-AC classes (tracker DAhf2IHpD3bGvgHLrIu6).
    if (['cloth', 'leather', 'hide'].includes(at) || at === 'light' || at === '') active.add('wearing:armor:light');
    if (['chain', 'scale', 'plate', 'chainmail'].includes(at) || at === 'heavy') active.add('wearing:armor:heavy');
    active.add('wearing:armor:');
  } else {
    // No armor = light armor for AC purposes (cloth/no armor both allow ability mod to AC)
    active.add('wearing:armor:light');
  }

  // Shield
  if (eq.shield) active.add('wearing:armor:shield');

  // Weapon conditions
  if (eq.mainHand) {
    active.add('wearing:weapon:');
    for (const g of eq.mainHand.weaponGroups || []) active.add(`wearing:weapon:${g.toLowerCase()}`);
    if (eq.mainHand.isTwoHanded) active.add('wearing:weapon:two-handed');
    else active.add('wearing:weapon:one-handed');
    for (const p of eq.mainHand.weaponProperties || []) {
      // No 'wearing:DEFENSIVE:' — applyEquipmentBonuses is the Defensive property's one source (checkWearing).
      if (p.toLowerCase() === 'versatile' && !eq.offHand && !eq.shield) active.add('wearing:VERSATILE:');
    }
  }

  // Implement — the implement slot's item, and a weapon that is also an implement held in either hand (a wizard's
  // quarterstaff is a staff implement; a weapliment). 0.8.345 (zseqlZRf0FILnC7bxjMM): Staff of Defense's
  // `wearing="implement:staff"` found nothing when the staff sat in the weapon hand rather than the implement slot.
  if (eq.implement) {
    active.add(`wearing:implement:${eq.implement.implementType?.toLowerCase() || ''}`);
  }
  for (const held of [eq.mainHand, eq.offHand]) {
    if (!held) continue;
    for (const t of [held.implementType, ...(held.implementTypes ?? [])]) {
      if (t) active.add(`wearing:implement:${t.toLowerCase()}`);
    }
  }

  // Dual-wielding
  if (eq.mainHand && eq.offHand) {
    active.add('wearing:DUAL-WIELDING:');
  }

  // One magic item in one hand — CB's `wearing="offhand-magic item:<id>"`
  // (the Rhythm Blade gate; checkWearing reads the same form). The id is the
  // held item's or the enchantment composed onto it, as the data spells it.
  for (const [hand, item] of [['offhand-', eq.offHand], ['mainhand-', eq.mainHand]] as const) {
    for (const id of [item?.internalId, item?.enchantmentInternalId]) {
      if (id) active.add(`wearing:${hand}magic item:${id}`);
    }
  }
  for (const item of Object.values(eq)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    for (const id of [item.internalId, item.enchantmentInternalId]) {
      if (id) active.add(`wearing:magic item:${id}`);
    }
  }

  // Not-wearing (inverse conditions stored as "not-wearing:X")
  // 'weapon:unarmed' keys to the WIELDING hand only — a monk always keeps
  // the unarmed strike ready in the off hand, so an either-hand test would
  // never pass. Iron Soul's +1 shield AC (not-wearing="weapon:unarmed")
  // sat in the pool but never joined the total.
  const mainGroupsL = (eq.mainHand?.weaponGroups || []).map(g => g.toLowerCase());
  if (!eq.mainHand || !mainGroupsL.includes('unarmed')) active.add('not-wearing:weapon:unarmed');
  // S11 (E3): an Unarmed-group off-hand weapon (spiked gauntlet) leaves the hand free — see leavesHandFree.
  if ((!eq.offHand || leavesHandFree(eq.offHand)) && !eq.shield) active.add('not-wearing:SLOT:off hand');
  if (!eq.armor) active.add('not-wearing:armor:');
  // 0.8.339 (l5KIqZfT): Unarmored Agility's first half is `not-wearing="SLOT:Body"` — the body slot
  // empty. It was never in the set, so the feat gave nothing to a character in no armor at all.
  if (!eq.armor) active.add('not-wearing:SLOT:Body');
  const armorTypeL = eq.armor?.armorType?.toLowerCase() || '';
  if (!eq.armor || (!['chain', 'scale', 'plate'].includes(armorTypeL) && armorTypeL !== 'heavy')) {
    active.add('not-wearing:armor:heavy');
  }
  if (!eq.shield) active.add('not-wearing:armor:shield');

  return active;
}

export interface ComputedDefenses {
  ac: number;
  fortitude: number;
  reflex: number;
  will: number;
}

/**
 * Compute final defense values with proper typed bonus stacking.
 *
 * The Level 1 scaffolding entry sets up defenses via statadd nodes:
 *   Fort = 10 + half-level + max(STR mod, CON mod) + class + feat/item bonuses
 *   Ref  = 10 + half-level + max(DEX mod, INT mod) + class + feat/item bonuses
 *   Will = 10 + half-level + max(WIS mod, CHA mod) + class + feat/item bonuses
 *   AC   = 10 + half-level + [max(INT mod, DEX mod) if light armor] + class + armor/shield
 *
 * The ability mods use type="Ability" — the stacking engine has a
 * special case for 'ability' type that takes the single highest value,
 * implementing the "higher of two ability modifiers" rule.
 */
export function computeDefenses(ctx: CharacterEvalContext): ComputedDefenses {
  return {
    ac: getStackedStat(ctx, 'AC'),
    fortitude: getStackedStat(ctx, 'Fortitude Defense'),
    reflex: getStackedStat(ctx, 'Reflex Defense'),
    will: getStackedStat(ctx, 'Will Defense'),
  };
}

/**
 * Apply equipment-derived stat bonuses to the context.
 * Reads enhancement and armor bonuses from equipped items and adds them
 * as typed bonuses so they flow through the stacking engine.
 *
 * This uses XML-derived fields (Enhancement, Armor Bonus) from the item data.
 * Call AFTER buildEquipmentState() so equipment slots are populated.
 */
type AppliedEquipmentBonus = {
  value: number;
  type: import('../rules/types.js').BonusType;
  source: string;
  conditional: null;
};

export type EquipmentBonusObserver = (
  bonus: AppliedEquipmentBonus,
  item: EquippedItem,
  slot: keyof EquipmentState,
) => void;

export function applyEquipmentBonuses(
  ctx: CharacterEvalContext,
  observe?: EquipmentBonusObserver,
): void {
  const eq = ctx.equipment;
  const add = (
    stat: string,
    value: number,
    type: import('../rules/types.js').BonusType,
    source: string,
    item: EquippedItem,
    slot: keyof EquipmentState,
  ) => {
    const bonus = addStatBonus(ctx, stat, value, type, source);
    observe?.(bonus, item, slot);
  };

  // Armor: base AC from armor + enhancement bonus.
  //
  // Masterwork (PHB p.212): magic armor whose enhancement reaches a
  // masterwork type's printed Minimum Enhancement Value IS that masterwork
  // type and uses ITS armor bonus — the cost is already included in the
  // magic armor's. The official Character Builder did this automatically;
  // we did not, so +6 plate derived off plate's 8 instead of godplate's 14.
  //
  // The upgraded bonus REPLACES the base one rather than adding to it:
  // 'armor'-typed bonuses take-the-highest, so a second armor-typed term
  // would be suppressed and the upgrade would silently do nothing. One term,
  // named for the masterwork type, is also what the AC breakdown should read
  // ("Starleather (masterwork)") — the reader needs to see WHY the number
  // moved. resolveMasterworkArmor returns null when the suit already shows
  // that rung's bonus, which is what keeps a player's own masterwork pick
  // from being upgraded twice.
  //
  // internalId is what confines the upgrade to the PHB ladder the suit is
  // printed on. Category and armor bonus alone do NOT identify an armor:
  // Drowmesh and Inix Leather are Leather/AC 2 exactly like plain leather,
  // Rimefire Plate and Baazrag Bone are Plate/AC 8 exactly like plain plate,
  // and 38 such rows exist. Without the id they would be silently relabelled
  // as PHB masterworks and handed AC nobody printed.
  if (eq.armor) {
    const enhancement = eq.armor.enhancementBonus || 0;
    // 0.8.345 (IZdJpQNqP3IjXe9gHflw): under the inherent-bonus option the defense track is the enhancement
    // the suit's masterwork rung is read from (rules/inherentBonuses.ts) — the higher of it and the suit's own, so a
    // magic suit above the track keeps its rung and a plain suit climbs the ladder the option stands in for.
    const masterwork = resolveMasterworkArmor({
      internalId: eq.armor.internalId,
      category: eq.armor.armorType,
      armorBonus: eq.armor.armorBonus,
      enhancement: Math.max(enhancement, ctx.inherentArmorEnhancement ?? 0),
    });
    const armorBonus = masterwork?.armorBonus ?? eq.armor.armorBonus;
    if (armorBonus) {
      const source = masterwork
        ? `${masterwork.name} (masterwork)`
        : (eq.armor.name || 'Armor');
      add('AC', armorBonus, 'armor', source, eq.armor, 'armor');
    }
    if (enhancement) {
      add('AC', enhancement, 'enhancement', eq.armor.name || 'Armor', eq.armor, 'armor');
    }
    // 0.8.349 (yQP5aMeGCUlLZYIxcv60): armor you are not proficient with — "-2 penalty to attack rolls and to
    // Reflex" (Rules Compendium p.265; rules/equipmentProficiency). The attack half rides the all-attacks card bucket
    // (':attack', the channel a custom "+N to attack rolls" takes), so the sheet's cards, the save stamp's riders and
    // the delve seat all read it; the armor keeps its armor bonus.
    // 0.8.351 (B-RULES2): a row with no category (barding) is judged by its own `!Armor Proficiency ()` gate.
    const armorProficient = isArmorProficient(eq.armor.armorType, proficiencyLookup(ctx))
      ?? uncategorisedArmorProficient(eq.armor.rawRules, proficiencyLookup(ctx));
    if (armorProficient === false) {
      const src = `${eq.armor.name || 'Armor'} (not proficient)`;
      add('Reflex Defense', -2, 'untyped', src, eq.armor, 'armor');
      add(':attack', -2, 'untyped', src, eq.armor, 'armor');
    }
  }

  // Shield: shield bonus applies to AC AND Reflex (PHB shield rules).
  // The Reflex half was missing entirely — every shield user's Reflex ran
  // 1-2 low (caught by the .dnd4e parity corpus, Dwrf_Axe heavy shield).
  // 0.8.349: only with proficiency — "a shield provides no benefit to an adventurer who can't use it properly" (Rules
  // Compendium p.267). No penalty: the rule prints none, and no shield row carries one.
  if (eq.shield && isShieldProficient(eq.shield.armorType, proficiencyLookup(ctx)) !== false) {
    const shieldBonus = eq.shield.shieldBonus;
    const enhancement = eq.shield.enhancementBonus || 0;
    if (shieldBonus) {
      add('AC', shieldBonus, 'shield', eq.shield.name || 'Shield', eq.shield, 'shield');
      add('Reflex Defense', shieldBonus, 'shield', eq.shield.name || 'Shield', eq.shield, 'shield');
    }
    if (enhancement) {
      add('AC', enhancement, 'enhancement', eq.shield.name || 'Shield', eq.shield, 'shield');
      add('Reflex Defense', enhancement, 'enhancement', eq.shield.name || 'Shield', eq.shield, 'shield');
    }
  }

  // Neck item: enhancement bonus to Fortitude, Reflex, Will
  if (eq.neck?.enhancementBonus) {
    const bonus = eq.neck.enhancementBonus;
    const src = eq.neck.name || 'Neck';
    add('Fortitude Defense', bonus, 'enhancement', src, eq.neck, 'neck');
    add('Reflex Defense', bonus, 'enhancement', src, eq.neck, 'neck');
    add('Will Defense', bonus, 'enhancement', src, eq.neck, 'neck');
  }

  // Weapon: enhancement bonus to attack (for future use)
  if (eq.mainHand?.enhancementBonus) {
    add('attack rolls', eq.mainHand.enhancementBonus, 'enhancement', eq.mainHand.name || 'Weapon', eq.mainHand, 'mainHand');
  }

  // Defensive weapon property (PHB): wielding a defensive weapon in one hand
  // and another weapon in the other grants +1 to AC. UNTYPED to match CB's
  // observed math (parity Fighter_Assassin_21: it stacks with the Two-Weapon
  // Defense feat's shield-typed +1 — a shield-typed Defensive would be
  // suppressed and come out 1 low). AC only: the character's matching Reflex
  // bump turned out to be masterwork Feyleather's Armor-typed +1, which item
  // rule evaluation now applies. Parrying dagger is the canonical case.
  // 0.8.349 (sx2mVPasTnAAb8w5TZKJ): "…but you must be proficient with it" (AV p.8) — a parrying dagger or a
  // cutting wheel you are not proficient with gives nothing. A double weapon's other end is the same weapon: its
  // proficiency is the main hand's (rules/equipmentProficiency.isWeaponProficient; unknown stays as before).
  const lookup = proficiencyLookup(ctx);
  const proficientWith = (w: import('./types.js').EquippedItem) => {
    const sameWeapon = w === eq.offHand && eq.mainHand?.isDoubleWeapon ? eq.mainHand : w;
    return isWeaponProficient(sameWeapon.baseName ?? sameWeapon.name, sameWeapon.weaponCategory, lookup) !== false;
  };
  const isDefensive = (w?: import('./types.js').EquippedItem) =>
    !!w?.weaponProperties?.some(p => p.toLowerCase().includes('defensive')) && proficientWith(w!);
  const defensive = isDefensive(eq.offHand) ? eq.offHand : isDefensive(eq.mainHand) ? eq.mainHand : null;
  const otherHand = defensive === eq.offHand ? eq.mainHand : eq.offHand;
  if (defensive && otherHand && (otherHand.weaponGroups?.length ?? 0) > 0) {
    add('AC', 1, 'untyped', `${defensive.name} (defensive)`, defensive, defensive === eq.offHand ? 'offHand' : 'mainHand');
  }

  // Implement enhancement as readable STATS, so data rules can reference
  // them by name ("+Holy Symbol Enhancement" — Healer's Implement adds the
  // symbol's enhancement to surge healing; a user's epic cleric). The
  // stat-ref deferral pass re-reads these at finalize, after equipment.
  const impl = eq.implement ?? (eq.mainHand?.implementType ? eq.mainHand : undefined);
  const implEnh = impl?.enhancementBonus ?? 0;
  if (impl && implEnh > 0) {
    ctx.stats.set('Implement Enhancement', Math.max(ctx.stats.get('Implement Enhancement') ?? 0, implEnh));
    const types = [impl.implementType, ...(impl.implementTypes ?? [])]
      .filter(Boolean).map(t => String(t).toLowerCase());
    if (types.some(t => t.includes('holy symbol') || t.includes('symbol'))) {
      ctx.stats.set('Holy Symbol Enhancement', Math.max(ctx.stats.get('Holy Symbol Enhancement') ?? 0, implEnh));
    }
  }
}

/** The character's proficiencies as the non-proficiency rules read them: grants by id and name, plus the ones added
 *  by hand on the builder. */
function proficiencyLookup(ctx: CharacterEvalContext): ProficiencyLookup {
  return { grantedIds: ctx.grantedIds, grantedNames: ctx.grantedNames, extraNames: ctx.extraProficiencyNames };
}

function addStatBonus(ctx: CharacterEvalContext, stat: string, value: number, type: import('../rules/types.js').BonusType, source: string): AppliedEquipmentBonus {
  const existing = ctx.statBonuses.get(stat) || [];
  const bonus = { value, type, source, conditional: null } satisfies AppliedEquipmentBonus;
  existing.push(bonus);
  ctx.statBonuses.set(stat, existing);
  return bonus;
}

/**
 * Push a typed stat bonus into BOTH the raw stats sum and the typed
 * statBonuses pool — the same dual write the evaluator does for statadd
 * effects (evaluator.ts applyOneEffect 'stat_bonus'). Defenses read the
 * typed pool via getStackedStat (so same-type stacking resolves); skills /
 * initiative / speed / resistances read the raw stats sum. Used for
 * out-of-band bonuses like parsed item-property effects.
 */
export function pushTypedStatBonus(
  ctx: CharacterEvalContext,
  stat: string,
  bonus: { value: number; type: import('../rules/types.js').BonusType; source: string; conditional?: string | null },
): void {
  const existing = ctx.statBonuses.get(stat) || [];
  existing.push({ value: bonus.value, type: bonus.type, source: bonus.source, conditional: bonus.conditional ?? null });
  ctx.statBonuses.set(stat, existing);
  ctx.stats.set(stat, (ctx.stats.get(stat) ?? 0) + bonus.value);
}

/**
 * Finalize pass: re-resolve stat-ref-valued statadd bonuses.
 *
 * "+<Stat Name>" statadd values are resolved eagerly at node-evaluation time,
 * which goes stale when LATER nodes bump the referenced stat — the canonical
 * case is the tier-scaling defense feats (Great Fortitude / Iron Will /
 * Lightning Reflexes: accumulator +2, defense reads "+<accumulator>", then
 * "+1 requires Paragon Tier" / "+1 requires Epic Tier" AFTER the reference —
 * CB resolves refs lazily so ITS node order doesn't matter; ours did, leaving
 * the defense at +2 forever, tracker sv2dyhul0vWXXH8kzen3).
 *
 * Re-reads each recorded reference (same floor semantics as resolveValue's
 * stat_ref case) and applies the delta to BOTH the typed-pool bonus (in
 * place — the object is shared) and the raw stats sum. Iterates to a fixed
 * point (bounded) so chained refs settle. Idempotent: snapshots advance to
 * the final value each pass, so calling again is a no-op.
 *
 * Call AFTER all entry/equipment evaluation and revalidateWearingConditions,
 * BEFORE reading final stats. Wired into all three replay pipelines
 * (builder recompute, parity harness, golden replay).
 */
export function resolveDeferredStatRefs(ctx: CharacterEvalContext): void {
  const deferred = ctx._deferredStatRefs;
  if (!deferred || deferred.length === 0) return;

  // Accumulator stats feeding "+<Stat>" references obey 4e stacking at the
  // point of reference: Swordmage Warding's SAME-TYPED +1 and +3 entries
  // read as 3 (highest), never the raw sum's 4 (tracker
  // GIDrrNSz). Untyped accumulator entries still sum (Improved Defenses'
  // three +1s). Restack each referenced stat's raw slot from its typed
  // pool before the delta passes below re-read it — same treatment
  // restackSkillMisc gives skill Misc slots. Scope: CUSTOM feature stats
  // only. Reconciled channels ("Strength modifier" et al.) have raw-only
  // writers (syncAbilityModifierStats) their pools don't mirror —
  // restacking them starved Elemental Empowerment's deferred ability-mod
  // delta (store-flow net catch).
  const RESTACK_RECONCILED = new Set([
    'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense',
    'Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma',
    'Strength modifier', 'Constitution modifier', 'Dexterity modifier',
    'Intelligence modifier', 'Wisdom modifier', 'Charisma modifier',
    'Hit Points', 'Healing Surges', 'Speed', 'Initiative', 'Surge Value',
  ]);
  const refNames = new Set(deferred.map(r => r.refName));
  for (const name of refNames) {
    if (RESTACK_RECONCILED.has(name) || / (modifier|Misc)$/.test(name)) continue;
    const pool = ctx.statBonuses.get(name);
    if (pool && pool.length > 0) {
      ctx.stats.set(name, getStackedStat(ctx, name));
    }
  }

  // 0.8.351 (O-LEADERS — a user's hybrid warlord, 7WcnrZqHDahRkqzHIV0U / WaAyQCMNDjHQzH3krCr7): an accumulator restacked
  // above can itself take deferred ability-mod rows — Combat Leader's "+2" and Combat Commander's "+Charisma modifier" and
  // "+Intelligence modifier", all typed "Combat Leader" (one type: the highest counts). Each row's delta was added to the
  // raw slot on top of the restacked max, so a build whose Cha and Int modifiers both grew after 1st level read
  // max(2, 4, 2) + 2 + 1 = 7 where the rows say max(2, 6, 3) = 6 — the sheet's Combat Leader initiative one high. Such a
  // slot is restacked again from its (now updated) pool after each pass, before the references to it are re-read.
  const restackable = (name: string): boolean => refNames.has(name) && !RESTACK_RECONCILED.has(name) && !/ (modifier|Misc)$/.test(name) && (ctx.statBonuses.get(name)?.length ?? 0) > 0;
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const touched = new Set<string>();
    for (const rec of deferred) {
      // Skip records whose bonus was excised by revalidateWearingConditions
      // (46 wearing-conditional stat-ref statadds exist in the data — Agile
      // Tempest even combines wearing + an Epic Tier bump). Adjusting a
      // removed bonus would re-add its delta to the raw sum and silently
      // diverge raw from the typed pool. Identity check: the evaluator pushes
      // the SAME object into the pool, so includes() is exact.
      const pool = ctx.statBonuses.get(rec.stat);
      if (!pool || !pool.includes(rec.bonus)) continue;
      const final = Math.floor(ctx.stats.get(rec.refName) ?? 0);
      const delta = final - rec.snapshot;
      if (delta === 0) continue;
      rec.bonus.value += delta;                                   // typed pool (shared object)
      // Narrative-conditional bonuses never entered the raw sum (see
      // applyOneEffect) — adjust the pool only.
      if (!isNarrativeConditional(rec.bonus.conditional)) {
        ctx.stats.set(rec.stat, (ctx.stats.get(rec.stat) ?? 0) + delta); // raw sum
      }
      rec.snapshot = final;
      changed = true;
      if (restackable(rec.stat)) touched.add(rec.stat);
    }
    for (const name of touched) ctx.stats.set(name, getStackedStat(ctx, name));
    if (!changed) break;
  }
}

/**
 * Finalize pass: re-stack `<Skill> Misc` raw slots from the typed pool.
 *
 * Skill Misc contributions dual-write (pool + raw) like defenses, but the
 * sheet reads the RAW slot — a naive sum that never applies 4e stacking, so
 * two "+1 item to Acrobatics" sources gave +2 where same-type-takes-highest
 * says +1 (parity: kaeltor12 has Acrobat Boots equipped twice; CB says 2,
 * we said 3). Overwrites each pooled skill's raw slot with the stacked
 * resolution (conditionals gated against final equipment state).
 *
 * Skills with NO pool entries keep their raw value untouched — defensive
 * against any residual raw-only writer. Idempotent.
 *
 * Call AFTER revalidateWearingConditions + resolveDeferredStatRefs (both
 * adjust pool contents/values). Wired into all three replay pipelines.
 */
export function restackSkillMisc(ctx: CharacterEvalContext): void {
  for (const stat of ctx.statBonuses.keys()) {
    if (!isSkillMiscStat(stat)) continue;
    ctx.stats.set(stat, getStackedStat(ctx, stat));
  }
}

/**
 * Finalize pass: rewrite defense/Initiative ABILITY components from FINAL
 * ability scores.
 *
 * The Level 1 scaffolding writes "+ABILITYMOD(x)" Ability-typed bonuses onto
 * the four defenses (and Initiative) as EAGER reads. Ordering saves the
 * racial +2s and pair-pick increases (ability choices evaluate before Level
 * 1), but the Level 11/21 +1-to-alls, epic-destiny boosts, and item ability
 * raises all land AFTER the capture — every paragon/epic character's NADs ran
 * low, and the sheet breakdown showed the stale mods for both the winning and
 * suppressed ability (tracker m0E7kju47FFxet8uZkc6: Str 25 paying
 * +6 into Fortitude, Con 16 struck through at +1).
 *
 * Deferral can't fix this channel: the "<Ability> modifier" stats double mid-
 * finalize (Level 1's statadd accumulates onto the synced value until the
 * next syncAbilityModifierStats overwrites), so a delta re-read against them
 * over-corrects in the golden/parity orderings (see the statadd handler
 * note). This pass instead REWRITES each tagged bonus to
 * floor((final score − 10) / 2) — no reference stat, no delta chain,
 * idempotent — and keeps the raw sum in step (same narrative-conditional
 * guard as applyOneEffect / revalidateWearingConditions).
 *
 * Neither existing net could see the bug: parity pins ctx.abilities to CB's
 * final scores before evaluation (eager reads capture correct values), and
 * goldens stop at L11 with all-default 10s (11s have the same modifier).
 *
 * Call AFTER the final applyAbilityBonuses (so item-held ability raises are
 * folded) in all three pipelines — builder recompute, parity, golden.
 */
export function refreshAbilityModBonuses(ctx: CharacterEvalContext): void {
  const CHANNELS = [
    'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense', 'Initiative',
    // Same idiom, one channel over: surges/day = class base + Con mod, and
    // the Level 1 capture froze the mod (L21 odd-scores golden: 11 vs 12).
    // Parity's epic corpus (Frakk30) empirically confirms CB recomputes
    // surges from the CURRENT Con score.
    'Healing Surges',
    // A skill's Ability-typed entries (the scaffolding's own mod and the
    // Strong-Arm Tactics substitution) — the statadd handler tags them.
    ...Object.keys(SKILL_ABILITY_MAP),
  ];
  for (const stat of CHANNELS) {
    const pool = ctx.statBonuses.get(stat);
    if (!pool) continue;
    for (const b of pool) {
      const key = b.abilityRef as keyof AbilityScores | undefined;
      if (!key) continue;
      const score = ctx.abilities[key];
      if (typeof score !== 'number') continue;
      const mod = Math.floor((score - 10) / 2);
      const want = b.abilityRefNegated ? -mod : mod;
      const delta = want - b.value;
      if (delta === 0) continue;
      b.value = want;
      if (!isNarrativeConditional(b.conditional)) {
        ctx.stats.set(stat, (ctx.stats.get(stat) ?? 0) + delta);
      }
    }
  }
}

/**
 * Re-check wearing/not-wearing conditions on stat bonuses that were
 * accumulated BEFORE equipment state was populated.
 *
 * During the first evaluation pass, wearing conditions default to true
 * (because no equipment is set yet). After buildEquipmentState populates
 * the equipment slots, this function removes bonuses whose wearing
 * conditions no longer pass.
 *
 * Fixes: Swordmage Warding AC bonus showing when no blade is equipped,
 * and any other wearing-conditional stat bonuses.
 */
export function revalidateWearingConditions(ctx: CharacterEvalContext): void {
  for (const entry of ctx.appliedEntries) {
    for (const effect of entry.effects) {
      if (effect.type !== 'stat_bonus') continue;
      const { wearingReq, notWearingReq } = effect;
      if (!wearingReq && !notWearingReq) continue;

      // Re-check: does this bonus still pass now that equipment is set?
      // Only the core level-1 AC ability rule treats no armor as light.
      // Features requiring worn light armor (e.g. Canny Defense) do not.
      const wearingOk = !wearingReq
        || (!ctx.equipment.armor && wearingReq.toLowerCase().trim() === 'armor:light'
          && entry.entryId === 'ID_INTERNAL_LEVEL_1' && effect.stat === 'AC'
          && effect.bonus.type === 'ability'
          && (effect.bonus.abilityRef === 'Dex' || effect.bonus.abilityRef === 'Int'))
        || checkWearingFn(wearingReq, ctx);
      const notWearingOk = !notWearingReq
        || notWearingReq.split(';').map(v => v.trim()).filter(Boolean)
          .every(part => checkNotWearingFn(part, ctx));

      if (!wearingOk || !notWearingOk) {
        // Remove this bonus from stats + statBonuses. Narrative-conditional
        // bonuses never entered the raw sum (applyOneEffect) — subtracting
        // them here would doubly remove.
        if (!isNarrativeConditional(effect.bonus.conditional)) {
          const current = ctx.stats.get(effect.stat) ?? 0;
          ctx.stats.set(effect.stat, current - effect.bonus.value);
        }

        const bonuses = ctx.statBonuses.get(effect.stat);
        if (bonuses) {
          // Identity first: the evaluator pushes the SAME bonus object into
          // statBonuses, so indexOf removes exactly this effect's bonus.
          // Matching by (value, type, source) alone deleted the WRONG bonus
          // when siblings collided — the Level-1 AC rule carries six ability
          // statadds from one entry (dex/int wearing light, wis/cha wearing
          // zen, str/con wearing chi); with Int mod == Wis mod, removing the
          // unwearable zen bonus deleted the valid Int bonus instead and
          // silently cost light-armor characters their AC ability mod
          // (tracker DAhf2IHpD3bGvgHLrIu6, a user's reopen).
          let idx = bonuses.indexOf(effect.bonus);
          if (idx < 0) {
            idx = bonuses.findIndex(b =>
              b.value === effect.bonus.value &&
              b.type === effect.bonus.type &&
              b.source === effect.bonus.source &&
              (b.conditional ?? null) === (effect.bonus.conditional ?? null)
            );
          }
          if (idx >= 0) bonuses.splice(idx, 1);
        }
      }
    }
  }
}

/** Does this bonus carry a NARRATIVE condition ("against poison", "when
 *  bloodied") the engine can't verify? wearing:/not-wearing: segments were
 *  checked against real equipment state at eval time and don't count.
 *  Narrative-conditional bonuses live in the typed pool (reminder surfaces,
 *  conditional-defense notes) but must never fold into the raw stats sum —
 *  Opportune Reflexes' "+2 saves against ongoing damage" showed as a flat
 *  +2 on EVERY save in the VTT (quality-sweep W4, 2026-08-04). */
export function isNarrativeConditional(conditional: string | null | undefined): boolean {
  if (!conditional) return false;
  return conditional.split(';').map(s => s.trim()).filter(Boolean)
    .some(s => !/^(not-)?wearing:/.test(s));
}

/** Check if an internal ID has been granted. */
export function hasGrant(ctx: CharacterEvalContext, internalId: string): boolean {
  return ctx.grantedIds.has(internalId);
}

/** Check if a selection has been dropped. */
export function isDropped(ctx: CharacterEvalContext, selectId: string): boolean {
  return ctx.droppedSelects.has(selectId);
}

/** Get all pending selections of a specific type. */
export function getSelections(
  ctx: CharacterEvalContext,
  selectionType: string,
): CharacterEvalContext['pendingSelections'] {
  return ctx.pendingSelections.filter(s => s.selectionType === selectionType);
}

/** Get all grants of a specific type. */
export function getGrantsByType(
  ctx: CharacterEvalContext,
  targetType: string,
): string[] {
  // We need to look through applied entries' effects for grant effects matching the type
  const ids: string[] = [];
  for (const entry of ctx.appliedEntries) {
    for (const effect of entry.effects) {
      if (effect.type === 'grant' && effect.targetType === targetType) {
        ids.push(effect.targetId);
      }
    }
  }
  return ids;
}

/** A keyword restriction on which powers may fill a slot, parsed from filter
 *  tokens inside a select's category ("beast form", "!ID_FMP_CATEGORY_50"). */
export interface PowerSlotKeywordFilter {
  keyword: string;
  negate: boolean;
}

/** Category-id filter tokens translated to the power keyword they gate on.
 *  Only ids that appear in slot-shaped ($$CLASS-scoped) selects need mapping
 *  — survey: scripts/survey-keyword-power-selects.mjs. */
const POWER_CATEGORY_KEYWORDS: Record<string, string> = {
  'id_fmp_category_50': 'Beast Form', // Sentinel's at-will/daily exclusion
};

/** Translate filter tokens to keyword filters. Unmapped internal-id tokens
 *  are dropped rather than kept opaque — a slot with an unmatchable filter
 *  would show an empty picker, which is worse than a missing restriction. */
function parseKeywordFilterTokens(tokens: string[]): PowerSlotKeywordFilter[] {
  const filters: PowerSlotKeywordFilter[] = [];
  for (const raw of tokens) {
    if (!raw) continue;
    const negate = raw.startsWith('!');
    const body = negate ? raw.slice(1) : raw;
    const mapped = POWER_CATEGORY_KEYWORDS[body.toLowerCase()];
    if (mapped !== undefined) {
      filters.push({ keyword: mapped, negate });
    } else if (!/^id_/i.test(body)) {
      filters.push({ keyword: body, negate });
    }
  }
  return filters;
}

const POWER_USAGE_MAP: Record<string, string> = {
  'at-will': 'At-Will',
  'encounter': 'Encounter',
  'daily': 'Daily',
  'utility': 'Utility',
  // Essentials internal category IDs
  'id_internal_category_at-will': 'At-Will',
  'id_internal_category_encounter': 'Encounter',
  'id_internal_category_daily': 'Daily',
  'id_internal_category_utility': 'Utility',
};

/**
 * Get power slots from the context by examining select effects for Power type.
 * This replaces the hard-coded POWER_SLOT_LEVELS table.
 */
export function getPowerSelectionsFromContext(ctx: CharacterEvalContext): Array<{
  name?: string;
  usage: string;
  slotLevel: number;
  source: string;
  /** Restrictions on what may fill the slot (Druid's beast-form/non-beast
   *  at-wills). Consumed by the picker as a list filter; existing picks are
   *  never invalidated (free-edit philosophy). */
  keywordFilters?: PowerSlotKeywordFilter[];
  /** When a select-scoped modify changes the slot's effective usage
   *  (Bladesinger: Encounter-category picks used as Daily powers), `usage`
   *  is the EFFECTIVE usage and this is the category the picker should
   *  still list from. */
  pickUsage?: string;
  /** Either-usage slots ("$$CLASS,encounter|Augmentable At-Will,7" — the
   *  hybrid Psionic Augmentation picks): the slot lives under `usage` and
   *  the picker also lists these usages. */
  extraUsages?: string[];
  /** Cross-class feat/feature picks with an explicit class id in the
   *  category ("ID_FMP_CLASS_126,1,at-will,beast form" — Initiate of the
   *  Old Faith). The picker resolves the id via the client name map and
   *  scopes its fetch + list to that class. */
  classIdFilter?: string;
  /** 0.8.362 (zkYg1hhH): a pick from the class the character MULTICLASSES into
   *  ("$$MULTICLASS,encounter,7" — Paragon Multiclassing's encounter power of 7th level or lower at 11th level). The
   *  slot level is the highest level the pick may have; the picker lists that class's powers only and the pick is
   *  not a power swap (it does not spend a Novice / Acolyte / Adept Power trade). */
  multiclassPick?: true;
}> {
  const slots: Array<{
    name?: string; usage: string; slotLevel: number; source: string;
    keywordFilters?: PowerSlotKeywordFilter[]; pickUsage?: string;
    extraUsages?: string[]; classIdFilter?: string; multiclassPick?: true;
  }> = [];

  // The class's own named Power picks ("Power Daily 1", "Power Utility 2")
  // — what spellbook-paired selects pair AGAINST. Built from non-spellbook
  // selects so book picks can't validate each other.
  const liveSelectNames = new Set<string>();
  for (const s of ctx.pendingSelections) {
    if (s.selectionType === 'Power' && s.name && !s.spellbook) liveSelectNames.add(s.name);
  }

  for (const sel of ctx.pendingSelections) {
    if (sel.selectionType !== 'Power') continue;
    if (!sel.category) continue;
    // existing="true" selects choose among powers the character ALREADY
    // knows (Quickened Spellcasting) — a chooser, never a new-pick slot.
    if (sel.existing) continue;

    // Spellbook-paired selects (spellbook="Power Daily 15"): CB pairs each
    // book pick with a named class pick. A pair whose target is a LIVE
    // select is a genuine extra known-spell slot — the book holds two per
    // slot (Spellbook itself, Expanded Spellbook's third, Aerenal
    // Arcanist's extra utilities). A pair whose target only exists in the
    // REPLACE schedule (Power Daily 15/19/25/29) is the in-place upgrade
    // of an existing book pick, not a new slot — surfacing those handed a
    // L30 spellbook wizard 10 daily slots instead of 6.
    if (sel.spellbook && !liveSelectNames.has(sel.spellbook)) continue;

    // Parse category formats:
    //   "$$CLASS,encounter,3"                          — standard classes
    //   "$$CLASS,at-will,1"                            — standard classes
    //   "$$CLASS,ID_INTERNAL_CATEGORY_ENCOUNTER,1"     — Essentials class features
    //   "$$CLASS,ID_INTERNAL_CATEGORY_AT-WILL,1"       — Essentials class features
    //   "$$CLASS,beast form,at-will,1"                 — keyword-filtered (Druid; also
    //     "!beast form" negation, and Sentinel's trailing "!ID_FMP_CATEGORY_50")
    //   "ID_FMP_CLASS_FEATURE_2870"                    — cantrips (single category, no level)
    const parts = sel.category.split(',').map(s => s.trim());
    if (parts.length < 3) continue;

    // "$$NOT_CLASS,at-will,1" — a pick from ANOTHER class's list (Half-Elf
    // Dilettante, Broad Dilettante, Religious Dabbler, Student of the
    // Gods). These are feature-bound choices resolved through the granting
    // feature's own picker, and their usage is overridden by the feature
    // (Dilettante's at-will is used as an encounter power). Surfacing them
    // as generic slots handed out a free extra at-will (Discord repro:
    // half-elf cleric showed three At-Will slots).
    if (parts[0].toUpperCase() === '$$NOT_CLASS') continue;

    let usage: string | undefined;
    let level = parseInt(parts[2], 10);
    let keywordFilters: PowerSlotKeywordFilter[] = [];
    let classIdFilter: string | undefined;
    const multiclassPick = parts[0].toUpperCase() === '$$MULTICLASS';

    let extraUsages: string[] | undefined;
    if (!isNaN(level)) {
      // Positional shape "…,usage,level[,filter…]" — trailing tokens are
      // filters (Sentinel's "$$CLASS,daily,1,!ID_FMP_CATEGORY_50").
      // Pipe-separated usage = either-usage slot ("encounter|Augmentable
      // At-Will", the hybrid Psionic Augmentation levels): the raw compound
      // string used to become the usage verbatim, so the slot landed in a
      // group no picker tab renders — hybrid psionic characters simply
      // never saw their 7/13/17/23/27 picks (Reddit).
      const usageToks = parts[1].split('|').map(t => t.trim());
      const mapTok = (t: string) =>
        POWER_USAGE_MAP[t.toLowerCase()] ?? (/at.?will/i.test(t) ? 'At-Will' : undefined);
      if (usageToks.length > 1 && usageToks.every(t => mapTok(t) !== undefined)) {
        const mapped = usageToks.map(t => mapTok(t)!) ;
        usage = mapped[0];
        extraUsages = [...new Set(mapped.slice(1).filter(u => u !== mapped[0]))];
        if (extraUsages.length === 0) extraUsages = undefined;
      } else {
        usage = POWER_USAGE_MAP[parts[1].toLowerCase()] || parts[1];
      }
      keywordFilters = parseKeywordFilterTokens(parts.slice(3));
    } else if (parts[0].toUpperCase() === '$$CLASS') {
      // Positional parse failed: filter tokens can sit BETWEEN the class
      // token and usage/level ("$$CLASS,beast form,at-will,1" — the Druid's
      // three at-will selects; "$$CLASS,ID_INTERNAL_CATEGORY_AT-WILL,
      // !ID_FMP_CATEGORY_50,1" — Sentinel). Token-classify: one usage token,
      // one numeric level, everything else a filter. These were previously
      // dropped outright — a Druid showed ONE at-will slot instead of three
      // (Discord repro: 2026-07-23).
      // Non-$$CLASS categories stay feature-bound (wizard tomes' extra
      // dailies, Initiate of the Old Faith, Martial Adaptation's "$$LEVEL")
      // and never surface as generic slots.
      level = NaN;
      const filterTokens: string[] = [];
      for (const tok of parts.slice(1)) {
        const mapped = POWER_USAGE_MAP[tok.toLowerCase()];
        if (usage === undefined && mapped !== undefined) { usage = mapped; continue; }
        if (isNaN(level) && /^\d+$/.test(tok)) { level = parseInt(tok, 10); continue; }
        filterTokens.push(tok);
      }
      if (usage === undefined || isNaN(level)) continue;
      keywordFilters = parseKeywordFilterTokens(filterTokens);
    } else if (/^id_fmp_class_\d+$/i.test(parts[0]) && /^id_fmp_feat_/i.test(sel.sourceEntryId ?? '')) {
      // FEAT-sourced only: the same category shape on ITEMS (wizard tomes'
      // extra dailies) and class features stays feature-bound — surfacing
      // those is a separate, deliberate decision (guarded by unit net).
      // Cross-class pick bound to an explicit class id — "ID_FMP_CLASS_126,
      // 1,at-will,beast form" (Initiate of the Old Faith: one druid beast-
      // form at-will, used as an encounter power via the sibling usage
      // modify). These were dropped with the other non-$$CLASS categories,
      // so the feat never offered its pick (Reddit). Same
      // token-classification as the $$CLASS fallback above.
      classIdFilter = parts[0].toUpperCase();
      level = NaN;
      const filterTokens: string[] = [];
      for (const tok of parts.slice(1)) {
        const mapped = POWER_USAGE_MAP[tok.toLowerCase()];
        if (usage === undefined && mapped !== undefined) { usage = mapped; continue; }
        if (isNaN(level) && /^\d+$/.test(tok)) { level = parseInt(tok, 10); continue; }
        filterTokens.push(tok);
      }
      if (usage === undefined || isNaN(level)) continue;
      keywordFilters = parseKeywordFilterTokens(filterTokens);
    } else {
      continue;
    }

    // Select-scoped usage modify: a sibling
    //   modify Field="Power Usage" value="Daily" select="Level 1 Daily 1"
    // changes what the pick BECOMES without changing what it's picked FROM
    // (Bladesinger's spellbook dailies are wizard Encounter spells used
    // once per day). Surface the effective usage on the slot and keep the
    // original as pickUsage so pickers list the right spells.
    let pickUsage: string | undefined;
    if (sel.name) {
      const usageMod = ctx.modifications.find(m =>
        m.selectTarget === sel.name && m.field.trim() === 'Power Usage' && m.value);
      if (usageMod && usageMod.value !== usage) {
        pickUsage = usage;
        usage = usageMod.value;
      }
    } else if (classIdFilter) {
      // Unnamed cross-class selects pair with their sibling usage modify by
      // SOURCE ENTRY (Initiate of the Old Faith's modify carries no select
      // attr) — scoped to classIdFilter slots so existing behavior is
      // untouched.
      const usageMod = ctx.modifications.find(m =>
        !m.selectTarget && m.sourceEntryId === sel.sourceEntryId
        && m.field.trim() === 'Power Usage' && m.value);
      if (usageMod && usageMod.value !== usage) {
        pickUsage = usage;
        usage = usageMod.value;
      }
    }

    const count = sel.count || 1;
    for (let i = 0; i < count; i++) {
      slots.push({
        name: sel.name,
        usage,
        slotLevel: level,
        source: sel.sourceEntryName,
        ...(keywordFilters.length > 0 ? { keywordFilters } : {}),
        ...(pickUsage ? { pickUsage } : {}),
        ...(extraUsages ? { extraUsages } : {}),
        ...(classIdFilter ? { classIdFilter } : {}),
        ...(multiclassPick ? { multiclassPick: true as const } : {}),
      });
    }
  }

  return slots;
}

/**
 * Get feat slot count from the context by counting Feat selections.
 * This replaces the hard-coded FEAT_LEVELS table.
 */
export function getFeatSlotCountFromContext(ctx: CharacterEvalContext): number {
  return ctx.pendingSelections
    // Category-restricted Feat selects are feature-bound picks (Ritual
    // Casting), not general slots a user may fill with any feat. Defaulted
    // ones auto-resolve in the evaluator and never reach here; defensive
    // filter for any un-defaulted stragglers.
    .filter(s => s.selectionType === 'Feat' && !s.category)
    .reduce((sum, s) => sum + s.count, 0);
}

/**
 * Get individual feat slots with the level they were granted at.
 * Used for slot-level prereq checking — a feat's prereqs should be evaluated
 * at the level the slot was earned, not the character's current level.
 *
 * Returns one entry per slot, sorted by level ascending. Slots without a
 * known level (e.g., racial bonus feats from Human) get level=1 by default.
 */
export function getFeatSlotsFromContext(ctx: CharacterEvalContext): Array<{
  slotLevel: number;
  sourceEntryId: string;
  sourceEntryName: string;
}> {
  const slots: Array<{ slotLevel: number; sourceEntryId: string; sourceEntryName: string }> = [];
  for (const sel of ctx.pendingSelections) {
    if (sel.selectionType !== 'Feat' || sel.category) continue; // categorized = feature-bound, not a general slot
    const level = sel.grantedAtLevel ?? 1;
    for (let i = 0; i < sel.count; i++) {
      slots.push({
        slotLevel: level,
        sourceEntryId: sel.sourceEntryId,
        sourceEntryName: sel.sourceEntryName,
      });
    }
  }
  return slots.sort((a, b) => a.slotLevel - b.slotLevel);
}

/**
 * Get power replacement schedule from the context.
 * This replaces the hard-coded POWER_REPLACEMENT_LEVELS table.
 */
export function getPowerReplacementsFromContext(ctx: CharacterEvalContext): Array<{
  name?: string;
  powerswap: string;
  sourceEntryId: string;
  /** The replace node's own Level attr — the level the swap is offered at
   *  (Update 1 S11, E5: the psionic classes' "Power At-Will 7/13/17/23/27"
   *  swaps carry it; the schedule-driven slot level reads it). */
  level?: number;
}> {
  return ctx.replacements
    .filter(r => r.powerswap && !r.retrain)
    .map(r => ({
      name: r.name,
      powerswap: r.powerswap!,
      sourceEntryId: r.sourceEntryId,
      ...(r.level !== undefined ? { level: r.level } : {}),
    }));
}
