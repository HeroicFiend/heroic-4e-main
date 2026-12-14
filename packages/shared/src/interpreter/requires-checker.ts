/**
 * Requires-attribute checker.
 *
 * Rule nodes can have a `requires` attribute that gates whether the
 * node fires. The format supports a full boolean expression grammar:
 *
 *   "21 level"              → character must be level 21+
 *   "Binder"                → must have class/feat/feature named "Binder" granted
 *   "!Companion Class"      → must NOT have "Companion Class" granted
 *   "Paragon Tier"          → must be paragon tier (level 11+)
 *   "Epic Tier"             → must be epic tier (level 21+)
 *   "A|B"                   → OR: at least one of A, B granted
 *   "A&B"                   → AND: both A and B must be satisfied
 *   "ID_FMP_FEAT_171&15 level"  → AND: feat granted AND level 15+
 *   "(!A)&B"                → NOT A AND B
 *   "(A&B)|(C&D)"           → grouped: (A AND B) OR (C AND D)
 *   "WearingPactBlade&WearingWand" → equipment checks (treated as grant flags)
 *
 * Operator precedence: ! (highest) > & > | (lowest)
 * Parentheses override precedence.
 */

import type { CharacterEvalContext } from './types.js';

/**
 * Check if a `requires` attribute is satisfied by the current context.
 * Returns true if the requirement is met (node should fire).
 */
export function checkRequires(requires: string, ctx: CharacterEvalContext): boolean {
  return checkRequiresWith(requires, expr => evaluatePositiveAtom(expr, ctx));
}

/**
 * The same `requires` expression grammar, resolved by a CALLER-SUPPLIED atom
 * resolver instead of a full CharacterEvalContext.
 *
 * Surfaces outside the interpreter hold only a list of names (the character's
 * feats/features) and a level — the sheet's power math, the delve's item
 * stamps, the homebrew editor's preview. They still have to read the same
 * `requires` the data writes, so the operators (`!`, `&`, `|`, parentheses,
 * precedence) live here once and only the leaf lookup differs.
 *
 * `resolveAtom` is handed the POSITIVE atom — negation is applied for it.
 */
export function checkRequiresWith(
  requires: string | null | undefined,
  resolveAtom: (positiveAtom: string) => boolean,
): boolean {
  const trimmed = (requires ?? '').trim();
  if (!trimmed) return true;

  // Unescape XML-encoded ampersands (CBLoader FAQ shows &amp; usage)
  const unescaped = trimmed.replace(/&amp;/g, '&');

  // If no operators, fast path (most common case)
  if (!unescaped.includes('&') && !unescaped.includes('|') && !unescaped.includes('(')) {
    return evaluateAtomWith(unescaped, resolveAtom);
  }

  // Parse and evaluate the full expression
  const tokens = tokenize(unescaped);
  const ast = parseOr(tokens, 0);
  return evaluateWith(ast.node, resolveAtom);
}

// ── Tokenizer ────────────────────────────────────────────────

type Token =
  | { type: 'atom'; value: string }
  | { type: 'not' }
  | { type: 'and' }
  | { type: 'or' }
  | { type: 'lparen' }
  | { type: 'rparen' };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  // Determine if a `(` at position i is a grouping paren or part of an atom name.
  // Grouping parens appear after an operator, at the start, or after `!`.
  // e.g., "(A&B)" → grouping, but "Shield Proficiency (Light)" → part of atom name.
  // The `midAtom` flag indicates we're currently reading characters for an atom token.
  function isGroupingParen(pos: number, midAtom: boolean): boolean {
    if (midAtom) return false; // Parens inside an atom name are literal
    if (pos === 0) return true;
    const lastToken = tokens[tokens.length - 1];
    if (!lastToken) return true;
    return lastToken.type === 'and' || lastToken.type === 'or' || lastToken.type === 'not' || lastToken.type === 'lparen';
  }

  while (i < input.length) {
    const ch = input[i];

    if (ch === ' ' && (i + 1 < input.length && (input[i + 1] === '&' || input[i + 1] === '|'))) {
      // Skip whitespace before operator
      i++;
      continue;
    }

    if (ch === '&') {
      tokens.push({ type: 'and' });
      i++;
      while (i < input.length && input[i] === ' ') i++;
      continue;
    }

    if (ch === '|') {
      tokens.push({ type: 'or' });
      i++;
      while (i < input.length && input[i] === ' ') i++;
      continue;
    }

    if (ch === '(' && isGroupingParen(i, false)) {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }

    if (ch === ')') {
      let openCount = 0;
      for (const t of tokens) {
        if (t.type === 'lparen') openCount++;
        if (t.type === 'rparen') openCount--;
      }
      if (openCount > 0) {
        tokens.push({ type: 'rparen' });
        i++;
        continue;
      }
    }

    if (ch === '!') {
      tokens.push({ type: 'not' });
      i++;
      continue;
    }

    // Atom: read until we hit an operator or end.
    // Parentheses that aren't grouping are included in the atom.
    let atom = '';
    while (i < input.length && input[i] !== '&' && input[i] !== '|') {
      if (input[i] === '(' && isGroupingParen(i, atom.length > 0)) break;
      if (input[i] === ')') {
        let openCount = 0;
        for (const t of tokens) {
          if (t.type === 'lparen') openCount++;
          if (t.type === 'rparen') openCount--;
        }
        if (openCount > 0) break;
      }
      atom += input[i];
      i++;
    }
    atom = atom.trim();
    if (atom) {
      tokens.push({ type: 'atom', value: atom });
    }
  }

  return tokens;
}

// ── Parser (recursive descent) ───────────────────────────────
// Grammar:
//   or_expr  = and_expr ('|' and_expr)*
//   and_expr = unary ('&' unary)*
//   unary    = '!' unary | primary
//   primary  = '(' or_expr ')' | atom

type AstNode =
  | { kind: 'atom'; value: string }
  | { kind: 'not'; child: AstNode }
  | { kind: 'and'; children: AstNode[] }
  | { kind: 'or'; children: AstNode[] };

interface ParseResult {
  node: AstNode;
  pos: number;
}

function parseOr(tokens: Token[], pos: number): ParseResult {
  let result = parseAnd(tokens, pos);
  const children: AstNode[] = [result.node];
  pos = result.pos;

  while (pos < tokens.length && tokens[pos].type === 'or') {
    pos++; // skip |
    result = parseAnd(tokens, pos);
    children.push(result.node);
    pos = result.pos;
  }

  if (children.length === 1) return { node: children[0], pos };
  return { node: { kind: 'or', children }, pos };
}

function parseAnd(tokens: Token[], pos: number): ParseResult {
  let result = parseUnary(tokens, pos);
  const children: AstNode[] = [result.node];
  pos = result.pos;

  while (pos < tokens.length && tokens[pos].type === 'and') {
    pos++; // skip &
    result = parseUnary(tokens, pos);
    children.push(result.node);
    pos = result.pos;
  }

  if (children.length === 1) return { node: children[0], pos };
  return { node: { kind: 'and', children }, pos };
}

function parseUnary(tokens: Token[], pos: number): ParseResult {
  if (pos < tokens.length && tokens[pos].type === 'not') {
    pos++; // skip !
    const result = parseUnary(tokens, pos);
    return { node: { kind: 'not', child: result.node }, pos: result.pos };
  }
  return parsePrimary(tokens, pos);
}

function parsePrimary(tokens: Token[], pos: number): ParseResult {
  if (pos >= tokens.length) {
    // Unexpected end — return a falsy atom
    return { node: { kind: 'atom', value: '' }, pos };
  }

  if (tokens[pos].type === 'lparen') {
    pos++; // skip (
    const result = parseOr(tokens, pos);
    pos = result.pos;
    if (pos < tokens.length && tokens[pos].type === 'rparen') {
      pos++; // skip )
    }
    return { node: result.node, pos };
  }

  if (tokens[pos].type === 'atom') {
    const value = (tokens[pos] as { type: 'atom'; value: string }).value;
    return { node: { kind: 'atom', value }, pos: pos + 1 };
  }

  // Unexpected token — skip and continue
  return { node: { kind: 'atom', value: '' }, pos: pos + 1 };
}

// ── Evaluator ────────────────────────────────────────────────

function evaluateWith(node: AstNode, resolveAtom: (positiveAtom: string) => boolean): boolean {
  switch (node.kind) {
    case 'atom':
      return evaluateAtomWith(node.value, resolveAtom);
    case 'not':
      return !evaluateWith(node.child, resolveAtom);
    case 'and':
      return node.children.every(child => evaluateWith(child, resolveAtom));
    case 'or':
      return node.children.some(child => evaluateWith(child, resolveAtom));
  }
}

/**
 * Evaluate a single atom (a leaf expression, possibly with leading !).
 */
function evaluateAtomWith(atom: string, resolveAtom: (positiveAtom: string) => boolean): boolean {
  let expr = atom.trim();
  if (!expr) return false;

  // Handle negation prefix on standalone atoms
  const negated = expr.startsWith('!');
  if (negated) expr = expr.slice(1).trim();

  const result = resolveAtom(expr);
  return negated ? !result : result;
}

/**
 * Evaluate a positive (non-negated) atom.
 */
function evaluatePositiveAtom(expr: string, ctx: CharacterEvalContext): boolean {
  if (!expr) return false;

  // Level requirement: "N level"
  const levelMatch = expr.match(/^(\d+)\s+level$/i);
  if (levelMatch) {
    return ctx.level >= parseInt(levelMatch[1], 10);
  }

  // Tier requirements
  if (expr === 'Paragon Tier') return ctx.level >= 11;
  if (expr === 'Epic Tier') return ctx.level >= 21;
  if (expr === 'Heroic Tier') return ctx.level < 11;

  // "<Skill> Skill Training" idiom (Skill Versatility's per-skill
  // "+1 requires !<Skill> Skill Training" gates): the training entries are
  // NAMED bare ("Acrobatics") and set the stat flag "<Skill> Trained" —
  // this atom matched neither, so every !-gate was true and the Bard's +1
  // landed on trained skills too. Map it onto the stat flag,
  // which recompute() pre-seeds for user picks and class auto-trains.
  const skillTraining = expr.match(/^([A-Za-z' ]+?)\s+Skill Training$/i);
  if (skillTraining) {
    return (ctx.stats.get(`${skillTraining[1].trim()} Trained`) ?? 0) > 0;
  }

  // Granted check (ID, name, class, race, stat flag)
  return isGranted(expr, ctx);
}

/**
 * Check if a named grant/flag/feature is present in the context.
 */
function isGranted(name: string, ctx: CharacterEvalContext): boolean {
  // Check by internal ID pattern
  if (name.startsWith('ID_')) {
    return ctx.grantedIds.has(name) || ctx.resolvedChoiceIds?.has(name) === true;
  }

  // Check by name (class name, feature name, etc.)
  if (ctx.grantedNames.has(name)) return true;
  // A feature the player CHOSE (subclass/specialty picks) counts as present
  // even before its entry is evaluated — see resolvedChoiceIds in types.ts.
  if (ctx.resolvedChoiceNames?.has(name)) return true;

  // Check class/race name directly
  if (ctx.className === name || ctx.raceName === name || ctx.hybridClassName === name) return true;

  // Check as a stat flag (some flags are stats with value > 0)
  const statVal = ctx.stats.get(name);
  if (statVal !== undefined && statVal > 0) return true;

  return false;
}

// ── Armor type classifications ───────────────────────────────
// These sets define which armor categories count as light vs heavy.
// The data also has Armor Type: "Heavy"/"Light" on armor entries (in specifics),
// which is stored as armorType on EquippedItem. When available, we use the
// item's own armorType field. These sets are the fallback when classifying
// by armor category name (e.g., "chain" → heavy).
// A homebrew armor category not in either set falls through to a direct
// armorType check on the equipped item.

const LIGHT_ARMOR = new Set(['cloth', 'leather', 'hide']);
const HEAVY_ARMOR = new Set(['chain', 'scale', 'plate', 'chainmail']);

/**
 * Check a `wearing` attribute against equipped items.
 *
 * Supports all 56 patterns found in production data:
 *   armor:light, armor:heavy, armor:chain, armor:cloth, etc.
 *   weapon:heavy blade, weapon:staff, weapon:one-handed, weapon:two-handed,...
 *   implement:staff
 *   DUAL-WIELDING:, DUAL-WIELDING:rapier-blade, etc.
 *   DUAL-SHIELD:
 *   VERSATILE:
 *   DEFENSIVE:
 *   only-weapon:staff, only-weapon:polearm
 *   SLOT:off hand, SLOT:Body
 *   Armor:Scale, Armor:plate, Armor:* (case-insensitive)
 *   Ring of Fury, wondrous item:NAME, weapon:NAME (specific items)
 *   offhand-magic item:ID, mainhand-magic item:ID, magic item:ID (CB's
 *     statblock form for one magic item held in one hand)
 *
 * Returns true if the character's equipment satisfies the condition.
 * If equipment state is empty (not yet populated), returns true to
 * allow bonuses to accumulate — they are stored with the wearing
 * condition for downstream filtering.
 */
export function checkWearing(wearing: string, ctx: CharacterEvalContext): boolean {
  const eq = ctx.equipment;

  // If no equipment state is set yet, pass through (accumulate the bonus)
  if (!eq.armor && !eq.shield && !eq.mainHand && !eq.offHand && !eq.implement) {
    return true;
  }

  const lower = wearing.toLowerCase().trim();

  // ── Armor checks ──────────────────────────────────────────
  if (lower.startsWith('armor:')) {
    const armorReq = lower.slice(6).trim();
    if (!armorReq) return !!eq.armor; // "armor:" = any armor
    if (armorReq === '*') return !!eq.armor;
    if (armorReq === 'light') {
      if (!eq.armor) return false;
      const at = eq.armor.armorType?.toLowerCase() || '';
      // Check category sets first, then fall back to the item's own type field
      // (supports homebrew armor types with armorType="light" or "heavy")
      // UNTYPED armor (magic armor entries like "Magic Armor +1" carry no
      // Armor Type/Category field, only Armor:"Any") counts as LIGHT:
      // losing the light-armor ability mod silently cost Int-AC classes
      // their class-defining bonus (tracker DAhf2IHpD3bGvgHLrIu6), while
      // wrongly granting it to a heavy-armor wearer is a smaller, visible
      // error. Enriched adds carry a real category, so this is a fallback.
      return LIGHT_ARMOR.has(at) || at === 'light' || at === '';
    }
    if (armorReq === 'heavy') {
      if (!eq.armor) return false;
      const at = eq.armor.armorType?.toLowerCase() || '';
      return HEAVY_ARMOR.has(at) || at === 'heavy';
    }
    if (armorReq === 'shield') return !!eq.shield;
    if (armorReq === 'heavy shields') return !!eq.shield && eq.shield.name?.toLowerCase().includes('heavy');
    // Specific armor type: chain, hide, scale, plate, cloth, leather, zen, chi
    return eq.armor?.armorType?.toLowerCase() === armorReq;
  }

  // ── Weapon checks ─────────────────────────────────────────
  if (lower.startsWith('weapon:')) {
    const weaponReq = lower.slice(7).trim();
    if (!weaponReq) return !!eq.mainHand; // "weapon:" = any weapon

    // Two-handed + group combo: "two-handed,polearm", "two-handed,staff"
    if (weaponReq.startsWith('two-handed')) {
      const mainTwoHanded = eq.mainHand?.isTwoHanded === true;
      const parts = weaponReq.split(',').map(s => s.trim());
      if (parts.length === 1) return mainTwoHanded;
      // "two-handed,polearm" → two-handed AND in polearm group
      const group = parts[1];
      return mainTwoHanded && hasWeaponGroup(eq.mainHand, group);
    }

    if (weaponReq === 'one-handed') return !!eq.mainHand && !eq.mainHand.isTwoHanded;

    // "weapon:unarmed" tests the WIELDING hand only. A monk always has the
    // Monk Unarmed Strike in the off hand, so an either-hand test made
    // Iron Soul's not-wearing="weapon:unarmed" read every monk as unarmed
    // and its +1 shield AC never applied. CB keys this to the
    // main hand: rapier main + unarmed off = wielding a weapon.
    if (weaponReq === 'unarmed') {
      return hasWeaponGroup(eq.mainHand, 'unarmed');
    }

    // Weapon group: "heavy blade", "light blade", "staff", "pick", etc.
    // Try group match FIRST so multi-word groups like "heavy blade" don't fall through
    // to the name matcher. This was a real bug — Swordmage Warding's wearing="weapon:heavy blade"
    // was checking against weapon names ("Longsword") instead of groups.
    if (hasWeaponGroup(eq.mainHand, weaponReq) || hasWeaponGroup(eq.offHand, weaponReq)) {
      return true;
    }

    // Fall back to specific weapon name (e.g., "Monk Unarmed Strike", "HYRSAM FIDDLESTICK +1").
    if (weaponReq.includes(' ')) return heldWeaponNamed(weaponReq, ctx);

    return false;
  }

  // ── Implement checks ──────────────────────────────────────
  if (lower.startsWith('implement:')) {
    const implReq = lower.slice(10).trim();
    // 0.8.345 (zseqlZRf0FILnC7bxjMM — Staff of Defense on a quarterstaff held as the weapon): a weapon
    // that is also an implement in either hand counts as the implement wielded, not only the implement slot's item.
    for (const held of [eq.implement, eq.mainHand, eq.offHand]) {
      if (!held) continue;
      for (const t of [held.implementType, ...(held.implementTypes ?? [])]) {
        if (t && t.toLowerCase() === implReq) return true;
      }
    }
    return false;
  }

  // ── SLOT checks ───────────────────────────────────────────
  if (lower.startsWith('slot:')) {
    const slot = lower.slice(5).trim();
    // Update 1 S11 (E3, UL3DU2VJ — the maintainer's decision 3: match the official
    // Character Builder). A spiked gauntlet is an Unarmed-group weapon that
    // "occupies your magic item hands slot" — the CB files it under Hands,
    // so wearing one in the off hand leaves that hand FREE for Brawler
    // Style / Brawler Guard ("your off hand is free or grabbing a creature",
    // not-wearing="SLOT:off hand"). Read from the weapon's own group, never
    // its name.
    if (slot === 'off hand') return (!!eq.offHand && !leavesHandFree(eq.offHand)) || !!eq.shield;
    if (slot === 'body') return !!eq.armor;
    return true; // Unknown slot — pass through
  }

  // ── DUAL-WIELDING ─────────────────────────────────────────
  if (lower.startsWith('dual-wielding:')) {
    if (!eq.mainHand || (!eq.offHand)) return false;
    const groupReq = lower.slice(14).trim();
    if (!groupReq) return true; // "DUAL-WIELDING:" = any dual-wield
    // "rapier-blade" → specific combo, "heavy blade,light blade" → one of each
    const groups = groupReq.split(',').map(s => s.trim());
    // Check that at least one weapon matches each requested group
    return groups.every(g =>
      hasWeaponGroup(eq.mainHand, g) || hasWeaponGroup(eq.offHand, g)
    );
  }

  // ── DUAL-SHIELD ───────────────────────────────────────────
  if (lower === 'dual-shield:') {
    return !!eq.shield && !!eq.offHand && eq.offHand.itemSlot === 'Shield';
  }

  // ── VERSATILE ─────────────────────────────────────────────
  if (lower === 'versatile:') {
    return !!eq.mainHand &&
      (eq.mainHand.weaponProperties?.some(p => p.toLowerCase() === 'versatile') || false) &&
      !eq.offHand && !eq.shield;
  }

  // ── DEFENSIVE ─────────────────────────────────────────────
  // The Level 1 scaffolding's `AC +1 Defensive wearing="DEFENSIVE:"` IS the Defensive weapon property, and
  // applyEquipmentBonuses applies that from the held weapons: a defensive weapon in either hand with a weapon in the
  // other, once, untyped, tagged as held. Read here as well, a main-hand parrying dagger counted twice (+2) and a
  // lone one gave +1 with nothing in the other hand (0.8.318 review) — so this gate never passes: one source.
  if (lower === 'defensive:') return false;

  // ── only-weapon ───────────────────────────────────────────
  if (lower.startsWith('only-weapon:')) {
    const group = lower.slice(12).trim();
    return !!eq.mainHand && hasWeaponGroup(eq.mainHand, group) && !eq.offHand;
  }

  // ── A specific magic item in a specific hand ──────────────
  // The Character Builder's own form for "while this item is wielded in the
  // off hand": it stamps an off-hand item's statadds
  // `wearing="offhand-magic item:ID_FMP_MAGIC_ITEM_6988"` (Rhythm Blade +4,
  // Fighter_Assassin_21). The id matches the held item or the enchantment
  // composed onto it; `mainhand-` and a bare `magic item:` (any slot) read the
  // same way.
  const handItem = /^(offhand-|mainhand-)?magic item:(.+)$/.exec(lower);
  if (handItem) {
    const id = handItem[2].trim();
    const isIt = (it: import('./types.js').EquippedItem | undefined): boolean =>
      !!it && [it.internalId, it.enchantmentInternalId].some(x => !!x && x.toLowerCase() === id);
    if (handItem[1] === 'offhand-') return isIt(eq.offHand);
    if (handItem[1] === 'mainhand-') return isIt(eq.mainHand);
    return Object.values(eq).some(it => it && typeof it === 'object' && !Array.isArray(it)
      && isIt(it as import('./types.js').EquippedItem));
  }

  // ── Specific named items (Ring of Fury, wondrous item:NAME) ──
  if (lower.startsWith('wondrous item:')) {
    const itemName = lower.slice(14).trim();
    // Check all slots for the named item
    for (const item of Object.values(eq)) {
      if (item && typeof item === 'object' && 'name' in item) {
        if ((item as any).name?.toLowerCase().includes(itemName)) return true;
      }
    }
    return false;
  }

  if (lower === 'ring of fury') {
    return (eq.ring1?.name?.toLowerCase().includes('ring of fury') ||
            eq.ring2?.name?.toLowerCase().includes('ring of fury')) || false;
  }

  // Unknown pattern — pass through (log for debugging)
  return true;
}

/**
 * A `weapon:<NAME>` gate that names a weapon rather than a group ("HYRSAM FIDDLESTICK +1", "Monk Unarmed Strike"):
 * is a held item called that — by its own name or the enchantment's on it? A Hyrsam fiddlestick is a light-blade
 * ENCHANTMENT, so the held weapon reads "Hyrsam Fiddlestick Dagger +1" while the fiddle's gate names "HYRSAM
 * FIDDLESTICK +1" (0.8.318 review). A held weapon's GROUP is not a name: groups are read (and listed for the
 * stacking) on their own.
 */
export function heldWeaponNamed(weaponReq: string, ctx: CharacterEvalContext): boolean {
  const req = weaponReq.toLowerCase().trim();
  if (!req) return false;
  const eq = ctx.equipment;
  if (hasWeaponGroup(eq.mainHand, req) || hasWeaponGroup(eq.offHand, req)) return false;
  const named = (it: import('./types.js').EquippedItem | undefined): boolean =>
    !!it && [it.name, it.enchantmentName].some(n => !!n && n.toLowerCase().includes(req));
  return named(eq.mainHand) || named(eq.offHand);
}

/**
 * Check a `not-wearing` attribute — inverse of wearing.
 */
export function checkNotWearing(notWearing: string, ctx: CharacterEvalContext): boolean {
  const eq = ctx.equipment;
  // Mirror checkWearing's empty-equipment pass-through. checkWearing returns
  // true when no equipment state is set ("accumulate the bonus — it's
  // filtered later by its conditional"), which NEGATED here became a hard
  // eval-time skip: every "not-wearing:armor:heavy" ability-to-AC feature
  // (Primal Guardian, Elemental Resilience, Serene Blade, Warden, Seeker's
  // Spirit Bond, sorcerer bloodlines …) was silently dropped before
  // equipment existed (tracker XXBZSLPA). The bonus still
  // carries its not-wearing conditional, so heavy-armor filtering happens
  // correctly downstream once equipment is known.
  if (!eq.armor && !eq.shield && !eq.mainHand && !eq.offHand && !eq.implement) {
    return true;
  }
  return !checkWearing(notWearing, ctx);
}

function hasWeaponGroup(item: import('./types.js').EquippedItem | undefined, group: string): boolean {
  if (!item?.weaponGroups) return false;
  return item.weaponGroups.some(g => g.toLowerCase() === group.toLowerCase());
}

/**
 * Update 1 S11 (E3): does an item held in a hand still leave that hand FREE?
 * The Unarmed weapon group (spiked gauntlet, and the Monk Unarmed Strike the
 * builder seats in a monk's off hand) modifies the hand rather than filling
 * it — the official Character Builder's reading, which the maintainer chose to
 * match (decision 3, ticket UL3DU2VJ). A shield is never free (it has its own
 * slot check).
 */
export function leavesHandFree(item: import("./types.js").EquippedItem | undefined | null): boolean {
  if (!item) return true;
  return (item.weaponGroups ?? []).some(g => g.toLowerCase() === 'unarmed');
}
