/**
 * Core evaluator — dispatches RuleNode arrays to handlers.
 *
 * This is the heart of the data-driven rules engine.
 * Given an entry's rule nodes and the current character context,
 * it produces an array of EvaluatedEffects.
 */

import type { RuleNode } from '../types.js';
import type { CharacterEvalContext, EvaluatedEffect, EntryWithRules, EntryResolver } from './types.js';
import { isNarrativeConditional } from './context.js';
import { resistLadderAsSteps } from './resistLadder.js';
import { beginResistSource, endResistSource, noteResistRow } from './resistStacking.js';
import { handleStatadd } from './handlers/statadd.js';
import { handleGrant } from './handlers/grant.js';
import { handleSelect } from './handlers/select.js';
import { handleTextstring } from './handlers/textstring.js';
import { handleModify } from './handlers/modify.js';
import { handleReplace } from './handlers/replace.js';
import { handleDrop } from './handlers/drop.js';

/**
 * Evaluate all rule nodes for a single entry against the current context.
 */
export function evaluateRuleNodes(
  nodes: RuleNode[],
  ctx: CharacterEvalContext,
  sourceName: string,
): EvaluatedEffect[] {
  const effects: EvaluatedEffect[] = [];

  for (const node of nodes) {
    const effect = evaluateOneNode(node, ctx, sourceName);
    if (effect) {
      effects.push(effect);
    }
  }

  return effects;
}

function evaluateOneNode(
  node: RuleNode,
  ctx: CharacterEvalContext,
  sourceName: string,
): EvaluatedEffect | null {
  switch (node.tag) {
    case 'statadd':
      return handleStatadd(node, ctx, sourceName);
    case 'grant':
      return handleGrant(node, ctx);
    case 'select':
      return handleSelect(node, ctx);
    case 'textstring':
      return handleTextstring(node, ctx);
    case 'modify':
      return handleModify(node, ctx);
    case 'replace':
      return handleReplace(node, ctx);
    case 'drop':
      return handleDrop(node, ctx);
    default:
      return { type: 'skipped', reason: `unknown tag: ${node.tag}`, node };
  }
}

/**
 * Evaluate an entry and apply its effects to the context.
 *
 * @param entry - The entry whose rule nodes to evaluate
 * @param ctx - The character evaluation context (mutated in place)
 * @param resolver - Optional resolver to look up granted entry names.
 *                   When a grant effect fires, the resolver is called
 *                   to find the granted entry's name, which is added
 *                   to ctx.grantedNames for `requires` checks.
 * @returns The effects produced (for audit trail)
 */
export function evaluateEntry(
  entry: EntryWithRules,
  ctx: CharacterEvalContext,
  resolver?: EntryResolver,
): EvaluatedEffect[] {
  // Evaluate and apply each rule node incrementally so that later
  // nodes in the same entry can reference stats set by earlier nodes.
  // e.g., Heavy Blade Expertise: statadd "HBE = +1", then "attack = +HBE"
  const allEffects: EvaluatedEffect[] = [];

  // 0.8.342 (nUgmfqTn94fXdiVRtvhQ): zero/non-zero gates read each stat as it stood when THIS entry began
  // (types.ts _entryGateBase). Saved and restored, so an evaluation nested inside another keeps the outer baseline.
  const outerGateBase = ctx._entryGateBase;
  ctx._entryGateBase = new Map();
  // 0.8.360: one evaluation of an element is one SOURCE of a resistance (resistStacking.ts).
  const outerResistSource = beginResistSource(ctx);
  try {
    // A typed resistance that "improves to" a value at each tier is written as the values themselves; the
    // handler adds, so the ladder is read as its steps (resistLadder.ts — Calimshan, Earthspur Deepminer,
    // Poisoned Soul).
    for (const node of resistLadderAsSteps(entry.rules)) {
      const effect = evaluateOneNode(node, ctx, entry.name);
      if (effect) {
        allEffects.push(effect);
        if (effect.type === 'stat_bonus') noteResistRow(ctx, entry, node, effect.stat, effect.bonus);
        applyOneEffect(effect, entry, ctx, resolver);
      }
    }
  } finally {
    ctx._entryGateBase = outerGateBase;
    endResistSource(ctx, outerResistSource);
  }

  // The entry's name becomes available for `requires` checks.
  ctx.grantedNames.add(entry.name);

  // Hybrid class halves ("Hybrid Fighter" + "Hybrid Warlord") compose the
  // character's hybrid identity: "Fighter|Warlord". className stays "Hybrid".
  if (entry.elementType === 'Hybrid Class' && entry.name.startsWith('Hybrid ')) {
    const half = entry.name.slice('Hybrid '.length);
    const parts = ctx.hybridClassName ? ctx.hybridClassName.split('|') : [];
    if (!parts.includes(half)) {
      parts.push(half);
      ctx.hybridClassName = parts.join('|');
    }
  }

  ctx.appliedEntries.push({
    entryId: entry.internalId,
    entryName: entry.name,
    effects: allEffects,
  });

  return allEffects;
}

/**
 * Apply a single effect to the context, mutating it.
 */
function applyOneEffect(
  effect: EvaluatedEffect,
  entry: EntryWithRules,
  ctx: CharacterEvalContext,
  resolver?: EntryResolver,
): void {
  switch (effect.type) {
    case 'stat_bonus': {
      // The stat's value before this entry touched it — what a later zero/non-zero gate in the same entry reads.
      if (ctx._entryGateBase && !ctx._entryGateBase.has(effect.stat)) {
        ctx._entryGateBase.set(effect.stat, ctx.stats.get(effect.stat) ?? 0);
      }
      const existing = ctx.statBonuses.get(effect.stat) || [];
      existing.push(effect.bonus);
      ctx.statBonuses.set(effect.stat, existing);

      // Narrative-conditional bonuses ("against poison") stay pool-only —
      // reminder surfaces read the pool; the raw sum feeds flat totals
      // (saves, skills, initiative) where an unverifiable bonus is a lie.
      if (!isNarrativeConditional(effect.bonus.conditional)) {
        const current = ctx.stats.get(effect.stat) ?? 0;
        ctx.stats.set(effect.stat, current + effect.bonus.value);
      }

      // Stat-ref-valued bonus: the eager snapshot may go stale if later nodes
      // bump the referenced stat. Record for finalize re-resolution — the
      // bonus object is shared with the pool, so the fixup adjusts in place.
      if (effect.statRefName) {
        (ctx._deferredStatRefs ??= []).push({
          stat: effect.stat,
          bonus: effect.bonus,
          refName: effect.statRefName,
          snapshot: effect.bonus.value,
        });
      }
      break;
    }

    case 'grant': {
      ctx.grantedIds.add(effect.targetId);
      if (resolver) {
        const resolved = resolver(effect.targetId);
        if (resolved) {
          ctx.grantedNames.add(resolved.name);
        }
      }
      break;
    }

    case 'selection': {
      // Feature-bound auto-filled feat picks: a Feat select carrying BOTH a
      // restricting Category and a default is a class feature that fills
      // itself (Cleric/Wizard Ritual Casting → default "Ritual Caster",
      // Category "Ritual Casting" — the category contains only that feat).
      // CB grants these silently. Surfacing them as pending Feat selections
      // inflated the general feat-slot count by one (Discord: a cleric
      // showing an extra slot) and left the default un-granted, so
      // "Requires Ritual Caster" prereqs and ritual advisories missed it.
      if (effect.selectionType === 'Feat' && effect.category && effect.defaultChoice) {
        ctx.grantedNames.add(effect.defaultChoice);
        // Feat-specific record: lets the feat picker honor "X feat" prereqs
        // (Expert Ritualist on a cleric) and drop the owned feat from the
        // list, without polluting feat checks with feature/trait names.
        ctx.grantedFeatNames.add(effect.defaultChoice);
        break;
      }
      // If this selection comes from a Level entry, capture the level number.
      // Level entries have elementType='Level' and name='4'/'8'/etc.
      // This is used for feat slot prereq checking at the slot's level.
      let grantedAtLevel: number | undefined;
      if (entry.elementType === 'Level') {
        const lvlNum = parseInt(entry.name, 10);
        if (!isNaN(lvlNum)) grantedAtLevel = lvlNum;
      }
      ctx.pendingSelections.push({
        selectionType: effect.selectionType,
        name: effect.name,
        count: effect.count,
        category: effect.category,
        optional: effect.optional,
        sourceEntryId: entry.internalId,
        sourceEntryName: entry.name,
        prepare: effect.prepare,
        spellbook: effect.spellbook,
        existing: effect.existing,
        defaultChoice: effect.defaultChoice,
        autoGrant: effect.autoGrant,
        grantedAtLevel,
      });
      break;
    }

    case 'text': {
      // Ability-substitution channels ("melee basic:key ability" = int)
      // ALSO collect with their source — the power math needs per-source
      // identity (a wielded Striking Staff scopes to itself; a feat
      // applies character-wide), which the joined textProperties loses.
      if (/:key ability$/i.test(effect.key)) {
        ctx.keyAbilityChannels.push({
          key: effect.key, value: effect.value,
          sourceId: entry.internalId, sourceName: entry.name,
          sourceType: entry.elementType ?? '',
        });
      }
      // For conditional textstrings, append the condition for display
      const text = effect.condition ? `${effect.value} (${effect.condition})` : effect.value;
      // Bucket-shaped keys ("arcane,at-will:damage") feed card reminders,
      // and DIFFERENT entries legitimately share one bucket (White Lotus
      // Riposte + Master Riposte) — a plain Map overwrite showed only the
      // last one. Keep one line per SOURCE ENTRY; a re-write from the same
      // entry still replaces its own line, which is what the tier-chained
      // variants rely on (Echoes of Thunder's +1/+2/+3 must not stack).
      if (effect.key.includes(':')) {
        const bySource = ((ctx as { _textPropSources?: Map<string, Map<string, string>> })._textPropSources ??= new Map());
        let sources = bySource.get(effect.key);
        if (!sources) { sources = new Map(); bySource.set(effect.key, sources); }
        sources.set(entry.internalId, text);
        ctx.textProperties.set(effect.key, [...sources.values()].join('\n'));
      } else {
        ctx.textProperties.set(effect.key, text);
      }
      break;
    }

    case 'drop':
      if (effect.targetName) ctx.droppedIds.add(effect.targetName);
      if (effect.selectId) ctx.droppedSelects.add(effect.selectId);
      break;

    case 'replace': {
      // Direct power swaps — power-replace="NEW_ID:OLD_ID" (Skald Training
      // trades Majestic Word for Skald's Aura). Apply to the grant set here
      // so every consumer (granted chips, sheet, exports, prereq ctx) sees
      // the swap. Only the both-ID form is a definite swap; specs like
      // "binding bola:encounter,3+" are pick-a-slot offers and stay in
      // ctx.replacements for the picker schedule.
      if (effect.powerReplace) {
        const [newId, oldId] = effect.powerReplace.split(':').map(s => s.trim());
        if (newId?.startsWith('ID_') && oldId?.startsWith('ID_') && ctx.grantedIds.has(oldId)) {
          ctx.grantedIds.delete(oldId);
          ctx.grantedIds.add(newId);
          if (resolver) {
            const resolved = resolver(newId);
            if (resolved) ctx.grantedNames.add(resolved.name);
          }
        }
      }
      ctx.replacements.push({
        name: effect.name,
        level: effect.levelReq,
        optional: effect.optional,
        retrain: effect.retrain,
        powerswap: effect.powerswap,
        powerReplace: effect.powerReplace,
        multiclass: effect.multiclass,
        sourceEntryId: entry.internalId,
      });
      break;
    }

    case 'modify':
      ctx.modifications.push({
        targetName: effect.targetName,
        targetType: effect.targetType,
        field: effect.field,
        value: effect.value,
        listAddition: effect.listAddition,
        selectTarget: effect.selectTarget,
        wearing: effect.wearing,
        dieIncrease: effect.dieIncrease,
        sourceEntryId: entry.internalId,
      });
      break;

    case 'skipped':
      break;
  }
}
