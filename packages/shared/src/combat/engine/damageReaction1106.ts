/**
 * 0.8.353 (lane T-FIGHTER15 — a user's ZiP8Ets5W4em9uOyTIKO, "Doesn't look like using Unbreakable reduced any damage").
 *
 * Unbreakable (PHB Fighter Utility 6): "Immediate Reaction. Trigger: You are hit and damaged by an attack. Effect: The damage
 * against you is reduced by 5 + your Constitution modifier." Ultimate Parry (Kensei Utility 12): "Immediate Reaction. Trigger:
 * You take damage from an attack. Effect: The damage is reduced by an amount equal to your level."
 *
 * An immediate action was held to its pass by its cost — an interrupt to the defender's window before the damage lands, a
 * reaction to the pass after the hit has resolved. A reaction whose whole point is the triggering damage (reduced or halved)
 * was therefore offered after the damage had landed, and its reduction reached nothing (the hit in the user's record: 11 thunder taken
 * in full, then Unbreakable spent). Such a reaction is made in the before-damage pass of the event it answers — the hit's
 * defender window (`hit`, `allyHit` with the `attackHit` window), or `takesDamage`'s before-damage pass — and is not offered
 * again in the pass after it. Every other reaction keeps its pass.
 */
import type { TriggerDef } from '../types.js';
import type { TriggerPayload } from './triggers.js';

/** 'now' — this is the pass the damage reaction is made in; 'not' — it is not; null — not a damage reaction of this event. */
export function damageReactionPass(t: TriggerDef, p: TriggerPayload): 'now' | 'not' | null {
  if (t.actionCost !== 'immediateReaction') return null;
  if (p.when !== 'hit' && p.when !== 'allyHit' && p.when !== 'takesDamage') return null;
  const answers = !!t.then.reduceDamage || !!t.then.halveDamage || (t.then.effects ?? []).some(e => e.kind === 'reduceDamage');
  if (!answers) return null;
  if (p.phase !== 'interrupt') return 'not';
  const beforeDamage = p.when === 'takesDamage' ? !!p.beforeDamage : p.window?.kind === 'attackHit';
  return beforeDamage ? 'now' : 'not';
}
