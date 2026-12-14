/**
 * 4e Encounter Engine — magic-item compiler (Update 1, Phase 0).
 *
 *   compileItem(item, ctx) → { powers, property, critDieExpr, lines, verdict }
 *
 * A magic item's card has up to four kinds of combat text and each gets a
 * verdict (`SheetLine`, compileFeature.ts):
 *
 *   Enhancement   "+2 attack rolls and damage rolls" — the builder's stamp
 *                 already carries it into the sheet math (via 'stamp').
 *   Critical      "+1d6 damage per plus" — becomes `WeaponInfo.critDieExpr`
 *                 (the engine rolls it on a natural 20; via 'engine'); a
 *                 critical line with more than dice is a note.
 *   Property      prose, through `compileFeature` (kind 'itemProperty').
 *   Power         "Power (Daily ✦ Fire): Minor Action. Trigger: … Effect: …"
 *                 and the `Utility Power (Daily)` key forms become a
 *                 `PcPowerInput` and go through `compilePcPower`, so an item
 *                 power is a power on the bar with the same grammar and the
 *                 same fail-loud notes. A daily item power uses the engine's
 *                 item-daily budget (one before the next milestone); a
 *                 consumable expends itself.
 *
 * "Use this power when …" inside the Effect line (no Trigger line) is lifted
 * into a trigger by compilePcPower (implicit triggers); making it decide
 * BEFORE the damage lands is Phase 1's two-stage reveal.
 */

import type { AbilityKey, BasicStandIn, CritDieAlternate, Effect, PowerDef, PowerUsage, WeaponInfo } from './types.js';

/** 0.8.339 (Boots of the Mighty Charge): the printed leave to swing any at-will or encounter melee or close weapon attack at a charge's end. */
const BOOTS_CHARGE = /use any at-will or encounter melee or close weapon attack power at the end of the charge/i;
import { compilePcPower, type PcPowerInput } from './compilePcPower.js';
import { readExpendRerollItemCard, readRerollItemCard } from './rerollPartialText.js';
import { readCheckRerollItemCard } from './rerollCheckText.js';
import { compileFeature, rollupLines, splitSentences, type CompiledFeature, type LineVerdict, type SheetLine } from './compileFeature.js';
import { familyOf, isNoPlayEffect, RESIDUAL_RULE } from './families.js';
import { DAMAGE_TYPE_WORDS, parseEffectText, predicateFrom, splitClauses } from './effectText.js';
import { flightCritRewrite } from './flightTextB1105.js';
import { finishItemPower, liftItemAugments, readItemPropertyLines, rewriteItemPowerInput, stampOwnTeleports, wireItemAugments } from './readers/items-1103.js';
import { itemAttackParts, withAttackParts } from './attackParts.js';
import { foldTwiceEnhancement, readItemPropertyLines1106, readThrownAnyway } from './readers/items-1106.js';
import { dropRestatedConditions, foldItemAbilityCounts, orderBeforeTiers, readItemSwingAtTriggering, readOwnAttackPrelude, readSenseGrant, readTeleportAlliesAlong, readTriggerBurst, rewriteItemTierText, readAdaptableResistance, readChosenResistProperty, readSwitchableProperty, readLightShroud, borrowedItemPower } from './readers/items-1105.js';
import { guarded, LookbehindFree, notBehind, SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../rules/lookbehindFree.js';
import { finishLeaderItemPower, rewriteLeaderItemInput } from './leaderGrammar1106.js';

export interface ItemInput {
  id: string;
  name: string;
  /** The compendium entry's display fields (Enhancement, Critical, Property, Power (…) …). */
  fields: Record<string, string>;
  /** The +N of the equipped item (its own or its enchantment's). */
  enhancement?: number | null;
  level?: number | null;
  slot?: string | null;
  category?: string | null;
  /** The entry ships rule nodes (the stamp carries its defense / attack riders). */
  hasBuilderRules?: boolean;
}

export interface ItemCompileCtx {
  level: number;
  abilities: Record<AbilityKey, number>;
  weaponDieExpr?: string | null;
  className?: string | null;
  /** 0.8.349 (D-ITEMS — Eladrin Boots: "or up to 10 if you're an eladrin"): the wearer's race, when the seat knows it. */
  race?: string | null;
}

export interface CompiledItemPower {
  def: PowerDef;
  notAutomated: string[];
  /** The block as printed (for the card and the audit). */
  text: string;
  /** "Daily ✦ Fire" — the usage as printed in the key or the block head. */
  usageRaw: string;
  /** 0.8.351 (O-ITEMS — Diamond Wand: "As the artificer's spike wire power (EBERRON Player's Guide, page 48), which is
   *  reproduced below." with "Granted Powers: ID_FMP_POWER_4200(Daily)"): the item's power IS that granted card, used at the
   *  item's own usage — the seat swaps its granted copy for this one (heroSetup); this block's own def does nothing. */
  borrowedPowerId?: string;
}

export interface CompiledItem {
  id: string;
  name: string;
  verdict: LineVerdict;
  lines: SheetLine[];
  notAutomated: string[];
  powers: CompiledItemPower[];
  property: CompiledFeature | null;
  /** Exact unconditional property of this equipped weapon, never actor-wide. */
  critRange?: number;
  /** 0.8.330 (Rod of the Star Spawn: "Attacks with this rod score critical hits on a natural roll of 19 or 20"): the
   *  same, for the implement attacks made THROUGH this item — carried on the delve's implement, never on a weapon. */
  implementCritRange?: number;
  /** "+1d6 damage per plus" resolved against the enhancement ("2d6" for a +2). */
  critDieExpr: string | null;
  /** 0.8.339 (Boots of the Mighty Charge): the item's own charge stand-in — any at-will or encounter melee or close weapon
   *  attack at the end of the charge, spending the item's daily (`BasicStandIn.spends`). */
  basicStandIns?: BasicStandIn[];
  /** An explicit Critical line (including rider-only/None) suppresses guessed default dice. */
  hasCriticalLine?: boolean;
  /** S3: the crit dice's damage type when the Critical line names one ("+1d6 fire damage per plus"). */
  critDieType?: string[];
  /** S3: alternate crit dice under a scope ("or +1d10 damage per plus against a bloodied target"); the
   *  first whose predicate holds replaces `critDieExpr`. */
  critAlternates?: CritDieAlternate[];
  /** S3: what the Critical line applies BESIDES the dice ("and the target is dazed (save ends)"). */
  critRiders?: Effect[];
}

// ── Power blocks ──────────────────────────────────────────────────────────

const POWER_KEY = /^(?:Power|Utility Power|Attack Power)\b/;
/**
 * The block's head, in every spelling the compendium prints (S8b, the long tail: items — 210 blocks read their
 * action word as a clause, 87 read no usage at all):
 *
 *   "Power (Daily ✦ Fire): Minor Action. …"          the usage in parentheses, the action after the colon
 *   "Utility Power * Encounter: No Action. …"        the usage after an asterisk or a bullet (the newer cards)
 *   "Minor Action.Effect: …"                          no head at all — the key ("Utility Power (Daily)") carries
 *                                                     the usage and the value opens with the action word
 */
const POWER_ACTION = String.raw`((?:Immediate |Opportunity |Standard |Minor |Move |Free |No )?(?:Action|Interrupt|Reaction)|Free|Minor|Move|Standard)`;
const POWER_HEAD = new RegExp(String.raw`^(?:(?:(?:Utility|Attack) )?Power\s*(?:\(([^)]*)\)|[*•✦]\s*([^:.]+?)(?=\s*:|\s+(?:Immediate |Opportunity |Standard |Minor |Move |Free |No )?(?:Action|Interrupt|Reaction)\b|\.))\s*:?\s*)?${POWER_ACTION}?\.?\s*`, 'i');
/** "Free Action. Free Action. You can use this power when…" (Wand of Orcus): the action word printed twice. */
const POWER_ACTION_AGAIN = new RegExp(String.raw`^${POWER_ACTION}\.?\s*`, 'i');

/** Every power block on the card: the value of each Power-shaped key, split
 *  where a second "Power (" begins inside one value. */
export function itemPowerBlocks(fields: Record<string, string>): Array<{ key: string; keyUsage: string; text: string }> {
  const out: Array<{ key: string; keyUsage: string; text: string }> = [];
  for (const key of Object.keys(fields)) {
    if (!POWER_KEY.test(key)) continue;
    const keyUsage = /\(([^)]*)\)/.exec(key)?.[1] ?? '';
    // S2a: the split must not fire INSIDE "Utility Power (" (the optional prefix made it match at "Power (" too,
    // leaving a stray "Utility" block that read as a fragment on 138 items).
    const blocks = String(fields[key]).split(POWER_BLOCK_SPLIT).map(s => s.trim()).filter(Boolean);
    for (const text of blocks) out.push({ key, keyUsage, text });
  }
  return out;
}

/**
 * S4 (item.consumableUsage): the alchemical / consumable attack block, which prints its whole attack in one
 * semicolon list instead of the Attack / Hit / Miss keys (264 blocks):
 *
 *   "Make an attack: Area burst 1 within 10; +4 vs. Reflex; on a hit, deal 1d6 fire damage; on miss, deal
 *    half damage."
 *   "Make an attack: Ranged 5/10; +4 vs. Reflex; on a hit, the attack deals 1d10 acid damage and ongoing 5
 *    acid damage (save ends); on miss, half damage and no ongoing damage."
 *   "Make an attack: Melee touch (one creature); Dexterity + 3 vs. Reflex; Hit: The target is immobilized…"
 *   "Make an attack: Area burst 1 within 10; +13 vs. Reflex; 1d6 fire damage, and ongoing 5 acid damage."
 *
 * The segments are the power's own fields: the delivery (with its target in parentheses), the attack line,
 * then the hit body and, when it says so, the miss body. An attack bonus that is not a printed number
 * ("Dexterity + 3", "The item's level + 3") is left unresolved so the compiler says so (fail loud).
 * Without this the leading "Make an attack:" was read as an `Attack:` key, the damage was thrown away and
 * the card compiled to nothing, silently.
 */
const MAKE_ATTACK_RE = /\bmake an attack:\s*/i;
/** The card's own `Attack:` key — never the tail of a sentence that ends in the word — and the attack it names.
 *  0.8.351 (O-OPS-B, Safari 16.0–16.3): was `(?<!\b(?:an|a|the|that|this) )\bAttack:` + this tail; the lookbehind is a
 *  test now. */
/** Where a field's power blocks start: "Utility Power (", "Attack Power (", or a bare "Power (" that is not their tail.
 *  0.8.351 (O-OPS-B): was `/(?=\b(?:Utility|Attack) Power \()|(?<!\b(?:Utility|Attack) )(?=\bPower \()/g`. */
const POWER_BLOCK_SPLIT = new LookbehindFree([
  [/(?=\b(?:Utility|Attack) Power \()/],
  [/(?=\bPower \()/, notBehind(/\b(?:Utility|Attack) $/, 9)],
], 'g');
const ATTACK_KEY_LINE = guarded(/\bAttack:\s*([^.]*vs\.?\s*(?:AC|Fortitude|Reflex|Will))/i, notBehind(/\b(?:an|a|the|that|this) $/i, 6));
const MISS_SEGMENT_RE = /^(?:on\s+(?:a\s+)?miss(?:es)?|miss)\s*[,:]?\s*/i;
const HIT_SEGMENT_RE = /^(?:on\s+(?:a\s+)?hit|hit)\s*[,:]?\s*/i;

/** "on a hit, the attack deals 1d6 fire damage" → "1d6 fire damage" (the spelling the damage grammar reads). */
const dropVerb = (s: string): string => s.replace(/^(?:the attack |it )?deals?\s+/i, '').trim();

/** S8b (data.unresolvedAttack, 51 alchemical items): "The item's level + 3 vs. Reflex" — the attack bonus written
 *  as the item's own level plus a number, resolved when the level is known. */
// 0.8.342 (Hamanu's Terrible Roar, a Sorcerer-King's Boon: "Close blast 3 (creatures in blast): level + 2 vs. Fortitude"):
// the bare "level + N" of an item's own attack is the item's level, the same convention its siblings spell out ("the
// boon's level + 4", "the shard's level + 3", "Item level + 3"; the tiers' +2/+4/+6 ride the item levels 6/16/26). Any
// one-word possessive names the item; "your", the wearer's or the wielder's level is the character's and is not this.
const ITEM_LEVEL_BONUS = /^(?:(?:the|this)\s+)?(?:(?!your\b|wearer|wielder|user)[a-z]+(?:['’]s?|s)?\s+)?level\s*\+\s*(\d+)$/i;

function makeAttackBlock(body: string, itemLevel: number | null = null): { rangeLine: string; target: string | null; attackLine: string; defense: string; bonus: number | null; hitLine: string | null; missLine: string | null } | null {
  const m = MAKE_ATTACK_RE.exec(body);
  // The same block with the verb left off — the delivery, the attack and a `Hit:` key, and no `Attack:`
  // key to read them from (the ammunition and reagent cards print it this way).
  const rest = m ? body.slice(m.index + m[0].length).trim()
    : (/^(?:Attack:\s*)?(?:Melee|Ranged|Close|Area)\b/i.test(body.trim()) ? body.trim().replace(/^Attack:\s*/i,'') : null);
  if (rest == null) return null;
  const vs = /\bvs\.?\s*(AC|Fortitude|Reflex|Will)\b/i.exec(rest);
  if (!vs || vs.index === 0) return null;
  const head = rest.slice(0, vs.index).replace(/[;,\s]+$/, '');
  const tail = rest.slice(vs.index + vs[0].length).replace(/^[;,.\s]+/, '');

  // The head is "<delivery>[ (target)][; ]<attack bonus>": the bonus is what follows the last ";" or the
  // target's closing bracket ("Area burst 1 within 10; +4", "Melee touch (one creature) Dexterity + 3").
  const semi = head.lastIndexOf(';');
  const par = head.lastIndexOf(')');
  let delivery = head;
  let bonusText = '';
  if (semi >= 0) { delivery = head.slice(0, semi); bonusText = head.slice(semi + 1).trim(); }
  // 0.8.342: "(creatures in blast): level + 2" — a colon after the target's bracket leads the bonus (Hamanu's Terrible Roar).
  else if (par >= 0) { delivery = head.slice(0, par + 1); bonusText = head.slice(par + 1).replace(/^\s*:\s*/, '').trim(); }
  else {
    const b = /\s+((?:\+\s*\d+|[A-Za-z'’ ]+\s*\+\s*\d+))$/.exec(head);
    if (b) { delivery = head.slice(0, b.index); bonusText = b[1].trim(); }
  }
  delivery = delivery.trim();
  // Inline semicolon target headers are the same target field as parentheses.
  const targetHeader = /;\s*targets?\s+([^;]+)$/i.exec(delivery);
  if(targetHeader)delivery=delivery.slice(0,targetHeader.index).trim();
  const paren = /\(([^)]*)\)\s*$/.exec(delivery);
  const bonus = /^\+?\s*(\d+)$/.exec(bonusText);
  const levelBonus = itemLevel != null ? ITEM_LEVEL_BONUS.exec(bonusText) : null;

  // The hit and miss bodies: the Hit:/Miss: keys when the block prints them, else the "on a hit, …" /
  // "on miss, …" segments, else everything after the attack line (the bare "1d6 fire damage, and …").
  let hitLine: string | null = null;
  let missLine: string | null = null;
  const hitKey = /\bHit:\s*(.*?)(?:\s*\b(?:Miss|Effect):|$)/is.exec(tail);
  if (hitKey) {
    hitLine = dropVerb(hitKey[1]) || null;
    missLine = /\bMiss:\s*(.*?)(?:\s*\bEffect:|$)/is.exec(tail)?.[1]?.trim() || null;
  } else {
    const hit: string[] = [];
    for (const seg of tail.replace(/\bEffect:\s*.*$/is, '').split(';').map(x => x.trim()).filter(Boolean)) {
      if (MISS_SEGMENT_RE.test(seg)) { missLine = dropVerb(seg.replace(MISS_SEGMENT_RE, '')) || null; continue; }
      hit.push(dropVerb(seg.replace(HIT_SEGMENT_RE, '')));
    }
    hitLine = hit.filter(Boolean).join('. ') || null;
  }
  return {
    rangeLine: (paren ? delivery.slice(0, paren.index) : delivery).trim(),
    target: targetHeader ? targetHeader[1].trim() : paren ? paren[1].trim() : null,
    attackLine: `${bonusText} vs. ${vs[1]}`.trim(),
    defense: vs[1],
    bonus: bonus ? parseInt(bonus[1], 10) : levelBonus ? (itemLevel as number) + parseInt(levelBonus[1], 10) : null,
    hitLine,
    missLine,
  };
}

/** "Power (Daily ✦ Fire): Minor Action. Trigger: … Effect: …" → the sheet's power input. */
export function parseItemPowerBlock(text: string, itemName: string, keyUsage = '', itemLevel: number | null = null): { input: PcPowerInput; usageRaw: string; clauses: number; deferredAttack?: string } {
  const s = String(text).replace(/\s+/g, ' ').trim();
  const head = POWER_HEAD.exec(s);
  const usageRaw = (head?.[1] ?? head?.[2] ?? '').trim() || keyUsage;
  const actionType = (head?.[3] ?? '').trim();
  let body = head ? s.slice(head[0].length) : s;
  // S8b: the action word printed twice, and a body that opens with its own "Effect:" key ("Minor Action.Effect:
  // You and each ally within 10 squares of you gain…" — Justice's Edge) — the key is the card's, not a clause.
  if (actionType) { const again = POWER_ACTION_AGAIN.exec(body); if (again && again[1].toLowerCase() === actionType.toLowerCase()) body = body.slice(again[0].length); }
  body = body.replace(/^Effect:\s*/i, '');
  // 0.8.311 (KiSXaFfxIFODeHEu5Dcz — Staff of the Faithful Arcanist): "As the cleric's healing word power
  // (Player's Handbook, page 62)." — the item borrows a printed card by name. The five staffs are the whole
  // family in the compendium; the card they borrow is spelled out here as the compendium prints it, so the
  // borrowed power compiles like the cleric's own (a surge plus the level's dice, close burst 5/10/15).
  {
    const borrowed = /^as the (?:cleric's |druid's )?healing word power\b/i.exec(body);
    if (borrowed) {
      const input: PcPowerInput = {
        id: `${itemName}-power`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: `${itemName} (power)`,
        usage: usageRaw, usageRaw,
        actionType: actionType || 'Minor Action',
        attackType: 'Close burst', rangeLine: 'Close burst 5 (10 at 11th level, 15 at 21st level)',
        keywords: [...new Set([...usageRaw.split(/[✦•]/).slice(1).join(',').split(',').map(x => x.trim()).filter(Boolean), 'Healing'])],
        className: null, level: null, target: 'You or one ally in the burst',
        attackLine: null, hitLine: null, missLine: null,
        effectLine: 'The target can spend a healing surge and regain 1d6 additional hit points. Level 6: 2d6 additional hit points. Level 11: 3d6 additional hit points. Level 16: 4d6 additional hit points. Level 21: 5d6 additional hit points. Level 26: 6d6 additional hit points.',
        triggerLine: null, specialLine: null,
        computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
      };
      return { input, usageRaw, clauses: 1 };
    }
  }
  let triggerLine: string | null = null;
  let effectLine: string | null = body;
  const tm = /\bTrigger:\s*(.*?)(?:\s*Effect:\s*(.*))?$/is.exec(body);
  if (tm) {
    triggerLine = tm[1].trim();
    effectLine = (tm[2] ?? '').trim() || null;
  }
  const keywords = usageRaw.split(/[✦•]/).slice(1).join(',').split(',').map(x => x.trim()).filter(Boolean);
  // Attack headers describe a delivery, not permission to discard preceding control flow.
  // Pull a complete explicit/legacy trigger out first; leave delayed or unknown setup manual.
  let attackBody=triggerLine ? effectLine??'' : body;
  const legacy=/^Use this power when\s+(.+?)\.\s*(?=Make an attack:)/i.exec(attackBody);
  if(legacy){triggerLine=legacy[1];attackBody=attackBody.slice(legacy[0].length);}
  const one = makeAttackBlock(attackBody, itemLevel);
  if (one) {
    const marker=MAKE_ATTACK_RE.exec(attackBody);
    const prefix=marker?attackBody.slice(0,marker.index).trim():'';
    // Complete action-description phrases seen on immediate attack blocks. These contain
    // no omitted mechanics; everything else remains explicit unsupported source text.
    const narrative=/^(?:You cause motes of light to burst out and attach to your enemies\.|Pull the ruby from the necklace and throw it\.|You whirl your weapon about to send spectral water spinning around you in a ghostly vortex\.|The weapon discharges a bolt of lightning\.|The robe shines bright with myriad colors\.|Celestial light blazes from this weapon as you|When you sound the horn,|Smash this weapon against the ground and|You stomp your foot and|Throw this stone to the ground in your square and)$/i;
    const deferredAttack=(prefix&&!narrative.test(prefix))||! /^(?:melee|ranged|close|area)\b/i.test(one.rangeLine)?attackBody:undefined;
    const input: PcPowerInput = {
      id: `${itemName}-power`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: `${itemName} (power)`,
      usage: usageRaw, usageRaw,
      actionType: actionType || 'Standard Action',
      attackType: null, rangeLine: deferredAttack?null:one.rangeLine,
      keywords, className: null, level: null, target: deferredAttack?null:one.target,
      attackLine: deferredAttack?null:one.attackLine, hitLine: deferredAttack?null:one.hitLine, missLine: deferredAttack?null:one.missLine,
      effectLine: deferredAttack?null:/\bEffect:\s*(.*)$/is.exec(attackBody)?.[1]?.trim() ?? null,
      triggerLine, specialLine: null,
      computedAttackBonus: deferredAttack?null:one.bonus, computedDamageExpression: null, targetDefense: deferredAttack?null:one.defense, type: null,
    };
    return { input, usageRaw, ...(deferredAttack?{deferredAttack}:{}), clauses: Math.max(1, splitClauses(`${one.hitLine ?? ''} ${one.missLine ?? ''}`).length + 1) };
  }
  // "Use this power when you are hit by an attack. You gain …" — the trigger
  // sits inside the Effect line; compilePcPower lifts it (implicit triggers).
  // The key must be the field's own ("Attack: Strength vs. AC"), never the tail of a sentence that
  // happens to end in the word ("Make an attack: …", handled above; "as part of that attack: …").
  const attackLine = ATTACK_KEY_LINE.exec(body)?.[1] ?? null;
  const hitLine = attackLine ? (/\bHit:\s*(.*?)(?:\s*(?:Miss|Effect):|$)/is.exec(body)?.[1] ?? null) : null;
  const missLine = attackLine ? (/\bMiss:\s*(.*?)(?:\s*Effect:|$)/is.exec(body)?.[1] ?? null) : null;
  const target = /\bTarget:\s*([^.]*)\./i.exec(body)?.[1] ?? null;
  const input: PcPowerInput = {
    id: `${itemName}-power`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: `${itemName} (power)`,
    usage: usageRaw, usageRaw,
    actionType: actionType || (triggerLine ? 'Immediate Reaction' : 'Standard Action'),
    attackType: attackLine ? 'Melee' : null, rangeLine: null,
    keywords, className: null, level: null, target,
    attackLine, hitLine, missLine,
    effectLine: attackLine ? (/\bEffect:\s*(.*)$/is.exec(body)?.[1]?.trim() ?? null) : effectLine,
    triggerLine, specialLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
  };
  const clauses = Math.max(1, splitClauses(effectLine || body).length + (triggerLine ? 1 : 0));
  return { input, usageRaw, clauses };
}

/**
 * S4 (item.consumableUsage — potions, elixirs, alchemical items, whetstones, poisons, ammunition): how a
 * charge is spent, read off the `consume` effect the block's own text compiled to. The bar's control says
 * the word the card says ("Drink", "Apply", "Use"); an oil or a poison is applied to something, a potion
 * or an elixir is drunk, anything else is used.
 */
function consumeVerbOf(effects: readonly Effect[]): Extract<PowerUsage, { kind: 'consumable' }>['consume'] {
  const e = effects.find((x): x is Extract<Effect, { kind: 'consume' }> => x.kind === 'consume');
  if (!e) return undefined;
  if (e.applyTo || e.what === 'oil' || e.what === 'poison') return 'apply';
  if (e.what === 'potion' || e.what === 'elixir') return 'drink';
  return 'use';
}

/**
 * S8b (misc.equalTo on items — 390 notes on 349 items, the largest item family left): a count written as the item's
 * own enhancement bonus, which the card knows at compile time the way a power knows its ability modifiers:
 *
 *   "equal to the weapon's enhancement bonus"            the +N itself (the weapon, armor, totem, symbol, rod, staff,
 *                                                        wand, orb, ki focus, tome, amulet, pact blade, "this item")
 *   "equal to twice the armor's enhancement bonus"       a multiple ("twice", "three times", "five times")
 *   "equal to 5 + the weapon's enhancement bonus"        a base plus the bonus
 *   "equal to the enhancement bonus of this armor"       the same count said the other way round
 *   "The bonus equals twice the implement's enhancement bonus."   the value sentence `resolveBonusEquals` folds
 *
 * The phrase becomes the number, then the same tails `substituteAbilityCounts` rewrites for an ability modifier
 * are rewritten here for a literal ("a number of squares equal to 2" → "2 squares", "temporary hit points equal to
 * 10" → "10 temporary hit points", "a bonus to damage rolls equal to 2" → "a +2 bonus to damage rolls"), so the
 * grammar reads a plain count. An item with no enhancement leaves the text as printed (fail loud downstream).
 */
// "the enhancement bonus of this weapon" is read first and whole (the thing's name is consumed), then "the weapon's
// enhancement bonus" with an optional possessive before the words, then the bare "its / this item's".
const ENH_THING = String.raw`the enhancement bonus of (?:this|the|that|your) [a-z'’-]+(?: [a-z'’-]+)?|(?:the|this|that|its|your)\s+(?:[a-z'’ -]{1,30}?\s+)?enhancement bonus|its enhancement bonus|this item'?s enhancement bonus`;
// 0.8.349 (D-ITEMS — Thoughtspike Weapon, Orb of Unstoppable Decline: "1d10 + the weapon's enhancement bonus"): the base
// number is never a die's size ("1d10 + 1" had folded to "1d11").
// 0.8.351 (O-OPS-B, Safari 16.0–16.3): was `(?:(?<![\dd])(\d+)\s*\+\s*)?<rest>` — the optional base number is tried
// first (behind a test for the digit / "d" before it), then the rest alone, whose `(?:(?!)(\d+))?` keeps the group
// numbering and leaves the base undefined, as the skipped group did.
const ENH_REST = String.raw`(?:(twice|two times|three times|four times|five times|ten times|half)\s+)?(?:${ENH_THING})(?:\s*\+\s*(\d+))?`;
const ENH_COUNT = new LookbehindFree([
  [new RegExp(String.raw`(\d+)\s*\+\s*${ENH_REST}`, 'i'), notBehind(/[\dd]$/i, 1)],
  [new RegExp(String.raw`(?:(?!)(\d+))?${ENH_REST}`, 'i')],
], 'g');
export function substituteEnhancementCounts(text: string | null | undefined, enhancement: number | null | undefined): string {
  const s = String(text ?? '');
  if (!s || !enhancement || enhancement <= 0 || !/enhancement bonus/i.test(s)) return s;
  const MULT: Record<string, number> = { twice: 2, 'two times': 2, 'three times': 3, 'four times': 4, 'five times': 5, 'ten times': 10, half: 0.5 };
  // The stamp's own restatement ("grants a +2 enhancement bonus to attack rolls and damage rolls") is a rule-3 line,
  // not a count; leave it for the residual policy.
  if (/\b(?:grants?|adds?|gives?) (?:you )?(?:a|an|its) (?:\+\d+ )?enhancement bonus to (?:attack rolls and damage rolls|attack and damage rolls)\b/i.test(s)) return s;
  const withNumbers = s.replace(ENH_COUNT, (_all, base: string | undefined, mult: string | undefined, extra: string | undefined) => {
    const m = mult ? MULT[mult.toLowerCase()] ?? 1 : 1;
    return String(Math.floor(enhancement * m) + (base ? parseInt(base, 10) : 0) + (extra ? parseInt(extra, 10) : 0));
  })
    // 0.8.331 (Bloodiron Weapon: "takes 1d10 damage per enhancement bonus of this weapon"): dice counted per plus, as the
    // Critical line's "+1d6 damage per plus" is.
    .replace(/\b(\d+)d(\d+)(\s+(?:extra\s+)?(?:[a-z]+\s+)?damage)\s+per\s+(?:point\s+of\s+)?enhancement\s+bonus(?:\s+of\s+(?:this|the)\s+(?:weapon|armor|implement|item|rod|staff|wand|orb|holy symbol|symbol|totem|tome|ki focus))?\b/gi,
      (_a, n: string, x: string, rest: string) => `${parseInt(n, 10) * enhancement}d${x}${rest}`);
  return withNumbers
    .replace(/\ba number of squares (?:equal to|up to) (\d+)\b/gi, (_a, n: string) => `${n} squares`)
    .replace(/\b(gains?|takes?|receives?|with)\s+an?\s+([a-z]+\s+)?(bonus|penalty)\s+(to|on)\s+([^.;,]{1,60}?)\s+equal to (\d+)\b/gi,
      (_a, verb: string, kind: string | undefined, bp: string, to: string, obj: string, n: string) => `${verb} a ${/^penalt/i.test(bp) ? '-' : '+'}${n} ${kind ?? ''}${bp} ${to} ${obj}`)
    .replace(/\bwith\s+an?\s+([a-z]+\s+)?(bonus|penalty)\s+equal to (\d+)\b(?!\s+(?:to|on)\b)/gi,
      (_a, kind: string | undefined, bp: string, n: string) => `with a ${/^penalt/i.test(bp) ? '-' : '+'}${n} ${kind ?? ''}${bp}`)
    .replace(/\bresist(?:ance)?\s+to\s+(all|[a-z]+)\s+damage equal to (\d+)\b/gi, (_a, kind: string, n: string) => `resist ${n} ${kind}`)
    // "You gain cold resistance equal to 3 + twice the armor's enhancement bonus" (Wintersnap Armor) → "resist 5 cold".
    .replace(/\b(all|acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\s+resistance equal to (\d+)\b/gi, (_a, kind: string, n: string) => `resist ${n} ${kind}`)
    .replace(/\b(gains?)\s+temporary hit points equal to (\d+)\b/gi, (_a, v: string, n: string) => `${v} ${n} temporary hit points`)
    .replace(/\b(regains?)\s+(?:an\s+)?(?:additional|extra)?\s*hit points equal to (\d+)\b/gi, (_a, v: string, n: string) => `${v} ${n} hit points`)
    .replace(/\b(takes?|deals?)\s+(extra\s+)?((?:[a-z]+\s+)?)damage equal to (\d+)\b/gi, (_a, v: string, extra: string | undefined, type: string, n: string) => `${v} ${n} ${extra ?? ''}${type}damage`)
    .replace(/\b(deals?)\s+(extra\s+)?((?:[a-z]+\s+)?)damage\s+to\s+(the target|it|that (?:creature|enemy|target)|each (?:target|enemy|creature)|one (?:enemy|creature|target))\s+equal to (\d+)\b/gi,
      (_a, v: string, extra: string | undefined, type: string, obj: string, n: string) => `${v} ${n} ${extra ?? ''}${type}damage to ${obj}`)
    .replace(/\bextra damage equal to (\d+)\b/gi, (_a, n: string) => `${n} extra damage`)
    // 0.8.325 (Rain of Hammers Ki Focus): "takes damage equal to 2 + this focus's enhancement bonus damage" — the card's
    // own trailing word survives the fold and the line read "takes 3 damage damage".
    .replace(/\b(\d+ (?:extra )?(?:[a-z]+ )?damage) damage\b/gi, '$1');
}

/** "This flask holds 3 charges" / "3 charges" — how many uses a consumable carries; one when it says none. */
const CHARGES_RE = /\b(?:has|holds|contains|with)\s+(\d+)\s+charges?\b|\b(\d+)\s+charges\b/i;

export function compileItemPower(text: string, itemName: string, keyUsage: string, ctx: ItemCompileCtx, itemLevel: number | null = null): CompiledItemPower {
  const { input, usageRaw, deferredAttack } = parseItemPowerBlock(text, itemName, keyUsage, itemLevel);
  // 0.8.351 (O-ITEMS): the sentences a tier refers back to, spelled out before the tiers come off (readers/items-1105).
  input.effectLine = rewriteItemTierText(input.effectLine);
  // 0.8.349 (D-ITEMS): the block's "Augment N: …" tiers come off the base use and ride `augmentLines` (readers/items-1103).
  const augmentRegains = liftItemAugments(input);
  // 0.8.349 (D-ITEMS): the named item lines owed since 0.8.330 (readers/items-1103 `rewriteItemPowerInput`).
  const itemMarks = rewriteItemPowerInput(input, ctx.race ?? null);
  // 0.8.353 (O-LEADERS2): Rod of Divinity's subjectless trigger, the Orb's burst, Horn of Baldagyr's first turn (leaderGrammar1106).
  rewriteLeaderItemInput(input, String(text));
  // PHB 274: ability-based attack bonuses include half the character's level.
  // Fixed printed totals and item-level formulas were already resolved above and
  // must not gain half level again. Only a complete, single-ability formula fits.
  if (input.computedAttackBonus == null && input.attackLine) {
    const fixed = /^([+-]?\d+)\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)$/i.exec(input.attackLine.trim());
    if (fixed) input.computedAttackBonus = Number(fixed[1]);
    const characterLevel=/^your level\s*([+-])\s*(\d+)\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)$/i.exec(input.attackLine.trim());
    if(characterLevel&&Number.isFinite(ctx.level))input.computedAttackBonus=ctx.level+Number(characterLevel[2])*(characterLevel[1]==='-'?-1:1);
    const ability = /^(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)(?: modifier)?(?:\s*([+-])\s*(\d+))?\s+vs\.?\s+(?:AC|Fortitude|Reflex|Will)$/i.exec(input.attackLine.trim());
    if (ability) {
      const key = ability[1].slice(0, 3).toLowerCase() as AbilityKey;
      const score = ctx.abilities[key];
      if (Number.isFinite(score) && Number.isFinite(ctx.level)) {
        input.computedAttackBonus = Math.floor((score - 10) / 2) + Math.floor(ctx.level / 2)
          + (ability[3] ? Number(ability[3]) * (ability[2] === '-' ? -1 : 1) : 0);
      }
    }
  }
  // The item substitution has already bound its own enhancement. Consume
  // only the complete printed attack-roll annotation, never a conditional
  // modifier or a bonus to some other roll. It belongs to this attack once.
  let annotationBonus = 0;
  if(input.computedAttackBonus != null && input.hitLine){
    const annotation=/^\(\s*(?:apply a bonus to the attack roll equal to\s+(\d+)|add\s+(\d+)\s+as an enhancement bonus to the attack roll)\s*\)\s*[;.]?\s*/i.exec(input.hitLine);
    if(annotation){annotationBonus=Number(annotation[1]??annotation[2]);input.computedAttackBonus+=annotationBonus;input.hitLine=input.hitLine.slice(annotation[0].length);}
  }
  // 0.8.351 (O-FLOW-UX, U-FLOW's "item cards show one attack term"): the parts the bonus was built from, for the Targets
  // panel's breakdown. Display only — the roll still uses `bonus`; kept only when they add up to it (`withAttackParts`).
  const attackParts = itemAttackParts(input.attackLine, itemLevel, ctx, annotationBonus);
  // 0.8.330 (lane pn-wrong-auto-3): the item's name binds its triggers' "with this weapon" to its own weapon.
  const compiled = compilePcPower(input, { level: ctx.level, abilities: ctx.abilities, weaponDieExpr: ctx.weaponDieExpr ?? '1d8', ownItem: itemName });
  const def = compiled.def;
  // 0.8.351 (O-GRAMMAR-C item 3, Creation Secret): the power is this item's ("You use a magic item's daily power").
  def.fromItem = itemName;
  withAttackParts(def, attackParts);
  // 0.8.330 (Armor of Dark Majesty — four sampled seatings: "Power (Daily): Minor Action. Place your Warlock's Curse on
  // any enemy you can see, rather than the nearest enemy."): a use that places the owner's own designation on a creature
  // the card names by sight. The block prints no Target line, so the power is the designation card itself — the curse
  // (or quarry) on one enemy the user can see (`TargetSpec.visible`), never only the nearest; within sight, as the class
  // feature's own card is (range 100).
  {
    const place = /^(?:you can |you may )?(?:place|designate|put) your (warlock's curse|hunter's quarry) on any enemy (?:that )?you can see(?:,?\s*(?:rather than|instead of) the nearest(?: enemy)?)?\.?$/i.exec((input.effectLine ?? '').trim());
    if (place && !input.triggerLine && !input.attackLine && def.effect.length === 0) {
      const which = /curse/i.test(place[1]) ? 'curse' as const : 'quarry' as const;
      def.area = { kind: 'ranged', range: 100 };
      def.targets = { count: 'one', filter: 'enemy', visible: true, text: 'any enemy you can see' };
      def.effect = [{ kind: 'designate', which, who: 'target' }];
      const i = compiled.notAutomated.findIndex(n => n.replace(/[.\s]+$/, '') === (input.effectLine ?? '').trim().replace(/[.\s]+$/, ''));
      if (i >= 0) compiled.notAutomated.splice(i, 1);
      def.notAutomated = [...compiled.notAutomated];
      if (def.notAutomated.length === 0) delete def.notAutomated;
    }
  }
  readItemBasicAttack(input, def, compiled.notAutomated, itemName);
  // 0.8.351 (O-ITEMS): "each enemy in a close burst 1 centered on you" in a triggered body (readers/items-1105).
  readTriggerBurst(def, input.effectLine);
  dropRestatedConditions(def);
  readItemSwingAtTriggering(def, input.effectLine, itemName, compiled.notAutomated);
  orderBeforeTiers(def, text);
  readOwnAttackPrelude(def, input.triggerLine, input.effectLine, compiled.notAutomated);
  // 0.8.353 (O-REROLL-D): an item power whose check reroll names its own moment (Choker of Eloquence, Dynamic Belt, Crown of Command).
  if (readCheckRerollItemCard(def, input.effectLine, itemName, compiled.notAutomated)) { if (compiled.notAutomated.length) def.notAutomated = [...compiled.notAutomated]; else delete def.notAutomated; }
  readSenseGrant(def, input.effectLine, compiled.notAutomated);
  readTeleportAlliesAlong(def, compiled.notAutomated);
  readLightShroud(def, input.effectLine, compiled.notAutomated);
  // 0.8.353 (O-REROLL-C — Avandra's Whisper): "Reroll one attack roll or damage roll made with this weapon" — two heads.
  readRerollItemCard(def, input.effectLine, itemName, compiled.notAutomated);
  readExpendRerollItemCard(def, input.triggerLine, input.effectLine, itemName, compiled.notAutomated);
  if (def.trigger && def.notAutomated && def.notAutomated.length !== compiled.notAutomated.length) { if (compiled.notAutomated.length) def.notAutomated = [...compiled.notAutomated]; else delete def.notAutomated; }
  {
    const augNotes = wireItemAugments(def, augmentRegains);
    if (augNotes.length) { compiled.notAutomated.push(...augNotes); def.notAutomated = [...compiled.notAutomated]; }
    const fin = finishItemPower(def, itemMarks, itemName);
    // 0.8.353 (O-LEADERS2): Star of Corellon's pick, Champion's Hauberk's price, Artificer's Belt, the Discerning Watcher's 10.
    const lead = finishLeaderItemPower(def, input);
    const kept = compiled.notAutomated.filter(n => !fin.cleared(n) && !lead.cleared(n));
    if (kept.length !== compiled.notAutomated.length) {
      compiled.notAutomated.splice(0, compiled.notAutomated.length, ...kept);
      if (kept.length) def.notAutomated = [...kept]; else delete def.notAutomated;
    }
  }
  // 0.8.353 (O-ITEMS2 — Psychokinetic Weapon): the ranged basic attack with this weapon as if thrown (readers/items-1106).
  readThrownAnyway(def, input.effectLine, itemName, compiled.notAutomated);
  if(deferredAttack){compiled.notAutomated.push(`Delayed or unsupported attack setup: ${deferredAttack}`);def.notAutomated=[...compiled.notAutomated];}
  if(input.triggerLine&&/\b(?:attacks?|hits?|misses?)\b[^.]*\bor\s+(?:moves?|shifts?|teleports?|leaves?|enters?)\b/i.test(input.triggerLine)&&def.trigger){
    const warning=`Compound trigger requires review: ${input.triggerLine}`;
    compiled.notAutomated.push(warning);def.notAutomated=[...compiled.notAutomated];
  }
  // A daily ITEM power draws on the item-daily budget, not the power's own daily use.
  if (def.usage.kind === 'daily') def.usage = { kind: 'itemDaily' };
  // S4: a consumable expends the item itself — the charge count and the word the bar's control uses.
  if (def.usage.kind === 'consumable') {
    const charges = CHARGES_RE.exec(String(text));
    const consume = consumeVerbOf([...def.effect, ...def.hit, ...def.miss]);
    def.usage = {
      kind: 'consumable',
      charges: charges ? parseInt(charges[1] ?? charges[2], 10) : 1,
      ...(consume ? { consume } : {}),
    };
  }
  return { def, notAutomated: compiled.notAutomated, text: String(text).replace(/\s+/g, ' ').trim(), usageRaw };
}

// ── Critical dice ─────────────────────────────────────────────────────────

/**
 * A magic item's Critical line, whole (S3, item.critDice — 754 distinct lines on 5,092 items). The family:
 *
 *   "+1d6 damage per plus"                      the die per point of enhancement (497 items)
 *   "+6d6 damage" / "+6d8" / "+1d8 per plus"    a fixed die, with or without the word "damage"
 *   "+1d6 fire damage per plus"                 a typed die
 *   "+1d6 damage per plus, or +1d10 damage per plus against a bloodied target"
 *                                               an alternate die under a scope (`CritDieAlternate`)
 *   "+1d6 damage per plus, and the target is dazed (save ends)"
 *                                               dice plus riders, read by the same rider grammar
 *   "The target is knocked prone."               riders alone, no dice
 *   "None"                                       nothing to roll and nothing to say
 *
 * `expr` (and every alternate's) is already multiplied by the enhancement. Anything the grammar cannot
 * read stays in `note` (fail loud), including an alternate whose scope is not a predicate it knows.
 */
export interface CritLine {
  expr: string | null;
  /** The base die's damage type when the line names one ("fire"); absent = the attack's own type. */
  type?: string[];
  /** The first alternate whose predicate holds replaces `expr` and `type`. */
  alternates?: CritDieAlternate[];
  /** The rest of the line as effects the engine applies on the critical hit. */
  riders?: Effect[];
  note: string | null;
}

const CRIT_TYPE = String.raw`((?:(?:${DAMAGE_TYPE_WORDS.join('|')})(?:\s+(?:and|or)\s+(?:${DAMAGE_TYPE_WORDS.join('|')}))*)\s+)?`;
/** "+1d6 fire damage per plus" / "+6d8" — the die, its type, and whether it scales with the enhancement. */
const CRIT_DIE = String.raw`\+?\s*(\d+)\s*d(\d+)\s*${CRIT_TYPE}(?:damage\b)?\s*(per plus)?`;
const CRIT_BASE_RE = new RegExp(String.raw`^${CRIT_DIE}`, 'i');
/** ", or +1d10 damage per plus against a bloodied target" / "(+1d10 per plus against a bloodied enemy)". */
const CRIT_ALT_RE = new RegExp(String.raw`^[\s,]*(?:or\s+|\(\s*(?:or\s+)?)?${CRIT_DIE}([^,.()]*)\)?`, 'i');

export function critDieExprFrom(critical: string | null | undefined, enhancement: number): CritLine {
  const s = String(critical ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return { expr: null, note: null };
  // "None" is a line that says there is nothing to roll; "See Special" points at prose the card holds
  // elsewhere and still fails loud.
  if (/^(?:none|n\/a|-|—)\.?$/i.test(s)) return { expr: null, note: null };
  const plus = Math.max(1, enhancement);
  const dieOf = (m: RegExpExecArray): string => `${parseInt(m[1], 10) * (m[4] ? plus : 1)}d${m[2]}`;
  const typeOf = (m: RegExpExecArray): string[] => (m[3] ?? '').toLowerCase().match(/[a-z]+/g)?.filter(w => w !== 'and' && w !== 'or') ?? [];

  let rest = s;
  let expr: string | null = null;
  let type: string[] = [];
  const base = CRIT_BASE_RE.exec(rest);
  if (base) {
    expr = dieOf(base);
    type = typeOf(base);
    rest = rest.slice(base[0].length);
  }

  // Alternates, while each one's scope is a predicate the grammar knows.
  const alternates: CritDieAlternate[] = [];
  if (expr) {
    for (;;) {
      const alt = CRIT_ALT_RE.exec(rest);
      if (!alt) break;
      const scope = alt[5].replace(/^\s+|[\s.)]+$/g, '');
      const when = scope ? predicateFrom(scope) : null;
      if (!when) break;                                  // an unreadable scope stays in the residue
      const altType = typeOf(alt);
      alternates.push({ expr: dieOf(alt), ...(altType.length > 0 ? { type: altType } : {}), when });
      rest = rest.slice(alt[0].length);
    }
  }

  // Whatever is left is prose the rider grammar reads ("and the target is dazed (save ends)").
  const riders: Effect[] = [];
  const notes: string[] = [];
  rest = rest.replace(/^[\s,.;]*(?:and|plus)\s+/i, '').replace(/^[\s,.;]+/, '').trim();
  // "+ Dexterity modifier damage x2" (Graceful Weapon, Stout Weapon): the ability modifier is multiplied by
  // the enhancement, and no Effect says that — the whole line fails loud rather than losing the multiplier.
  if (/\bx\s*\d+\b/i.test(rest)) return { expr, note: `critical dice: ${s}` };
  if (rest) {
    const r = parseEffectText(rest, { who: 'hit', keywords: [] });
    riders.push(...r.effects);
    notes.push(...r.notAutomated);
  }
  const note = expr === null && riders.length === 0 ? `critical dice: ${s}`
    : notes.length > 0 ? `critical: ${notes.join('; ')}`
    : null;
  return {
    expr,
    ...(type.length > 0 ? { type } : {}),
    ...(alternates.length > 0 ? { alternates } : {}),
    ...(riders.length > 0 ? { riders } : {}),
    note,
  };
}

// ── The item ──────────────────────────────────────────────────────────────

const RIDER_RULES = /:(?:damage|attack)\b|\+\d+ [A-Za-z ]+(?:Defense|AC|Reflex|Fortitude|Will|Speed|Initiative|Saving|Resist)/i;

/**
 * S8b (damage.weaponDieOrCrit on items — 78 base items, 330 cards): a Property that speaks about the critical hit
 * is the Critical line's business, not a feature's:
 *
 *   "On a critical hit you deal +1d12 damage instead of +1d6 against reptiles."      (Scalebane Weapon)
 *   "On a critical hit you deal +2d10 radiant damage instead of +2d6 against undead creatures."
 *   "On a critical hit you deal +6d8 damage instead of +6d6 against targets affected by your Warlock's Curse."
 *   "On a critical hit you deal +1d8 damage instead of +1d6 if you have combat advantage." / "on a charge" /
 *   "with opportunity attacks" / "when you are flanking an opponent"
 *                                                → a `CritDieAlternate` (the dice as printed are already the
 *                                                  enhancement's multiple) under the scope `predicateFrom` reads
 *   "On a critical hit the target is knocked prone."   (Staggering Weapon)
 *   "On a critical hit you can shift 1 square." / "you gain 10 temporary hit points"
 *                                                → riders the engine applies on the critical hit (`critRiders`)
 *
 * A scope the predicate grammar does not know ("against evil creatures", "when used as a melee weapon") and a rider
 * the effect grammar cannot read stay noted (fail loud). The other sentences of the Property go on to the feature
 * compiler as before.
 */
const CRIT_PROPERTY_HEAD = /^on a critical hit,?\s+/i;
const CRIT_PROPERTY_ALT = new RegExp(String.raw`^(?:you deal|this weapon deals|the weapon deals|it deals)\s+\+?(\d+d\d+)\s+${CRIT_TYPE}damage\s+instead of\s+\+?\d+(?:d\d+)?(?:\s+(?:[a-z]+\s+)?damage)?\s*(.*?)\s*\.?$`, 'i');
export function liftCritProperty(property: string, itemName: string): { rest: string; alternates: CritDieAlternate[]; riders: Effect[]; lines: SheetLine[] } {
  const alternates: CritDieAlternate[] = [];
  const riders: Effect[] = [];
  const lines: SheetLine[] = [];
  const rest: string[] = [];
  for (const sentence of splitSentences(property)) {
    if (!CRIT_PROPERTY_HEAD.test(sentence)) { rest.push(sentence); continue; }
    const body = sentence.replace(CRIT_PROPERTY_HEAD, '').trim();
    const noted = (note: string): SheetLine => {
      const family = familyOf(note);
      return isNoPlayEffect(family)
        ? { source: itemName, kind: 'itemProperty', text: sentence, verdict: 'noPlayEffect', via: 'residual', family, rule: RESIDUAL_RULE[family], note }
        : { source: itemName, kind: 'itemProperty', text: sentence, verdict: 'noted', via: 'engine', family, note };
    };
    const alt = CRIT_PROPERTY_ALT.exec(body);
    if (alt) {
      const scope = alt[3].replace(/^[\s,]+|[\s.]+$/g, '');
      const when = scope ? predicateFrom(scope) : { kind: 'always' as const };
      if (!when) { lines.push(noted(`critical: scope not understood (${scope})`)); continue; }
      const type = (alt[2] ?? '').toLowerCase().match(/[a-z]+/g)?.filter(w => w !== 'and' && w !== 'or') ?? [];
      alternates.push({ expr: alt[1], ...(type.length > 0 ? { type } : {}), when });
      lines.push({ source: itemName, kind: 'itemProperty', text: sentence, verdict: 'automated', via: 'engine' });
      continue;
    }
    const r = parseEffectText(body, { who: 'hit', keywords: [], sourceLabel: itemName });
    if (r.notAutomated.length === 0 && r.effects.length > 0) {
      riders.push(...r.effects);
      lines.push({ source: itemName, kind: 'itemProperty', text: sentence, verdict: 'automated', via: 'engine' });
      continue;
    }
    for (const n of r.notAutomated.length ? r.notAutomated : [body]) lines.push(noted(`critical: ${n}`));
  }
  return { rest: rest.join(' '), alternates, riders, lines };
}

/**
 * S4 (item.weaponProperty, I1 — 127 silent weapons): the compendium's own `Properties` field, typed onto
 * `WeaponInfo`. Each rule below is the parenthetical the weapon's Full Text prints beside the property
 * (PH p.218), never a name list:
 *
 *   Versatile     one-handed, +1 damage held in two hands; a Small wielder must use it two-handed and
 *                 gets no extra damage.
 *   Defensive     +1 AC while you wield it in one hand and another MELEE weapon in the other.
 *   Stout         "can be treated as a two-handed weapon" (the urgrosh, for feats and powers).
 *   Small         a two-handed or versatile weapon a Small character uses the way a Medium one does.
 *   Off-hand      light enough to hold and attack with while a weapon is in the main hand.
 *   High crit     maximum weapon damage plus an extra 1[W]/2[W]/3[W] by tier on a critical hit.
 *   Brutal N      reroll any weapon die showing N or lower (the number is printed in the Full Text).
 *   Heavy thrown  a ranged mode off Strength; Light thrown, off Dexterity — the `Range` field carries the
 *                 distances ("5/10", the trident's "3/6").
 *   Load free / Load minor   what reloading costs between shots.
 *   Reach         attacks reach 2 squares.
 *
 * A property no rule claims (the homebrew "Mounted", "Flying") stays printed in `properties` and is
 * reported by `weaponPropertyLines` — fail loud, never a silent flag.
 */
const WEAPON_PROPERTY_RULES: Array<{ re: RegExp; apply: (w: WeaponProperties, m: RegExpExecArray) => void }> = [
  { re: /^versatile$/, apply: w => { w.versatile = true; } },
  { re: /^defensive$/, apply: w => { w.defensive = true; } },
  { re: /^stout$/, apply: w => { w.stout = true; } },
  { re: /^small$/, apply: w => { w.small = true; } },
  { re: /^off[\s-]?hand$/, apply: w => { w.offHand = true; } },
  // sHlLtCzaugYjDO3VJ3LA: a superior double weapon (double axe/sword/flail/scimitar, urgrosh). The
  // Properties field never actually prints "Double" for the FMP entries checked (Defensive/Stout/High Crit
  // instead) — this rule catches a card that DOES print it (homebrew, or a future compendium fix) — but the
  // reliable signal is the Full Text's own category line ("Superior double melee weapon"), read below.
  { re: /^double$/, apply: w => { w.double = true; } },
  { re: /^high[\s-]?crit$/, apply: w => { w.highCrit = true; } },
  { re: /^heavy[\s-]?thrown$/, apply: w => { w.heavyThrown = true; } },
  { re: /^light[\s-]?thrown$/, apply: w => { w.lightThrown = true; } },
  { re: /^load\s+(free|minor)$/, apply: (w, m) => { w.load = m[1].toLowerCase() as 'free' | 'minor'; } },
  { re: /^reach$/, apply: w => { w.reach = 2; } },
  { re: /^brutal(?:\s+(\d+))?$/, apply: (w, m) => { if (m[1]) w.brutal = parseInt(m[1], 10); } },
  // 0.8.290 (NNIxfsJAhYQLJFu0l0bo): the superior implement's "Accurate (+1 bonus to attack rolls
  // made with an accurate implement)". The seat turns the flag into an attack modifier on implement attacks.
  { re: /^accurate$/, apply: w => { w.accurate = true; } },
  // 0.8.348 (D-WEAPONS, Guardian staff — PHB3 superior implements): "Shielding" is seated as a trigger (weaponFeatureRules.ts
  // `shieldingTriggers`) for a build with Superior Implement Training (<item>). "Energized (force)" stays a noted line: its
  // +2/+3/+4 is the builder's stamp (`implement,Force:damage(<item>)`; the two "+1 <item>" rules are its paragon and epic
  // steps, not an AC bonus) and whether the delve's card total carries it is not verified here.
  { re: /^shielding$/, apply: w => { w.shielding = true; } },
  // 0.8.351 (O-WEAPONS): "Energized (force)" — +2/+3/+4 damage on attack powers with the matching keyword made through the
  // implement — is in the sheet's damage workup (powerMath `implementPropertyDamageTerms`), and the delve rolls that
  // expression (verified end to end: tests/combat/o-weapons-1105-guardian.test.ts). Nothing for the engine to flag.
  // 0.8.353 (O-GEAR2): that test fed the sheet's workup to the delve card; the delve's own cards (usePowerUsage) never carry
  // it. The seat now lays it as a modifier on implement attacks through the item (superiorImplement.ts).
  { re: /^energized(?:\s*\([a-z]+\))?$/, apply: () => { /* the seat's modifier (superiorImplement.ts) */ } },
];

/** What `weaponPropertiesFrom` builds: the printed list plus the typed flags the engine reads. */
export type WeaponProperties = Partial<WeaponInfo> & { properties: string[] };

const RANGE_FIELD_RE = /^\s*(\d+)\s*\/\s*(\d+)\s*$/;

function readWeaponProperties(fields: Record<string, string>): { info: WeaponProperties; unread: string[] } {
  const f = fields ?? {};
  const printed = String(f.Properties ?? '').split(/,\s*/).map(s => s.trim().toLowerCase()).filter(Boolean);
  const info: WeaponProperties = { properties: printed };
  const unread: string[] = [];
  for (const p of printed) {
    const rule = WEAPON_PROPERTY_RULES.find(r => r.re.test(p));
    if (!rule) { unread.push(p); continue; }
    rule.apply(info, rule.re.exec(p) as RegExpExecArray);
  }
  // "Brutal" with no number in the Properties field prints it in the Full Text ("Brutal 2 (A brutal
  // weapon's minimum damage…)"); a brutal weapon with neither is brutal 1.
  if (printed.some(p => /^brutal\b/.test(p)) && info.brutal == null) {
    const ft = /\bbrutal\s+(\d+)\b/i.exec(String(f['Full Text'] ?? ''));
    info.brutal = ft ? parseInt(ft[1], 10) : 1;
  }
  const range = RANGE_FIELD_RE.exec(String(f.Range ?? ''));
  if (range) info.ranged = { normal: parseInt(range[1], 10), long: parseInt(range[2], 10) };
  if (/two/i.test(String(f['Hands Required'] ?? ''))) info.twoHanded = true;
  // sHlLtCzaugYjDO3VJ3LA: the double axe/sword/flail/scimitar and the urgrosh all print "Hands Required: One-
  // Handed" (each end is one-handed; wielding both together needs both hands) and never list "Double" among
  // Properties — the Full Text's own category line is the one place the compendium says so ("Double Scimitar
  // \r Superior double melee weapon", "Urgrosh \r Superior double melee weapon").
  if (info.double == null && /\bdouble\s+melee\s+weapon\b/i.test(String(f['Full Text'] ?? ''))) info.double = true;
  return { info, unread };
}

/**
 * The item's own data → the `WeaponInfo` flags the engine reads (`item.weaponProperty`). The stamp
 * (heroSetup) merges this with the weapon's name, die and enhancement.
 */
export function weaponPropertiesFrom(fields: Record<string, string>): WeaponProperties {
  return readWeaponProperties(fields).info;
}

/** "Versatile, Heavy thrown" → one line per property; a property the flags carry is the engine's. */
export function weaponPropertyLines(itemName: string, fields: Record<string, string>): SheetLine[] {
  const { info, unread } = readWeaponProperties(fields);
  return info.properties.map(p => {
    if (!unread.includes(p)) return { source: itemName, kind: 'weapon' as const, text: p, verdict: 'automated' as const, via: 'engine' as const };
    const note = `weapon property: ${p}`;
    return { source: itemName, kind: 'weapon' as const, text: p, verdict: 'noted' as const, via: 'engine' as const, family: familyOf(note), note };
  });
}

export function compileItem(item: ItemInput, ctx: ItemCompileCtx): CompiledItem {
  const f = item.fields ?? {};
  const lines: SheetLine[] = [];
  const enhancement = item.enhancement ?? (/^\+?(\d+)/.exec(String(f.Enhancement ?? ''))?.[1] ? parseInt(String(f.Enhancement), 10) : 0);
  const noted = (text: string, note: string, kind: SheetLine['kind'] = 'itemPower'): SheetLine => {
    const family = familyOf(note);
    return isNoPlayEffect(family)
      ? { source: item.name, kind, text, verdict: 'noPlayEffect', via: 'residual', family, rule: RESIDUAL_RULE[family], note }
      : { source: item.name, kind, text, verdict: 'noted', via: 'grammar', family, note };
  };

  if (f.Enhancement) lines.push({ source: item.name, kind: 'itemProperty', text: `Enhancement: ${f.Enhancement}`, verdict: 'automated', via: 'stamp' });
  if (f.Properties) lines.push(...weaponPropertyLines(item.name, f));

  let crit: CritLine = { expr: null, note: null };
  if (f.Critical) {
    // 0.8.353 (O-ITEMS2 — Staff of Scourging Revelation): "equal to twice the staff's enhancement bonus" folded first.
    crit = critDieExprFrom(foldTwiceEnhancement(f.Critical, enhancement), enhancement);
    // S3: the dice, the alternates and the riders are all the engine's; only what the grammar could not
    // read is a note. A line that says nothing to do ("None") has no line at all.
    if (crit.expr || (crit.riders?.length ?? 0) > 0) lines.push({ source: item.name, kind: 'itemProperty', text: `Critical: ${f.Critical}`, verdict: 'automated', via: 'engine' });
    if (crit.note) lines.push(noted(`Critical: ${f.Critical}`, crit.note, 'itemProperty'));
  }

  let property: CompiledFeature | null = null;
  let switchCard: PowerDef | null = null;
  let critRange: number | undefined;
  let implementCritRange: number | undefined;
  const critFromProperty: { alternates: CritDieAlternate[]; riders: Effect[] } = { alternates: [], riders: [] };
  if (f.Property) {
    // S8b: the Property's "On a critical hit …" sentences are the Critical line's (alternates and riders).
    // 0.8.351 (O-FLIGHT-B — Skyrender Weapon): a crit line against fliers said in the alternate reader's words.
    const lifted = liftCritProperty(flightCritRewrite(substituteEnhancementCounts(f.Property, enhancement), f.Critical), item.name);
    critFromProperty.alternates.push(...lifted.alternates);
    critFromProperty.riders.push(...lifted.riders);
    lines.push(...lifted.lines);
    // Consume only complete unconditional sentences; qualifiers and unknown tails stay visible.
    const propertyRest = splitSentences(lifted.rest).filter(sentence => {
      // 0.8.330 (hero_not_automated: Rod of the Star Spawn, as the live compendium prints it): an implement's own
      // expanded crit range — "Attacks with this rod score critical hits on a natural roll of 19 or 20" — for the
      // implement attacks made through it (`implementCritRange`, carried on the delve's implement).
      const imp = /^(?:Attacks (?:made )?(?:with|through) this (?:rod|orb|wand|totem|holy symbol|tome|implement) score|This (?:rod|orb|wand|totem|holy symbol|tome|implement) scores) critical hits on a (?:natural )?(?:roll of )?(1[5-9])(?: or |\s*[-–]\s*| to )20\.?$/i.exec(sentence);
      if (imp) {
        implementCritRange = Math.min(implementCritRange ?? 20, Number(imp[1]));
        lines.push({ source: item.name, kind: 'itemProperty', text: sentence, verdict: 'automated', via: 'engine' });
        return false;
      }
      // 0.8.330: Battle Staff's "Whenever you make a weapon attack with this staff, you can score a critical hit on a
      // roll of 19–20" is the weapon's own range — the engine reads `critRange` for weapon attacks with that weapon only.
      const staff = /^Whenever you make a weapon attack with this (?:staff|weapon), you (?:can )?score a critical hit on a (?:natural )?(?:roll of )?(1[5-9])\s*[-–]\s*20\.?$/i.exec(sentence);
      if (staff) {
        critRange = Math.min(critRange ?? 20, Number(staff[1]));
        lines.push({ source: item.name, kind: 'itemProperty', text: sentence, verdict: 'automated', via: 'engine' });
        return false;
      }
      const match = /^This weapon scores critical hits on a (19) or 20\.?$/i.exec(sentence);
      if (!match) return true;
      critRange = Math.min(critRange ?? 20, Number(match[1]));
      lines.push({ source: item.name, kind: 'itemProperty', text: sentence, verdict: 'automated', via: 'engine' });
      return false;
    }).join(' ');
    if (propertyRest.trim()) {
      property = compileFeature({
        id: `${item.id}-property`, name: item.name, kind: 'itemProperty', text: propertyRest,
        hasBuilderRules: item.hasBuilderRules ?? RIDER_RULES.test(String(f.Property)),
        level: item.level ?? null,
      }, { level: ctx.level, abilities: ctx.abilities, className: ctx.className ?? null });
      // 0.8.349 (D-ITEMS): Rod of Ulban, Ring of the Radiant Storm, Diamond Wand, Rod of Resurgent Valor, Shield of Deflection.
      readItemPropertyLines(item.name, property, splitSentences(propertyRest), item.hasBuilderRules ?? RIDER_RULES.test(String(f.Property)));
      // 0.8.353 (O-ITEMS2): Nimble Shoes' skill swap, Keen Senses' free search, the Diadem's telepathy (readers/items-1106).
      readItemPropertyLines1106(item.name, property, splitSentences(propertyRest));
      // 0.8.351 (O-ITEMS): a resistance "chosen when the armor is created" is the builder's pick, stamped on the sheet.
      readChosenResistProperty(property, f.Property);
      // 0.8.351 (O-ITEMS — Gloves of Ice): "Choose one: …; you can switch between properties" (readers/items-1105).
      switchCard = readSwitchableProperty(item.name, property, f.Property);
      lines.push(...property.lines);
    }
  }
  if (critFromProperty.alternates.length) crit.alternates = [...(crit.alternates ?? []), ...critFromProperty.alternates];
  if (critFromProperty.riders.length) crit.riders = [...(crit.riders ?? []), ...critFromProperty.riders];

  const powers: CompiledItemPower[] = [];
  if (switchCard) powers.push({ def: switchCard, notAutomated: [], text: String(f.Property ?? ''), usageRaw: 'At-Will' });
  let bootsStandIns: BasicStandIn[] | undefined;
  for (const block of itemPowerBlocks(f)) {
    // 0.8.351 (O-ITEMS): the ability counts the seat knows, folded before the enhancement fold (readers/items-1105).
    const p = compileItemPower(substituteEnhancementCounts(foldItemAbilityCounts(block.text, ctx.abilities), enhancement), item.name, block.keyUsage, ctx, item.level ?? null);
    // 0.8.351 (O-ITEMS): Armor of Adaptable Resistance's power moves the property's resistance (readers/items-1105).
    readAdaptableResistance(item.name, f.Property, p.def, p.notAutomated);
    // 0.8.351 (O-ITEMS — Diamond Wand): "As the <class>'s <power> power …, which is reproduced below" — the granted card.
    const borrowed = borrowedItemPower(block.text, f['Granted Powers']);
    if (borrowed) p.borrowedPowerId = borrowed;
    powers.push(p);
    // 0.8.339 (Mcsi0ZwR #1 — Boots of the Mighty Charge: "Trigger: Use this power when you charge. Effect: You
    // can use any at-will or encounter melee or close weapon attack power at the end of the charge as long as it is an
    // attack that includes the enemy you are charging"): a charge stand-in that SPENDS the item's daily when the charge
    // swings a card only it admits (movement.ts `standsInForBasic` / `finishCharge`); the charge chooser lists the cards.
    // 0.8.340 (eJAy #2 — Defensive Armor: "Augment 1: The bonus increases to +5"): the tier rides the trigger
    // (`then.augments`); since 0.8.349 every item tier does, through `wireItemAugments` (readers/items-1103).
    if (p.def.trigger?.when === 'charged' && BOOTS_CHARGE.test(p.text)) {
      const isBoots = (n: string): boolean => BOOTS_CHARGE.test(n) || /not restricted to making a melee basic attack/i.test(n);
      (bootsStandIns ??= []).push({ source: item.name, when: 'charge', kind: 'melee', atWill: true, encounter: true, weaponKeyword: true, closeToo: true, spends: p.def.id });
      p.notAutomated = p.notAutomated.filter(n => !isBoots(n));
      if (p.def.notAutomated) p.def.notAutomated = p.def.notAutomated.filter(n => !isBoots(n));
    }
    if (p.notAutomated.length === 0) {
      lines.push({ source: item.name, kind: 'itemPower', text: p.text, verdict: p.def.requires?.kind === 'manual' ? 'manual' : 'automated', via: 'grammar' });
    } else {
      for (const n of p.notAutomated) lines.push(noted(p.text, n));
    }
  }

  stampOwnTeleports(powers, property, item.name);
  return {
    id: item.id, name: item.name, verdict: rollupLines(lines), lines,
    notAutomated: lines.filter(l => l.verdict === 'noted').map(l => l.note ?? l.text),
    powers, property, critDieExpr: crit.expr,
    ...(bootsStandIns ? { basicStandIns: bootsStandIns } : {}),
    ...(f.Critical?.trim() ? { hasCriticalLine: true } : {}),
    ...(critRange != null ? { critRange } : {}),
    ...(implementCritRange != null ? { implementCritRange } : {}),
    ...(crit.type ? { critDieType: crit.type } : {}),
    ...(crit.alternates ? { critAlternates: crit.alternates } : {}),
    ...(crit.riders ? { critRiders: crit.riders } : {}),
  };
}

/**
 * 0.8.331 (5q7iSrscb83CUyYVhOXR #1 — Boltshard Crossbow: "the engine let me make ONE ranged basic attack"; the
 * owed Fey Strike Weapon): an item power whose whole use is the wielder's basic attack, made in a way the item prints.
 *
 *   EACH     "Make a ranged basic attack using this crossbow against each creature in a close blast 3[; a creature hit is
 *            also pushed 2 squares]." (Boltshard Crossbow +2…+6) — the card IS the close blast (or burst; "each enemy
 *            adjacent to you" is a close burst 1), placed by the seat like any blast, and the basic attack is made once
 *            against each creature in it: one attack roll each, with the weapon the item is (`usePower.withItem`), the
 *            printed rider on each creature hit (`usePower.onHit`).
 *   AT RANGE "You make a melee basic attack as a ranged 20 attack with this weapon." (Fey Strike Weapon +1…+6) — a ranged
 *            card at the printed range whose use is the melee basic attack's own attack and damage, made as a ranged
 *            attack (`usePower.asRanged`) against the creature targeted.
 *
 * A sentence before it that only describes ("The weapon discharges a shimmering mirror of itself that flies toward your
 * enemy.") is the card's flavour; one that carries a rule leaves the card as the grammar read it.
 */
function readItemBasicAttack(input: PcPowerInput, def: PowerDef, notAutomated: string[], itemName: string): void {
  if (input.triggerLine || input.attackLine) return;
  const line = (input.effectLine ?? '').replace(/\s+/g, ' ').trim();
  if (!line) return;
  const sentences = line.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP);
  const last = sentences[sentences.length - 1];
  const RULE_WORD = /\d|\b(?:damage|attacks?|hits?|push(?:es|ed)?|pull(?:s|ed)?|slides?|shifts?|teleports?|bonus|penalty|gains?|loses?|saving throw|prone|dazed|stunned|immobilized|slowed|weakened|blinded|marked|regains?|heals?)\b/i;
  if (sentences.slice(0, -1).some(x => RULE_WORD.test(x))) return;
  const ITEM = String.raw`(?:\s+(?:using|with)\s+(this|the)\s+([a-z' -]+?))?`;
  const each = new RegExp(String.raw`^(?:you\s+)?make\s+an?\s+(melee|ranged)\s+basic\s+attack${ITEM}\s+against\s+each\s+(creature|enemy)\s+(?:in\s+(?:a\s+)?close\s+(blast|burst)\s+(\d+)|adjacent\s+to\s+you)(?:\s*[;,]\s*(?:and\s+)?(?:a|each|any)\s+(?:creature|enemy|target)\s+(?:that\s+is\s+|that's\s+)?hit\s+is\s+(?:also\s+)?(.+?))?\.?$`, 'i').exec(last);
  const atRange = new RegExp(String.raw`^(?:you\s+)?make\s+an?\s+melee\s+basic\s+attack\s+as\s+an?\s+ranged\s+(\d+)\s+attack${ITEM}\.?$`, 'i').exec(last);
  if (!each && !atRange) return;
  const withItem = (each?.[2] ?? atRange?.[2]) === 'this' ? itemName : undefined;
  let onHit: Effect[] | undefined;
  if (each?.[7]) {
    const rider = parseEffectText(`The target is ${each[7].replace(/[.]+$/, '')}.`, { who: 'hit', keywords: [], sourceLabel: itemName });
    if (!rider.effects.length || rider.notAutomated.length) return;
    onHit = rider.effects;
  }
  if (each) {
    const size = each[6] ? parseInt(each[6], 10) : 1;
    def.area = each[5]?.toLowerCase() === 'blast' ? { kind: 'closeBlast', size } : { kind: 'closeBurst', size };
    def.targets = { count: 'each', filter: each[4].toLowerCase() === 'enemy' ? 'enemy' : 'creature', text: `each ${each[4].toLowerCase()} in the ${each[5] ? `close ${each[5].toLowerCase()} ${size}` : 'burst'}` };
    def.effect = [{ kind: 'usePower', power: each[1].toLowerCase() === 'ranged' ? '$rba' : '$mba', who: 'target', ...(onHit ? { onHit } : {}), ...(withItem ? { withItem } : {}) }];
  } else if (atRange) {
    const range = parseInt(atRange[1], 10);
    def.area = { kind: 'ranged', range, long: range };
    def.targets = { count: 'one', filter: 'creature', text: 'one creature' };
    def.effect = [{ kind: 'usePower', power: '$mba', who: 'target', asRanged: range, ...(withItem ? { withItem } : {}) }];
  }
  notAutomated.splice(0, notAutomated.length);
  delete def.notAutomated;
}
