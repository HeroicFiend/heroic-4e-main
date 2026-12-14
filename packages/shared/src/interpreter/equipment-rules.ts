/**
 * Equipment rule evaluation — run the data-driven interpreter over equipped
 * items' rule nodes so category grants, text properties, and (eventually)
 * other effects fire.
 *
 * History: originally the store only populated EquipmentState field data
 * and called applyEquipmentBonuses() for a hardcoded set of stat bonuses
 * (armor AC, neck defenses, weapon enhancement). Rule nodes on weapons
 * and magic items were never evaluated, which meant:
 *   - A Dagger or Shortsword never granted `WearingOffHandLightBlade`, so
 *     the Light Blade Expertise feat's `+1 attack rolls requires="WearingOffHandLightBlade"`
 *     never triggered.
 *   - A Handaxe never granted `WearingOffHandAxe`, so the Off-Hand Axe
 *     feat's `+2 damage` never triggered.
 *   - Double weapons couldn't properly emit their off-hand category grant.
 *   - Homebrew magic items with grant rules had no effect.
 *
 * This helper closes that gap. It processes `grant` and `textstring` nodes
 * from equipped items — intentionally SKIPPING `statadd` to avoid double-
 * applying enhancement / armor / set-count bonuses that applyEquipmentBonuses
 * and computeActiveItemSets already handle. A future iteration can expand
 * to statadd with a blocklist of already-handled stats.
 */

import { isAlwaysActiveItemKind } from '../rules/alwaysActiveItems.js';
import { isNonProficiencyGate } from '../rules/equipmentProficiency.js';
import type { RuleNode } from '../types.js';
import type {
  CharacterEvalContext,
  EntryWithRules,
  EquippedItem,
  EquipmentState,
} from './types.js';
import { evaluateEntry } from './evaluator.js';
import { checkRequires } from './requires-checker.js';
import { isSkillMiscStat } from '../rules/itemProperties.js';
import { SKILL_ABILITY_MAP } from '../rules/constants.js';

/**
 * Which rule tags are safe to evaluate from equipped items.
 *
 * - `grant` — the main reason we're here. Fires category grants like
 *   `WearingOffHandLightBlade` that other entries' `requires` checks read.
 * - `textstring` — some items set text properties (rarely used but harmless).
 * - `statadd` — ONLY for `<Skill> Misc` targets (see isItemSafeStatadd).
 *   Skill statadds are covered by NEITHER applyEquipmentBonuses (defenses/
 *   enhancement only) nor the property-text parser when the property is
 *   dynamic ("equal to the armor's enhancement bonus" — Sylvan Armor's
 *   Athletics/Stealth were silently dropped, parity Fighter_Assassin_21).
 *   Where property text ALSO parses (Acrobat Boots), both land in the typed
 *   pool as 'item' and restackSkillMisc take-highest dedups the double-apply.
 *
 * Intentionally NOT included:
 * - `statadd` on any other stat — would double-apply enhancement/armor/
 *   set-count bonuses that applyEquipmentBonuses + computeActiveItemSets
 *   already cover.
 * - `modify` — already consumed by extractAlternateSlot, resolveWeapliments, etc.
 * - `select`, `replace`, `drop` — not meaningful on items.
 */
const ITEM_SAFE_TAGS = new Set<RuleNode['tag']>(['grant', 'textstring']);

const NON_AC_DEFENSES = new Set(['Fortitude Defense', 'Reflex Defense', 'Will Defense']);

/** Item/enchant statadds that feed the CARD MATH channels — safe because
 *  applyEquipmentBonuses never touches conditional buckets or fold stats:
 *  - "<conds>:attack|damage(Source)"  → conditional bucket (paren stripped)
 *  - "Damage Rolls(Source)" (no cond) → universal fold — Staff of Ruin's
 *    "+6 item bonus to damage rolls" lived here and NEVER applied
 *    (a user's build finally proved it: the +6 was in no card's terms)
 *  - plain "attack/damage rolls" WITH a condition → conditional fold
 *    (renders as a reminder chip; the parsed-property toggle stays the
 *    opt-in for folding it, so nothing double-applies) */
function itemCardStatName(n: RuleNode): string | null {
  if (n.tag !== 'statadd') return null;
  // Superior-implement bonuses (Energized, Deadly, …) already flow through
  // the wield-properties channel — admitting their bucket rules here would
  // double-apply (Mindwarp staff's Energized +4 was the proof case).
  if ((n.attrs?.type ?? '').toLowerCase() === 'superior implement') return null;
  const name = n.attrs?.name ?? '';
  const bucket = name.match(/^(.+:(?:attack|damage))\(.+\)$/i);
  if (bucket) return bucket[1];
  const fold = name.match(/^(attack|damage) rolls\(.+\)$/i);
  if (fold) return `:${fold[1].toLowerCase()}`;
  if (/^(attack|damage) rolls$/i.test(name) && n.attrs?.condition) {
    return `:${name.toLowerCase().startsWith('attack') ? 'attack' : 'damage'}`;
  }
  // Bare `Damage` with a condition — Helm of Exemplary Defense's "+2 with
  // opportunity attacks", the Pelor's Sun Blessing family (quality-sweep
  // 2026-08-02). Same conditional-fold channel as "damage rolls".
  if (/^damage$/i.test(name) && n.attrs?.condition) {
    return ':damage';
  }
  // Healing channel (2026-08-03): plain 'Healing' (Healer's
  // Brooch) and '<scope>:healing' buckets (Holy Healer's Weapon's
  // "Healing Word:healing") feed the healing-power card lines; nothing
  // else consumes them, so there's no double-apply to guard against.
  if (/^healing$/i.test(name) || /:healing$/i.test(name)) {
    return name;
  }
  return null;
}

/** The data's bare short forms are the same stats: CB files "Reflex Defense" with `<alias name="Reflex" />`
 *  (statadd.ts aliases them for every element). On items they are the Hyrsam Fiddle's Reflex twin of its AC rule
 *  and Predator Armor's beast-form Fortitude/Will — admitted under their own gates like any Fort/Ref/Will item
 *  rule, so an item's two halves count together or not at all (the fiddle counted its AC and dropped its Reflex). */
const SHORT_DEFENSE_NAMES: Record<string, string> = {
  Fortitude: 'Fortitude Defense', Reflex: 'Reflex Defense', Will: 'Will Defense',
};

/** 0.8.342 (the Hexblade's pact weapon): every magic rod and wand carries `Offhand Implement Bonus +N`, its
 *  enhancement written as a stat of its own, and the pact-weapon features read it — "Your pact weapon shares your
 *  implement's enhancement bonus" is `ID_WOG_HEXBLADE_TRAIT_WEAPON_2:attack, off-hand enhancement,
 *  +Offhand Implement Bonus` (and :damage). The item filter dropped the stat, so the reference read 0 and the blade
 *  swung without the rod's +3. Nothing else reads the stat; applyEquipmentBonuses never touches it. */
function isOffhandImplementBonus(n: RuleNode): boolean {
  return n.tag === 'statadd' && (n.attrs?.name ?? '').trim().toLowerCase() === 'offhand implement bonus'
    && /^\+?\d+$/.test((n.attrs?.value ?? '').trim());
}

function isItemSafeStatadd(n: RuleNode): boolean {
  if (n.tag !== 'statadd') return false;
  // 0.8.349: the armor rows' "-2 attack rolls / -2 Reflex Defense" gated `!Armor Proficiency (…)` are decided by
  // rules/equipmentProficiency from the row's Armor Category (applyEquipmentBonuses) — the Reflex half used to be
  // admitted here as well, and six rows gate on a name no grant carries.
  if (isNonProficiencyGate(n.attrs?.requires)) return false;
  const name = n.attrs?.name ?? '';
  if (isSkillMiscStat(name)) return true;
  if (isItemSkillAbilitySwap(n)) return true;
  if (itemCardStatName(n) !== null) return true;
  if (isOffhandImplementBonus(n)) return true;
  // Non-AC defense statadds: masterwork armor bonuses (Dragonscale carries
  // "Fortitude Defense, Armor, +2" — parity Frakk30/kaeltor12 both ran low)
  // and requires-gated non-proficiency penalties. Enhancement-typed stays
  // excluded — applyEquipmentBonuses already applies neck/armor enhancement
  // from the item fields. The ARMOR's own 'Speed' statadd stays excluded for the
  // same reason (speedPenalty handling) — see isItemSpeedStatadd for the rest.
  if (NON_AC_DEFENSES.has(SHORT_DEFENSE_NAMES[name] ?? name)) {
    return (n.attrs?.type ?? '').toLowerCase() !== 'enhancement';
  }
  if (name === 'AC' || name === 'Armor Class') return isItemAcStatadd(n);
  if (name === 'Speed') return isItemSpeedStatadd(n);
  return false;
}

/** 0.8.366 (75i0U1VC — Cincture of the Dragon Spirit: "You can use your Strength modifier instead of your Charisma
 *  modifier when making Intimidate checks", rule `Intimidate, Ability, +ABILITYMOD(Strength)`): an ITEM's ability swap
 *  on a skill. The same rule on a feat (Strong-Arm Tactics, Zuoken's Centering) or a class feature (Mantic Eye) has
 *  counted since 0.8.317 — the skill's Ability-typed entries take the highest (getSkillAbilityMod) and are re-read from
 *  the final scores — but this filter dropped it from an equipped item, so the sheet kept Charisma. Admitted: an
 *  ungated Ability-typed statadd on a skill whose value is one ability's modifier. */
function isItemSkillAbilitySwap(n: RuleNode): boolean {
  const a = n.attrs ?? {};
  if ((a.type ?? a.Type ?? '').toLowerCase() !== 'ability' || a.condition || a.requires) return false;
  if (!SKILL_ABILITY_MAP[(a.name ?? '').trim()]) return false;
  return /^\+\s*(?:ABILITYMOD\(\s*\w+\s*\)|(?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) modifier)$/i.test((a.value ?? '').trim());
}

/** 0.8.330 (tracker rJqIsB7grMtwmtbq7qkT — Oceanstrider Boots): an ITEM's own speed bonus. The boots' rule is
 *  `Speed, item, +1` and their Property prints "Gain a +1 item bonus to speed."; the rule node was filtered out here
 *  (only the armor's speed penalty was meant), and the parsed Property twin defaults OFF because the item already
 *  carries a coded rule for the stat (`buildPropertyEffects`' `alreadyCoded`). Neither channel counted it, so the
 *  sheet — and the delve seat, which reads the same derived stamp — showed speed 6 in the boots. The corpus prints
 *  it on 23 items (Boots of Striding, Boots of Speed, Battlestrider Greaves, Star Opal Ring, …).
 *  Admitted: an item-typed plain number. Gated ones (`wearing`, `not-wearing` — Boots of Striding's "while not
 *  wearing heavy armor") count while the gate holds, as the AC rules do. Still out: the armor's own Armor-typed
 *  statadd (applyEquipmentBonuses applies speedPenalty from the fields; Eladrin Armor's "0"), and a situational one
 *  (`condition` — Riding Boots, Quicksilver Armor, Tigerclaw Gauntlets), which is a reminder, never a total. */
function isItemSpeedStatadd(n: RuleNode): boolean {
  const type = (n.attrs?.type ?? n.attrs?.Type ?? '').toLowerCase();
  if (type !== 'item' || n.attrs?.condition) return false;
  return /^[+-]?\d+$/.test((n.attrs?.value ?? '').trim());
}

/** An item's own AC statadd counts unless an item FIELD already carries it,
 *  and only as a plain number. Every AC statadd used to stay out, so the AC an
 *  item grants beyond its armor, shield and enhancement never reached the
 *  sheet: Rhythm Blade's +1 (Fighter_Assassin_21: AC 37 where CB says 38),
 *  Shielding Blade's +1 shield, Staff of Magius' +2 item, the Crown Jewel of
 *  Chessenta's +1 (its Fort, Ref and Will bonuses already counted), Elven
 *  Chain Shirt's +1 (0.8.317).
 *  Still out, because applyEquipmentBonuses applies them from the fields:
 *  - Enhancement-typed (armor enhancement; masterwork upgrades ride it too);
 *  - Armor-typed (the armor's own bonus — armorBonus).
 *  Also out: any value that is not a plain number — the shield's restatement
 *  of its defense-bonus stat ("+Light Shield Defense Bonus", which shieldBonus
 *  carries) and the expressions the sheet cannot settle: Shield of Eyes'
 *  "+Shield Bonus" and Resplendent Boots' set count read 0 ("+0 AC against
 *  opportunity attacks"), Agile Armor's Dex modifier ignores its printed max
 *  (0.8.318 review). Gated ones count while their gate holds — the Hyrsam
 *  Fiddle's `wearing="weapon:HYRSAM FIDDLESTICK +N"` is read by the
 *  fiddlestick's name (checkWearing), and its Reflex twin rides the same gate
 *  (SHORT_DEFENSE_NAMES). Situational ones ("against charge attacks") enter
 *  as conditional bonuses: reminders, never totals — as Fort/Ref/Will do. */
function isItemAcStatadd(n: RuleNode): boolean {
  const type = (n.attrs?.type ?? n.attrs?.Type ?? '').toLowerCase();
  if (type === 'enhancement' || type === 'armor') return false;
  return /^[+-]?\d+$/.test((n.attrs?.value ?? '').trim());
}

/** The defense bonus an item's own rule stamps on the sheet at BUILD time: a plain number the equipped-item filter
 *  admits, with no situational `condition` (those are reminders the totals never count). Its gates (`wearing`,
 *  `not-wearing`, `requires`) are all settled when the sheet is built. The item's field numbers (its armor and
 *  enhancement bonuses) are not Property bonuses and are not returned. The delve reads it so a Property sentence
 *  whose bonus the stamp already counts offers no second, manual switch for it (Defensive Staff, Elven Chain Shirt,
 *  Shield of Prator, Hyrsam Fiddle — 0.8.318 review). */
export function itemRuleStampedDefense(n: RuleNode): { defense: 'ac' | 'fort' | 'ref' | 'will'; value: number } | null {
  if (n.tag !== 'statadd' || n.attrs?.condition || !isItemSafeStatadd(n)) return null;
  const raw = n.attrs?.name ?? '';
  const name = SHORT_DEFENSE_NAMES[raw] ?? raw;
  const defense = name === 'AC' || name === 'Armor Class' ? 'ac' as const
    : name === 'Fortitude Defense' ? 'fort' as const
    : name === 'Reflex Defense' ? 'ref' as const
    : name === 'Will Defense' ? 'will' as const : null;
  const value = (n.attrs?.value ?? '').trim();
  if (!defense || !/^[+-]?\d+$/.test(value)) return null;
  return { defense, value: Number(value) };
}

// ── An item's printed wield condition gates its own rules ─────

/** A parsed Property effect, as the item-property parser emits it (and the
 *  builder stores it with its toggle). */
export interface PropertyEquipCondition {
  stat: string;
  value: number;
  equipCondition?: 'offHand' | 'mainHand' | 'dual-wielding' | 'shield';
}

const DEFENSE_STAT_ALIASES: Record<string, string> = {
  'Armor Class': 'AC',
  'Fortitude': 'Fortitude Defense',
  'Reflex': 'Reflex Defense',
  'Will': 'Will Defense',
};

function wearingForEquipCondition(cond: NonNullable<PropertyEquipCondition['equipCondition']>, ownerId: string): string {
  switch (cond) {
    case 'offHand': return `offhand-magic item:${ownerId}`;
    case 'mainHand': return `mainhand-magic item:${ownerId}`;
    case 'dual-wielding': return 'DUAL-WIELDING:';
    case 'shield': return 'armor:shield';
  }
}

/**
 * An item rule that restates its own Property sentence carries that sentence's
 * wield condition. Rhythm Blade prints "While you wield this weapon in your off
 * hand, your shield bonus to AC and Reflex increases by 1." and its rules are
 * a bare `AC +1` / `Reflex Defense +1` — counted in either hand. The Property
 * parser already reads the condition (equipCondition 'offHand'); a rule node
 * with the same stat and value, and no gate of its own, takes CB's own form
 * for it: `wearing="offhand-magic item:<owner id>"`, which is how the
 * Character Builder stamps the same statadd in Fighter_Assassin_21's StatBlock.
 * One reading for every item and every homebrew row that phrases its wield
 * condition that way — no per-item data. Rules already gated, conditional or
 * valued by an expression are left as they are; so is every rule when no
 * effect carries an equipment condition. Returns the input when nothing moves.
 */
export function gateItemRulesByProperty(
  rules: RuleNode[] | undefined,
  effects: readonly PropertyEquipCondition[] | null | undefined,
  ownerInternalId: string,
): RuleNode[] | undefined {
  if (!rules?.length || !effects?.length) return rules;
  const gated = effects.filter(e => e.equipCondition);
  if (gated.length === 0) return rules;
  let changed = false;
  const out = rules.map(n => {
    if (n.tag !== 'statadd') return n;
    const a = n.attrs ?? {};
    if (a.wearing || a['not-wearing'] || a.condition || !a.name) return n;
    const raw = (a.value ?? '').trim();
    if (!/^[+-]?\d+$/.test(raw)) return n;
    const stat = DEFENSE_STAT_ALIASES[a.name] ?? a.name;
    const twin = gated.find(e => e.stat === stat && e.value === Number(raw));
    if (!twin?.equipCondition) return n;
    changed = true;
    return { ...n, attrs: { ...a, wearing: wearingForEquipCondition(twin.equipCondition, ownerInternalId) } };
  });
  return changed ? out : rules;
}

/** CB's `offhand-magic item:<id>` / `mainhand-magic item:<id>` gate names the item that CARRIES the rule. Read on its
 *  own it asks "is an item with this id in that hand?", so with a Rhythm Blade in each hand the main-hand blade's
 *  rules passed on the strength of the off-hand one (+2 where the book gives +1). An item's own hand gate is its own:
 *  held in the other hand (the `slot` it is evaluated in), the rule is not this item's to give. */
function ownHandGateFails(n: RuleNode, item: EquippedItem, slot?: keyof EquipmentState): boolean {
  if (!slot) return false;
  const m = /^(offhand-|mainhand-)magic item:(.+)$/i.exec((n.attrs?.wearing ?? '').trim());
  if (!m) return false;
  const id = m[2].trim().toLowerCase();
  if (![item.internalId, item.enchantmentInternalId].some(x => !!x && x.toLowerCase() === id)) return false;
  return m[1].toLowerCase() === 'offhand-' ? slot !== 'offHand' : slot !== 'mainHand';
}

/** Surge-value item bonuses have a builder consumer, unlike arbitrary item stats.
 * Admit only unconditional typed constants or one unambiguous local constant
 * helper. Fold the helper into THIS rule: never expose it to other item rules
 * or the character's stat namespace. Unknown gates/chains stay unsupported. */
function itemSurgeValueRule(node: RuleNode, rules: RuleNode[]): RuleNode | null {
  if (node.tag !== 'statadd' || node.attrs.name !== 'Healing Surge Value') return null;
  const attrs = node.attrs;
  if ((attrs.type ?? attrs.Type ?? '').toLowerCase() !== 'item') return null;
  if (attrs.type && attrs.Type) return null;
  if (Object.keys(attrs).some(k => !['name', 'value', 'type', 'Type'].includes(k))) return null;
  const value = (attrs.value ?? '').trim();
  if (/^\+?\d+$/.test(value)) return node;
  const helperName = value.replace(/^\+/, '');
  const helpers = rules.filter(r => r.tag === 'statadd' && r.attrs.name === helperName);
  if (helpers.length !== 1) return null;
  const helper = helpers[0].attrs;
  if (Object.keys(helper).some(k => k !== 'name' && k !== 'value')) return null;
  const constant = (helper.value ?? '').trim();
  if (!/^\+?\d+$/.test(constant)) return null;
  return { ...node, attrs: { ...attrs, value: constant } };
}

/** 0.8.342 (round 2 — the six pact weapons): a superior implement's own value stat. Ashen rod writes `Ashen rod +2`,
 *  `+1 requires Paragon Tier`, `+1 requires Epic Tier`, and its Superior Implement rule adds `+Ashen rod`; Deathbone,
 *  Defiant, Cinder, Dragontooth and Rowan the same. The stat never reached the character (the item filter drops it),
 *  and the Hexblade's pact-weapon features read it by name for the pact weapon
 *  (`ID_WOG_HEXBLADE_TRAIT_WEAPON_<n>,ID_FMP_CLASS_7,Fire:damage, Superior Implement, +Ashen rod`), so that bonus read 0.
 *  Only a name the item's OWN Superior Implement rule references is admitted, folded per item into one rule: the
 *  tiers that hold (`requires` settled here) sum, and the rule is typed Superior Implement so the same implement held
 *  twice keeps the highest (resolveDeferredStatRefs restacks a referenced stat). */
function superiorImplementValueRules(rules: RuleNode[], ctx: CharacterEvalContext): RuleNode[] {
  const referenced = new Set<string>();
  for (const n of rules) {
    if (n.tag !== 'statadd' || (n.attrs?.type ?? '').toLowerCase() !== 'superior implement') continue;
    const ref = /^\+\s*(.+)$/.exec((n.attrs?.value ?? '').trim())?.[1]?.trim();
    if (ref && !/^\d+$/.test(ref)) referenced.add(ref);
  }
  const out: RuleNode[] = [];
  for (const name of referenced) {
    let sum = 0;
    let found = false;
    for (const n of rules) {
      const a = n.attrs ?? {};
      if (n.tag !== 'statadd' || (a.name ?? '').trim() !== name || a.type || a.Type || a.condition || a.wearing) continue;
      const v = (a.value ?? '').trim();
      if (!/^[+-]?\d+$/.test(v)) continue;
      if (a.requires && !checkRequires(a.requires, ctx)) continue;
      sum += Number(v);
      found = true;
    }
    if (found) out.push({ tag: 'statadd', attrs: { name, type: 'Superior Implement', value: `+${sum}` } });
  }
  return out;
}

/**
 * Evaluate the safe subset of an equipped item's rule nodes against the context.
 * If the item has no rules (or no safe rules), this is a no-op.
 */
export function evaluateEquippedItemRules(
  item: EquippedItem,
  ctx: CharacterEvalContext,
  slot?: keyof EquipmentState,
): void {
  if (!item.rawRules || item.rawRules.length === 0) return;
  const safeRules = item.rawRules
    .filter(n => !ownHandGateFails(n, item, slot))
    .flatMap(n => {
      const surge = itemSurgeValueRule(n, item.rawRules!);
      return surge ? [surge] : ITEM_SAFE_TAGS.has(n.tag) || isItemSafeStatadd(n) ? [n] : [];
    })
    // Card-math statadds carry parenthesized/bare names the collectors
    // can't read — rewrite to the canonical bucket/fold name.
    .map(n => {
      // The implement's enhancement is ONE number, the highest one held: a rod listed twice (once in the hand, once
      // in the implement slot — a user's save) or a rod and a wand must not add up. Typed Enhancement, so the stat's
      // restack (resolveDeferredStatRefs) keeps the highest.
      if (isOffhandImplementBonus(n) && !n.attrs?.type) return { ...n, attrs: { ...n.attrs, type: 'Enhancement' } };
      const canonical = itemCardStatName(n);
      return canonical && canonical !== n.attrs?.name
        ? { ...n, attrs: { ...n.attrs, name: canonical } }
        : n;
    });
  safeRules.push(...superiorImplementValueRules(item.rawRules, ctx));
  if (safeRules.length === 0) return;

  // Build a virtual EntryWithRules for the evaluator. Name is used for
  // source attribution in appliedEntries; internalId keeps the audit trail
  // traceable back to the item.
  const virtualEntry: EntryWithRules = {
    internalId: item.internalId,
    name: item.name,
    elementType: 'Weapon',
    rules: safeRules,
  };

  evaluateEntry(virtualEntry, ctx);
}

/**
 * Evaluate rules for every populated slot in ctx.equipment.
 * Used in the store's recompute() after buildEquipmentState + applyEquipmentBonuses.
 * Deduplicates by the item OBJECT so one item that fills multiple slots
 * (e.g., a Ki Focus acting as both weapon and implement) isn't processed twice —
 * never by catalogue id: two rows of the same base item are two items, and a plain
 * short sword in the main hand hid the Rhythm Blade short sword in the off hand
 * (AC and Reflex +0 where CB says +1/+1; 0.8.318 review).
 */
export interface EquippedItemEvaluationObserver {
  before?(item: EquippedItem, slot: keyof EquipmentState, ctx: CharacterEvalContext): void;
  after?(item: EquippedItem, slot: keyof EquipmentState, ctx: CharacterEvalContext): void;
}

export function evaluateAllEquippedItems(
  ctx: CharacterEvalContext,
  observer?: EquippedItemEvaluationObserver,
): void {
  const seen = new Set<EquippedItem>();
  const slots: (keyof EquipmentState)[] = [
    'armor', 'shield', 'mainHand', 'offHand', 'implement',
    'neck', 'head', 'arms', 'hands', 'waist', 'feet', 'ring1', 'ring2',
  ];
  for (const slot of slots) {
    const item = ctx.equipment[slot];
    if (!item || Array.isArray(item)) continue; // embedded[] is STORED gear — inert
    if (seen.has(item)) continue;
    seen.add(item);
    observer?.before?.(item, slot, ctx);
    evaluateEquippedItemRules(item, ctx, slot);
    // Dragonshard augments ride weapons/implements only — a shard on an
    // item in a hand or the implement slot contributes its bonus.
    if (slot === 'mainHand' || slot === 'offHand' || slot === 'implement') {
      evaluateAugmentRules(item, ctx);
    }
    observer?.after?.(item, slot, ctx);
  }
  // 0.8.341 (owed since 0.8.336): a boon, a wondrous item, grandmaster training or a psionic talent is never in a slot and
  // is always on while carried — the delve seat has read them so since 0.8.336; the sheet skipped every unslotted row.
  for (const item of ctx.equipment.alwaysOn ?? []) {
    if (seen.has(item)) continue;
    seen.add(item);
    observer?.before?.(item, 'alwaysOn', ctx);
    evaluateEquippedItemRules(item, ctx);
    observer?.after?.(item, 'alwaysOn', ctx);
  }
}

// ── Dragonshard Augments ──────────────────────────────────────

/**
 * Normalize an augment statadd name into a shape the power math consumes.
 * Augment data writes bucket names with a parenthesized source suffix:
 *
 *   "lightning:damage(Eberron Shard of Lightning (heroic tier))"
 *     → "lightning:damage"          (existing conditional-bucket grammar)
 *   "damage rolls(Eberron Shard of Ruin (heroic tier))"
 *     → ":damage"                   (bare fold bucket — the custom-bonus
 *       shape; with a condition attr it surfaces as a reminder chip)
 *
 * Deliberately NOT applied globally in the statadd handler: the same
 * parenthesized idiom appears on 200+ superior-implement rules whose
 * bonuses already flow through the wield-properties channel (Accurate,
 * Energized, …) — normalizing those would double-apply. Only rules
 * evaluated through evaluateAugmentRules get this treatment.
 */
export function normalizeAugmentStatName(name: string): string {
  const bucket = name.match(/^(.+:(?:attack|damage))\(.+\)$/i);
  if (bucket) return bucket[1];
  const fold = name.match(/^(attack|damage) rolls\(.+\)$/i);
  if (fold) return `:${fold[1].toLowerCase()}`;
  return name;
}

/**
 * Evaluate an attached dragonshard augment's rules with full statadd
 * semantics (unlike host-item rules, which go through the ITEM_SAFE filter —
 * augments carry ONLY their own bonus, so there's nothing to double-apply).
 * Called for hand/implement slots by evaluateAllEquippedItems.
 */
export function evaluateAugmentRules(
  item: EquippedItem,
  ctx: CharacterEvalContext,
): void {
  const aug = item.augment;
  if (!aug?.rawRules?.length) return;
  const rules = aug.rawRules
    .filter(n => n.tag === 'statadd' || n.tag === 'textstring')
    .map(n => n.tag === 'statadd' && n.attrs?.name
      ? { ...n, attrs: { ...n.attrs, name: normalizeAugmentStatName(n.attrs.name) } }
      : n);
  if (rules.length === 0) return;
  evaluateEntry({
    internalId: aug.internalId,
    name: aug.name,
    elementType: 'Magic Item',
    rules,
  }, ctx);
}

// ── Double Weapon Support ─────────────────────────────────────

/**
 * Given a double-weapon primary, synthesize a grant for the off-hand category
 * corresponding to its weapon group. Used as a fallback for FMP data bugs
 * (Double Flail and Double Scimitar lack the grant rule in the source data)
 * and for homebrew doubles that don't have a secondary-end companion.
 *
 * The category name format matches the FMP convention: `WearingOffHand<Group>`
 * where Group is PascalCase with spaces stripped (e.g., "Heavy Blade" → "HeavyBlade").
 * Since the FMP data only defines requires checks for Axe and LightBlade today,
 * any other group grants are a no-op but future-proof for homebrew feats.
 */
/**
 * 0.8.322 (tracker 8zVoEiFapiFeUcCvJvof — "Rod Expertise not adding +1 AC and Reflexes"). The feat's rules read
 * `statadd AC +1 requires="WearingRod"` and the mundane Rod Implement (ID_FMP_GEAR_12) grants the `WearingRod`
 * CATEGORY — but the store's recompute evaluates the race, class and feat entries BEFORE it builds the equipment
 * state and evaluates the equipped items' rules, so at the feat's turn the flag did not exist and the statadd was
 * skipped for good ("requires not met"). The same ordering starves every feat gated on a Wearing<…> category the
 * items grant.
 *
 * This seeds the equipped items' Category grants onto the context before any entry is evaluated: `grant` nodes with
 * `type="Category"` on the base item, its enchantment and a double weapon's secondary end. `WearingOffHand<Group>`
 * is the off hand's own (a dagger in the MAIN hand grants nothing off-hand — the CB reads it per slot). The later
 * item pass (`evaluateAllEquippedItems`) re-adds the same names into the same sets, harmlessly. Returns what it seeded.
 */
export function seedEquipmentCategoryGrants(
  ctx: CharacterEvalContext,
  items: ReadonlyArray<{
    equippedSlot?: string | null;
    /** 0.8.341: a boon or wondrous item is on while carried, slot or no slot. */
    magicItemType?: string | null;
    rawRules?: RuleNode[] | null;
    enchantment?: { rawRules?: RuleNode[] | null } | null;
    doubleSecondary?: { rawRules?: RuleNode[] | null } | null;
  }>,
): string[] {
  const seeded: string[] = [];
  for (const item of items) {
    if (!item.equippedSlot && !isAlwaysActiveItemKind(item.magicItemType)) continue;
    // A double weapon's secondary end IS the off hand, whatever slot the primary fills.
    const slotName = item.equippedSlot ?? 'alwaysOn';
    const lists: Array<[RuleNode[] | null | undefined, string]> = [[item.rawRules, slotName], [item.enchantment?.rawRules, slotName], [item.doubleSecondary?.rawRules, 'offHand']];
    for (const [rules, slot] of lists) {
      for (const n of rules ?? []) {
        if (n.tag !== 'grant') continue;
        const name = (n.attrs?.name ?? '').trim();
        if (!name || (n.attrs?.type ?? n.attrs?.Type ?? '').trim().toLowerCase() !== 'category') continue;
        if (/^wearingoffhand/i.test(name) && slot !== 'offHand') continue;
        if (ctx.grantedNames.has(name)) continue;
        ctx.grantedNames.add(name);
        ctx.grantedIds.add(name);
        seeded.push(name);
      }
    }
  }
  return seeded;
}

export function synthesizeDoubleWeaponGrants(
  ctx: CharacterEvalContext,
  primary: EquippedItem,
): void {
  if (!primary.isDoubleWeapon) return;
  const groups = primary.weaponGroups || [];
  for (const group of groups) {
    // Normalize: "light blade" → "LightBlade"
    const pascalCase = group
      .split(/\s+/)
      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
      .join('');
    const categoryName = `WearingOffHand${pascalCase}`;
    ctx.grantedNames.add(categoryName);
    // Also add with the "ID_" prefix pattern some entries use
    ctx.grantedIds.add(categoryName);
  }
}
