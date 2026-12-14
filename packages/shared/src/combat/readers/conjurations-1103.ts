/**
 * 0.8.348 (lane F-CONJ): the sentences of a conjuration card that say what the conjuration DOES after it
 * is placed, read onto the `conjure` effect the S7 reader built (`compilePcPower` → `parseConjurationText`). Run once
 * on the compiled card (`refineConjurations`, called at the end of `compilePcPower`); every sentence it reads leaves
 * the card's notes, every sentence it does not read stays one.
 *
 *   "You conjure a fragment of your consciousness in an unoccupied square in the burst."   (Shaped Consciousness,
 *       Close burst 10)  → `placement: { range: 10 }` — the seat picks the square (before, only a RANGED card's
 *       conjuration was placed; a burst's landed beside its caster wherever the seat aimed);
 *   "The fragment occupies its square, and you and your allies can move through it."  → blocks ENEMIES only (the S7
 *       reader had read "occupies its square" as blocking everyone);
 *   "You can see, hear, and use psion powers as if you were in your fragment's space."  → `originFor` (className
 *       psion); the seeing and hearing stay a note — the fragment does not reveal the map;
 *   "It is immune to your attacks."  → `immuneToOwner`;
 *   "At the start of your next turn, the mote disappears and you use the Static Mote Attack power."  (Static Mote)
 *       → the clock is "until the start of your next turn" and `thenUse: { power: 'Static Mote Attack' }`;
 *   Requirement "This power follows the use of the power Static Mote."  (the child card) → `firedBy`, the engine's
 *       gate replacing the seat's manual switch.
 */
import type { Effect, PowerDef } from '../types.js';
import type { PcPowerInput } from '../compilePcPower.js';

type Conjure = Extract<Effect, { kind: 'conjure' }>;

const THEN_USE = /\bat the start of your next turn,\s+the\s+[a-z' -]+?\s+(?:disappears|vanishes|ends|dissipates)\s*,?\s+and\s+you\s+(?:use|make)\s+(?:the\s+)?([A-Za-z][A-Za-z' -]*?)\s+power\b/i;
const ORIGIN_FOR = /\buse\s+(?:your\s+)?([a-z]+)\s+powers\s+as\s+if\s+you\s+were\s+in\s+(?:your|its|the)\s+([a-z' -]+?)(?:'s)?\s+(?:space|square)\b/i;
/** Manifest Dream Form: "You can see and hear as if you were in your dream form's square, and you can use powers as if
 *  you were there." — every power of the owner's. */
const ORIGIN_THERE = /\bas\s+if\s+you\s+were\s+in\s+(?:your|its|the)\s+([a-z' -]+?)(?:'s)?\s+(?:space|square),?\s+and\s+you\s+can\s+use\s+(?:your\s+)?powers\s+as\s+if\s+you\s+were\s+there\b/i;
const IMMUNE =/\b(?:it|the\s+[a-z' -]+?)\s+is\s+immune\s+to\s+your\s+attacks\b/i;
const ALLIES_THROUGH = /\byou\s+and\s+your\s+allies\s+can\s+move\s+through\s+it\b|\ballies\s+can\s+move\s+through\s+(?:it|its\s+space)\b/i;
const IN_BURST = /\bin\s+an\s+unoccupied\s+(?:square|space)\s+(?:in|within)\s+the\s+burst\b/i;
/** "three elemental guardians, each in an unoccupied square in the burst" — several conjurations, not one placed square. */
const EACH_IN = /\beach\s+in\s+an\s+unoccupied\s+(?:square|space)\b/i;
/** The child card of a conjuration that ends into it: "Close burst 3 centered on the square the shard occupied". */
const OCCUPIED_ORIGIN = /\bcentered\s+on\s+the\s+square\s+the\s+[a-z' -]+?\s+occupied\b/i;
const FOLLOWS = /^\s*this power follows the use of the power\s+([A-Za-z][A-Za-z' -]*?)\s*\.?\s*$/i;

function conjuresOf(def: PowerDef): Conjure[] {
  return [...(def.before ?? []), ...def.effect].filter((e): e is Conjure => e.kind === 'conjure');
}

/** Drop the notes a reading covered (a note is the card's own sentence or a fragment of one). */
function dropNotes(def: PowerDef, notes: string[], covered: (n: string) => boolean): void {
  for (let i = notes.length - 1; i >= 0; i--) if (covered(notes[i])) notes.splice(i, 1);
  if (def.notAutomated) {
    def.notAutomated = def.notAutomated.filter(n => !covered(n));
    if (!def.notAutomated.length) delete def.notAutomated;
  }
}

/** Read the F-CONJ sentences onto the compiled card. Mutates `def` and `notes` (the compile's notAutomated list). */
export function refineConjurations(def: PowerDef, notes: string[], p: Pick<PcPowerInput, 'effectLine' | 'requirementLine' | 'rangeLine'>): void {
  // The child card: "This power follows the use of the power Static Mote." — fired by the engine, not pressed.
  const follows = FOLLOWS.exec(p.requirementLine ?? def.requirement ?? '');
  if (follows) {
    def.firedBy = follows[1].trim();
    if (def.requires?.kind === 'manual') delete def.requires;
  } else if (def.requires?.kind === 'self.powerActive' && OCCUPIED_ORIGIN.test(p.rangeLine ?? def.text?.range ?? '')) {
    // Void Shard Attack: "The power Void Shard must be active in order to use this power." with a burst "centered on the
    // square the shard occupied" — the card the shard's end makes, not one pressed while the shard stands.
    def.firedBy = def.requires.power;
    delete def.requires;
  }
  const conjures = conjuresOf(def);
  if (!conjures.length) return;
  const text = (p.effectLine ?? '').replace(/\s+/g, ' ');
  for (const cj of conjures) {
    // The spirit companion (Call Spirit Companion, close burst 20) keeps its S7 placement beside its caster: it is called
    // at a fight's start and moved after, and a picked square there is a seat flow of its own (not this lane's).
    if (!cj.placement && !cj.shape && !cj.companion && def.area.kind === 'closeBurst' && IN_BURST.test(text) && !EACH_IN.test(text)) {
      cj.placement = { range: def.area.size, unoccupied: true };
    }
    if (cj.blocks === 'all' && ALLIES_THROUGH.test(text)) cj.blocks = 'enemies';
    const then = THEN_USE.exec(text);
    if (then) {
      cj.duration = 'sont';
      cj.thenUse = { power: then[1].trim() };
      dropNotes(def, notes, n => THEN_USE.test(n) || /\bthe\s+[a-z' -]+?\s+disappears\s+and\s+you\s+use\b/i.test(n));
    }
    const origin = ORIGIN_FOR.exec(text);
    if (origin) {
      // "use psion powers" names a class; "use your attack powers" (Intellect Prism) a kind of power.
      const word = origin[1].toLowerCase();
      cj.originFor = { ...(word === 'attack' || word === 'utility' ? { powerKind: word } : { className: word }), label: origin[2].trim().toLowerCase() };
      dropNotes(def, notes, n => ORIGIN_FOR.test(n));
    }
    const there = ORIGIN_THERE.exec(text);
    if (there && !origin) {
      cj.originFor = { all: true, label: there[1].trim().toLowerCase() };
      dropNotes(def, notes, n => /\byou\s+can\s+use\s+(?:your\s+)?powers\s+as\s+if\s+you\s+were\s+there\b/i.test(n));
    }
    if (IMMUNE.test(text)) {
      cj.immuneToOwner = true;
      dropNotes(def, notes, n => IMMUNE.test(n));
    }
  }
}

/**
 * The child card as its PARENT prints it, for a bar the builder did not hand the child to: Static Mote's own field
 * "Static Mote Attack": "No Action · Close burst 3 centered on the square the mote occupied — Target: Each creature in
 * burst. Attack: Intelligence vs. Reflex. Hit: 1d6 + Intelligence modifier lightning damage." Null when the summary
 * has none of the parts an attack needs. The augment tiers are not in the summary — the fallback is unaugmented.
 */
export function followUpSummaryInput(
  parent: Pick<PcPowerInput, 'id' | 'keywords' | 'className' | 'level' | 'usage' | 'usageRaw'>,
  childName: string,
  summary: string | null | undefined,
): PcPowerInput | null {
  if (!summary) return null;
  const m = /^\s*([^·—]+?)\s*·\s*([^—]+?)\s*—\s*(.+)$/.exec(summary.replace(/\s+/g, ' '));
  if (!m) return null;
  const parts: Record<string, string> = {};
  for (const seg of m[3].split(/\s*(?=\b(?:Target|Targets|Attack|Hit|Miss|Effect):)/)) {
    const kv = /^(Target|Targets|Attack|Hit|Miss|Effect):\s*(.+?)\s*$/.exec(seg.trim());
    if (kv) parts[kv[1] === 'Targets' ? 'Target' : kv[1]] = kv[2];
  }
  if (!parts.Attack || !parts.Hit) return null;
  const range = m[2].trim();
  return {
    id: `${parent.id}:then:${childName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: childName,
    usage: parent.usage, usageRaw: parent.usageRaw ?? null,
    actionType: m[1].trim(),
    attackType: /^(Melee|Ranged|Close|Area)\b/i.exec(range)?.[1] ?? null,
    rangeLine: range,
    keywords: [...parent.keywords], className: parent.className, level: parent.level ?? null,
    target: parts.Target ?? null, attackLine: parts.Attack, hitLine: parts.Hit,
    missLine: parts.Miss ?? null, effectLine: parts.Effect ?? null,
  } as PcPowerInput;
}

/**
 * A seat compiles the follow-up card a conjuration fires from the parent's own summary field, for a bar the builder
 * did not hand the child to (`ConjurationThenUse.fallback`). The parent's computed attack bonus is the child's when
 * the sheet gave one; otherwise the child keeps the compiler's own note ("no computed attack bonus"). `compile` is
 * `compilePcPower` (passed in so this reader does not import the compiler it is called from).
 */
export function attachFollowUpFallback<C>(
  def: PowerDef,
  fields: Record<string, unknown> | null | undefined,
  parent: Pick<PcPowerInput, 'id' | 'keywords' | 'className' | 'level' | 'usage' | 'usageRaw' | 'computedAttackBonus'>,
  ctx: C,
  compile: (p: PcPowerInput, ctx: C) => { def: PowerDef },
  /** 0.8.351 (O-CONJ-B): the sheet's number for the child's attack line when the parent has none (Static Mote prints no
   *  attack — its child rolled +0), and the child's own augment tiers when the seat could read its card. */
  more: { bonusFor?: (attackLine: string) => number | null; augmentLinesFor?: (childName: string) => PcPowerInput['augmentLines'] | null } = {},
): void {
  for (const cj of conjuresOf(def)) {
    if (!cj.thenUse || cj.thenUse.fallback) continue;
    const summary = fields?.[cj.thenUse.power];
    const input = followUpSummaryInput(parent, cj.thenUse.power, typeof summary === 'string' ? summary : null);
    if (!input) continue;
    try {
      const bonus = parent.computedAttackBonus ?? (input.attackLine ? more.bonusFor?.(input.attackLine) ?? null : null);
      const tiers = more.augmentLinesFor?.(cj.thenUse.power) ?? null;
      const child = compile({ ...input, computedAttackBonus: bonus, ...(tiers?.length ? { augmentLines: tiers } : {}) }, ctx).def;
      cj.thenUse.fallback = { ...child, firedBy: def.name };
    } catch { /* the summary would not compile: the engine says the card is not on the sheet */ }
  }
}
