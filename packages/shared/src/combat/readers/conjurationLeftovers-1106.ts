/**
 * 0.8.353 (lane O-CONJ-D — owed from O-CONJ-B: "the seventh keybearer benefit is by hand"): Call Forth the Seven Keys'
 * last bullet, "You and each ally who can see you or the keybearer are no longer dazed, dominated, or stunned."
 *
 * → `endEffects { which: [dazed, dominated, stunned], who: 'selfAndEachAllySeeingSelfOrConjuration' }` — the expender and
 * each ally that can see it or the keybearer's square (the expend effect carries that square as `EffectEnv.anchorCell`).
 */
import type { ConditionKind, Effect, PowerDef } from '../types.js';
import type { PcPowerInput } from '../compilePcPower.js';

const NO_LONGER = /^\s*you\s+and\s+each\s+ally\s+who\s+can\s+see\s+you\s+or\s+the\s+[a-z' -]+?\s+(?:are|is)\s+no\s+longer\s+([a-z, ]+?)\.?\s*$/i;
const KINDS: ReadonlySet<string> = new Set(['dazed', 'dominated', 'stunned', 'blinded', 'deafened', 'immobilized', 'restrained', 'slowed', 'weakened', 'marked', 'prone', 'dying', 'unconscious', 'helpless', 'petrified']);

/** The bullet's effects, or null when it is not this shape (or names a condition the engine does not know). */
export function noLongerConditionsBullet(bullet: string): Effect[] | null {
  const m = NO_LONGER.exec(bullet);
  if (!m) return null;
  const words = m[1].split(/\s*,\s*|\s+or\s+|\s+and\s+/i).map(w => w.trim().toLowerCase().replace(/^(?:or|and)\s+/, '')).filter(Boolean);
  if (!words.length || words.some(w => !KINDS.has(w))) return null;
  return [{ kind: 'endEffects', which: words as ConditionKind[], who: 'selfAndEachAllySeeingSelfOrConjuration' }];
}

// ── The tentacle's grab ──────────────────────────────────────────────────

/**
 * 0.8.353 (O-CONJ-D — owed from O-CONJ-B: "the tentacles' grab is the warlock's"): a card made through a conjuration whose
 * hit says the conjuration does the holding — "the tentacle pulls the target 1 square, and the target is grabbed (save
 * ends)" (Tentacles of Cryonax Secondary Power). The `grab` the hit line compiled to is held by the conjuration
 * (`heldBy: 'conjuration'`, engine/conjurationGrab-1106.ts) on its printed clock, and the card's "Each Failed Saving Throw:
 * N <type> damage." rides that clock (the note it left goes). Mutates `def` and `notes`.
 */
export function refineConjurationGrab(def: PowerDef, notes: string[], p: Pick<PcPowerInput, 'hitLine' | 'eachFailedSaveLine'>): void {
  const hit = (p.hitLine ?? '').replace(/\s+/g, ' ');
  const m = /\bthe\s+(?!target\b)([a-z' -]+?)\s+(?:pulls|slides|pushes)\s+the\s+target\s+\d+\s+squares?,?\s+and\s+the\s+target\s+is\s+grabbed(\s*\(save ends\))?/i.exec(hit);
  if (!m || /^(?:you|your)\b/i.test(m[1])) return;
  const grab = def.hit.find((e): e is Extract<Effect, { kind: 'grab' }> => e.kind === 'grab');
  if (!grab) return;
  grab.heldBy = 'conjuration';
  if (!m[2]) return;
  const failed = /^\s*(\d+)\s+([a-z]+)\s+damage\.?\s*$/i.exec(p.eachFailedSaveLine ?? '');
  const each: Effect[] = failed ? [{ kind: 'damage', damage: { dice: failed[1], type: [failed[2].toLowerCase()], auto: true } }] : [];
  grab.until = each.length ? { kind: 'saveEnds', eachFailedSave: each } : 'saveEnds';
  if (each.length) {
    const drop = (n: string): boolean => /^Each Failed Saving Throw:/i.test(n);
    for (let i = notes.length - 1; i >= 0; i--) if (drop(notes[i])) notes.splice(i, 1);
    if (def.notAutomated) def.notAutomated = def.notAutomated.filter(n => !drop(n));
  }
}

// ── Intellect Prism's Perception ─────────────────────────────────────────

/**
 * 0.8.353 (O-CONJ-D — owed from O-CONJ-B: "the prism's +3 Perception is still by hand"): "While the prism is adjacent to you,
 * you gain a +3 bonus to Perception checks" → the conjuration's `perceptionAdjacent` (engine/conjurationSenses-1106.ts
 * `perceptionOf`); the note goes. Mutates `def` and `notes`.
 */
export function refineConjurationSenses(def: PowerDef, notes: string[]): void {
  const PERCEPTION = /^\s*while\s+the\s+[a-z' -]+?\s+is\s+adjacent\s+to\s+you,\s+you\s+gain\s+a\s+\+(\d+)\s+bonus\s+to\s+perception\s+checks\.?\s*$/i;
  const hit = notes.map(n => PERCEPTION.exec(n)).find(Boolean);
  if (!hit) return;
  const cj = [...(def.before ?? []), ...def.effect].find((e): e is Extract<Effect, { kind: 'conjure' }> => e.kind === 'conjure');
  if (!cj) return;
  cj.perceptionAdjacent = parseInt(hit[1], 10);
  for (let i = notes.length - 1; i >= 0; i--) if (PERCEPTION.test(notes[i])) notes.splice(i, 1);
  if (def.notAutomated) def.notAutomated = def.notAutomated.filter(n => !PERCEPTION.test(n));
}
