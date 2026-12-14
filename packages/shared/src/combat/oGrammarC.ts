/**
 * 0.8.351 — lane O-GRAMMAR-C (the Nov 5 everything release; O-GRAMMAR-A's and O-GRAMMAR-B's leftovers): pure readers the
 * lane's grammar and engine edits share. Kept in their own module so the call sites (effectText.ts, compilePcPower.ts,
 * triggers.ts, effects.ts) change by a line or a few. No engine imports here: everything takes plain records.
 */
import type { Effect, Predicate, ZoneEffects, ZoneFilter } from './types.js';
import { SPLIT_AFTER_DOT_BANG } from '../rules/lookbehindFree.js';

// ── Item 1: two-sided zones — each side's enter / start-of-turn / end-of-turn ticks ──────────────────────────────────

/** The tick verbs a zone clause hangs its effects on. */
const TICK_VERB = /\b(?:enters?|starts? (?:its|their|his or her) turn|ends? (?:its|their|his or her) turn)\b/i;
const TYPE_WORDS = ['demon', 'devil', 'undead', 'elemental', 'fey', 'shadow', 'immortal', 'aberrant', 'construct', 'beast', 'humanoid', 'natural'];

export type TickField = 'onEnter' | 'onStartTurn' | 'onEndTurn';
export interface TickSubject { side: ZoneFilter; qualifier?: Predicate }

/**
 * Item 1: who a zone's tick clause speaks to — its subject, the words before the tick verb ("Any BLOODIED ALLY who starts his or
 * her turn within the zone …", "A DEMON OR AN UNDEAD CREATURE that ends its turn in the zone …", "Any ENEMY THAT ISN'T BLOODIED
 * that starts its turn …", "If YOU OR AND ANY ALLY OF YOURS IS BLOODIED and start his or her turn …"). The side is the zone
 * filter's word; a qualifier the subject prints (bloodied, not bloodied, a creature type) is a predicate on the creature the
 * zone ticks for. Null when the clause has no tick verb or names no side.
 */
export function tickSubjectOf(clause: string): TickSubject | null {
  const c = clause.replace(/\s+/g, ' ').trim();
  const at = c.search(TICK_VERB);
  if (at < 0) return null;
  const head = c.slice(0, at).toLowerCase();
  const side = sideOfTickHead(head);
  if (!side) return null;
  const parts: Predicate[] = [];
  if (/\b(?:isn't|is not|aren't|are not) bloodied\b/.test(head)) parts.push({ kind: 'not', p: { kind: 'target.isBloodied' } });
  else if (/\bbloodied (?:all|enem|creat)|\b(?:is|are) bloodied\b/.test(head)) parts.push({ kind: 'target.isBloodied' });
  const types = [...head.matchAll(/\b(?:a|an|any|each|or an?|or)\s+([a-z]+)\b/g)].map(m => m[1]).filter(w => TYPE_WORDS.includes(w));
  if (side === 'creature' && types.length) parts.push({ kind: 'target.creatureType', any: [...new Set(types)] });
  return { side, ...(parts.length === 1 ? { qualifier: parts[0] } : parts.length > 1 ? { qualifier: { kind: 'and', all: parts } } : {}) };
}

/** The side a tick's subject words name ("you and any ally who", "you or an ally", "any bloodied ally", "each enemy that", "a
 *  demon or an undead creature that"), or null when they name none. 0.8.365 (lane H): "you or AN ally" / "you and ONE of your
 *  allies" / "yourself and your allies" are the owner and its allies too (they had read as allies alone). */
function sideOfTickHead(head: string): ZoneFilter | null {
  if (/\byou (?:and|or)(?: and)? (?:any |each |every |your |all |an |one |one of your )?(?:bloodied )?all(?:y|ies)\b|\byourself (?:and|or) (?:any |each |your |an )?all(?:y|ies)\b/.test(head)) return 'allyOrSelf';
  if (/\ball(?:y|ies)\b/.test(head)) return 'ally';
  if (/\benem(?:y|ies)\b/.test(head)) return 'enemy';
  if (/\bcreatures?\b/.test(head)) return 'creature';
  return null;
}

/** The first moment word of a zone clause: enters / moves into / passes through / starts or ends its turn / leaves or exits. */
const MOMENT_AT = /\b(?:enters?|entering|moves? into|moving into|pass(?:es)? through|passing through|(?:starts?|starting|begins?|beginning|ends?|ending) (?:its|their|his or her) turns?|leaves?|leaving|exits?|exiting)\b/i;

/**
 * 0.8.365 (lane H): who a zone's tick is for, as the sentence says it — for a one-sided zone as for a two-sided one, at every
 * moment (enters, starts its turn, ends its turn, leaves). "Any ally who starts his or her turn in the zone regains …" ticks
 * for the owner's allies; "You and any ally who ends his or her turn in the zone …" for the owner and its allies; "Each enemy
 * that enters …" for its enemies; "Any creature that …" for everyone; "When you enter the zone, …" for the owner alone. The
 * subject is the words before the moment (`tickSubjectOf` first, then the other moment words — the gerunds, "moves into",
 * "leaves"). A one-sided zone's tick had fallen back to "enemies if the clause says enem…, else every creature", so an
 * ally-only heal healed the enemies in it too.
 */
export function zoneTickSide(clause: string): ZoneFilter {
  const c = clause.replace(/\s+/g, ' ').trim();
  const t = tickSubjectOf(c);
  if (t) return t.side;
  const at = c.search(MOMENT_AT);
  if (at >= 0) {
    const head = c.slice(0, at).toLowerCase();
    const side = sideOfTickHead(head);
    if (side) return side;
    if (/^(?:(?:when|whenever|if|each time|once)\s+)?you\s*$/.test(head.trim())) return 'self';
  }
  return /\benem/i.test(c) ? 'enemy' : 'creature';
}

/** Item 1: does the zone's text hold tick clauses for two different sides (Hero's Beacon's allies heal, its enemies burn)? */
export function twoSidedTicks(text: string): boolean {
  const seen = new Set<string>();
  for (const s of text.replace(/\s+/g, ' ').split(SPLIT_AFTER_DOT_BANG)) {
    if (!/\b(?:zone|there)\b/i.test(s)) continue;
    const t = tickSubjectOf(s);
    if (t) seen.add(t.side === 'allyOrSelf' ? 'ally' : t.side);
  }
  return seen.size >= 2;
}

/** Item 1 (Consecrated Ground: "If you or and any ally of yours is bloodied and start his or her turn in the zone, he or she
 *  regains hit points equal to 1 + your Charisma modifier."): the conditional spelling of a tick clause said in the zone
 *  grammar's own shape — "Any ally who starts his or her turn in the zone regains …" — so the clause reader takes its body. The
 *  subject's qualifier is read before this (`tickSubjectOf`). Anything else unchanged. */
export function normalizeTickClause(clause: string): string {
  const m = /^if (?:you (?:or|and)(?: and)? )?(?:any |each )?all(?:y|ies)(?: of yours)? (?:is|are) bloodied and (?:starts?|ends?|enters?)\b(.*?),\s*(?:he or she|they|that ally|it)\s+(.+)$/i.exec(clause.trim());
  if (!m) return clause;
  const verb = /\band (starts?|ends?|enters?)\b/i.exec(clause)![1].toLowerCase().replace(/s$/, '');
  return `Any ally who ${verb}s${m[1]} ${m[2]}`;
}

/** Item 1: the table a two-sided zone's tick clause belongs to — the zone's own (`main`) when it holds no tick yet or ticks
 *  for the same side, else the side's own table in `sides` (made when missing). */
export function sideTickHost(main: ZoneEffects, sides: ZoneEffects[], side: ZoneFilter, mainSide: { side: ZoneFilter | null }): ZoneEffects {
  if (!mainSide.side || mainSide.side === side) { mainSide.side = side; return main; }
  return sides.find(x => x.filter === side) ?? (sides.push({ filter: side }), sides[sides.length - 1]);
}

/** Item 1: put a tick clause's effects on `host` for `field`, under its side's filter and its subject's qualifier. The creature
 *  the zone ticks for is each effect's subject (a `modifier`'s default subject is the zone's owner: Gate Seal's +2 speed went to
 *  the caster), and "until the start / end of ITS (his or her) next turn" is that creature's clock, not the owner's. */
export function pushTick(host: ZoneEffects, field: TickField, list: Effect[], subject: TickSubject, clause = ''): void {
  if (!list.length) return;
  const own = /\buntil the (?:start|end) of (?:its|his or her|their) next turn\b/i.test(clause);
  list = list.map(e => {
    const x = { ...e } as Record<string, unknown>;
    if (e.kind === 'modifier') x.who = 'target';
    if (own && x.duration === 'sont') x.duration = 'sotnt';
    if (own && x.duration === 'eont') x.duration = 'eotnt';
    return x as unknown as Effect;
  });
  const body: Effect[] = subject.qualifier ? [{ kind: 'when', predicate: subject.qualifier, then: list }] : list;
  host[field] = [...(host[field] ?? []), ...body];
  (host.filters ??= {})[field] = subject.side;
}

/** Item 1 (engine): every tick table a zone carries — its own, then each side's (`Zone.sides`). */
export function zoneTickTables<T extends { effects: ZoneEffects; sides?: ZoneEffects[] }>(z: T): ZoneEffects[] {
  return [z.effects, ...(z.sides ?? []).filter(s => s.onEnter?.length || s.onStartTurn?.length || s.onEndTurn?.length)];
}

// ── Item 3: drop-trigger bodies, rolls the engine makes, the sentences left ──────────────────────────────────────────

function camelC(label: string): string {
  const words = label.toLowerCase().replace(/'/g, '').match(/[a-z0-9]+/g) ?? ['effect'];
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
}

/**
 * Item 3 (Fires of Life, Hit: "… and ongoing 5 fire damage (save ends). If the target drops to 0 hit points BEFORE IT SAVES
 * AGAINST THE ONGOING DAMAGE, one creature of your choice within 5 squares of the target regains hit points equal to 5 + your
 * Constitution modifier."): a drop rider whose clock is the ongoing damage — no clock is tied to one ongoing effect, so the
 * response is gated on the dropped creature still carrying ongoing damage (a save ends it, and with it the rider). The body
 * is read whole or the sentence is left. Returns the sentences it did not take.
 */
export function liftOngoingDropRiders(sentences: string[], label: string, effects: Effect[], parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): string[] {
  const out: string[] = [];
  for (const raw of sentences) {
    const s = raw.replace(/\s+/g, ' ').trim();
    const m = /^(?:when|if) the (?:primary )?target drops to 0 hit points(?: or fewer)? before it (?:saves|makes a successful saving throw|succeeds on a saving throw) against the ongoing damage,\s*(.+?)\.?$/i.exec(s);
    if (!m) { out.push(raw); continue; }
    const body = m[1].charAt(0).toUpperCase() + m[1].slice(1);
    const r = parse(`${body}.`);
    if (!r.effects.length || r.notAutomated.length) { out.push(raw); continue; }
    effects.push({
      kind: 'grantTrigger', duration: 'encounter', who: 'self',
      trigger: {
        when: 'drops', who: 'enemy', filter: { onlySubject: 'target' }, actionCost: 'none', auto: true, label, feature: camelC(`${label} drop`),
        then: { effects: [{ kind: 'when', predicate: { kind: 'target.has', condition: 'ongoing' }, then: r.effects }] },
      },
    } as Effect);
  }
  return out;
}

/**
 * Item 3 (Obliterating Blaze, Effect: "Arcane fire continually burns in your target's veins. When the target is reduced to 0 hit
 * points or fewer (if this happens before the end of the encounter), make a secondary attack." — Secondary Target "Each enemy
 * within 2 squares of the primary target"): the secondary stage is the drop's response, made from the dropped creature's square
 * — not a swing after the hit. It had kept a manual gate and was never swung at all. The stage moves into a granted `drops`
 * trigger bound to the power's target for the encounter (`secondaryAttack` with `who: 'aroundTarget'`), and the card's own
 * secondary goes. Returns true when it took the sentence (the caller drops the notes it consumed).
 */
export function dropSecondaryStage(def: { secondary?: import('./types.js').PowerDef; secondaryAlways?: boolean; secondaryRequires?: Predicate; effect: Effect[]; name: string; text?: { effect?: string } }): boolean {
  const line = (def.text?.effect ?? '').replace(/\s+/g, ' ');
  if (!def.secondary || def.secondaryRequires?.kind !== 'manual') return false;
  if (!/\bwhen the (?:primary )?target (?:is reduced to|drops to) 0 hit points(?: or fewer)?(?: \((?:if this happens )?before the end of (?:the|this) encounter\))?,\s*make (?:a|the) secondary attack\.?(?:\s|$)/i.test(line)) return false;
  const stage = def.secondary;
  def.effect.push({
    kind: 'grantTrigger', duration: 'encounter', who: 'self',
    trigger: {
      when: 'drops', who: 'enemy', filter: { onlySubject: 'target' }, actionCost: 'none', auto: true, label: def.name, feature: camelC(`${def.name} drop`),
      then: { effects: [{ kind: 'secondaryAttack', power: stage, who: 'aroundTarget' } as Effect] },
    },
  } as Effect);
  delete def.secondary;
  delete def.secondaryAlways;
  delete def.secondaryRequires;
  return true;
}
/** The notes `dropSecondaryStage` answers: the gate it could not read and the cut head of its sentence. */
export const DROP_SECONDARY_NOTES = [/^secondary attack: condition not understood \(this happens before the end of (?:the|this) encounter\)\)?$/i, /^when the (?:primary )?target (?:is reduced to|drops to) 0 hit points or fewer \($/i];

const clean = (s: string | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');

/**
 * Item 3: the cards whose roll O-GRAMMAR-A could only SAY, now made by the engine through a marker on the power's target
 * (`ChanceMark`, engine/oGrammarCEngine.ts):
 *  - Prophesied Strike (Hit): "The next time you or an ally attacks the target before the end of your next turn, the attacker
 *    rolls a d20 twice and uses either result." → `rollTwiceVs` until the end of your next turn, spent by that attack.
 *  - Inevitable Winter (Effect): "When the target saves against any effect, you can roll a d20. If your roll is higher than the
 *    target's save, the target instead fails the saving throw (save ends)." → `saveContest`, save ends.
 *  - Arrow of Ill Omen (Effect): "Choose an ally within 10 squares of you. Until the end of the encounter, when that ally hits the
 *    target but does not score a critical hit, you roll a d20. If you roll a 15 or higher, that attack becomes a critical hit,
 *    and this effect ends." → the choose's own body: `critOmen` bound to the chosen ally, for the encounter.
 * Returns the sentences it did not take.
 */
export function liftChanceMarks(sentences: string[], label: string, effects: Effect[], parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): string[] {
  const out: string[] = [];
  const mark = (chanceMark: import('./types.js').ChanceMark, duration: import('./types.js').DurationShorthand): Effect =>
    ({ kind: 'affectedBy', label, duration, who: 'target', chanceMark } as Effect);
  for (let i = 0; i < sentences.length; i++) {
    const s = clean(sentences[i]);
    const next = clean(sentences[i + 1]);
    const prophecy = /^the next time you or an ally attacks the target before the (end|start) of your next turn, the attacker rolls a d20 twice and uses either result$/i.exec(s);
    if (prophecy) { effects.push(mark({ rollTwiceVs: true }, /end/i.test(prophecy[1]) ? 'eont' : 'sont')); continue; }
    const contest = /^when the target saves against any effect, you (?:can |may )?roll a d(\d+)$/i.exec(s);
    if (contest && /^if your roll is higher than the target's save, the target instead fails the saving throw(?: \(save ends\))?$/i.test(next)) {
      effects.push(mark({ saveContest: { die: parseInt(contest[1], 10) } }, /\(save ends\)$/i.test(next) ? 'saveEnds' : 'encounter'));
      i += 1;
      continue;
    }
    const pick = /^choose an ally within (\d+) squares? of you$/i.exec(s);
    const omen = pick ? /^until the end of the encounter, when that ally hits the target but does not score a critical hit, you roll a d(\d+)$/i.exec(next) : null;
    const omenRow = omen ? /^if you roll (?:a |an )?(\d+) or higher, that attack becomes a critical hit,? and this effect ends$/i.exec(clean(sentences[i + 2])) : null;
    if (pick && omen && omenRow) {
      const chooser = parse(`${sentences[i].trim()}`);
      const choose = chooser.effects.length === 1 && chooser.effects[0].kind === 'choose' && !chooser.notAutomated.length ? chooser.effects[0] : null;
      if (choose) {
        choose.then = [...(choose.then ?? []), mark({ critOmen: { die: parseInt(omen[1], 10), min: parseInt(omenRow[1], 10) } }, 'encounter')];
        effects.push(choose);
        i += 2;
        continue;
      }
    }
    out.push(sentences[i]);
  }
  return out;
}


/**
 * Item 3 (the Binder's Greater Summon [Fey Pact] — the Displacer Beast card, ID_HOS_COMPANION_8_POWERCARD_1, "Displacement
 * (Illusion)": "When a melee or a ranged attack hits the displacer beast, roll a d20. On a 10 or higher, the attack misses
 * instead. On a 9 or lower, the displacer beast loses this trait until the start of your next turn."): a creature card's
 * chance trait as the creature's own standing trigger — rolled when it is hit (`TriggerDef.chance`), the hit turned into a
 * miss at the printed number, and the trait lost until its summoner's next turn on a lower roll (`chance.onFail`). Null for
 * any other text. The label is the field's name without its keyword parenthesis.
 */
export function companionChanceTrait(field: string, text: string): import('./types.js').TriggerDef | null {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = /^when an? ((?:melee|ranged|close|area)(?: or an? (?:melee|ranged|close|area))*) attack hits (?:the |this )?([a-z' -]+?), roll a d(\d+)\. on an? (\d+) or higher, the attack misses instead\.(?: on an? (\d+) or lower, (?:the |this )?[a-z' -]+? loses this trait until the start of your next turn\.)?$/i.exec(t);
  if (!m) return null;
  const min = parseInt(m[4], 10);
  if (m[5] && parseInt(m[5], 10) !== min - 1) return null;
  const label = field.replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Displacement';
  return {
    when: 'hit', who: 'enemy', filter: { attackKind: attackKindsIn(m[1]) }, actionCost: 'none', auto: true, label, feature: camelC(label),
    interruptEffect: 'turnHitToMiss', then: { effects: [] },
    chance: { die: `d${m[3]}`, min, text: 'the attack misses instead', ...(m[5] ? { onFail: 'suspendUntilOwnerTurn' as const } : {}) },
  };
}

/** The kinds of attack a companion trait's head names ("a melee or a ranged attack"). */
function attackKindsIn(words: string): Array<'melee' | 'ranged' | 'close' | 'area'> {
  return [...new Set((words.toLowerCase().match(/melee|ranged|close|area/g) ?? []) as Array<'melee' | 'ranged' | 'close' | 'area'>)];
}

// ── Item 4: the table rows left by hand ─────────────────────────────────────────────────────────────────────────────

/**
 * Item 4 (Seed of Chaos ×2 — Trigger: "You or an ally you can see spends an action point to make an attack."; Effect: "After
 * the attack is resolved, roll a d6. The triggering character gains the resulting benefit. 1. The character gains a +2 power
 * bonus to attack rolls until the end of your next turn. 2. Until the end of your next turn, the target of the attack takes 2
 * extra damage each time it is hit with an attack. 3. The creature gains a +2 power bonus to speed …. 4. … the target of the
 * attack grants combat advantage. 5. The character can make a basic attack as a free action. 6. … the target of the attack
 * cannot shift."): the AP trigger fires as the attack begins, and the roll is the attack's AFTER — so the response is a grant
 * to the character who spent the point (`youOrTriggeringAlly`): its next `afterAttack` (that attack's end, once) rolls the
 * table, each row read whole with "the character" / "the creature" its holder and "the target of the attack" the creature it
 * attacked. "Until the end of your next turn" is the card owner's clock (`granterClock`). Row 2's "2 extra damage each time
 * it is hit with an attack" is vulnerable 2 to all damage from attacks (`scope: {}` — attacks only). The table moves only
 * when every row reads; returns the number of rows read (0 when the shape is not this one).
 */
export function seedOfChaosRows(def: { trigger?: import('./types.js').TriggerDef; effect: Effect[]; name: string; text?: { effect?: string } }, parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): number {
  const line = (def.text?.effect ?? '').replace(/\s+/g, ' ').trim();
  if (!/^after the attack is resolved, roll a d\d+\. the triggering character gains the resulting benefit\./i.test(line)) return 0;
  const t = def.trigger;
  const table = t?.then.effects?.find((e): e is Extract<Effect, { kind: 'rollTable' }> => e.kind === 'rollTable');
  if (!t || !table || !table.rows.length || table.rows.some(r => r.effects?.length)) return 0;
  const rows: Array<{ min: number; max: number; text: string; effects: Effect[] }> = [];
  for (const r of table.rows) {
    const s = r.text.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
    const extra = /^until the end of your next turn, the target of the attack takes (\d+) extra damage each time it is hit (?:with|by) an attack$/i.exec(s);
    if (extra) { rows.push({ ...r, effects: [{ kind: 'vulnerable', value: parseInt(extra[1], 10), type: 'all', duration: 'eont', who: 'target', scope: {} } as Effect] }); continue; }
    const said = s.replace(/^the (?:character|creature) (gains|can)\b/i, (_m, v: string) => `You ${v.toLowerCase() === 'gains' ? 'gain' : 'can'}`).replace(/\bthe target of the attack\b/gi, 'the target');
    const p = parse(`${said}.`);
    if (!p.effects.length || p.notAutomated.length) return 0;
    rows.push({ ...r, effects: p.effects });
  }
  const read: Extract<Effect, { kind: 'rollTable' }> = { ...table, rows };
  t.then = { ...t.then, effects: [{
    kind: 'grantTrigger', duration: 'thisTurn', who: 'youOrTriggeringAlly' as never, granterClock: true,
    trigger: { when: 'afterAttack', who: 'self', actionCost: 'none', auto: true, filter: { oncePerGrant: true }, label: def.name, feature: camelC(`${def.name} benefit`), then: { effects: [read] } },
  } as Effect] };
  def.effect = def.effect.map(e => (e === table ? t.then.effects![0] : e)).filter(e => e.kind !== 'rollTable');
  if (!def.effect.length) def.effect = [...t.then.effects!];
  return rows.length;
}
/**
 * Item 4 (Elemental Transformation Secondary Power — Effect: "Before the attack, roll a d10 to determine the attack's damage
 * type: 1-2, acid; 3-4, cold; 5-6, fire; 7-8, lightning; or 9-10, thunder."; Hit: "The effect is determined by the attack's
 * damage type. Acid: 10 acid damage, and the target takes a -2 penalty to attack rolls until the end of your next turn. Cold:
 * 10 cold damage, and the target is immobilized …. Fire: 10 fire damage, and ongoing 5 fire damage (save ends). Lightning: …
 * grants combat advantage …. Thunder: 10 thunder damage, and you push the target up to 3 squares."): the Hit line's branches
 * by type. The clause grammar had read EVERY branch's rider onto every hit (the −2, the immobilize, the ongoing fire, the
 * combat advantage and the push all at once — WRONG) and no damage at all; the d10 rolled on the Effect line into a table
 * whose rows only named a type. Now the Hit line is the damage, typed by the d10 (a `typesAttack` table — the Chromatic Orb
 * machinery, engine/typingTable.ts — rolled ONCE for the attack, `perAttack`), and each row carries its own rider. Read only
 * when every branch reads whole and prints the same damage; returns the number of rows read (0 = left as it was).
 */
export function typedBranchRows(def: { hit: Effect[]; effect: Effect[]; text?: { effect?: string; hit?: string } }, parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): number {
  const eff = (def.text?.effect ?? '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const head = /^before the attack, roll a d(\d+) to determine the attack's damage type: (.+)$/i.exec(eff);
  if (!head) return 0;
  const ranges: Array<{ min: number; max: number; type: string }> = [];
  for (const part of head[2].split(/;\s*(?:or\s+)?/)) {
    const m = /^(\d+)\s*[-–]\s*(\d+),\s*([a-z]+)$/i.exec(part.trim()) ?? /^(\d+),\s*([a-z]+)$/i.exec(part.trim());
    if (!m) return 0;
    ranges.push(m.length === 4 ? { min: parseInt(m[1], 10), max: parseInt(m[2], 10), type: m[3].toLowerCase() } : { min: parseInt(m[1], 10), max: parseInt(m[1], 10), type: m[2].toLowerCase() });
  }
  const hit = (def.text?.hit ?? '').replace(/\s+/g, ' ').trim();
  if (!/^the effect is determined by the attack's damage type\./i.test(hit)) return 0;
  let dice: string | null = null;
  const rows: Array<{ min: number; max: number; text: string; damageType: string[]; effects?: Effect[] }> = [];
  for (const r of ranges) {
    const cap = r.type.charAt(0).toUpperCase() + r.type.slice(1);
    const m = new RegExp(String.raw`\b${cap}: (\d+(?:d\d+)?) ${r.type} damage(?:, and ([^.]+))?\.`).exec(hit);
    if (!m) return 0;
    if (dice && dice !== m[1]) return 0;
    dice = m[1];
    let effects: Effect[] = [];
    if (m[2]) {
      const p = parse(`${m[2].charAt(0).toUpperCase()}${m[2].slice(1)}.`);
      if (!p.effects.length || p.notAutomated.length) return 0;
      effects = p.effects;
    }
    rows.push({ min: r.min, max: r.max, text: `${r.type}: ${m[0].replace(/^[A-Za-z]+: /, '').replace(/[.]$/, '')}`, damageType: [r.type], ...(effects.length ? { effects } : {}) });
  }
  if (!dice) return 0;
  def.hit = [
    { kind: 'damage', damage: { dice, type: [] } } as Effect,
    { kind: 'rollTable', die: `d${head[1]}`, rows, typesAttack: true, perAttack: true } as Effect,
  ];
  def.effect = def.effect.filter(e => e.kind !== 'rollTable');
  return rows.length;
}
/** The notes `typedBranchRows` answers: the branch heads, the rows said by hand, "Before the attack", the Hit line's lead. */
export const TYPED_BRANCH_NOTES = [/^the effect is determined by the attack's damage type$/i, /^(?:acid|cold|fire|lightning|thunder|force|necrotic|poison|psychic|radiant): \d+(?:d\d+)? [a-z]+ damage$/i, /^d\d+ \d+[-–]\d+: [a-z]+$/i, /^before the attack$/i];

/**
 * Item 4 (Caiphon's Hungry Mercy — Effect: "You and each ally in burst can spend a healing surge to recover a power. Each of you
 * choosing to do so rolls a d6. On a roll of 1–5, the power recovered is an encounter power. On a roll of 6, the power recovered
 * is a daily power."): the clause grammar read "spend a healing surge" as a HEAL for everyone in the burst (WRONG — no hit
 * points are regained) and rolled one d6 whose rows were text. Now each creature in the burst rolls its own d6 after spending
 * its surge (`rollTable.perSubject`, `costSurge`), and the row gives back its first spent encounter (or daily) power. A
 * creature with no surge, or no spent power to recover, does not choose to. Returns the number of rows read.
 */
export function surgeRecoveryRows(def: { effect: Effect[]; text?: { effect?: string } }): number {
  const line = (def.text?.effect ?? '').replace(/\s+/g, ' ').trim();
  const m = /^you and each ally in (?:the )?(burst|blast|zone|area) can spend a healing surge to recover a power\. each of you choosing to do so rolls a d(\d+)\./i.exec(line);
  if (!m) return 0;
  const table = def.effect.find((e): e is Extract<Effect, { kind: 'rollTable' }> => e.kind === 'rollTable' && e.die === `d${m[2]}`);
  if (!table) return 0;
  const rows = table.rows.map(r => {
    const u = /^the power recovered is an? (encounter|daily) power$/i.exec(r.text.trim().replace(/[.]+$/, ''));
    return u ? { ...r, effects: [{ kind: 'regainPower', which: 'any', usage: [u[1].toLowerCase() as 'encounter' | 'daily'], who: 'target' } as Effect] } : null;
  });
  if (rows.some(r => !r)) return 0;
  const read = { ...table, rows: rows as typeof table.rows, perSubject: { who: 'target' as const, costSurge: true as const } };
  delete (read as { who?: unknown }).who;
  delete (read as { elseNothing?: unknown }).elseNothing;
  // The heal the clause grammar made of "spend a healing surge" goes with it — the allies' and (0.8.365, since the "you and
  // each ally" subject lays the user's copy too) the user's.
  def.effect = def.effect.filter(e => !(e.kind === 'heal' && e.surge && (e.who === 'eachAllyInArea' || e.who === 'self'))).map(e => (e === table ? read : e));
  return rows.length;
}
/** The notes `surgeRecoveryRows` answers. */
export const SURGE_RECOVERY_NOTES = [/^to recover a power$/i, /^the power recovered is an? (?:encounter|daily) power$/i];

/**
 * Item 4 (Modron Toy Utility 1: "After the portal closes, the DM rolls a d20. On a roll of 15 or higher, time flows quickly …
 * On a roll of 5 or lower, time flows slowly …"): a roll the card gives the DM, about time in a pocket dimension — not a
 * combat result the engine could apply. The table the clause grammar built rolled it in the fight and said "time flows
 * quickly" in the log. It goes; the sentence is said as the DM's, out of combat. Returns the rows removed.
 */
export function dmRollTable(def: { effect: Effect[]; text?: { effect?: string } }, notes: string[]): number {
  const line = (def.text?.effect ?? '').replace(/\s+/g, ' ').trim();
  const m = /\bthe DM rolls a (d\d+)\b/i.exec(line);
  if (!m) return 0;
  const at = def.effect.findIndex(e => e.kind === 'rollTable' && e.die === m[1].toLowerCase() && e.rows.every(r => !r.effects?.length));
  if (at < 0) return 0;
  const removed = (def.effect[at] as Extract<Effect, { kind: 'rollTable' }>).rows.length;
  def.effect.splice(at, 1);
  notes.push(`the DM rolls a ${m[1]} for the pocket dimension's time — out of combat, by the DM`);
  return removed;
}

/** The notes `seedOfChaosRows` answers: each row said by hand and the cut "After the attack is resolved". */
export const SEED_ROW_NOTES = [/^d\d+ \d+: /i, /^after the attack is resolved$/i];

// ── Item 5: every Sustain line ───────────────────────────────────────────────────────────────────────────────────────

/** Item 5: the card's Sustain lines after the first (`PcPowerInput.sustainLines`), each with the action its key names — only a
 *  line at an action the first line does not already take (a sustain is one action a turn; two lines at one action are one). */
export function sustainAlternates(lines: string[] | null | undefined, first: string | null | undefined): Array<{ action: 'minor' | 'move' | 'standard'; line: string }> {
  const actionOf = (l: string | null | undefined): 'minor' | 'move' | 'standard' | null => {
    const m = /^\s*sustain\s+(minor|move|standard)\s*:/i.exec(l ?? '');
    return m ? (m[1].toLowerCase() as 'minor' | 'move' | 'standard') : null;
  };
  const seen = new Set<string>();
  const head = actionOf(first ?? lines?.[0]);
  if (head) seen.add(head);
  const out: Array<{ action: 'minor' | 'move' | 'standard'; line: string }> = [];
  for (const l of lines ?? []) {
    const a = actionOf(l);
    if (!a || seen.has(a)) continue;
    seen.add(a);
    out.push({ action: a, line: l });
  }
  return out;
}

// ── Item 6: a summon's command on an augment tier; a secondary burst on the same origin square ─────────────────────────

/**
 * Item 6 (Furious Immolation — Effect: "The burst creates a zone …. Make a secondary attack as an area burst 4 with the same origin
 * square."; Secondary Hit: "You pull the target 2 squares toward the attack's origin square."; "Sustain Minor: The zone persists
 * until the end of your next turn, and you repeat the secondary attack."): the stage is an area burst N on the PRIMARY's origin
 * square (`origin: 'sameOrigin'`, made once — it had been centred on each primary target at size 2, so the pull went nowhere),
 * its pull is toward that square (a pull from an area attack is measured from the burst's origin — `forcedMoveOrigin`), and the
 * Sustain line repeats it on the zone's centre (`secondaryAttack` `atOrigin` in the zone's `onSustain`). Returns the notes it
 * answered (removed by the caller), or null when the card is not this shape.
 */
export function sameOriginSecondary(def: { secondary?: import('./types.js').PowerDef; area: import('./types.js').AreaSpec; effect: Effect[]; text?: { effect?: string } }): RegExp[] | null {
  const line = (def.text?.effect ?? '').replace(/\s+/g, ' ');
  const m = /make a secondary attack as an area burst (\d+) with the same origin square/i.exec(line);
  if (!m || !def.secondary || def.area.kind !== 'areaBurst') return null;
  def.secondary = { ...def.secondary, area: { kind: 'areaBurst', size: parseInt(m[1], 10), within: def.area.within, origin: 'sameOrigin' } };
  return [/^toward the attack's origin square$/i];
}

/**
 * Item 5/6 (Furious Immolation "Sustain Minor: The zone persists until the end of your next turn, and you repeat the secondary
 * attack."; Hunger of Hadar, Astral Storm "… and you (can) make the secondary attack" with "Secondary Target: Each creature
 * within the zone"; Feast of Destruction "Sustain Standard: …, and you make the following secondary attack"): a zone's Sustain
 * line that makes the card's secondary attack — the stage placed on the zone's centre square (`secondaryAttack` `atOrigin`),
 * on the zone's own sustain (`onSustain`) or another line's (`sustainAlt`). Only a stage that is an area burst (the zone's own
 * area, or Furious Immolation's burst on the same origin square). Returns the notes it answered.
 */
export function sustainSecondary(def: { secondary?: import('./types.js').PowerDef; effect: Effect[] }, lines: Array<string | null | undefined>): RegExp[] {
  const zone = def.effect.find((e): e is Extract<Effect, { kind: 'zone' }> => e.kind === 'zone' && typeof e.duration === 'string' && /^sustain/.test(e.duration));
  const stage = def.secondary;
  if (!zone || !stage || stage.area.kind !== 'areaBurst') return [];
  const answered: RegExp[] = [];
  const first = /^sustain(minor|move|standard)$/i.exec(String(zone.duration))?.[1]?.toLowerCase();
  for (const l of lines) {
    const m = /^\s*sustain\s+(minor|move|standard)\s*:\s*(the zone persists(?: until the end of your next turn)?,? and you (?:can )?(?:make|repeat) (?:a|the|the following) secondary attack)\.?\s*$/i.exec(l ?? '');
    if (!m) continue;
    const action = m[1].toLowerCase() as 'minor' | 'move' | 'standard';
    const repeat = [{ kind: 'secondaryAttack', power: stage, who: 'atOrigin' } as Effect];
    if (action === first) { if (zone.onSustain?.length) continue; zone.onSustain = repeat; }
    else {
      const alts = (zone.sustainAlt ??= []);
      const at = alts.findIndex(a => a.action === action);
      if (at >= 0 && alts[at].onSustain?.length) continue;
      if (at >= 0) alts[at] = { action, onSustain: repeat }; else alts.push({ action, onSustain: repeat });
    }
    const said = m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    answered.push(new RegExp(String.raw`^Sustain: ${said}\.? — by hand when you sustain it$`, 'i'));
  }
  return answered;
}

/**
 * Item 6 (Summon Thought Servant, "Opportunity Action (Augment 1): Triggered when a dying ally adjacent to the servant starts its
 * turn; targets the triggering ally; the servant makes a Heal check to stabilize the target or to allow the target to use his or
 * her second wind."): the command's head and body. The trigger grammar read the head as the SERVANT's own start of turn and the
 * body as both a Heal check and a second wind at once. Read here whole: the dying ally beside the summon starting its turn, and
 * one First Aid of the two (`firstAid` — the owner's pick; every automatic path takes the stabilize, the first printed).
 * Null for any other command.
 */
export function firstAidCommand(triggerLine: string | null, text: string): { trigger: Pick<import('./types.js').TriggerDef, 'when' | 'who' | 'filter'>; effects: Effect[] } | null {
  if (!triggerLine) return null;
  if (!/^a dying ally adjacent to (?:the|your) [a-z' -]+? starts (?:its|his or her) turn$/i.test(triggerLine.replace(/\s+/g, ' ').trim().replace(/[.]+$/, ''))) return null;
  const body = text.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  if (!/^(?:targets? the triggering ally;\s*)?the [a-z' -]+? makes a heal check to stabilize the target or to allow the target to use his or her second wind$/i.test(body)) return null;
  return {
    trigger: { when: 'startOfTurn', who: 'ally', filter: { adjacent: true, subjectDying: true } },
    effects: [{ kind: 'choose', who: 'self', then: [], options: [
      { label: 'stabilize the dying ally (Heal DC 15)', then: [{ kind: 'firstAid', mode: 'stabilize', who: 'target' }] },
      { label: 'let it use its second wind (Heal DC 10)', then: [{ kind: 'firstAid', mode: 'secondWind', who: 'target' }] },
    ] } as Effect],
  };
}
