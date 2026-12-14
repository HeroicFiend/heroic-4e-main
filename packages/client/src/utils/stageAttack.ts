/**
 * 0.8.363 (8bu0EkOA + 50wfMDuJ — Roots of Stone): an EFFECT-FIRST power card. The compendium prints the card's
 * only attack as a nested block after the Effect line ("The burst creates a zone of rippling earth … Make the following
 * attack.") and keys that block by indenting the field names: " Target", " Attack", " Hit", " Miss", and a build's rider
 * under its own name (" Earthstrength", " Wildblood"). The card prints no bare Target / Attack / Hit at all.
 *
 * The table card read only the bare keys, so it showed the Effect line, no Target / Attack / Hit and no Roll Attack; the
 * sheet's ⚡ My numbers worked out only the bare Attack / Hit, so the nested lines kept their book text. 129 powers in the
 * compendium have this shape (no bare or "Primary" Attack line, an indented Attack line that reads "<ability> vs.
 * <defense>") — warden and shaman zones, conjurations, charges ("You charge and make the following attack in place of a
 * melee basic attack"), stance and form follow-ups, armour-power attacks.
 *
 * This is the one reading of that block for the client: the same test the shared compiler's `stageLinesFrom` uses for
 * an indented stage (" Attack" read as the stage when it says "vs. <defense>"), and the same lines the card model
 * (`collectExtraLines`) prints in book order. A card with its own primary attack is never read here — its indented block
 * is a secondary attack of the primary, which the cards already handle.
 */

const VS_DEFENSE = /\bvs\.?\s+(?:AC|Fortitude|Reflex|Will)\b/i;

/** Indented keys that are part of the stage itself (or of a secondary/tertiary stage), never a named rider. */
const STAGE_PARTS = new Set([
  'attack', 'hit', 'miss', 'target', 'targets', 'effect', 'attack type', 'requirement', 'special', 'weapon',
  'secondary attack', 'secondary hit', 'secondary target', 'secondary attack type', 'secondary miss', 'secondary effect',
  'tertiary attack', 'tertiary hit', 'tertiary target', 'tertiary attack type', 'aftereffect', 'sustain minor',
  'sustain standard', 'sustain move', 'trigger', 'each failed saving throw',
]);

export interface StageAttackLines {
  target: string | null;
  attack: string;
  hit: string | null;
  miss: string | null;
  /** The stage's own Effect line (" Effect"), when it prints one. */
  effect: string | null;
  /** Named riders printed under the stage — a build's own line (" Earthstrength", " Wildblood", " Beast"). */
  riders: Array<{ key: string; label: string; text: string }>;
}

function pick(f: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = f[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/** The card's only attack, printed as an indented stage, or null when the card has a primary attack of its own (or
 *  no indented attack that reads like one). */
export function loneStageAttack(fields: Record<string, unknown> | null | undefined): StageAttackLines | null {
  const f = fields ?? {};
  if (pick(f, 'Attack', 'Primary Attack')) return null;
  const attack = pick(f, ' Attack', ' Secondary Attack', 'Secondary Attack');
  if (!attack || !VS_DEFENSE.test(attack)) return null;
  const riders: StageAttackLines['riders'] = [];
  for (const [k, v] of Object.entries(f)) {
    if (!/^ [^\s]/.test(k) || typeof v !== 'string' || !v.trim()) continue;
    const label = k.trim();
    if (STAGE_PARTS.has(label.toLowerCase())) continue;
    // A command key (" Standard action", " Opportunity Attack") belongs to a summon, and a range key (" Close burst 1")
    // to the stage's own area; neither is a rider of the attack.
    if (/^(?:standard|move|minor|free|no|opportunity|immediate)\b/i.test(label)) continue;
    if (/^(?:close|area|melee|ranged|personal)\b/i.test(label)) continue;
    riders.push({ key: k, label, text: v.trim() });
  }
  return {
    target: pick(f, ' Target', ' Targets', ' Secondary Target', 'Secondary Target'),
    attack,
    hit: pick(f, ' Hit', ' Secondary Hit', 'Secondary Hit'),
    miss: pick(f, ' Miss', ' Secondary Miss', 'Secondary Miss'),
    effect: pick(f, ' Effect', ' Secondary Effect', 'Secondary Effect'),
    riders,
  };
}
