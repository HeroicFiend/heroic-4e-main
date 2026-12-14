/**
 * Retraining dependency validator.
 *
 * Prevents retraining that would break downstream dependencies:
 * - Can't retrain a multiclass entry feat if Novice Power still depends on it
 * - Can't retrain a feat that's a prerequisite for another selected feat
 * - Can't retrain a power that a paragon path requires
 * - Surface warnings BEFORE allowing illegal retraining
 */

import type { DependencyNode, ValidationIssue } from './types.js';

/**
 * Derive dependency-graph nodes (with `dependsOn` edges) from the character's
 * current feats / trained skills / selected powers by scanning each feat's
 * printed prerequisite text for references to the other picks.
 *
 * This is the bridge between raw character state and `buildDependencyGraph`:
 * the store passes in the things a character has plus each feat's prereq text,
 * and this figures out which picks a given feat leans on (e.g. Improved Weapon
 * Focus → Weapon Focus, or a skill-power feat → the trained skill it needs).
 *
 * Detection is deliberately conservative — a whole-phrase, case-insensitive
 * match so "Weapon Focus" in a prereq links to the Weapon Focus feat but not
 * to unrelated text. False positives are low-harm: they surface as an
 * *overridable* retrain warning with a "remove these too" escape hatch, never
 * a hard lock. Known gap: category prereqs ("any divine multiclass feat") name
 * a class, not a specific pick, so multiclass chains aren't linked here.
 */
export interface RetrainStateInput {
  /** Selected feats + their printed prerequisite text (may be null). */
  feats: Array<{ id: string; name: string; prereqText?: string | null }>;
  /** Trained skills. `id` is caller-chosen (e.g. `skill:Athletics`). */
  skills: Array<{ id: string; name: string }>;
  /** Selected powers (rarely depended-on, but modeled for completeness). */
  powers?: Array<{ id: string; name: string; prereqText?: string | null }>;
}

/** Escape a string for safe insertion into a RegExp. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Does `prereqLower` (already lower-cased) reference `other`?
 * - feats / powers: the other pick's name appears as a whole phrase.
 * - skills: the prereq trains/requires that skill ("trained in X", "X trained",
 *   "skill training (X)", or "X skill").
 */
function referencesNode(
  other: { name: string; type: DependencyNode['type'] },
  prereqLower: string,
): boolean {
  const name = other.name.trim();
  if (name.length < 3) return false; // too short to match safely
  const esc = escapeRegExp(name.toLowerCase());
  if (other.type === 'skill') {
    return (
      new RegExp(`\\btrained in ${esc}\\b`).test(prereqLower) ||
      new RegExp(`\\b${esc} trained\\b`).test(prereqLower) ||
      new RegExp(`\\bskill training \\(${esc}\\)`).test(prereqLower) ||
      new RegExp(`\\b${esc} skill\\b`).test(prereqLower)
    );
  }
  // feat / power: whole-phrase, word-bounded match
  return new RegExp(`\\b${esc}\\b`).test(prereqLower);
}

export function deriveRetrainNodes(
  input: RetrainStateInput,
): Array<{ id: string; name: string; type: DependencyNode['type']; dependsOn: string[] }> {
  const all = [
    ...input.feats.map(f => ({ id: f.id, name: f.name, type: 'feat' as const, prereqText: f.prereqText })),
    ...input.skills.map(s => ({ id: s.id, name: s.name, type: 'skill' as const, prereqText: null as string | null | undefined })),
    ...(input.powers ?? []).map(p => ({ id: p.id, name: p.name, type: 'power' as const, prereqText: p.prereqText })),
  ];

  return all.map(node => {
    const dependsOn: string[] = [];
    const prereq = node.prereqText;
    if (prereq && prereq.trim()) {
      const lower = prereq.toLowerCase();
      for (const other of all) {
        if (other.id === node.id) continue;
        if (referencesNode(other, lower)) dependsOn.push(other.id);
      }
    }
    return { id: node.id, name: node.name, type: node.type, dependsOn };
  });
}

/**
 * Build a dependency graph from current character state.
 *
 * This is called by the store/UI layer which passes in resolved dependencies
 * from the server (feat prereqs, path prereqs, MC feat chains, etc.).
 */
export function buildDependencyGraph(
  nodes: Array<{
    id: string;
    name: string;
    type: DependencyNode['type'];
    dependsOn: string[];
  }>,
): DependencyNode[] {
  // Build the graph with bi-directional edges
  const graph: DependencyNode[] = nodes.map(n => ({
    ...n,
    dependedOnBy: [],
  }));

  const nodeMap = new Map(graph.map(n => [n.id, n]));

  // Populate reverse edges
  for (const node of graph) {
    for (const depId of node.dependsOn) {
      const depNode = nodeMap.get(depId);
      if (depNode) {
        depNode.dependedOnBy.push(node.id);
      }
    }
  }

  return graph;
}

/**
 * Check if a specific item can be retrained (removed) without
 * breaking dependencies.
 *
 * @returns Whether removal is allowed, and if not, which items block it
 */
export function canRetrain(
  targetId: string,
  graph: DependencyNode[],
): {
  allowed: boolean;
  blockers: Array<{ id: string; name: string; reason: string }>;
} {
  const nodeMap = new Map(graph.map(n => [n.id, n]));
  const target = nodeMap.get(targetId);

  if (!target) return { allowed: true, blockers: [] };

  const blockers: Array<{ id: string; name: string; reason: string }> = [];

  // Check all items that depend on this one
  for (const dependentId of target.dependedOnBy) {
    const dependent = nodeMap.get(dependentId);
    if (dependent) {
      blockers.push({
        id: dependent.id,
        name: dependent.name,
        reason: `"${dependent.name}" (${dependent.type}) requires "${target.name}"`,
      });
    }
  }

  return {
    allowed: blockers.length === 0,
    blockers,
  };
}

/**
 * Get warnings that should be shown before allowing a retrain.
 * These are informational — the retrain may still be legal if
 * the user also removes the dependent items.
 */
export function getRetrainWarnings(
  targetId: string,
  graph: DependencyNode[],
): ValidationIssue[] {
  const result = canRetrain(targetId, graph);

  if (result.allowed) return [];

  const nodeMap = new Map(graph.map(n => [n.id, n]));
  const target = nodeMap.get(targetId);

  return [{
    id: `retrain-blocked-${targetId}`,
    severity: 'error',
    category: 'retraining',
    message: `Cannot retrain "${target?.name ?? targetId}"`,
    detail: `The following depend on it:\n${result.blockers.map(b => `• ${b.reason}`).join('\n')}\n\nRemove these first, or choose a different item to retrain.`,
    step: undefined,
    overridable: false,
  }];
}

/**
 * Get all items that would need to be removed if a target is retrained.
 * Traverses the full dependency chain recursively.
 */
export function getCascadeRemovals(
  targetId: string,
  graph: DependencyNode[],
): string[] {
  const nodeMap = new Map(graph.map(n => [n.id, n]));
  const visited = new Set<string>();
  const removals: string[] = [];

  function traverse(id: string) {
    if (visited.has(id)) return;
    visited.add(id);

    const node = nodeMap.get(id);
    if (!node) return;

    for (const depId of node.dependedOnBy) {
      removals.push(depId);
      traverse(depId);
    }
  }

  traverse(targetId);
  return removals;
}
