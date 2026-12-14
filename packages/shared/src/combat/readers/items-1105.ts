/**
 * 0.8.351 (lane O-ITEMS) — the item lines still by hand after 0.8.349 (D-ITEMS), read in their own module so the compile
 * paths only call them. Every card text quoted here was read from production (`/api/entries/<id>`, 2026-11-05).
 */

import type { AbilityKey, Effect, Modifier, PowerDef } from '../types.js';
import { SPLIT_AFTER_DOT } from '../../rules/lookbehindFree.js';

// ── (9) "As the artificer's spike wire power …, which is reproduced below" ─────────────────────────────────────────

/**
 * Diamond Wand, Hawthorn Wand, Iron Wand, Master's Wand of Eyes of the Vestige (EPG wands): the item's power block names a
 * class power ("Power (Daily): Standard. As the artificer's spike wire power (EBERRON Player's Guide, page 48), which is
 * reproduced below.") and the entry's "Granted Powers" field carries that card's id with the item's usage
 * ("ID_FMP_POWER_4200(Daily)"). The block has nothing of its own to compile; the card it borrows is the granted one.
 * Returns that id (the first granted id), or null.
 */
export function borrowedItemPower(blockText: string, grantedField: string | null | undefined): string | null {
  if (!/\bAs the [a-z' -]+?(?:'s)? [a-z' -]+ power\b[^.]*\bwhich is reproduced below\.?\s*$/i.test(String(blockText).replace(/\s+/g, ' ').trim())) return null;
  return /\b(ID_[A-Z0-9_]+)\s*\(/.exec(String(grantedField ?? ''))?.[1] ?? null;
}

// ── (7) A property the wearer switches between ("Choose one: …; you can switch between properties as a minor action") ─

const BRANCH_DAMAGE = /^your ([a-z]+) attacks gain a \+(\d+) (?:(item|power) )?bonus to damage rolls$/i;
const BRANCH_PIERCE = /^your ([a-z]+) attacks ignore (\d+) (?:points )?of the target's resistance to ([a-z]+)$/i;

function branchModifiers(itemName: string, text: string, mode: { item: string; mode: string; isDefault?: boolean } | null): Modifier[] | null {
  const when = mode ? { kind: 'self.itemMode' as const, ...mode } : null;
  let m: RegExpExecArray | null;
  if ((m = BRANCH_DAMAGE.exec(text.trim()))) {
    const kw = { kind: 'keyword' as const, any: [m[1].toLowerCase()] };
    return [{ source: itemName, applies: 'damage', type: (m[3]?.toLowerCase() ?? 'untyped') as Modifier['type'], value: Number(m[2]), predicate: when ? { kind: 'and', all: [kw, when] } : kw }];
  }
  if ((m = BRANCH_PIERCE.exec(text.trim())) && m[1].toLowerCase() === m[3].toLowerCase()) {
    // 0.8.353 (O-ITEMS2): "your cold attacks" are attack powers with the Cold keyword (the damage-bonus branch's reading), not
    // any packet that happens to carry cold damage — the keyword is judged against the attack's power (`pierceResistEntries`).
    const kw = { kind: 'keyword' as const, any: [m[1].toLowerCase()] };
    return [{ source: itemName, applies: 'resistPierce', type: 'untyped', value: Number(m[2]), damageType: [m[3].toLowerCase()], predicate: when ? { kind: 'and', all: [kw, when] } : kw }];
  }
  return null;
}

/**
 * Gloves of Ice (paragon/epic): "Choose one: Your cold attacks gain a +2 bonus to damage rolls, or your cold attacks ignore
 * 5 of the target's resistance to cold. You can switch between properties as a minor action."
 *
 * Each branch is the owner's standing modifier held to the item's mode (`Predicate 'self.itemMode'`; the first printed is
 * the state with no switch made), and the item gains a card — "<item> (switch property)", the printed action, at will —
 * whose one effect is the choice of the two (`choose` with both branches: a seat is asked, every automatic path takes the
 * first). The partial resistance ignore is `resistPierce` (engine/itemRules1105 `pierceResistEntries`). A lone "your X
 * attacks ignore N of the target's resistance to X" property is the standing `resistPierce` with no mode. Returns the
 * switch card, or null.
 */
export function readSwitchableProperty(itemName: string, property: { lines: Array<{ text: string; verdict: string; note?: string; via?: string }>; modifiers: Modifier[] }, propertyText: string | null | undefined): PowerDef | null {
  const s = String(propertyText ?? '').replace(/\s+/g, ' ').trim();
  const sw = /^Choose one: (.+?),? or (.+?)\. You can switch between (?:the )?properties as an? (minor|free|move) action\.?$/i.exec(s);
  const settle = (re: RegExp): void => {
    for (const l of property.lines) if (l.verdict === 'noted' && re.test(`${l.text} ${l.note ?? ''}`)) { l.verdict = 'automated'; l.via = 'engine'; delete l.note; }
  };
  if (!sw) {
    const lone = /^(Your [a-z]+ attacks ignore \d+ (?:points )?of the target's resistance to [a-z]+)\.?$/i.exec(s);
    const mods = lone ? branchModifiers(itemName, lone[1], null) : null;
    if (mods) { property.modifiers.push(...mods); settle(/of the target's resistance to/i); }
    return null;
  }
  const a = branchModifiers(itemName, sw[1], { item: itemName, mode: sw[1].trim(), isDefault: true });
  const b = branchModifiers(itemName, sw[2], { item: itemName, mode: sw[2].trim() });
  if (!a || !b) return null;
  property.modifiers.push(...a, ...b);
  settle(/Choose one:|switch between properties|of the target's resistance to/i);
  const slug = itemName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const choose: Effect = { kind: 'choose', who: 'self', then: [], options: [
    { label: sw[2].trim(), then: [{ kind: 'itemMode', item: itemName, mode: sw[2].trim() }] },
    { label: sw[1].trim(), then: [{ kind: 'itemMode', item: itemName, mode: sw[1].trim(), isDefault: true }] },
  ] };
  return {
    id: `${slug}-switch`, name: `${itemName} (switch property)`, action: sw[3].toLowerCase() as 'minor', usage: { kind: 'atWill' }, keywords: [], kind: 'utility',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [], effect: [choose],
    text: { effect: `Switch ${itemName} between: ${sw[1].trim()}; or ${sw[2].trim()}.` },
  } as PowerDef;
}

// ── (0) The block's text, before the enhancement fold and the tier split ────────────────────────────────────────────

const ABILITY_NAMES: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const ABILITY_WORD = 'Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma';
const modOf = (abilities: Record<AbilityKey, number> | undefined, word: string): number | null => {
  const k = ABILITY_NAMES[word.toLowerCase()];
  const score = k ? abilities?.[k] : undefined;
  return Number.isFinite(score) ? Math.floor((score! - 10) / 2) : null;
};

/**
 * The item block's ability counts the seat already knows, folded before `substituteEnhancementCounts` reads the block:
 *
 *   "… equal to your Constitution, Intelligence, or Charisma modifier (whichever is highest)."   (Diadem of Exquisite
 *        Communication) — the highest of the named modifiers, named as that ability ("equal to your Intelligence
 *        modifier"), which the grammar reads.
 *   "You gain resistance to all damage equal to 3 + your Wisdom modifier …"   (Staff of Aggressive Thoughts) — in a block
 *        that also counts its enhancement bonus, the enhancement fold read the "3" and left "+ your Wisdom modifier"
 *        behind as a note; the sum is folded to a number first.
 */
export function foldItemAbilityCounts(text: string, abilities: Record<AbilityKey, number> | undefined): string {
  if (!abilities) return text;
  let s = text.replace(new RegExp(String.raw`\byour ((?:(?:${ABILITY_WORD}),?\s+)+(?:or|and/or)\s+(?:${ABILITY_WORD})) modifier\s*\(whichever is (?:highest|higher)\)`, 'gi'), (all, list: string) => {
    const words = list.split(/,\s*|\s+or\s+|\s+and\/or\s+/i).map(w => w.trim().replace(/^(?:or|and\/or)\s+/i, '')).filter(Boolean);
    let best: string | null = null; let bestMod = -Infinity;
    for (const w of words) { const m = modOf(abilities, w); if (m == null) return all; if (m > bestMod) { bestMod = m; best = w; } }
    return best ? `your ${best[0].toUpperCase()}${best.slice(1).toLowerCase()} modifier` : all;
  });
  if (/enhancement bonus/i.test(s)) {
    s = s.replace(new RegExp(String.raw`\bequal to (\d+)\s*\+\s*your (${ABILITY_WORD}) modifier\b`, 'gi'), (all, n: string, w: string) => {
      const m = modOf(abilities, w);
      return m == null ? all : `equal to ${Number(n) + m}`;
    });
  }
  return s;
}

/**
 * The block's sentences a tier refers back to, spelled out before the tiers come off (`liftItemAugments`):
 *
 *   "Augment 1: Each ally adjacent to you also gains the resistance until the start of your next turn."   (Staff of the
 *        Adaptable Mind) — "the resistance" is the base's one "resist N <type>".
 *   "Augment 1: The creature is immobilized and cannot teleport (save ends both)."   (Anchoring Armor) — "the creature" is
 *        the trigger's creature, spelled the way the "(save ends both)" grammar reads its subject ("the target").
 *   "… a –2 penalty to attack rolls for attacks that include you as the target until …"   (Phrenic Armor) — a penalty
 *        held to attacks against the owner ("against you", `vsCreature 'source'`); it had read as a penalty to every
 *        attack the creature made.
 */
export function rewriteItemTierText(line: string | null | undefined): string | null {
  if (line == null) return null;
  let s = line;
  const resist = [...s.matchAll(/\bresist (\d+) (all|[a-z]+)\b/gi)];
  if (resist.length === 1) s = s.replace(/\b(also )?gains? the resistance\b/gi, (_a, also: string | undefined) => `${also ?? ''}gains resist ${resist[0][1]} ${resist[0][2]}`);
  s = s.replace(/(Augment \d+(?:\s*\([^)]*\))?:\s*)The creature is ([a-z]+) and (cannot [a-z]+) \(save ends both\)/gi, (_a, head: string, cond: string, cannot: string) => `${head}The target is ${cond} and ${cannot} (save ends both)`);
  s = s.replace(/\bpenalty to attack rolls for attacks that include you as (?:the|a) target\b/gi, 'penalty to attack rolls against you');
  // "You cannot be knocked prone and you can ignore forced movement until …" (Nimble Shoes) — two sentences under the one
  // clock, the second in the grammar's spelling (one clause read only one of the two).
  s = s.replace(/\bYou cannot be knocked prone and you can ignore forced movement (until [^.]+)\./gi, (_a, until: string) => `You cannot be knocked prone ${until}. You can ignore being forced-moved ${until}.`);
  s = s.replace(/\byou can ignore forced movement\b/gi, 'you can ignore being forced-moved');
  // "Augment 1: Before you teleport the target, you slide each enemy within 3 squares of the target 1 square toward it."
  // (Staff of Bitter Dismissal) — the slide, toward the target; `orderBeforeTiers` puts it ahead of the teleport.
  s = s.replace(/(Augment \d+(?:\s*\([^)]*\))?:\s*)Before you [a-z]+ the target, you (slide|pull|push) (each (?:enemy|creature) within \d+ squares? of the target \d+ squares?) toward it\./gi,
    (_a, head: string, verb: string, rest: string) => `${head}You ${verb} ${rest} toward the target.`);
  return s;
}

/**
 * "Augment N: Before you <do the base thing>, you …" — the tier's own effects come FIRST, then the base use's (Staff of
 * Bitter Dismissal: the enemies near the target are slid toward it, then the target is teleported away). `printed` is the
 * block as printed, before `rewriteItemTierText`.
 */
export function orderBeforeTiers(def: PowerDef, printed: string): void {
  for (const m of printed.matchAll(/Augment (\d+)(?:\s*\([^)]*\))?:\s*Before you\b/gi)) {
    const a = (def.augments ?? []).find(x => x.cost === Number(m[1]));
    if (!a?.effect) continue;
    const base = def.effect.map(e => JSON.stringify(e, (k, v) => (k === 'source' ? undefined : v)));
    const own = a.effect.filter(e => !base.includes(JSON.stringify(e, (k, v) => (k === 'source' ? undefined : v))));
    a.effect = [...own, ...a.effect.filter(e => !own.includes(e))];
  }
}

/**
 * A tier that restates the base's conditions under a save ("Augment 1: The creature is immobilized and cannot teleport
 * (save ends both)" after "The triggering creature is immobilized and cannot teleport until the end of its next turn" —
 * Anchoring Armor) REPLACES them: the tier's line had kept the base's timed conditions beside the save-ends group, so a
 * save left the creature immobilized until the end of its next turn anyway.
 */
export function dropRestatedConditions(def: PowerDef): void {
  const base = def.effect.filter((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition');
  if (!base.length) return;
  for (const a of def.augments ?? []) {
    const fx = a.effect;
    if (!fx) continue;
    const groups = fx.filter((e): e is Extract<Effect, { kind: 'saveGroup' }> => e.kind === 'saveGroup');
    const saved = new Set(groups.flatMap(g => (g.effects ?? []).filter(e => e.kind === 'condition').map(e => (e as Extract<Effect, { kind: 'condition' }>).condition)));
    if (!saved.size || !base.every(b => saved.has(b.condition))) continue;
    a.effect = fx.filter(e => !(e.kind === 'condition' && base.some(b => JSON.stringify(b) === JSON.stringify(e))));
    // The base's subject (the triggering creature) is the group's subject too.
    const who = base[0].who;
    if (who === 'triggering') a.effect = a.effect.map(e => e.kind === 'saveGroup' && e.who === 'target'
      ? { ...e, who, effects: (e.effects ?? []).map(x => ('who' in x && x.who === 'target' ? { ...x, who } as Effect : x)) } : e);
  }
}

// ── (1) The burst a triggered item body names ──────────────────────────────────────────────────────────────────────

const BURST_IN_BODY = /\bin a close burst (\d+)(?: centered on you)?\b/gi;

/** "Augment 1: The size of the burst increases to 2." → 2 (the printed tier text, head included or not). */
export function tierBurstSize(printed: string): number | null {
  const m = /\bThe size of the burst increases to (\d+)\b/i.exec(printed);
  return m ? Number(m[1]) : null;
}

/**
 * "Effect: Each enemy in a close burst 1 centered on you takes psychic damage …" (Phrenic Armor), "You and each ally in a
 * close burst 1 centered on you gain a +2 bonus to saving throws …" (Bolstering Weapon): the item block prints no range
 * line, so the card's area is `personal` and the body's `eachEnemyInArea` had no cells to read. The ONE close burst the
 * body names becomes the trigger's own burst (`then.area`, engine/itemRules1105 `triggerAreaCells`). "You and each ally
 * in …" also reaches the owner (the burst leaves the owner's own square out). Returns whether a burst was read.
 */
export function readTriggerBurst(def: PowerDef, effectLine: string | null | undefined): boolean {
  const t = def.trigger;
  if (!t || !effectLine) return false;
  const bursts = [...effectLine.matchAll(BURST_IN_BODY)];
  if (bursts.length !== 1) return false;
  const fx = t.then.effects ?? [];
  const inArea = (e: Effect): boolean => ['eachEnemyInArea', 'eachAllyInArea', 'eachCreatureInArea'].includes(String((e as { who?: unknown }).who ?? ''));
  if (!fx.some(inArea)) return false;
  const area = { kind: 'closeBurst' as const, size: Number(bursts[0][1]) };
  const withSelf = (list: Effect[]): Effect[] => {
    if (!/\bYou and each ally in a close burst\b/i.test(effectLine)) return list;
    // 0.8.365: the shared grammar's "you and each ally …" reader (effectText `youAndAlliesBoth`) may already have laid the
    // owner's copy; it is added here only where it is missing.
    const key = (e: Effect): string => JSON.stringify({ ...e, who: 'self' });
    const have = new Set(list.filter(e => (e as { who?: unknown }).who === 'self').map(key));
    const out: Effect[] = [];
    for (const e of list) {
      out.push(e);
      if ((e as { who?: unknown }).who === 'eachAllyInArea' && e.kind !== 'heal' && !have.has(key(e))) out.push({ ...e, who: 'self' } as Effect);
    }
    return out;
  };
  def.trigger = { ...t, then: { ...t.then, area, effects: withSelf(fx) } };
  if (JSON.stringify(def.effect) === JSON.stringify(fx)) def.effect = withSelf(def.effect);
  // "Augment 1 (Healing): … Any bloodied ally in the burst can also spend a healing surge." (Bolstering Weapon) — the
  // bloodied ones only (`heal.onlyBloodied`); it had spent a surge of every ally in the burst.
  const bloodiedOnly = (list: Effect[], text: string | undefined): Effect[] => !/\bany bloodied ally\b[^.]*\bspend a healing surge\b/i.test(text ?? '') ? list
    : list.map(e => (e.kind === 'heal' && e.surge && e.who === 'eachAllyInArea' ? { ...e, onlyBloodied: true } : e));
  for (const a of def.augments ?? []) if (a.effect) a.effect = bloodiedOnly(withSelf(a.effect), a.text?.effect);
  return true;
}

// ── (2) A triggered item's basic attack "using this weapon against the triggering enemy" ──────────────────────────

/**
 * "Effect: Make a melee basic attack using this weapon against the triggering enemy. You then shift …" (Ghost Dance
 * Weapon): the swing is made with the item's own weapon (`usePower.withItem`) at the creature that set the card off
 * (`who: 'triggering'`). The phrase was left as a note though the swing itself was compiled. Returns the note it cleared.
 */
export function readItemSwingAtTriggering(def: PowerDef, effectLine: string | null | undefined, itemName: string, notAutomated: string[]): void {
  if (!def.trigger || !effectLine) return;
  const m = /\bMake an? (melee|ranged) basic attack using this (?:weapon|implement|[a-z]+) against the triggering (?:enemy|creature)\b/i.exec(effectLine);
  if (!m) return;
  const power = m[1].toLowerCase() === 'ranged' ? '$rba' : '$mba';
  const fix = (list: Effect[] | undefined): Effect[] | undefined => list?.map(e => e.kind === 'usePower' && e.power === power ? { ...e, who: 'triggering', withItem: itemName } : e);
  def.effect = fix(def.effect) ?? def.effect;
  def.trigger = { ...def.trigger, then: { ...def.trigger.then, effects: fix(def.trigger.then.effects) } };
  for (const a of def.augments ?? []) a.effect = fix(a.effect);
  const i = notAutomated.findIndex(n => /using this [a-z]+ against the triggering/i.test(n));
  if (i >= 0) notAutomated.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(n => !/using this [a-z]+ against the triggering/i.test(n)); if (!def.notAutomated.length) delete def.notAutomated; }
}

// ── (3) "Trigger: You would make a melee attack against a target with … concealment" ──────────────────────────────

/**
 * Nightmare's Keen Senses: "No Action. Trigger: You would make a melee attack against a target with partial concealment
 * or superior concealment. Effect: Your attack ignores concealment. Augment 1: As above, and you gain combat advantage for
 * this attack." The head is the OWNER's own attack about to be made (it had read as an enemy attacking the owner, so the
 * waiver landed on the wrong event). The engine has no window before the owner's own roll, so the card is the no-action
 * use the owner makes just before swinging: the waiver (and the tier's combat advantage) held to the owner's next melee
 * attack this turn (`oneUse`, spent by that roll). Returns whether it read the card.
 */
export function readOwnAttackPrelude(def: PowerDef, triggerLine: string | null | undefined, effectLine: string | null | undefined, notAutomated: string[]): boolean {
  const head = /^You would make an? (melee|ranged|close|area)? ?attack against a target with (?:partial|superior|total)[a-z ]*concealment\.?$/i.exec((triggerLine ?? '').trim());
  if (!head || !/^Your attack ignores concealment\.?$/i.test((effectLine ?? '').trim())) return false;
  const kind = (head[1]?.toLowerCase() ?? null) as 'melee' | 'ranged' | 'close' | 'area' | null;
  const predicate = kind ? { kind: 'attackType' as const, any: [kind] } : { kind: 'always' as const };
  const waiver: Effect = { kind: 'modifier', modifier: { source: def.name, applies: 'ignoreConcealment', type: 'untyped', value: 2, predicate }, duration: 'thisTurn', who: 'self', oneUse: true } as Effect;
  delete def.trigger;
  def.effect = [waiver];
  for (const a of def.augments ?? []) {
    if (!/\bcombat advantage for this attack\b/i.test(a.text?.effect ?? '')) continue;
    a.effect = [waiver, { kind: 'modifier', modifier: { source: `${def.name} (Augment ${a.cost})`, applies: 'combatAdvantage', type: 'untyped', value: 1, predicate }, duration: 'thisTurn', who: 'self', oneUse: true } as Effect];
    delete a.notAutomated;
  }
  const drop = (n: string): boolean => /trigger not understood: You would make|combat advantage for this attack|ignores concealment/i.test(n);
  for (let i = notAutomated.length - 1; i >= 0; i--) if (drop(notAutomated[i])) notAutomated.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(n => !drop(n)); if (!def.notAutomated.length) delete def.notAutomated; }
  return true;
}

// ── (4) "… and gain blindsight 5" ─────────────────────────────────────────────────────────────────────────────────

const SENSE_RE = /\b(?:you )?gain (blindsight|tremorsense|truesight) (\d+)\b/i;

/**
 * Nightmare's Unseeing Stance: "You enter the unseeing stance. Until the stance ends, you are blinded and gain blindsight 5.
 * … Augment 1: As above, except you gain blindsight 10." — the sense is a `custom` condition granting the trait with its
 * range (geometry.ts `grantedSenseRange`), on the clock the line's other conditions run on (the stance). The tier is the
 * base use with the tier's range. Clears the sense notes it reads.
 */
export function readSenseGrant(def: PowerDef, effectLine: string | null | undefined, notAutomated: string[]): void {
  const m = SENSE_RE.exec(effectLine ?? '');
  if (!m) return;
  const clock = def.effect.find((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition' && (e.who ?? 'self') === 'self')?.duration
    ?? (def.effect.some(e => e.kind === 'stance') ? 'stance' : null);
  if (!clock) return;
  const sense = m[1].toLowerCase() as 'blindsight';
  const grant = (n: number): Effect => ({ kind: 'condition', condition: 'custom', duration: clock, who: 'self', data: { grantsTrait: sense, senseRange: n, text: `${sense} ${n}` } } as Effect);
  def.effect = [...def.effect, grant(Number(m[2]))];
  for (const a of def.augments ?? []) {
    const t = SENSE_RE.exec(a.text?.effect ?? '');
    if (!t || !/^As above, except\b/i.test(a.text?.effect ?? '')) continue;
    a.effect = [...def.effect.filter(e => !(e.kind === 'condition' && e.condition === 'custom')), grant(Number(t[2]))];
    delete a.notAutomated;
  }
  const drop = (n: string): boolean => new RegExp(String.raw`\b${sense} \d+|As above, except you gain ${sense}`, 'i').test(n);
  for (let i = notAutomated.length - 1; i >= 0; i--) if (drop(notAutomated[i])) notAutomated.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(n => !drop(n)); if (!def.notAutomated.length) delete def.notAutomated; }
}

// ── (5) "You also teleport each ally adjacent to your starting space …" ──────────────────────────────────────────

const ALONG_RE = /\bYou also teleport each ally adjacent to your starting (?:space|square) to different (?:squares|spaces) adjacent to your destination (?:space|square)\.?/i;

/**
 * Armor of Transport: "Augment 1: You also teleport each ally adjacent to your starting space to different squares
 * adjacent to your destination space." — `teleportAlliesAlong` after the line's own self-teleport (engine/itemRules1105).
 */
export function readTeleportAlliesAlong(def: PowerDef, notAutomated: string[]): void {
  const fix = (text: string | undefined, fx: Effect[] | undefined): Effect[] | null => {
    if (!fx || !ALONG_RE.test(text ?? '') || !fx.some(e => e.kind === 'teleport' && (e.who ?? 'self') === 'self')) return null;
    return [...fx, { kind: 'teleportAlliesAlong' } as Effect];
  };
  let read = false;
  for (const a of def.augments ?? []) {
    const fx = fix(a.text?.effect, a.effect);
    if (!fx) continue;
    a.effect = fx;
    if (a.notAutomated) { a.notAutomated = a.notAutomated.filter(n => !/teleport each ally adjacent to your starting/i.test(n)); if (!a.notAutomated.length) delete a.notAutomated; }
    read = true;
  }
  if (!read) return;
  const drop = (n: string): boolean => /teleport each ally adjacent to your starting/i.test(n);
  for (let i = notAutomated.length - 1; i >= 0; i--) if (drop(notAutomated[i])) notAutomated.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(n => !drop(n)); if (!def.notAutomated.length) delete def.notAutomated; }
}

// ── (6) Armor of Adaptable Resistance ─────────────────────────────────────────────────────────────────────────────

const ENERGY = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];
const CHOSEN_RESIST = /^You gain resist (\d+) to one of the following damage types: ([a-z, ]+?),? or ([a-z]+)\.?$/i;

/**
 * Armor of Adaptable Resistance (Psionic Power, +1…+6):
 *
 *   Property: "You gain resist 5 to one of the following damage types: acid, cold, fire, force, lightning, necrotic,
 *        poison, or thunder. The damage type is chosen when the armor is created." — the type is the builder's pick (the
 *        compendium's "Armor of Adaptable Resistance +N (<Type>)" feature, "+5 resist:<type>", stamped on the sheet and
 *        applied by the seat as a standing resistance); the two sentences say so (`via: 'stamp'`).
 *   Power (Daily • Augmentable): "Immediate Reaction. Trigger: You take damage from an attack of a type that this armor
 *        does not provide resistance to. Effect: Choose one of the damage types dealt by the attack. The armor's resistance
 *        changes to match that damage type until the end of the encounter. Augment 1: The armor's resistance increases by
 *        5 until the end of your next turn."
 *        — `takesDamage` from a typed attack; the armor's N moves to the triggering type for the encounter (`resist N
 *        triggering`, and the standing resistance of N to the armor's creation types is set aside for the encounter:
 *        `data.suppressStandingResist`); the tier is resist N+5 to that type until the end of the next turn (resistances
 *        to one type do not add, the higher counts). "Choose one" takes the triggering damage's types as the trigger
 *        reads them (a packet of two types moves the resistance to both — the seat is not asked).
 */
export function readAdaptableResistance(itemName: string, propertyText: string | null | undefined, def: PowerDef, notAutomated: string[]): boolean {
  const prop = CHOSEN_RESIST.exec(String(propertyText ?? '').split(SPLIT_AFTER_DOT)[0]?.trim() ?? '');
  if (!prop || !def.trigger || !/\bThe armor's resistance changes to match that damage type until the end of the encounter\b/i.test(def.text?.effect ?? def.augments?.[0]?.text?.effect ?? '')) {
    if (!prop) return false;
  }
  const raw = [def.text?.effect ?? '', ...(def.augments ?? []).map(a => a.text?.effect ?? '')].join(' ');
  if (!/\bThe armor's resistance changes to match that damage type until the end of the encounter\b/i.test(raw)) return false;
  const n = Number(prop[1]);
  const types = [...prop[2].split(/,\s*/), prop[3]].map(x => x.trim().toLowerCase()).filter(Boolean);
  const effects: Effect[] = [
    { kind: 'resist', value: n, type: 'triggering', duration: 'encounter', who: 'self' } as Effect,
    { kind: 'condition', condition: 'custom', duration: 'encounter', who: 'self', data: { suppressStandingResist: { value: n, types }, text: `${itemName}: the armor's resistance has changed type` } } as Effect,
  ];
  def.trigger = { when: 'takesDamage', who: 'self', filter: { fromAttack: true, damageType: [...ENERGY] }, then: { effects }, actionCost: def.trigger?.actionCost ?? 'immediateReaction', label: def.trigger?.label ?? def.name };
  def.effect = [...effects];
  const tierRe = /\bThe armor's resistance increases by (\d+) until the end of your next turn\b/i;
  const augs: NonNullable<NonNullable<PowerDef['trigger']>['then']['augments']> = [];
  for (const a of def.augments ?? []) {
    const m = tierRe.exec(a.text?.effect ?? '');
    if (!m) continue;
    a.effect = [...effects, { kind: 'resist', value: n + Number(m[1]), type: 'triggering', duration: 'eont', who: 'self' } as Effect];
    delete a.notAutomated;
    augs.push({ cost: a.cost, effects: a.effect });
  }
  if (augs.length) def.trigger.then.augments = augs;
  const drop = (x: string): boolean => /armor's resistance|trigger not understood: You take damage from an attack of a type|Choose one of the damage types/i.test(x);
  for (let i = notAutomated.length - 1; i >= 0; i--) if (drop(notAutomated[i])) notAutomated.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(x => !drop(x)); if (!def.notAutomated.length) delete def.notAutomated; }
  return true;
}

/** The property's two sentences, said as the stamp's ("You gain resist 5 to one of …", "The damage type is chosen when
 *  the armor is created."). */
export function readChosenResistProperty(property: { lines: Array<{ text: string; verdict: string; note?: string; via?: string; source: string; kind: string }> }, propertyText: string | null | undefined): void {
  const prop = CHOSEN_RESIST.exec(String(propertyText ?? '').split(SPLIT_AFTER_DOT)[0]?.trim() ?? '');
  if (!prop) return;
  for (const l of property.lines) {
    const s = `${l.text} ${l.note ?? ''}`;
    if (l.verdict === 'noted' && (/one of the following damage types/i.test(s) || /damage type is chosen when the (?:armor|item) is created/i.test(s))) {
      l.verdict = 'automated';
      l.via = 'stamp';
      delete l.note;
    }
  }
}

// ── (8) Shadowdance Armor's light ─────────────────────────────────────────────────────────────────────────────────

const SHROUD_RE = /^In bright light, your space and all adjacent squares become shrouded in dim light (until the end of your next turn)\.\s*If you were already in dim light, your space and all adjacent squares become dark, blocking line of sight, until the end of your next turn\.\s*You can see perfectly in this area of dim light or darkness\.?$/i;

/**
 * Shadowdance Armor: "Trigger: You move more than 3 squares. Effect: In bright light, your space and all adjacent squares
 * become shrouded in dim light until the end of your next turn. If you were already in dim light, your space and all
 * adjacent squares become dark, blocking line of sight, until the end of your next turn. You can see perfectly in this
 * area of dim light or darkness." — `lightShroud` (engine/itemRules1105 `shroudZoneFor`: the map's dim-light squares
 * decide which).
 */
export function readLightShroud(def: PowerDef, effectLine: string | null | undefined, notAutomated: string[]): void {
  const m = SHROUD_RE.exec((effectLine ?? '').replace(/\s+/g, ' ').trim());
  if (!m || !def.trigger) return;
  const fx: Effect[] = [{ kind: 'lightShroud', duration: 'eont' } as Effect];
  def.trigger = { ...def.trigger, then: { ...def.trigger.then, effects: fx } };
  def.effect = [...fx];
  const drop = (n: string): boolean => /bright light|dim light|darkness|blocking line of sight|see perfectly/i.test(n);
  for (let i = notAutomated.length - 1; i >= 0; i--) if (drop(notAutomated[i])) notAutomated.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(n => !drop(n)); if (!def.notAutomated.length) delete def.notAutomated; }
}
