/**
 * 0.8.353 — lane T-ALLYSHIFT (Nov 5 run — fWUPGgSDiIzQrlbQuXwg "Ardent Alacrity sent my
 * party flying in random directions"). Prod text (ID_FMP_POWER_10272, read 2026-11-06):
 *   Ardent Alacrity — Ardent Feature, Encounter, No Action, Close burst 5, Target "Each ally in burst",
 *   Trigger "You are bloodied by an attack",
 *   Effect "Each target can use a free action either to shift 1 square or to move half his or her speed."
 *
 * The clause grammar read the Effect line as TWO unconditional siblings ([shift 1 target, move halfSpeed target]): every
 * ally was shifted to the engine's square and then walked half its speed as well. The sentence is a permitted alternative
 * ("can … either A or B") wearing an action phrase ("use a free action to"), which the permitted-alternative reader
 * (effectText.ts `readPermittedAlternative`) does not read. Rewritten here into the shape that reader takes — "The target
 * can either A or B." — it compiles to ONE `choose` per target, decided by that target's seat (`decider 'target'`):
 * shift / move / stay put. The engine runs it once per target in turn (engine/allyShift1106.ts `perTargetChoiceAsks`).
 *
 * Corpus (5433 mirror, every field of every entry): "can use a <free|move|minor> action (either) to <shift|move> … or to …"
 * is Ardent Alacrity only. "One ally … can use a free action to shift …" (one verb, no "or") is left to the readers it
 * had (it already reads as an optional shift of the ally).
 */

const FREE_ACTION_EITHER = /^\s*(each target|the target|each ally|that ally|the ally|the triggering ally|you)\s+(?:can|may)\s+use\s+an?\s+(?:free|move|minor)\s+action\s+(?:either\s+)?to\s+(.+?)\s+or\s+to\s+(.+?)\s*\.?\s*$/i;

const EACH_TARGET_EITHER = /^\s*each target\s+(?:can|may)\s+either\s+(.+?)\s*\.?\s*$/i;

/**
 * War Dance (prod, Effect): "Each ally that can see and hear you within 5 squares of you can shift his or her speed as a
 * free action." — the sight clause BEFORE the range left the subject unread, and the shift compiled as the USER's (`who:
 * self`). With the range first ("each ally within 5 squares of you that can see and hear you") the subject reads as every
 * ally within 5 (sight and hearing not checked — the convention of every "who can see you" ally subject). Corpus: War Dance
 * only. Null when the clause is not that shape.
 */
export function sightBeforeRangeRewrite(clause: string): string | null {
  const m = /^(\s*(?:each|one|an|any) all(?:y|ies))\s+((?:that|who)\s+can\s+(?:see and hear|see|hear)\s+you)\s+(within\s+\d+\s+squares?\s+of\s+you)(\s.*)$/i.exec(clause);
  return m ? `${m[1]} ${m[3]} ${m[2]}${m[4]}` : null;
}

/**
 * "<subject> can use a free action either to A or to B." → "<the subject> can either A or B." (null when the clause is
 * not that shape). "Each target" / "each ally" become "the target": the Effect line runs a target-scoped effect once per
 * target, so the one-target sentence is what each target reads.
 */
export function freeActionEitherRewrite(clause: string): string | null {
  // Insightful Command (warlord, prod): "Each target can either shift half his or her speed as a free action or gain a +3
  // bonus to all defenses until the end of your next turn." — read the shift alone before (the defense bonus, and the
  // shift silently dropped): the same choice per target, the target's own.
  const each = EACH_TARGET_EITHER.exec(clause);
  if (each) return `the target can either ${each[1].trim()}.`;
  const m = FREE_ACTION_EITHER.exec(clause);
  if (!m) return null;
  const subject = /^(?:each target|each ally)$/i.test(m[1]) ? 'the target' : m[1].toLowerCase();
  return `${subject} can either ${m[2].trim()} or ${m[3].trim()}.`;
}

/** The seat-facing labels of the branches (the reader's own labels are the printed halves, "his or her" included). */
export function allyShiftChoiceLabels(options: Array<{ label: string; then: unknown[] }>): void {
  const onlyMoves = options.every(o => { const l = o.label.trim().toLowerCase(); return l === 'neither' || l.startsWith('shift') || l.startsWith('move'); });
  for (const o of options) {
    const l = o.label.trim().toLowerCase();
    if (l === 'neither') o.label = onlyMoves ? 'Stay put' : 'Neither';
    else if (/^shift\b/.test(l)) o.label = `Shift ${l.replace(/^shift\s+/, '').replace(/\bhis or her\b/g, 'your')}`;
    else if (/^move\b/.test(l)) o.label = `Move ${l.replace(/^move\s+/, '').replace(/\bhis or her\b/g, 'your')} (a move: it can provoke)`;
  }
}
