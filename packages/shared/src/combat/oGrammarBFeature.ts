/**
 * 0.8.351 — lane O-GRAMMAR-B item 2 (owed since 0.8.348, D-GRAMMAR item 9): the save / speed / initiative bonuses still
 * dropped to a "hand switch" note. Each modifier the feature grammar made with a `manual` leaf is re-read here, after
 * D-GRAMMAR's `rescueJudgeableManual`, before `splitInertSkillManual` drops it (compileFeature.ts). Two families:
 *
 *  1. Leaves that are not a condition at all — the next item of the sentence's list, glued on by the splitter:
 *       Earthsoul "a +1 racial bonus to saving throws, and the earthshock power"           → "earthshock power"
 *       Watersoul "… against ongoing damage and the swiftcurrent power"                    → "swiftcurrent power"
 *       Trickster's Cunning "… against illusions"                                          → "s" (the plural's tail)
 *       Astral Infusion "a bonus to death saving throws and to your healing surge value …" → "to your healing surge value"
 *       Deification of the Self "+5 bonus to saving throws and you are immune to …"        → "you are immune to …"
 *       Cosmic Experience "+5 bonus to initiative checks, knowledge checks, and monster knowledge checks"
 *       Seasoned Veteran "+1 feat bonus to initiative checks and to saving throws against fear effects" (the initiative
 *         bonus carried the save's words as its switch, and the save bonus was never made: it is made here)
 *     The leaf is dropped (the bonus is unconditional, or keeps the scope the rest of its predicate names).
 *  2. Leaves that name a state the engine judges where the bonus is rolled or counted:
 *       "when you charge or run" / "you run or charge"   (Fast Runner, Cheetah's Speed, Psionic Celerity) → `moveMode`
 *       "when you shift, you can shift 1 extra square" / "whenever you shift, you can increase the distance by 1 square"
 *         (Moving Perfection, Swift Predator) — the speed bonus is the sentence's other half and stands; the extra square
 *         is a `shiftDistance` modifier of its own
 *       "wolf shape is active" (the Werewolf's level-5 feature)                              → `self.powerActive`
 *       "an effect was caused by a devil; against that effect" (Saving Action)              → the effect's source is a devil
 *       "against effects … caused by the target of your immortal curse" (Devourer of Fate)  → the source is cursed by you
 *       "you teleport on your turn; at the end of that turn" (Liberating Teleport)          → `self.teleportedThisTurn`
 * Anything else keeps its leaf and stays noted, as before.
 */
import type { Modifier, Predicate } from './types.js';
import { saveScopePredicate } from './effectText.js';

const ALWAYS: Predicate = { kind: 'always' };

/** Family 1: the leaf is a list item, not a condition (for this kind of bonus). */
function conjunctNotCondition(label: string, applies: Modifier['applies']): boolean {
  const s = label.trim().toLowerCase().replace(/[.;,\s]+$/, '');
  if (/^[a-z]{1,2}$/.test(s)) return true;
  if (/^(?:and )?(?:the )?[a-z'-]+ power$/.test(s)) return true;
  if (applies === 'save' && (/^to your [a-z ]+$/.test(s) || /^you are immune to\b/.test(s))) return true;
  if (applies === 'initiative' && (/^(?:(?:and )?(?:[a-z]+ )?(?:[a-z]+ )?knowledge checks,?\s*)+$/.test(s) || /^to saving throws\b/.test(s))) return true;
  return false;
}

/** Family 2: the state the leaf names, judged by the engine. */
function judgedState(label: string, applies: Modifier['applies']): Predicate | null {
  const s = label.trim().toLowerCase().replace(/[.;,\s]+$/, '');
  if (applies === 'speed' && /^(?:when |whenever )?you (?:charge or run|run or charge)$/.test(s)) return { kind: 'moveMode', modes: ['charge', 'run'] };
  if (applies === 'speed') {
    const pa = /^(?:while )?([a-z' -]+?) is active$/.exec(s);
    if (pa) return { kind: 'self.powerActive', power: pa[1] };
  }
  if (applies === 'save') {
    const devil = /^(?:if )?an effect was caused by an? ([a-z]+); against that effect$/.exec(s);
    if (devil) return { kind: 'target.creatureType', any: [devil[1]] };
    if (/^against effects (?:that a save can end )?(?:that are )?caused by the target of your (?:immortal )?curse$/.test(s)) return { kind: 'target.designated', which: 'curse' };
    if (/^(?:if )?you teleport on your turn; at the end of that turn$/.test(s)) return { kind: 'self.teleportedThisTurn' };
  }
  return null;
}

const SHIFT_EXTRA = /^(?:when|whenever) you shift, you can (?:shift (?:1|one) extra square|increase the distance by (?:1|one) square)$/;

/** Replace each `manual` leaf the readers above recognise; `null` marks a leaf to drop from its `and`. */
function rewrite(p: Predicate, applies: Modifier['applies'], found: { shiftExtra: boolean }): Predicate | null {
  switch (p.kind) {
    case 'manual': {
      const s = p.label.trim().toLowerCase().replace(/[.;,\s]+$/, '');
      if (applies === 'speed' && SHIFT_EXTRA.test(s)) { found.shiftExtra = true; return null; }
      if (conjunctNotCondition(p.label, applies)) return null;
      return judgedState(p.label, applies) ?? p;
    }
    case 'and': {
      const all = p.all.map(q => rewrite(q, applies, found)).filter((q): q is Predicate => q !== null);
      if (!all.length) return null;
      return all.length === 1 ? all[0] : { ...p, all };
    }
    case 'or': {
      const any = p.any.map(q => rewrite(q, applies, found));
      if (any.some(q => q === null)) return null; // an either-or with an always side always holds
      return { ...p, any: any as Predicate[] };
    }
    case 'not': { const q = rewrite(p.p, applies, found); return q === null ? p : { ...p, p: q }; }
    default: return p;
  }
}

/** Seasoned Veteran: the save half the splitter folded into the initiative bonus's switch ("to saving throws against fear
 *  effects"), made as a save bonus of the same value. */
function saveHalfOf(m: Modifier): Modifier | null {
  if (m.applies !== 'initiative' || m.predicate?.kind !== 'manual') return null;
  const s = /^to saving throws (against .+)$/i.exec(m.predicate.label.trim().replace(/[.;,\s]+$/, ''));
  if (!s) return null;
  const scope = saveScopePredicate(s[1]);
  return scope ? { ...m, applies: 'save', predicate: scope } : null;
}

/** The modifiers this rescue turned UNCONDITIONAL (no scope left). On an element with rule nodes the builder's stamp
 *  already carries such a number ("+1 Saving Throws" on Earthsoul), so compileFeature drops them there rather than count
 *  them twice; on one without, they apply. */
const RESCUED_UNCONDITIONAL = new WeakSet<Modifier>();
export function rescuedUnconditional(m: Modifier): boolean { return RESCUED_UNCONDITIONAL.has(m); }

/** A leaf that is a list item on any kind of bonus — "the earthshock power" glued to Earthsoul's Fortitude bonus too. */
function conjunctOnAnyKind(p: Predicate): Predicate | null {
  switch (p.kind) {
    case 'manual': {
      const s = p.label.trim().toLowerCase().replace(/[.;,\s]+$/, '');
      return /^[a-z]{1,2}$/.test(s) || /^(?:and )?(?:the )?[a-z'-]+ power$/.test(s) ? null : p;
    }
    case 'and': {
      const all = p.all.map(conjunctOnAnyKind).filter((q): q is Predicate => q !== null);
      return !all.length ? null : all.length === 1 ? all[0] : { ...p, all };
    }
    default: return p;
  }
}

/** Item 2: the modifier with its readable hand-switch leaves rewritten (saves, speed, initiative; a list item glued on as
 *  a switch, on any kind); possibly more than one modifier out (a `shiftDistance` beside a speed bonus; a save beside an
 *  initiative bonus). */
export function rescueHandSwitch1105(m: Modifier): Modifier[] {
  if (!m.predicate) return [m];
  if (m.applies !== 'save' && m.applies !== 'speed' && m.applies !== 'initiative') {
    const next = conjunctOnAnyKind(m.predicate) ?? ALWAYS;
    return [next === m.predicate ? m : { ...m, predicate: next }];
  }
  const extra: Modifier[] = [];
  const half = saveHalfOf(m);
  if (half) extra.push(half);
  const found = { shiftExtra: false };
  const next = rewrite(m.predicate, m.applies, found) ?? ALWAYS;
  if (found.shiftExtra) {
    // The other conditions of the sentence ("While you are in beast form") hold the extra square too.
    extra.push({ ...m, applies: 'shiftDistance', value: 1, predicate: next });
  }
  if (next === m.predicate) return [m, ...extra];
  const out: Modifier = { ...m, predicate: next };
  if (next.kind === 'always') RESCUED_UNCONDITIONAL.add(out);
  return [out, ...extra];
}
