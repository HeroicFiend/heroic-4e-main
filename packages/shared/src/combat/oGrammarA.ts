/**
 * 0.8.351 — lane O-GRAMMAR-A (the Nov 5 everything release, OWED-1105 item 11): pure readers the lane's grammar and engine
 * edits share. Kept in their own module so the call sites (effectText.ts, compilePcPower.ts, dGrammar.ts, triggers.ts,
 * effects.ts, commands.ts) change by a line or two. No engine imports here: everything takes plain records.
 */
import type { Effect, PowerDef } from './types.js';
import { isNoPlayEffect, noteFamilyOf } from './families.js';
import { triggerBodyNotes } from './dGrammar.js';
import { SPLIT_AFTER_DOT_BANG } from '../rules/lookbehindFree.js';
import { rowAnswerOf } from './oGrammarE.js';

// ── Item 3: a trigger whose body was read only in part ──────────────────────────────────────────────────────────────

/** Item 3 (No Surrender before its heal was read, and the family): the notes of the card's own trigger BODY that have a play
 *  effect — what the engine cannot do of the response. A card with any such note does not fire on its own: firing applied
 *  the part read and spent the use with the rest by hand (0.8.348's decision), which spent a daily on half an effect. It is
 *  NOTED instead — the moment is said, the use kept (the same path as a body read not at all). Flavor the residual policy
 *  calls no-play-effect does not count. */
export function partialTriggerNotes(power: PowerDef | null): string[] {
  if (!power) return [];
  const kept = PARTIAL_CACHE.get(power);
  if (kept) return kept;
  const out = triggerBodyNotes(power).filter(n => !isNoPlayEffect(noteFamilyOf(n)));
  PARTIAL_CACHE.set(power, out);
  return out;
}
/** Asked on every trigger event a card answers; the card's notes do not change during a fight. */
const PARTIAL_CACHE = new WeakMap<PowerDef, string[]>();

// ── Items 8 and 9: rows of a rolled table the row grammar left as text ─────────────────────────────────────────────

/** Item 9 (Persistent Frenzy, Shifting Wilds Strike, Screaming Hawk Strike: "On a 10 or higher, you retain the use of this
 *  power"; Creation Secret: "the use of the daily power is not expended"): the row that keeps the power's use. The use was
 *  spent when the power was used (`spendUseOf`, before its effects), so keeping it is regaining it — `regainPower` of THIS
 *  card, or of the power whose use fired the trigger when the row names another ("the daily power"). */
export function retainUseRow(text: string): Effect[] | null {
  const s = text.trim().replace(/[.]+$/, '').toLowerCase();
  if (/^(?:you )?(?:retain|keep|regain) the use of (?:this|the) power$|^(?:this|the) power is not expended$|^(?:you )?do not expend (?:this|the) power$|^the use of this power is not expended$/.test(s)) {
    return [{ kind: 'regainPower', which: 'this', who: 'self' }];
  }
  if (/^the use of the (?:daily|encounter|triggering|magic item's(?: daily)?) power is not expended$|^(?:you )?(?:retain|regain) the use of the triggering power$/.test(s)) {
    return [{ kind: 'regainPower', which: 'triggering', who: 'self' }];
  }
  return null;
}

/** Item 8 (Chaotic Defense: "4: You gain all three of the benefits described above."): a row that is every row before it.
 *  The rows it names are copied (each list deep-cloned) when all of them read. Returns the number of rows filled. */
export function fillAllAboveRows(rows: Array<{ min: number; max: number; text: string; effects?: Effect[] }>): number {
  let filled = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.effects?.length) continue;
    const m = /^you (?:gain|get|receive) (?:all|each) (?:(two|three|four|five) )?of the (?:benefits|effects|results)(?: (?:described|listed))? above\.?$/i.exec(r.text.trim())
      ?? /^(?:all|each) of the (?:above|(?:benefits|effects|results) above)\.?$/i.exec(r.text.trim());
    if (!m) continue;
    const before = rows.slice(0, i);
    const want = m[1] ? ({ two: 2, three: 3, four: 4, five: 5 } as Record<string, number>)[m[1].toLowerCase()] : before.length;
    if (before.length !== want || before.some(b => !b.effects?.length)) continue;
    r.effects = before.flatMap(b => structuredClone(b.effects!));
    filled += 1;
  }
  return filled;
}

/** Item 8 (Alien Insight's row 3: "You gain a +2 power bonus to the number of squares you can pull, push, or slide creatures
 *  with attacks and effects before the end of your next turn."): a TIMED forced-distance bonus — the standing
 *  `forcedDistance` modifier the feats carry (Fierce Thrasher Form), held on the user for the printed clock. The clause
 *  splitter cut the sentence at its "or", so it is read whole here, before the split. */
export function timedForcedDistance(sentence: string, source: string): Effect | null {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const m = /^you gain an? \+(\d+) (?:(power|item|untyped) )?bonus to (?:the number of squares|the distance) you (?:can )?((?:(?:pull|push|slide)(?:,? (?:or |and )?)?)+) (?:creatures|targets|enemies|a target|a creature)(?: with (?:your )?(?:attacks|powers)(?: and effects)?)? (until|before) the end of (your next turn|this turn|your turn|the encounter)$/i.exec(s);
  if (!m) return null;
  const moves = [...new Set((m[3].toLowerCase().match(/\b(?:push|pull|slide)\b/g) ?? []) as Array<'push' | 'pull' | 'slide'>)];
  const value = parseInt(m[1], 10);
  if (!(value > 0) || !moves.length) return null;
  const clock = /next turn/i.test(m[5]) ? 'eont' : /encounter/i.test(m[5]) ? 'encounter' : 'thisTurn';
  return {
    kind: 'modifier', who: 'self', duration: clock,
    modifier: { source, applies: 'forcedDistance', type: (m[2]?.toLowerCase() ?? 'untyped') as 'power', value, ...(moves.length < 3 ? { forcedMoves: moves } : {}) },
  } as Effect;
}

// ── Item 1: forms entered by a card that is not a toggle ─────────────────────────────────────────────────────────────

/** Item 1 (Bear Shape, Wolf Shape, Dire Rat Shape — the werebeast shapes, Dragon 410): "You change from your humanoid form to
 *  a beast form-a bear-that lasts until the end of the encounter. Alternatively, you can end the form as a minor action and
 *  shift 1 square." The form is the BEAST form (the beast-form keyword's form); its own end is priced (`untilEvent` ends by
 *  the owner, capped by the encounter) and carries the shift as its exit (`onToggleExit`, stamped `exitEffects` on a form
 *  that is not a toggle). Both sentences were notes, so the shape entered nothing. Returns true when it took the sentence. */
export function werebeastFormSentence(sentence: string, source: string, effects: Effect[]): boolean {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const enter = /^you change from your humanoid form (?:in)?to (?:a |your )?beast form\s*[-–—]\s*(?:an? )?([a-z' ]+?)\s*[-–—]\s*that lasts until the end of (?:the|this) encounter$/i.exec(s);
  if (enter) {
    effects.push({ kind: 'stance', label: 'beast', modifiers: [], form: 'form', beastForm: true, duration: 'encounter', sourcePower: source });
    return true;
  }
  const end = /^(?:alternatively,\s*)?you can end (?:the|this) form as an? (free|minor|move|standard) action(?:,? and (?:you can )?shift (\d+|one) squares?)?$/i.exec(s);
  if (!end) return false;
  const host = [...effects].reverse().find((e): e is Extract<Effect, { kind: 'stance' }> => e.kind === 'stance' && e.form === 'form' && !e.toggle);
  if (!host) return false;
  const action = end[1].toLowerCase() === 'move' ? 'minor' : end[1].toLowerCase() as 'free' | 'minor' | 'standard';
  if (end[1].toLowerCase() === 'move') return false;
  const cap = host.duration === 'encounter' || host.duration == null ? 'encounter' : null;
  if (!cap) return false;
  host.duration = { kind: 'untilEvent', event: 'ends', who: 'owner', action, also: 'encounter' } as never;
  if (end[2]) host.onToggleExit = [...(host.onToggleExit ?? []), { kind: 'shift', squares: /^one$/i.test(end[2]) ? 1 : parseInt(end[2], 10), who: 'self', optional: true, alwaysAsk: true } as Effect];
  return true;
}

// ── Item 4: Sustain lines with an effect list ────────────────────────────────────────────────────────────────────────

const SUSTAIN_HEAD = /^\s*sustain\s+(?:minor|move|standard|free)\s*:\s*/i;
/** A sentence that only keeps the effect going ("The zone persists until the end of your next turn.", "The spirits persist."). */
const PERSIST_ONLY = /^(?:otherwise,\s*)?(?:the|this|your|its) (?:[a-z'-]+ ){0,3}?(?:persists?|persistes|lasts?|remains?|continues?)(?: (?:until|to) the end (?:of|if) your next turn)?$/i;
const PERSIST_TAIL = /,?\s*and (?:the|this) (?:zone|effect|cloud|wall) (?:persists?|lasts?|remains?)(?: until the end of your next turn)?$/i;
const PERSIST_LEAD = /^(?:the|this) (?:zone|effect|cloud|wall) (?:persists?|lasts?|remains?)(?: until the end of your next turn)?,?\s*(?:and|but)\s+/i;

/**
 * Item 4 (Incendiary Cloud: "Sustain Minor: The zone's size increases by 1, and the zone persists until the end of your next
 * turn."; Yan-C-Bin's Breath: "Roll a d6. On an odd result, reduce the zone's size by 1 square. On an even result, increase the
 * zone's size by 1 square. If the zone occupies 0 squares, it ends. Otherwise, the zone persists …"; Feylights: "… but its
 * radius shrinks by 1 square (to a minimum of burst 1)"; Evard's Black Tentacles, Landslide: "The zone persists, and each
 * creature within the zone takes 10 necrotic damage"): the Sustain line's own effect list — what each sustain of the zone
 * does besides keeping it. The engine had no list for a Sustain line: the words were read for the action only, so the zone
 * never changed and nothing was said (a roll was said since 0.8.348).
 *
 * Returns `persistOnly` for a line that only keeps the effect, `onSustain` for a zone line read whole, else `note` — the line
 * said by hand (every other line that does more than persist: nothing of it is guessed).
 */
export function readSustainLine(line: string | null | undefined, hasZone: boolean, parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): { persistOnly?: true; onSustain?: Effect[]; note?: string } | null {
  if (!line || !SUSTAIN_HEAD.test(line)) return null;
  const body = line.replace(SUSTAIN_HEAD, '').replace(/\s+/g, ' ').trim();
  if (!body) return null;
  const sentences = body.split(SPLIT_AFTER_DOT_BANG).map(s => s.trim().replace(/[.]+$/, '')).filter(Boolean);
  if (sentences.every(s => PERSIST_ONLY.test(s))) return { persistOnly: true };
  const note = `Sustain: ${body.replace(/[.]+$/, '')} — by hand when you sustain it`;
  if (!hasZone) return { note };
  const out: Effect[] = [];
  let table: Extract<Effect, { kind: 'rollTable' }> | null = null;
  const SIZE = String.raw`(?:the zone's size|the size of the zone|its size|the zone's radius|its radius|the zone)`;
  for (let s of sentences) {
    if (PERSIST_ONLY.test(s)) continue;
    if (/^if the zone occupies 0 squares, it ends$/i.test(s)) continue;
    s = s.replace(PERSIST_LEAD, '').replace(PERSIST_TAIL, '');
    const grow = new RegExp(String.raw`^(?:${SIZE}) (increases|grows|expands|shrinks|decreases) by (\d+)(?: squares?)?(?:\s*\((?:to a (maximum|minimum) of|up to) (?:a )?(?:close |area )?burst (\d+)\))?$`, 'i').exec(s);
    if (grow) {
      const by = parseInt(grow[2], 10) * (/shrinks|decreases/i.test(grow[1]) ? -1 : 1);
      out.push({ kind: 'resizeZone', by, ...(grow[4] ? (/minimum/i.test(grow[3] ?? '') ? { min: parseInt(grow[4], 10) } : { max: parseInt(grow[4], 10) }) : {}) } as Effect);
      continue;
    }
    // "you can increase its size by 1 to a maximum of burst 5" (Winter Storm, Obscuring Mist, Invoke the Absolute Dark): the
    // owner's call each sustain — a branch window (the seat picks; every automatic path takes the first, the growth).
    const may = new RegExp(String.raw`^you (?:can|may) (increase|decrease|reduce) ${SIZE} by (\d+)(?: squares?)?(?:,? (?:to|up to) a maximum of (?:a )?(?:close |area )?(?:burst|blast) (\d+))?$`, 'i').exec(s);
    if (may) {
      const by = parseInt(may[2], 10) * (/increase/i.test(may[1]) ? 1 : -1);
      const resize = { kind: 'resizeZone', by, ...(may[3] ? { max: parseInt(may[3], 10) } : {}) } as Effect;
      out.push({ kind: 'choose', who: 'self', then: [], options: [{ label: `${may[1].toLowerCase()} the zone's size by ${may[2]}`, then: [resize] }, { label: 'keep its size', then: [] }] });
      continue;
    }
    const roll = /^roll (?:a|one) (d\d+)$/i.exec(s);
    if (roll) { table = { kind: 'rollTable', die: roll[1].toLowerCase(), rows: [] }; out.push(table); continue; }
    const parity = new RegExp(String.raw`^on an (odd|even) (?:result|roll), (reduce|increase|decrease) ${SIZE} by (\d+)(?: squares?)?$`, 'i').exec(s);
    if (parity && table) {
      const faces = parseInt(table.die.slice(1), 10);
      const by = parseInt(parity[3], 10) * (/reduce|decrease/i.test(parity[2]) ? -1 : 1);
      for (let f = /odd/i.test(parity[1]) ? 1 : 2; f <= faces; f += 2) table.rows.push({ min: f, max: f, text: `${parity[2].toLowerCase()} the zone's size by ${parity[3]}`, effects: [{ kind: 'resizeZone', by } as Effect] });
      table.rows.sort((a, b) => a.min - b.min);
      continue;
    }
    // "each creature within the zone takes 10 necrotic damage" — the zone's own creatures, every sustain.
    // 0.8.351 (O-GRAMMAR-C item 5 — Call Lightning Storm: "The zone persists, and each creature within IT takes 5 lightning
    // damage"): "it" is the zone.
    s = s.replace(/^(each (?:creature|enemy) (?:with)?in) it (takes) /i, "$1 the zone $2 ");
    if (/^each (?:creature|enemy) (?:with)?in the zone takes \d+(?:d\d+)?(?: \+ [a-z ]+ modifier)? (?:[a-z]+ )?damage$/i.test(s)) {
      const r = parse(`${s}.`);
      if (r.notAutomated.length === 0 && r.effects.length === 1 && r.effects[0].kind === 'damage' && /^each(?:Creature|Enemy)InArea$/.test(String((r.effects[0] as { who?: string }).who))) { out.push(r.effects[0]); continue; }
    }
    return { note };
  }
  if (table && (table.rows.length === 0 || table.rows.length !== parseInt(table.die.slice(1), 10))) return { note };
  return out.length ? { onSustain: out } : { persistOnly: true };
}

// ── Item 7: rows of a table inside a granted trigger ────────────────────────────────────────────────────────────────

/** The table a row sentence joins: the newest top-level `rollTable`, else one inside the newest granted trigger's response. */
function rowHost(effects: Effect[], nestedOnly = false): Extract<Effect, { kind: 'rollTable' }> | null {
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    if (e.kind === 'rollTable') return nestedOnly ? null : e;
    if (e.kind === 'grantTrigger') {
      const t = [...(e.trigger.then.effects ?? [])].reverse().find((x): x is Extract<Effect, { kind: 'rollTable' }> => x.kind === 'rollTable');
      if (t) return t;
      return null;
    }
  }
  return null;
}

/**
 * Item 7 (Dark Invocation: "Until the end of the encounter, when any enemy targets you with a melee or a ranged attack, roll a
 * d20. On a 10 or higher, you gain total concealment against that attack. On a 1 or 2, the enemy gains a +10 power bonus to
 * the attack's damage roll (if any) against you, and you are weakened until the end of your next turn. Otherwise, the attack
 * is resolved as normal."; Fey Invocation, Words of Protective Fate "If you roll a 10 or higher, the attack hits but is not a
 * critical hit."): the row sentences after a roll made INSIDE a granted trigger. The clause row reader looks for a table at
 * the top of the list, and the table sat inside the grant: the rows were notes, the table rolled into "no row covers", and
 * Dark Invocation's "you are weakened" was applied at once, on the use (WRONG). Read here whole, sentence by sentence: a row
 * whose body the grammar reads whole carries its effects; any other row is said when the die lands on it (by hand) —
 * nothing of a half-read row is applied. "Otherwise, …as normal" is the table's nothing-happens. Returns true when taken.
 */
export function joinRowSentence(sentence: string, effects: Effect[], parse: (text: string) => { effects: Effect[]; notAutomated: string[] }, notes: string[]): boolean {
  const s = sentence.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  // Only a table inside a granted trigger: a top-level table's rows are the clause reader's (effectText.ts, S4).
  const host = rowHost(effects, true);
  if (!host) return false;
  const faces = parseInt(host.die.slice(1), 10) || 20;
  if (/^otherwise,\s*(?:the attack is resolved as normal|you take the damage as normal|nothing happens|there is no effect|the [a-z ]+ (?:is|are) resolved as normal)$/i.test(s)) {
    host.elseNothing = true;
    return true;
  }
  const m = /^(?:on\s+an?\s+(?:roll\s+of\s+|result\s+of\s+)?|if\s+(?:you|it|the target)\s+rolls?\s+(?:an?\s+)?)(\d+)(?:\s*[-–]\s*(\d+)|\s+or\s+(higher|lower|more|less)|\s+or\s+(?:an?\s+)?(\d+))?\s*,\s*(.+)$/i.exec(s);
  if (!m) return false;
  const lo = parseInt(m[1], 10);
  const up = /higher|more/i.test(m[3] ?? '');
  const down = /lower|less/i.test(m[3] ?? '');
  const min = down ? 1 : lo;
  const max = m[2] ? parseInt(m[2], 10) : m[4] ? parseInt(m[4], 10) : up ? faces : lo;
  const body = m[5].trim();
  // 0.8.353 (O-GRAMMAR-E item 1): a row that answers the triggering attack or damage (total concealment against it, a damage
  // bonus, half or double damage, a crit made a hit) carries that answer; the words after it are read as any row's.
  const ans = rowAnswerOf(body);
  if (ans) {
    const rest = ans.rest ? parse(`${ans.rest}.`) : { effects: [], notAutomated: [] };
    const restWhole = !ans.rest || (rest.effects.length > 0 && rest.notAutomated.length === 0);
    host.rows.push({ min, max, text: body, answer: ans.answer, ...(restWhole && rest.effects.length ? { effects: rest.effects } : {}) });
    if (!restWhole) notes.push(`${host.die} ${min === max ? min : `${min}–${max}`}: ${ans.rest} — said when rolled, by hand`);
    host.rows.sort((a, b) => a.min - b.min);
    host.elseNothing = true;
    return true;
  }
  const r = parse(`${body}.`);
  const kept = r.effects.length ? null : retainUseRow(body);
  const whole = (r.effects.length > 0 && r.notAutomated.length === 0) || !!kept;
  host.rows.push({ min, max, text: body, ...(whole ? { effects: kept ?? r.effects } : {}) });
  // A row said when the die lands on it is by hand — the Start summary lists it.
  if (!whole) notes.push(`${host.die} ${min === max ? min : `${min}–${max}`}: ${body} — said when rolled, by hand`);
  host.rows.sort((a, b) => a.min - b.min);
  host.elseNothing = true;
  return true;
}

/** Item 7 (Satire of Fortune: "… you roll a d20 and replace the ally's attack roll with yours"; Satire of Evasion): a roll
 *  whose whole use is the next words — every face is that one row, said when it is rolled (the replacement is by hand). The
 *  rowless table rolled into "no row covers" with the use a stray note. Returns the notes it consumed. */
export function rowFromRollTail(effects: Effect[], notes: string[]): void {
  const host = rowHost(effects);
  if (!host || host.rows.length) return;
  const at = notes.findIndex(n => /^(?:and\s+)?(?:use the result to\s+)?replace (?:the|that|an?) (?:ally's |enemy's |target's )?(?:attack roll|die roll|d20 roll|saving throw|roll) with (?:yours|your roll|the result)$/i.test(n.trim()));
  if (at < 0) return;
  const faces = parseInt(host.die.slice(1), 10) || 20;
  const text = notes[at].trim().replace(/^and\s+/i, '');
  host.rows.push({ min: 1, max: faces, text });
  notes.splice(at, 1, `${host.die}: ${text} — rolled when the trigger comes, the replacement by hand`);
}

/** Item 7 (Prophesied Strike: "The next time you or an ally attacks the target …, the attacker rolls a d20 twice and uses either
 *  result."): a granted trigger whose whole response is a table no row joined — the engine rolled a d20 into "no row covers"
 *  for nothing. The grant goes and the card says the sentence (the roll is the attacker's, by hand). */
export function dropRowlessGrants(lists: Effect[][], lines: Array<string | null | undefined>, label: string, notes: string[]): void {
  let dropped = 0;
  for (const list of lists) {
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.kind !== 'grantTrigger') continue;
      const fx = e.trigger.then.effects ?? [];
      if (fx.length !== 1 || fx[0].kind !== 'rollTable' || fx[0].rows.length || e.trigger.then.power || e.trigger.then.usePower) continue;
      list.splice(i, 1);
      dropped += 1;
    }
  }
  if (!dropped) return;
  const sentence = lines.map(l => (l ?? '').replace(/\s+/g, ' ')).join(' ').match(/[^.]*\broll(?:s)?\s+(?:a|one)\s+d\d+[^.]*/i)?.[0]?.trim();
  for (let i = notes.length - 1; i >= 0; i--) if (/^(?:twice|three times)$/i.test(notes[i].trim())) notes.splice(i, 1);
  notes.push(`${sentence ?? `${label}: a roll`} — by hand (the engine does not roll it)`);
}

// ── Item 6: a response that happens on a roll ───────────────────────────────────────────────────────────────────────

/**
 * Item 6 (Form of the Displacer Beast: "While you are in this form, roll a d20 whenever a melee attack hits you. On a roll of
 * 10 or higher, you take half damage from the attack."; the displacer beast's Displacement: "When a melee or a ranged attack
 * hits the displacer beast, roll a d20. On a 10 or higher, the attack misses instead."): a standing trigger whose response
 * happens on a d20 — `TriggerDef.chance`, rolled and logged when the event comes. The event head is the trigger grammar's
 * (`parseHead`); the bodies read are "you take half damage from the attack" (`halveDamage`) and "the attack misses
 * (instead)" (`turnHitToMiss`). Returns the sentences it did not take.
 */
export function liftChanceTriggers(
  sentences: string[], label: string, effects: Effect[],
  parseHead: (head: string) => import('./types.js').TriggerDef | null,
): string[] {
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i].replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
    const head = /^(while you are in this form,\s*)?(?:you\s+)?roll a (d\d+) (?:whenever|each time|when) (.+)$/i.exec(s)
      ?? /^(while you are in this form,\s*)?(?:whenever|each time|when) (.+?),\s*(?:you\s+)?roll a (d\d+)$/i.exec(s);
    const next = sentences[i + 1]?.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '') ?? '';
    const row = /^on an? (?:roll of )?(\d+) or higher,\s*(.+)$/i.exec(next);
    if (!head || !row) { out.push(sentences[i]); continue; }
    const die = (/^d\d+$/i.test(head[2]) ? head[2] : head[3]).toLowerCase();
    const eventText = /^d\d+$/i.test(head[2]) ? head[3] : head[2];
    const t = parseHead(`${eventText.charAt(0).toUpperCase()}${eventText.slice(1)}`);
    if (!t || t.when !== 'hit') { out.push(sentences[i]); continue; }
    const body = row[2].trim();
    const halve = /^you take half damage from (?:the|that) attack$/i.test(body);
    const miss = /^the attack misses(?: instead)?$/i.test(body);
    if (!halve && !miss) { out.push(sentences[i]); continue; }
    effects.push({
      kind: 'grantTrigger', duration: head[1] ? 'stance' : 'encounter', who: 'self',
      trigger: {
        ...t, actionCost: 'none', auto: true, label, feature: camel(`${label} chance`),
        then: { effects: [], ...(halve ? { halveDamage: true } : {}) },
        ...(miss ? { interruptEffect: 'turnHitToMiss' as const } : {}),
        chance: { die, min: parseInt(row[1], 10), text: body },
      },
    } as Effect);
    i += 1;
  }
  return out;
}

/** Every die a compiled card rolls by itself — its tables (in any list, any branch, any granted trigger) and its chances. */
function diceRolled(lists: Array<readonly Effect[] | undefined>, extra: Array<{ then?: { effects?: Effect[]; addToRollDice?: unknown }; chance?: { die: string } } | undefined> = []): Set<string> {
  const addDice = (a: unknown): void => { if (typeof a === 'string') for (const m of a.matchAll(/d(\d+)/gi)) out.add(`d${m[1]}`); else if (a && typeof a === 'object' && 'sides' in a) out.add(`d${(a as { sides: number }).sides}`); };
  const out = new Set<string>();
  const walk = (list: readonly Effect[] | undefined): void => {
    for (const e of list ?? []) {
      if (!e || typeof e !== 'object') continue;
      if (e.kind === 'rollTable') out.add(e.die.toLowerCase());
      // 0.8.351 (O-GRAMMAR-C item 3): a marker whose rule the engine rolls (Prophesied Strike, Inevitable Winter, Arrow of Ill Omen).
      if (e.kind === 'affectedBy' && e.chanceMark) {
        const m = e.chanceMark;
        out.add(`d${m.saveContest?.die ?? m.critOmen?.die ?? 20}`);
      }
      const x = e as unknown as Record<string, unknown>;
      for (const k of ['then', 'else', 'success', 'failure', 'onToggleExit', 'riders', 'onSustain']) if (Array.isArray(x[k])) walk(x[k] as Effect[]);
      if (Array.isArray(x.options)) for (const o of x.options as Array<{ then?: Effect[] }>) walk(o.then);
      if (Array.isArray(x.rows)) for (const r of x.rows as Array<{ effects?: Effect[] }>) walk(r.effects);
      if (e.kind === 'grantTrigger') { walk(e.trigger.then.effects); addDice(e.trigger.then.addToRollDice); if (e.trigger.chance) out.add(e.trigger.chance.die.toLowerCase()); }
    }
  };
  for (const l of lists) walk(l);
  for (const t of extra) { walk(t?.then?.effects); addDice(t?.then?.addToRollDice); if (t?.chance) out.add(t.chance.die.toLowerCase()); }
  return out;
}

/**
 * Item 6 (Arrow of Ill Omen: "… when that ally hits the target but does not score a critical hit, you roll a d20. If you roll
 * a 15 or higher, that attack becomes a critical hit …"; Inevitable Winter, Shade Twin, Shadow Mire): a "roll a dN" on an
 * Effect, Hit or Miss line that the card neither rolls (no table, no chance) nor says. Their other words were notes, but not
 * the roll — the Start summary never told the player a die was theirs to roll. Said with its sentence now.
 */
export function sayUnrolledRolls(lines: Array<[string, string | null | undefined]>, lists: Array<readonly Effect[] | undefined>, trigger: { then?: { effects?: Effect[]; addToRollDice?: unknown }; chance?: { die: string } } | undefined, notes: string[]): void {
  const rolled = diceRolled(lists, [trigger]);
  for (const [where, text] of lines) {
    if (!text) continue;
    const flat = text.replace(/\s+/g, ' ').trim();
    for (const m of flat.matchAll(/[^.]*\broll(?:s)?\s+(?:a|one)\s+(d\d+)\b[^.]*\.?(?:\s*(?:on|if)\b[^.]*\.)?/gi)) {
      const die = m[1].toLowerCase();
      if (rolled.has(die)) continue;
      const sentence = m[0].trim().replace(/[.]+$/, '');
      if (notes.some(n => /\broll(?:s|ed)?\s+(?:a|one)\s+d\d+/i.test(n) && n.toLowerCase().includes(die))) continue;
      notes.push(`${where}: ${sentence} — the roll and what it does are by hand`);
    }
  }
}

// ── Item 5: bodies of drop triggers ─────────────────────────────────────────────────────────────────────────────────

const DROP_HEAD = /^(?:when|if|once) the (?:primary )?target (?:drops to|is reduced to) 0 hit points(?: or fewer)?(?:\s*\((?:if this happens )?before the end of (?:the|this) encounter\))?,\s*(.+?)\.?$/i;

function camel(label: string): string {
  const words = label.toLowerCase().replace(/'/g, '').match(/[a-z0-9]+/g) ?? ['effect'];
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
}

/**
 * Item 5 (the bodies of "when the target drops to 0 hit points" riders the grammar read the head of and noted the body —
 * 0.8.348's "the route is ready; the bodies are the gap"):
 *  - Bountiful Portent: "When the target drops to 0 hit points, you and each ally within 5 squares of it regain hit points as
 *    if each of you had spent a healing surge." — you, and each ally within 5 squares of the dropped creature, heal a surge's
 *    worth without spending one.
 *  - Death's Bounty: "When the target drops to 0 hit points, a zone of greenery appears in a burst 2 centered on the target. The
 *    zone lasts until the end of the encounter. The zone is difficult terrain, and any creature that ends its turn there is
 *    immobilized …" — the zone had been laid at once, on the use, where the card's range named (WRONG); it now appears on
 *    the drop, centred on the creature that dropped. Its sentences after the head are the zone's (`parseZone`).
 * The rider waits for the encounter (the Effect line prints no clock). Returns the sentences it did not take; what it took
 * is pushed as a granted `drops` trigger bound to the power's target, and the zone's unread words are noted.
 */
export function liftDropRiders(
  sentences: string[], label: string, effects: Effect[], notAutomated: string[],
  parseZone: (text: string) => { effects: import('./types.js').ZoneEffects; notAutomated: string[] },
): string[] {
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const m = DROP_HEAD.exec(sentences[i].replace(/\s+/g, ' ').trim());
    if (!m) { out.push(sentences[i]); continue; }
    const body = m[1].trim();
    let then: Effect[] | null = null;
    const heal = /^you and each ally within (\d+) squares? of (?:it|the target|that creature) regains? hit points as if (?:each of you|you|they|each) (?:had |has )?spent a healing surge$/i.exec(body);
    if (heal) {
      then = [
        { kind: 'heal', surge: true, noSurgeSpent: true, who: 'self' },
        { kind: 'heal', surge: true, noSurgeSpent: true, who: `eachAllyWithin${heal[1]}OfTarget` as never },
      ];
    }
    const zone = !then ? /^an? (?:zone|area) of ([a-z' -]+?) appears in an? (?:close |area )?burst (\d+) centered on (?:the target|it|that creature)$/i.exec(body) : null;
    if (zone) {
      // The zone's own sentences follow the head ("The zone lasts …", "The zone is …").
      const zoneText: string[] = [];
      let j = i + 1;
      for (; j < sentences.length && /^\s*(?:the|this) zone\b/i.test(sentences[j]); j++) zoneText.push(sentences[j].trim());
      const lasts = zoneText.find(s => /^(?:the|this) zone lasts until the end of (?:the|this) encounter\.?$/i.test(s));
      const z = parseZone(zoneText.filter(s => s !== lasts).join(' '));
      notAutomated.push(...z.notAutomated);
      then = [{ kind: 'zone', shape: { kind: 'closeBurst', size: parseInt(zone[2], 10) }, effects: z.effects, duration: lasts ? 'encounter' : 'encounter', label, anchor: 'target' }];
      i = j - 1;
    }
    if (!then) { out.push(sentences[i]); continue; }
    effects.push({
      kind: 'grantTrigger', duration: 'encounter', who: 'self',
      trigger: { when: 'drops', who: 'enemy', filter: { onlySubject: 'target' }, then: { effects: then }, actionCost: 'none', auto: true, label, feature: camel(label) },
    } as Effect);
  }
  return out;
}

// ── Item 2: zones whose clauses speak to two sides ───────────────────────────────────────────────────────────────────

const INSIDE_SUBJECT = /^((?:you and (?:each|every|your|any) all(?:y|ies))|(?:each|every|any|all) (?:ally|allies|enemy|enemies)|allies|enemies|your allies|your enemies) (?:with)?in (?:the|this) (?:zone|area|cloud)\b/i;

/** Item 2: the subject of a zone clause that names its side and the zone ("You and each ally within the zone …", "Each enemy
 *  within the zone …") — the subject a cut-off list item after it belongs to. Null for anything else. */
export function insideSubjectOf(clause: string): string | null {
  const m = INSIDE_SUBJECT.exec(clause.trim());
  return m ? m[1] : null;
}

/** Item 2 (Warding Flame): a list item the clause split cut off its subject — "a +2 power bonus to all defenses", "takes a -2
 *  penalty to all defenses" — said whole with the subject and the locative of the clause before it. Anything else unchanged. */
export function continueInsideClause(clause: string, subject: string | null): string {
  if (!subject) return clause;
  const c = clause.trim().replace(/^(?:,\s*)?(?:and\s+)?/i, '');
  const plural = /^(?:you and|allies|enemies|your|all)\b/i.test(subject);
  if (/^an? [+-]\d+ (?:power |item |untyped )?bonus to\b/i.test(c)) return `${subject} within the zone ${plural ? 'gain' : 'gains'} ${c}`;
  if (/^(?:takes?|gains?|has|have) an? [+-]?\d+ (?:power |item )?(?:bonus|penalty) to\b/i.test(c)) return `${subject} within the zone ${c.replace(/^(takes?|gains?|has|have)\b/i, w => plural ? w.replace(/s$/i, '').replace(/^ha$/i, 'have') : w)}`;
  return clause;
}

/** Item 2 (Mind's Bitter Betrayal: "While within the zone, enemies grant combat advantage to you, and allies gain a +2 power
 *  bonus to all defenses."): a "while within the zone" sentence whose second half names the OTHER side is said as two
 *  sentences, each with the locative — "While within the zone, enemies grant combat advantage to you. While within the zone,
 *  allies gain a +2 power bonus to all defenses." The clause split had left the second half without its locative, so it was
 *  read as nothing and noted. Only a half led by a side word (allies / enemies / you and your allies), and not an event. */
export function sideSentences(text: string): string {
  return text.split(SPLIT_AFTER_DOT_BANG).map(sentence => {
    const m = /^((?:while|when) (?:you are |they are |it is )?(?:within|in|inside) (?:the|this) (?:zone|area|cloud)),\s*(.+?),\s*and\s+((?:you and )?(?:your |each |any |all )?(?:allies|ally|enemies|enemy)\b(?:(?!\benters?\b|\b(?:starts?|ends?) (?:its|their|his or her) turn\b)[^.])*)(\.?)$/i.exec(sentence.trim());
    if (!m) return sentence;
    const first = /^(?:you and )?(?:your |each |any |all )?(allies|ally|enemies|enemy)\b/i.exec(m[2].trim());
    const second = /^(?:you and )?(?:your |each |any |all )?(allies|ally|enemies|enemy)\b/i.exec(m[3].trim());
    // Two halves about the same side are one clause list already; only a change of side is split.
    if (!first || !second || first[1].slice(0, 3).toLowerCase() === second[1].slice(0, 3).toLowerCase()) return sentence;
    return `${m[1]}, ${m[2]}. ${m[1]}, ${m[3]}${m[4] || '.'}`;
  }).join(' ');
}
