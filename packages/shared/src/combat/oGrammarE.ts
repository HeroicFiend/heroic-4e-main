/**
 * 0.8.353 — lane O-GRAMMAR-E (the Nov 6 everything release; O-GRAMMAR-A/-B/-C's by-hand and not-reached lines nobody else
 * owns): pure readers the lane's grammar and engine edits share. Kept in their own module so the call sites (oGrammarA.ts,
 * compilePcPower.ts, effectText.ts, compileFeature.ts) change by a line or a few. No engine imports here.
 */
import type { Effect, RowAnswer, TriggerDef } from './types.js';

type GrantEffect = Extract<Effect, { kind: 'grantTrigger' }>;
type TableEffect = Extract<Effect, { kind: 'rollTable' }>;

// ── Item 1: the row bodies inside granted triggers ─────────────────────────────────────────────────────────────────

/**
 * Item 1: what a roll-table row does to the event its granted trigger answers. Returns the answer and the words left over
 * (a second clause the generic grammar reads — Dark Invocation's "and you are weakened until the end of your next turn"),
 * or null when the body is no answer of this kind.
 *  - "you gain total concealment against that attack" (Dark Invocation 10+)
 *  - "the enemy gains a +10 power bonus to the attack's damage roll (if any) against you" (Dark Invocation 1–2)
 *  - "you take only half damage" / "you take double damage" (Fey Invocation)
 *  - "the attack hits but is not a critical hit" (Words of Protective Fate)
 */
export function rowAnswerOf(body: string): { answer: RowAnswer; rest: string | null } | null {
  const s = body.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  const split = (m: RegExpExecArray, answer: RowAnswer): { answer: RowAnswer; rest: string | null } => {
    const rest = s.slice(m[0].length).replace(/^\s*,?\s*(?:and\s+)?/i, '').trim();
    return { answer, rest: rest || null };
  };
  let m = /^you (?:gain|have) total concealment against (?:that|the triggering|the) attack\b/i.exec(s);
  if (m) return split(m, { totalConcealment: true });
  m = /^the (?:enemy|attacker|triggering enemy) gains an? \+(\d+) (?:power )?bonus to (?:the|that) attack's damage roll(?: \(if any\))?(?: against you)?/i.exec(s);
  if (m) return split(m, { damageBonus: parseInt(m[1], 10) });
  m = /^you take (?:only )?half (?:the )?damage(?: from (?:the|that) attack)?/i.exec(s);
  if (m) return split(m, { halveDamage: true });
  m = /^you take double (?:the )?damage(?: from (?:the|that) attack)?/i.exec(s);
  if (m) return split(m, { doubleDamage: true });
  m = /^the attack (?:hits but is not|is not|becomes a normal hit rather than) a critical hit\b|^the critical hit becomes a normal hit\b/i.exec(s);
  if (m) return split(m, { critToHit: true });
  return null;
}

/**
 * Item 1 (Satire of Fortune: "The next time an ally misses the target with an attack during this encounter, you roll a d20 and
 * replace the ally's attack roll with yours."; Satire of Evasion's Hit line: "… you can roll a d20 and replace the ally's die
 * roll with yours"): the user's d20 in place of the ally's die — the ally's roll is rolled again and the new die stands, which is
 * a reroll of that attack roll (a d20 is a d20; the ally's bonuses stay). The one-row table O-GRAMMAR-A said becomes the
 * `rerollAttack` the ally's missed-roll window already answers (`allyMisses`). Returns how many it took.
 */
export function replaceRollAsReroll(lists: Effect[][], notes: string[]): number {
  let took = 0;
  for (const list of lists) {
    for (const e of list) {
      if (e.kind !== 'grantTrigger' || e.trigger.when !== 'allyMisses') continue;
      const fx = e.trigger.then.effects ?? [];
      const i = fx.findIndex(x => x.kind === 'rollTable' && x.die === 'd20' && ((x.rows.length === 1 && x.rows[0].min === 1 && x.rows[0].max === 20
        && /^replace the ally's (?:attack|die|d20) roll with yours$/i.test(x.rows[0].text.trim()))
        // the same sentence on a line whose table no row joined (Satire of Evasion's Miss line: the words stayed a note)
        || (x.rows.length === 0 && notes.some(n => REPLACE_NOTE.test(n.trim()) || ROLLED_NOTE.test(n)))));
      if (i < 0) continue;
      fx.splice(i, 1, { kind: 'rerollAttack' } as Effect);
      e.trigger.then.effects = fx;
      took += 1;
    }
  }
  if (took) {
    for (let i = notes.length - 1; i >= 0; i--) if (ROLLED_NOTE.test(notes[i]) || REPLACE_NOTE.test(notes[i].trim())) notes.splice(i, 1);
  }
  return took;
}

const ROLLED_NOTE = /^d20: replace the ally's (?:attack|die|d20) roll with yours — rolled when the trigger comes/i;
const REPLACE_NOTE = /^(?:and\s+)?replace the ally's (?:attack|die|d20) roll with yours$/i;

/** Item 1: after the card's unrolled rolls are said (`sayUnrolledRolls`), the sentences a reroll now answers are not by hand. */
export function unsayReplacedRolls(notes: string[], took: number): void {
  if (!took) return;
  for (let i = notes.length - 1; i >= 0; i--) if (/replace the ally's (?:attack|die|d20) roll with yours — (?:the roll and what it does are by hand|by hand \(the engine does not roll it\))$/i.test(notes[i])) notes.splice(i, 1);
}

/**
 * Item 1 (Words of Protective Fate: "Until the end of the encounter, whenever a critical hit is scored on the target, you roll a
 * d20. If you roll a 10 or higher, the attack hits but is not a critical hit." — Target: You and each ally in burst): the head
 * had read as the HOLDER scoring a critical hit (`crit`, held by the user alone), so the d20 rolled on the user's own crits. A
 * critical hit "scored on the target" is an enemy's hit on each target that is a crit — the defender's hit window
 * (`hit` + `filter.critOnly`, where a crit can still be turned); each target holds it.
 */
export function critScoredOnTarget(list: Effect[], line: string | null | undefined): void {
  if (!line || !/\bcritical hit is scored (?:on|against) the target\b/i.test(line)) return;
  for (const e of list) {
    if (e.kind !== 'grantTrigger' || e.trigger.when !== 'crit') continue;
    const t: TriggerDef = { ...e.trigger, when: 'hit', who: 'enemy', filter: { ...(e.trigger.filter ?? {}), critOnly: true } };
    (e as GrantEffect).trigger = t;
    (e as GrantEffect).who = 'target';
  }
}

/** Item 1: the first table in a granted trigger's response whose rows answer the event (`RowAnswer`). */
export function answerTableOf(effects: readonly Effect[] | undefined): TableEffect | null {
  for (const e of effects ?? []) if (e.kind === 'rollTable' && e.rows.some(r => r.answer)) return e;
  return null;
}

// ── Item 2: two-sided zones left ───────────────────────────────────────────────────────────────────────────────────

/** Item 2 (Life and Death Struggle: "you and your allies gain a +5 power bonus to death saves"): the object "death saves" /
 *  "death saving throws" of a bonus — `take(len)` with the matched length. */
export function deathSaveObject(obj: string, take: (len: number) => void): void {
  const m = /^death (?:saving throws?|saves?)\b/i.exec(obj);
  if (m) take(m[0].length);
}

/**
 * Item 2 (Summon Divine Presence: "The burst creates a zone …. While within the zone, enemies gain vulnerable 10 radiant and
 * vulnerable 10 necrotic to your attacks. Depending on the deity you worship, the power creates an additional effect: Aurom: …
 * Haramathur: … Laeris: … Nusemnee: … Sagawehn: …"): the Effect line had compiled every deity's paragraph into ONE zone —
 * dazed AND slowed AND -2 to attacks AND difficult terrain AND heavily obscured, all at once (WRONG). The line is one base and
 * one paragraph per deity; each variant is the base followed by that deity's words, compiled as its own line, and the use
 * picks one (`choose` with the deity names — the seat's call, the hero's deity; the engine's own pick is the first).
 * Null when the line prints no such list.
 */
export function deityVariants(line: string | null | undefined): { base: string; variants: Array<{ name: string; text: string }> } | null {
  const flat = (line ?? '').replace(/\s+/g, ' ').trim();
  const m = /^(.*?)\s*Depending on (?:the|your) (?:deity|god) (?:you worship|you serve|you follow)?,?\s*the power creates an additional effect:\s*(.+)$/i.exec(flat);
  if (!m) return null;
  const parts = m[2].split(/(?:^|\s)([A-Z][A-Za-z'-]+):\s+/).filter((x, i) => i > 0 || x.trim());
  const variants: Array<{ name: string; text: string }> = [];
  for (let i = 0; i + 1 < parts.length; i += 2) variants.push({ name: parts[i], text: parts[i + 1].trim() });
  if (variants.length < 2) return null;
  return { base: m[1].trim(), variants };
}

/** Item 2: "begin(s) its/their/his or her turn" in a zone's text is the start-of-turn tick the zone reader knows. */
export function beginIsStart(text: string): string {
  return text.replace(/\b(begins?|began)( (?:its|their|his or her) (?:next )?turn)/gi, (_m, verb: string, rest: string) => `${/^begins$/i.test(verb) ? 'starts' : verb.toLowerCase() === 'began' ? 'started' : 'start'}${rest}`);
}

/** Item 2 (Hero's Beacon: "The attack creates a zone of bright light IN A BURST 2 CENTERED ON THE TARGET"): the zone's printed
 *  shape — a burst of that size around the target, not the card's melee reach (the shape it had compiled to). Null otherwise. */
export function burstCenteredOnTarget(zoneText: string): number | null {
  const m = /\bin an? burst (\d+) cent(?:ere|re)d on (?:the (?:primary )?target|it)\b/i.exec(zoneText);
  return m ? parseInt(m[1], 10) : null;
}

// ── Item 3: Shadow Mire's leaving roll, the zones that act on a creature leaving them ──────────────────────────────

/** Item 3 (Shadow Mire): the leaving roll's two sentences, lifted off the zone's text. */
export function liftLeaveHold(text: string): { text: string; hold?: { die: number; min: number } } {
  const re = /\s*Any creature that tries to leave the zone must roll an? d(\d+)\.\s*On an? (\d+) or higher, it cannot leave the zone during (?:its|this|the) current turn,? and its movement ends\.?/i;
  const m = re.exec(text);
  if (!m) return { text };
  return { text: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim(), hold: { die: parseInt(m[1], 10), min: parseInt(m[2], 10) } };
}

/** Item 3 (Herald the Storm Unleashed, Call Lightning, Cerulean Cage: "any creature/enemy that leaves the zone takes …"; Mind-Numbing
 *  Presence "enters or leaves the zone becomes dazed"): does the clause name a creature leaving the zone as its moment? "you leave"
 *  (a benefit to the owner) is not this. */
export function leavesZoneClause(clause: string): boolean {
  return /\b(?:any|each|a) (?:creature|enemy|ally)\b[^.]*?\bthat (?:(?:enters or )?(?:willingly )?(?:leaves|exits)) the zone\b/i.test(clause)
    && !/\bstarts? (?:its|their) turn\b[^.]*\band then\b/i.test(clause);
}

/** Item 3: Shadow Mire's roll is the zone's now (`leaveHold`); the "roll and what it does are by hand" sentence goes. */
export function unsayZoneRolls(notes: string[], lists: Array<readonly import('./types.js').Effect[]>): void {
  const held = lists.some(l => l.some(e => e.kind === 'zone' && !!e.effects.leaveHold));
  if (!held) return;
  for (let i = notes.length - 1; i >= 0; i--) if (/tries to leave the zone must roll an? d\d+/i.test(notes[i])) notes.splice(i, 1);
}

/**
 * Item 3 (Shade Twin, Effect: "You adopt the target's appearance until the end of your next turn. … Whenever you take damage while
 * you have adopted the target's appearance, the target takes psychic damage equal to half the damage you take. Whenever the target
 * takes damage from this effect, roll a d20. On a 10 or higher, the effect ends." Sustain Minor: "The effect persists until the end
 * of your next turn."): the damage share — a granted `takesDamage` reaction on the user, bound to the power's target, echoing half
 * the damage taken as that type; the d20 after each echo ends it on 10+. The clock is the appearance's (sustained when the card
 * prints a Sustain Minor). The sentences it reads leave the notes. Returns true when taken.
 */
export function liftDamageShare(line: string | null | undefined, label: string, sustained: boolean, effects: Effect[], notes: string[]): boolean {
  const flat = (line ?? '').replace(/\s+/g, ' ');
  const share = /Whenever you take damage while [^.,]+, the target takes ([a-z]+ )?damage equal to half the damage you take\./i.exec(flat);
  if (!share) return false;
  const end = /Whenever the target takes damage from this effect, roll an? d(\d+)\. On an? (\d+) or higher, the effect ends\./i.exec(flat.slice(share.index));
  const camel = label.toLowerCase().replace(/'/g, '').match(/[a-z0-9]+/g)!.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('');
  const trigger: TriggerDef = {
    when: 'takesDamage', who: 'self', actionCost: 'none', auto: true, label, feature: camel, bodyTarget: 'powerTarget', filter: { phase: 'reaction' },
    then: { effects: [{ kind: 'echoDamage', of: 'triggeringAttack', half: true, who: 'target', ...(share[1] ? { type: [share[1].trim().toLowerCase()] } : {}),
      ...(end ? { endRoll: { die: parseInt(end[1], 10), min: parseInt(end[2], 10) } } : {}) } as Effect] },
  };
  effects.push({ kind: 'grantTrigger', trigger, duration: 'eont', who: 'self' } as Effect);
  // A Sustain Minor that keeps the effect going is the seat's to apply: the share's clock is the first turn's (`eont`).
  if (sustained) notes.push(`${label}: Sustain Minor keeps the damage share going — by hand after the first turn`);
  const gone = [/^Whenever you take damage while you have adopted/i, /^Whenever the target takes damage from this effect$/i, /^On an? \d+ or higher, the effect ends$/i, /Whenever the target takes damage from this effect, roll an? d\d+.*by hand$/i];
  for (let i = notes.length - 1; i >= 0; i--) if (gone.some(re => re.test(notes[i].trim()))) notes.splice(i, 1);
  return true;
}

// ── Item 5: the standing bonuses — the marshal's quarry ─────────────────────────────────────────────────────────────

/** Item 5 (Marshal's Interdiction: "you designate the enemy as your marshal's quarry until the end of the encounter"): a named
 *  designation the class designations (quarry, curse, oath, shroud) do not cover — its label, clock and where it stands. */
export function namedDesignation(clause: string): { index: number; length: number; label: string; duration: 'encounter' | 'eont' } | null {
  const m = /\b(?:you )?designate (?:the|that|this) (?:enemy|target|creature) as your ([a-z][a-z' ]{2,30}?) until the end of (?:(the|this) encounter|your next turn)\b/i.exec(clause);
  if (!m || /^(?:quarry|curse|oath|shroud)$/i.test(m[1].trim())) return null;
  // The clock is the clause's (its words may already be covered by the duration reader): the span covered is the designation's.
  const head = m[0].slice(0, m[0].toLowerCase().lastIndexOf(' until the end of'));
  return { index: m.index, length: head.length, label: m[1].trim().toLowerCase(), duration: m[2] ? 'encounter' : 'eont' };
}

/** Item 5 (Level 10 The Sentinel Marshal Feature: "You gain a +2 bonus to saving throws against effects your marshal's quarry imposes
 *  on you."): the save's scope is the effect's source carrying that marker (`target.affectedBy`; the save's eval target is the
 *  creature that imposed the effect). Null for any other scope. */
export function savesAgainstMarkedSource(scope: string): import('./types.js').Predicate | null {
  const m = /^against effects (?:that )?your ([a-z][a-z' ]{2,30}?) imposes? on you$/i.exec(scope.trim().replace(/[.;,\s]+$/, ''));
  if (!m || /^(?:quarry|curse|oath|shroud)$/i.test(m[1].trim())) return null;
  return { kind: 'target.affectedBy', label: m[1].trim().toLowerCase() };
}

// ── Item 6: forced moves ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Item 6 (Corralling Song, Hit: "… If the target is not adjacent to an enemy, you can slide the target 3 squares to a space that must
 * be adjacent to an enemy." Miss: "… you can slide it 1 square …"): the slide, gated on nobody hostile to the target standing beside
 * it, to a square beside a creature hostile to it (`adjacentToFoeOfMover`). Pushes the effect onto `list` and drops the sentence's
 * note; returns true when taken.
 */
export function liftCorralSlide(line: string | null | undefined, list: Effect[], notes: string[]): boolean {
  const flat = (line ?? '').replace(/\s+/g, ' ');
  const m = /If the target is not adjacent to an enemy, you can slide (?:the target|it) (\d+) squares? to a (?:space|square) that must be adjacent to an enemy\./i.exec(flat);
  if (!m) return false;
  list.push({ kind: 'when', predicate: { kind: 'not', p: { kind: 'target.adjacentToFoe' } }, then: [{ kind: 'forcedMove', move: 'slide', squares: parseInt(m[1], 10), who: 'target', destination: 'adjacentToFoeOfMover' }] } as Effect);
  const said = m[0].replace(/[.]+$/, '');
  for (let i = notes.length - 1; i >= 0; i--) if (notes[i].trim() === said) notes.splice(i, 1);
  return true;
}

/**
 * Item 6 (Corralling Song, Effect: "Each target that is adjacent to an enemy after this attack is resolved takes 10 psychic damage at
 * the end of its turn if it is not adjacent to an enemy at that time (save ends)."): it had compiled to 10 psychic damage on every
 * target AT ONCE, on the use (WRONG). Read whole: each target beside a creature hostile to it once the attack is over holds a granted
 * end-of-turn tick (save ends) that deals the damage when nobody hostile to it stands beside it then. Replaces the line's effects;
 * returns true when taken.
 */
export function liftCorralEffect(line: string | null | undefined, label: string, effect: Effect[], notes: string[]): boolean {
  const flat = (line ?? '').replace(/\s+/g, ' ').trim();
  const m = /^Each target that is adjacent to an enemy after this attack is resolved takes (\d+) ([a-z]+ )?damage at the end of its turn if it is not adjacent to an enemy at that time \(save ends\)\.?$/i.exec(flat);
  if (!m) return false;
  const camel = label.toLowerCase().replace(/'/g, '').match(/[a-z0-9]+/g)!.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('');
  const tick: TriggerDef = {
    when: 'endOfTurn', who: 'self', actionCost: 'none', auto: true, label, feature: camel,
    then: { effects: [{ kind: 'when', predicate: { kind: 'self.adjacentTo', who: 'enemy', min: 0, max: 0 }, then: [{ kind: 'damage', damage: { dice: m[1], type: m[2] ? [m[2].trim().toLowerCase()] : [], auto: true }, who: 'self' }] } as Effect] },
  };
  effect.splice(0, effect.length, { kind: 'when', predicate: { kind: 'target.adjacentToFoe' }, then: [{ kind: 'grantTrigger', trigger: tick, duration: 'saveEnds', who: 'target' } as Effect] } as Effect);
  for (let i = notes.length - 1; i >= 0; i--) if (/^at the end of its turn if it is not adjacent to an enemy at that time$/i.test(notes[i].trim())) notes.splice(i, 1);
  return true;
}

// ── Item 7: the qualifiers of "must be active" windows ───────────────────────────────────────────────────────────────

type WindowMarker = import('./types.js').Combatant['conditions'][number];
type Combatant = import('./types.js').Combatant;

/**
 * Item 7 (36 children of a parent window whose sentence adds a qualifier — O-GRAMMAR-B left every one of them the seat's call while
 * the window was open): the qualifiers the engine tracks are judged here; the rest stay the seat's, and the verdict says which.
 *  - "once" / "once before the start (end) of your next turn" — no use of the child while this window stood
 *  - "once per round" / "once per turn" — no use this round / this turn
 *  - "against the target" — the child's target is the parent's (judged when the child's target is known)
 *  - "if the primary target is within N squares of you" — the parent's target, from the user
 * A qualifier with parts ("once; against the target") is judged part by part; any part the engine does not track keeps the
 * verdict `manual`, naming it.
 */
export function judgeWindowQualifier(state: { round: number; activeId?: string | null; turnIndex?: number; order?: string[]; combatants: Record<string, Combatant> },
  user: Combatant, target: Combatant | null, marker: WindowMarker): { applies: boolean | 'manual'; reason: string } {
  const w = marker.data!.powerWindow!;
  const q = (w.qualifier ?? '').trim().toLowerCase();
  const uses = w.uses ?? [];
  const turn = state.order && state.turnIndex != null && state.turnIndex >= 0 ? `${state.round}:${state.order[state.turnIndex]}` : null;
  const parts = q.split(/\s*;\s*/).filter(Boolean);
  const leftover: string[] = [];
  for (const raw of parts) {
    const part = raw.replace(/^while in this stance$/, '').trim();
    if (!part) { leftover.push(raw); continue; }
    let m: RegExpExecArray | null;
    if (/^once(?: before the (?:start|end) of your next turn)?$/.test(part)) {
      if (uses.length) return { applies: false, reason: `${w.child}: used once already while the window stands` };
      continue;
    }
    if ((m = /^once per (round|turn)(?: if the primary target is within (\d+) squares of you)?$/.exec(part))) {
      if (m[1] === 'round' && uses.some(u => u.round === state.round)) return { applies: false, reason: `${w.child}: already used this round` };
      if (m[1] === 'turn' && uses.some(u => turn != null && u.turn === turn)) return { applies: false, reason: `${w.child}: already used this turn` };
      if (m[2]) {
        const primary = w.targetId ? state.combatants[w.targetId] : null;
        if (!primary || primary.status.dead || primary.status.removed) return { applies: false, reason: `${w.child}: the primary target is gone` };
        const d = Math.max(Math.abs(primary.pos.x - user.pos.x), Math.abs(primary.pos.y - user.pos.y));
        if (d > parseInt(m[2], 10)) return { applies: false, reason: `${w.child}: the primary target is ${d} squares away (more than ${m[2]})` };
      }
      continue;
    }
    if ((m = /^when the ally is within (\d+) squares of you$/.exec(part))) {
      const ally = w.targetId ? state.combatants[w.targetId] : null;
      if (!ally || ally.status.dead || ally.status.removed) return { applies: false, reason: `${w.child}: the ally is gone` };
      const d = Math.max(Math.abs(ally.pos.x - user.pos.x), Math.abs(ally.pos.y - user.pos.y));
      if (d > parseInt(m[1], 10)) return { applies: false, reason: `${w.child}: the ally is ${d} squares away (more than ${m[1]})` };
      continue;
    }
    if (part === 'against the target') {
      if (!w.targetId) { leftover.push(raw); continue; }
      if (!target) { leftover.push(raw); continue; }
      if (target.id !== w.targetId) return { applies: false, reason: `${w.child}: only against ${state.combatants[w.targetId]?.name ?? 'the parent\'s target'}` };
      continue;
    }
    leftover.push(raw);
  }
  if (leftover.length) return { applies: 'manual', reason: `${w.child} is active — "${leftover.join('; ')}" is yours to judge` };
  return { applies: true, reason: `${w.child} is active${q ? ` (${q}: judged)` : ''}` };
}

/** Item 7: O-GRAMMAR-B's `windowVerdict` answered `manual` (the open window's sentence has a qualifier): each open marker of the parent
 *  is judged; any that allows makes the child legal, else the first `manual` stands, else the first refusal. Null when no marker. */
export function judgeOpenWindows(state: { round: number; turnIndex?: number; order?: string[]; combatants: Record<string, Combatant> } | undefined,
  user: Combatant, target: Combatant | null, parentName: string): { applies: boolean | 'manual'; reason: string } | null {
  if (!state) return null;
  const name = parentName.trim().toLowerCase();
  const markers = user.conditions.filter(x => x.kind === 'custom' && !!x.data?.powerWindow && (x.sourceLabel ?? '').trim().toLowerCase() === name);
  const creatures = Object.values(state.combatants);
  const open = markers.filter(m => {
    const holds = m.data?.powerWindow?.holds;
    if (!holds?.length) return true;
    const markIds = m.data?.powerWindow?.markIds ?? [];
    return creatures.some(c => !c.status.dead && !c.status.removed && c.conditions.some(x => holds.includes(x.kind) && x.sourceId === user.id
      && (x.kind === 'marked' ? markIds.includes(x.id) : (x.sourceLabel ?? '').trim().toLowerCase() === name)));
  });
  if (!open.length) return null;
  const verdicts = open.map(m => judgeWindowQualifier(state, user, target, m));
  return verdicts.find(v => v.applies === true) ?? verdicts.find(v => v.applies === 'manual') ?? verdicts[0];
}

// ── Item 8: Sanctified Touch's heads ────────────────────────────────────────────────────────────────────────────────

/** Item 8 ("When you enable a creature adjacent to you to spend a healing surge"): the words before "spend(s) a healing surge". */
export function enabledSurgeHead(subject: string): { side: 'any' | 'ally'; adjacent: boolean } | null {
  const m = /^(?:when(?:ever)?|each time|if)\s+you enable (?:a|an|any|one) (creature|ally)( adjacent to you)? to\s*$/i.exec(subject.trim() + ' ');
  if (!m) return null;
  return { side: /ally/i.test(m[1]) ? 'ally' : 'any', adjacent: !!m[2] };
}

/** Item 8 ("When you grant a saving throw to a creature adjacent to you"): the head of the `grantedSave` event. */
export function grantedSaveHead(s: string): { side: 'any' | 'ally'; adjacent: boolean } | null {
  const m = /^(?:when(?:ever)?|each time|if)\s+you (?:grant|give) (?:a|an) saving throw to (?:a|an|any|one) (creature|ally)( adjacent to you)?\s*[.,]?$/i.exec(s.trim());
  if (!m) return null;
  return { side: /ally/i.test(m[1]) ? 'ally' : 'any', adjacent: !!m[2] };
}

