/**
 * 0.8.348 — lane D-GRAMMAR (the everything release, 2026-11-03): small pure helpers the lane's engine and grammar edits
 * share. Kept in their own module so the call sites (commands.ts, view.ts, triggers.ts, effects.ts, effectText.ts) change
 * by a line or two. No engine imports here: everything takes plain records.
 */
import { defaultBeastFormEnd } from './oGrammarD.js';
import type { Combatant, ConditionInstance, ConditionKind, Effect, PowerDef, PowerInstance, TriggerDef, ZoneGrow } from './types.js';
import { retainUseRow } from './oGrammarA.js';
import { ownerMayEnd } from './durations.js';
import { SPLIT_AFTER_DOT_BANG } from '../rules/lookbehindFree.js';

/** Item 1 (PHB2 p.83, Wild Shape: "Minor Action … You change from your humanoid form to beast form or vice versa …
 *  Special: You can use this power once per round"): the owner's card that ENTERS — and so leaves — a toggle form (the
 *  form's `sourcePower` when the card stamped one, else the card whose own toggle stance carries the form's label).
 *  Ending such a form from its chip IS a use of that card (its action, its once-per-round, its exit shift); a form no
 *  card of the owner's enters (a recorded state, a granted form) keeps the free end. */
export function toggleFormPower(c: Combatant, inst: ConditionInstance): PowerInstance | null {
  // 0.8.351 (O-GRAMMAR-A item 1): a form ENTERED some other way — Sudden Bite's "You use wild shape to change into beast form"
  // (stamped `sourcePower: 'Wild Shape'`, no `toggle`), a beast form a feat or item enters — is the same form the owner's
  // toggle card leaves, so it is left by the same use (the minor action, once per round, the exit shift). Only a form some
  // toggle card of the owner's enters by that label: any other form keeps its own clock's price (`stanceEndCost`).
  if (inst.kind !== 'stance' || inst.data?.form !== 'form') return null;
  // A form whose own card printed its end (Bear Shape: "you can end the form as a minor action") ends by that line.
  if (inst.data?.toggle !== true && printedStanceEnd(inst) != null) return null;
  const want = String(inst.sourceLabel ?? '').toLowerCase();
  const stamped = (inst.data as { sourcePower?: unknown } | undefined)?.sourcePower;
  const named = typeof stamped === 'string' ? stamped.toLowerCase() : null;
  const enters = (d: PowerDef): boolean => d.effect.some(e => e.kind === 'stance' && e.toggle === true && e.label.toLowerCase() === want);
  return c.powers.find(p => !p.grantedBy && named && p.def.name.toLowerCase() === named && enters(p.def))
    ?? c.powers.find(p => !p.grantedBy && enters(p.def))
    ?? null;
}

/** Item 1: what the owner's "end" chip on its own stance costs — a toggle form the price of the card that leaves it (Wild
 *  Shape: a minor action), any other stance free (the engine's S6 rule). */
export function stanceEndCost(c: Combatant, inst: ConditionInstance): 'free' | 'minor' | 'standard' {
  const p = toggleFormPower(c, inst);
  const a = p?.def.action;
  if (a === 'minor' || a === 'standard') return a;
  // 0.8.361 (dvLWHAta): a beast form is never left for nothing — Wild Shape is a minor action in both directions.
  if (p) return defaultBeastFormEnd(inst) ?? 'free';
  // 0.8.351 (O-GRAMMAR-A item 1): a stance or form whose own clock prints the owner's price ("until the end of the encounter or
  // until you end the form as a minor action" — Nightmare Form, Unicorn Form, Bear Shape; "… as a free action" — Form of the
  // Sprinting Elk) ends at that price; it had ended free whatever the card said.
  // 0.8.353 (O-GRAMMAR-D item 3): a beast form with no toggle card and no printed end — Wild Shape's minor action.
  return printedStanceEnd(inst) ?? defaultBeastFormEnd(inst) ?? 'free';
}

/** Item 1 (0.8.351): the end price a stance's own clock prints — an owner "ends" link (`untilEvent` ends/owner, or one link
 *  of a list) — else null (the engine's S6 rule then ends it free). */
export function printedStanceEnd(inst: ConditionInstance): 'free' | 'minor' | 'standard' | null {
  return inst.duration.kind === 'stance' ? null : ownerMayEnd(inst.duration);
}

/** Item 3: is a trigger's body NOTHING the engine can do — its head read, its body noted (Dark Reaping: "One creature of
 *  your choice that you hit with an attack before the end of your next turn takes extra necrotic damage …")? Mirrors
 *  triggers.ts `isEmptyResponse`, which keeps such a trigger from being a candidate at all. */
export function triggerBodyEmpty(t: TriggerDef): boolean {
  const then = t.then;
  if (!then) return true;
  if (then.power || then.usePower || then.effects?.length || t.interruptEffect) return false;
  for (const [k, v] of Object.entries(then as Record<string, unknown>)) {
    if (k === 'effects' || k === 'power' || k === 'usePower' || k === 'text') continue;
    if (v != null && !(Array.isArray(v) && v.length === 0)) return false;
  }
  return true;
}

/** Item 4 (Cloud Sight, Shadow Warp, Hidden Lore: "You reduce a creature to 0 hit points"; Driven to Kill: "You drop a
 *  creature below 1 hit point"; Ritual Sacrifice: "You kill a nonminion creature"): the kill phrase names ANY creature —
 *  the user's own ally included — not an enemy, a foe, a target or a designation. */
export function killNamesAnyCreature(killPhrase: string): boolean {
  return /\b(?:reduces?|drops?|brings?|kills?)\s+(?:an?\s+|any\s+|that\s+)?(?:nonminion\s+)?creature\b/i.test(killPhrase);
}

/** Item 3: the words a noted trigger body is said with when its event happens — the card's own notes (what the compiler
 *  could not read), else its printed Effect line. Null when the card prints nothing to say. */
export function notedTriggerBody(power: PowerDef | null, t: TriggerDef): string | null {
  const notes = (power?.notAutomated ?? []).filter(x => !!x && !/^trigger\b/i.test(x));
  if (notes.length) return notes.join('; ');
  const printed = t.then?.text ?? power?.text?.effect ?? null;
  return printed ? printed.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '') : null;
}

// ── Zone sentences (items 2 and 5), read by `parseZoneText` ────────────────────────────────────────────────────────

/** Item 2 (Mind's Bitter Betrayal): "… or until you end the effect as a free action DURING YOUR TURN" — the dismissal is
 *  the owner's own-turn act. */
export function zoneEndsDuringOwnTurn(clause: string): boolean {
  return /\buntil you (?:end|dismiss) (?:it|the effect|this effect|the zone|the wall) as an? (?:free|minor|standard) action during your(?: own)? turn\b/i.test(clause);
}

const OWNER_CONDITION_WORDS: Record<string, ConditionKind> = {
  slowed: 'slowed', dazed: 'dazed', weakened: 'weakened', immobilized: 'immobilized', blinded: 'blinded', deafened: 'deafened', restrained: 'restrained',
};

/** Item 2 (Mind's Bitter Betrayal): "Until the zone ends, you are slowed." — the owner's conditions held on the zone's
 *  life. Null for anything else (a list with a word the table lacks stays the caller's note). */
export function zoneOwnerConditionsFrom(clause: string): ConditionKind[] | null {
  const m = /^(?:until|while) the zone (?:ends|lasts|persists),?\s+you (?:are|become|remain) ([a-z ,]+?)\.?$/i.exec(clause.trim());
  if (!m) return null;
  const words = m[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map(w => w.trim().toLowerCase()).filter(Boolean);
  const kinds = words.map(w => OWNER_CONDITION_WORDS[w]);
  return kinds.length && kinds.every(Boolean) ? kinds : null;
}

/** Item 5 (World in Winter): "At the end of your turn, if you hit at least one enemy with a divine attack power that turn,
 *  the zone's size increases by 1 square (to a maximum of a close burst 5 zone)." Also read without the keyword ("an
 *  attack"). Null for any other wording (Yan-C-Bin's Breath and Incendiary Cloud print theirs on a Sustain line, which the
 *  engine has no effect list for). */
export function zoneGrowFrom(clause: string): ZoneGrow | null {
  const m = /^at the end of (?:each of )?your turns?,\s*if you hit (?:at least one|an|one or more) enem(?:y|ies) with an? (?:([a-z]+) )?attack(?: power)?(?: (?:that|this|during (?:that|this|the)) turn)?,\s*(?:the zone's size|the size of the zone|the zone) (?:increases|grows|expands) by (\d+)(?: squares?)?(?:\s*\((?:to a maximum of|up to) (?:a )?(?:close |area )?burst (\d+)(?: zone)?\))?\.?$/i.exec(clause.trim());
  if (!m) return null;
  return { at: 'ownerTurnEnd', by: parseInt(m[2], 10), ...(m[3] ? { max: parseInt(m[3], 10) } : {}), ...(m[1] ? { hitKeyword: m[1].toLowerCase() } : {}) };
}

/** Items 2 and 5: the zone text's own sentences this lane reads, taken out of it before the clause grammar splits it (the
 *  growth rule's commas would cut it in three). `ownerConditionText` is the sentence, so a zone that does not follow its
 *  owner can say it instead (its owner may walk out of it, and the `inZone` clock would then end the condition early). */
export function readZoneSentences(text: string): { rest: string; endOwnTurn?: boolean; ownerConditions?: ConditionKind[]; ownerConditionText?: string; grow?: ZoneGrow } {
  const out: ReturnType<typeof readZoneSentences> = { rest: text };
  const keep: string[] = [];
  for (const s of text.split(SPLIT_AFTER_DOT_BANG)) {
    const g = zoneGrowFrom(s);
    if (g) { out.grow = g; continue; }
    const oc = zoneOwnerConditionsFrom(s);
    if (oc) { out.ownerConditions = oc; out.ownerConditionText = s.trim().replace(/[.]+$/, ''); continue; }
    if (zoneEndsDuringOwnTurn(s)) out.endOwnTurn = true;
    keep.push(s);
  }
  out.rest = keep.join(' ');
  return out;
}

/** Item 3: the card's notes that come from its trigger's BODY (its printed Effect line) — said when the trigger fires with
 *  the part the engine could do (No Surrender: the −2 penalty applies, "You regain enough hit points to bring you to half
 *  your maximum hit points" is by hand). Matched loosely: the note's opening words inside the printed line. */
export function triggerBodyNotes(power: PowerDef | null): string[] {
  const body = (power?.text?.effect ?? '').toLowerCase().replace(/[‒-―−]/g, '-').replace(/\s+/g, ' ');
  if (!body) return [];
  return (power?.notAutomated ?? []).filter(n => {
    const head = n.toLowerCase().replace(/[‒-―−]/g, '-').replace(/\s+/g, ' ').slice(0, 32);
    return head.length >= 8 && body.includes(head);
  });
}

/** Item 8 (Underfoot Hustle): the two sentences beside the user's own shift that the clause grammar notes —
 *  "You can move through squares occupied by enemies" (the shift's `throughEnemies`) and "Enemies whose spaces you move
 *  through in this way grant combat advantage to you until the end of your next turn" (a this-turn granted trigger on the
 *  user's `movedThroughEnemy` event: the crossed enemy grants it combat advantage until the end of its next turn). Read
 *  only beside a shift of the user's own on the same line; the notes they consume are removed from `notes`. */
export function readShiftThroughEnemies(effects: Effect[], notes: string[], label: string): void {
  const shift = effects.find((e): e is Extract<Effect, { kind: 'shift' }> => e.kind === 'shift' && (e.who == null || e.who === 'self'));
  if (!shift) return;
  const THROUGH = /^you can (?:move|shift) through (?:squares occupied by enemies|enemies' (?:spaces|squares)|the spaces of enemies)$/i;
  const CA = /^enemies whose (?:spaces|squares) you (?:move|shift) through(?: in this way)?(?: during (?:the|this) (?:move|movement|shift))? grant combat advantage to you until the end of your next turn$/i;
  const clean = (n: string) => n.trim().replace(/[.]+$/, '');
  const through = notes.findIndex(n => THROUGH.test(clean(n)));
  if (through < 0) return;
  shift.throughEnemies = true;
  notes.splice(through, 1);
  const ca = notes.findIndex(n => CA.test(clean(n)));
  if (ca < 0) return;
  notes.splice(ca, 1);
  // Before the shift: the crossing answers it as the shift walks.
  effects.splice(effects.indexOf(shift), 0, {
    kind: 'grantTrigger', duration: 'thisTurn', who: 'self',
    trigger: { when: 'movedThroughEnemy', who: 'self', actionCost: 'none', auto: true, label: `${label}: combat advantage`,
      then: { effects: [{ kind: 'grantCA', who: 'triggering', to: 'attacker', duration: 'eont' }] } },
  });
}

/** Item 12: destination spellings the move grammar's table (effectText.ts `destinationIn`) did not read, so the forced move
 *  went wherever the attacker liked — "slide the target 5 squares to a space THAT MUST BE adjacent to an ally" (Saga of the
 *  Harrying Foe, Thunder Blade), "pull the target 2 squares to a space that must be adjacent to you" (Nature's Ally), "push
 *  the target 1 square to a square adjacent to AT LEAST ONE OF YOUR ALLIES" (Dismiss the Unworthy), "slide the target 3
 *  squares to AN ADJACENT SPACE" (Line-Breaker Assault: adjacent to you). Matched at the start of the words after the move. */
export const DESTINATION_SPELLINGS_1103: Array<[RegExp, 'adjacentToSelf' | 'adjacentToAlly' | 'adjacentToEnemy']> = [
  [/^(?:in)?to (?:a|an|the|any|another) (?:unoccupied )?(?:space|square) that must be adjacent to (?:you|yourself)\b/i, 'adjacentToSelf'],
  // Betrayal ("to a square adjacent to an enemy"), Bat Aside ("adjacent to one or more of its allies"), Binding Rhyme ("to a
  // space that must be adjacent to one of its allies") — an enemy of the user's; a negated fence never reaches here.
  [/^(?:in)?to (?:a|an|the|any|another) (?:unoccupied )?(?:space|square) (?:that must be )?adjacent to (?:an enemy|another enemy|one of your enemies|one or more of its allies|one of its allies|an ally of the target|one of the target's allies)\b/i, 'adjacentToEnemy'],
  [/^(?:in)?to (?:a|an|the|any|another) (?:unoccupied )?(?:space|square) (?:that must be )?adjacent to (?:an ally|one of your allies|at least one of your allies|any of your allies|one or more of your allies)\b/i, 'adjacentToAlly'],
  [/^(?:in)?to an? (?:unoccupied )?adjacent (?:space|square)\b/i, 'adjacentToSelf'],
];

/** Item 7: a printed "On a (roll of) N or higher, X" / "On a 1, X" row, as text (the row's body is said, not guessed). */
function thresholdRows(rest: string, faces: number): Array<{ min: number; max: number; text: string }> {
  const rows: Array<{ min: number; max: number; text: string }> = [];
  for (const s of rest.split(SPLIT_AFTER_DOT_BANG)) {
    const m = /^on an? (?:roll of |result of )?(\d+)(?:\s*[-–]\s*(\d+)|\s+or (higher|lower|more|less))?,\s*(.+?)\.?$/i.exec(s.trim());
    if (!m) continue;
    const lo = parseInt(m[1], 10);
    const up = /higher|more/i.test(m[3] ?? '');
    const down = /lower|less/i.test(m[3] ?? '');
    rows.push({ min: down ? 1 : lo, max: m[2] ? parseInt(m[2], 10) : up ? faces : lo, text: m[4].trim() });
  }
  return rows;
}

/**
 * Item 7 (the silent "roll a d…" cards): a roll printed on a line the clause grammar does not walk — a Special line
 * ("If you use this power while you are raging, roll a d20. On a 10 or higher, you retain the use of this power." —
 * Persistent Frenzy, Shifting Wilds Strike, Screaming Hawk Strike), a Target line (Tempest Surge), a Sustain line (Yan-C-Bin's
 * Breath, Dream of Mual-Tar, Tentacles of Cryonax, Baleful Eye of Imix) — compiled to nothing and said nothing. Now:
 *  - the raging Special is a roll the engine MAKES when the user is raging (a `when` on the rage, a d20 table whose row is
 *    said by hand: the log shows the roll and what it means);
 *  - every other such roll is noted with its sentence, so the card is never silent;
 *  - a compiled table that never got a row and is not said (Tangled Fate) is said.
 * `lines` are the printed lines the compiler does not walk for effects; `effects` the card's Effect-line list.
 */
export function readSilentRolls(lines: Array<[string, string | null | undefined]>, effects: Effect[], allLists: Effect[][], notes: string[]): void {
  const ROLL = /\brolls?\s+(?:a|one)\s+(d\d+)\b/i;
  const said = (): boolean => notes.some(n => ROLL.test(n) || /\bd\d+\b/i.test(n));
  // A rowless table that is not said.
  for (const list of allLists) walkEffects(list, e => {
    if (e.kind === 'rollTable' && !e.rows.length && !said()) notes.push(`a ${e.die} is rolled here, but the card's use of the result is not automated — apply it by hand`);
  });
  for (const [where, text] of lines) {
    if (!text || !ROLL.test(text)) continue;
    const sentences = text.replace(/\s+/g, ' ').trim();
    const rage = /^if you use this power while (?:you are|you're) raging,\s*roll (?:a|one) (d\d+)\.\s*(.+)$/i.exec(sentences);
    if (rage) {
      const faces = parseInt(rage[1].slice(1), 10) || 20;
      // 0.8.351 (O-GRAMMAR-A item 9): "you retain the use of this power" is now the row's effect (the use comes back).
      const rows = thresholdRows(rage[2], faces).map(r => { const kept = retainUseRow(r.text); return kept ? { ...r, effects: kept } : r; });
      if (rows.length) {
        effects.push({ kind: 'when', predicate: { kind: 'self.stance', form: 'rage' }, then: [{ kind: 'rollTable', die: rage[1].toLowerCase(), rows, elseNothing: true }] });
        continue;
      }
    }
    const m = /[^.]*\broll(?:s)?\s+(?:a|one)\s+d\d+[^.]*\.?(?:\s*(?:on|if)\b[^.]*\.)*/i.exec(sentences);
    const head = (m?.[0] ?? sentences).trim().slice(0, 30).toLowerCase();
    if (notes.some(n => n.toLowerCase().includes(head))) continue;
    notes.push(`${where}: ${(m?.[0] ?? sentences).trim().replace(/[.]+$/, '')} — the roll and what it does are by hand`);
  }
}

/** Walk an effect list (the branches, the rows, the nested lists) — the readers below look for one kind. */
export function walkEffects(list: readonly Effect[] | undefined, visit: (e: Effect) => void): void {
  for (const e of list ?? []) {
    if (!e || typeof e !== 'object') continue;
    visit(e);
    const x = e as unknown as Record<string, unknown>;
    for (const k of ['then', 'else', 'success', 'failure', 'onToggleExit', 'riders']) if (Array.isArray(x[k])) walkEffects(x[k] as Effect[], visit);
    if (Array.isArray(x.options)) for (const o of x.options as Array<{ then?: Effect[] }>) walkEffects(o.then, visit);
    if (Array.isArray(x.rows)) for (const r of x.rows as Array<{ effects?: Effect[] }>) walkEffects(r.effects, visit);
  }
}
