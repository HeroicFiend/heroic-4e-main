/**
 * Masterplan file import (roadmap B2) — .library / .masterplan → our prep.
 *
 * Rides the NRBF reader. Maps Masterplan.Data.Trap into the Trap
 * Designer's payload shape and Masterplan.Data.SkillChallenge into the
 * Skill Challenge Builder's. FAITHFULNESS RULE: imported stat blocks
 * keep their PRINTED numbers — attack rows carry bonusOverride/hitText
 * so the designer renders the book's +19 vs. Will verbatim instead of
 * re-deriving level-based math. Creatures/items/tiles are counted and
 * reported, not imported (v2 — they need the monster-pack mapping).
 *
 * Enum orders verified against the Masterplan source (CreaturePower.cs,
 * Trap.cs): DefenceType AC/Fort/Ref/Will; TrapType Trap/Hazard.
 */
import { parseNrbf } from './nrbf.js';

/** .NET List<T> → plain array. */
export function unlist(v: unknown): unknown[] {
  if (Array.isArray(v)) return v.filter(x => x != null);
  const o = v as { _items?: unknown[]; _size?: number } | null;
  if (o && Array.isArray(o._items)) {
    return o._items.slice(0, o._size ?? o._items.length).filter(x => x != null);
  }
  return [];
}

const DEFENCES = ['AC', 'Fortitude', 'Reflex', 'Will'] as const;
const enumVal = (v: unknown): number =>
  typeof v === 'number' ? v : ((v as { value__?: number } | null)?.value__ ?? 0);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export interface ImportedTrapPayload {
  name: string;
  level: number;
  type: 'trap' | 'hazard';
  flavor: string;
  perceptionTier: 'easy' | 'moderate' | 'hard';
  disableSkill: string;
  disableTier: 'easy' | 'moderate' | 'hard';
  countermeasures: string;
  attacks: Array<{
    key: string; trigger: string; vs: typeof DEFENCES[number];
    damageTier: 'low' | 'medium' | 'high' | 'none'; effect: string;
    /** Printed numbers from the source — render verbatim, never re-derive. */
    bonusOverride?: number; hitText?: string;
  }>;
}

export interface MasterplanImportResult {
  kind: 'library' | 'project';
  name: string;
  traps: ImportedTrapPayload[];
  challenges: Array<{ name: string; payload: Record<string, unknown> }>;
  /** Seen but not imported (v2 targets) — reported so nothing is silent. */
  skipped: { creatures: number; magicItems: number; tiles: number; artifacts: number };
}

export function mapTrap(t: Record<string, unknown>): ImportedTrapPayload {
  const skills = unlist(t.fSkills) as Array<Record<string, unknown>>;
  const skillLines = skills
    .map(s => {
      const dc = typeof s.fDC === 'number' && s.fDC > 0 ? ` DC ${s.fDC}` : '';
      return `${str(s.fSkillName)}${dc}: ${str(s.fDetails)}`.trim();
    })
    .filter(l => l.length > 2);
  const counters = unlist(t.fCountermeasures).map(c => str(c)).filter(Boolean);

  const attacks = (unlist(t.fAttacks) as Array<Record<string, unknown>>).map(a => {
    const atk = a.fAttack as Record<string, unknown> | null;
    const extras = [
      str(a.fTarget) ? `Target: ${str(a.fTarget)}.` : '',
      str(a.fOnMiss) ? `Miss: ${str(a.fOnMiss)}` : '',
      str(a.fEffect) ? `Effect: ${str(a.fEffect)}` : '',
      str(a.fNotes),
    ].filter(Boolean).join(' ');
    return {
      key: Math.random().toString(36).slice(2),
      trigger: str(a.fTrigger) || str(t.fTrigger),
      vs: DEFENCES[enumVal(atk?.fDefence)] ?? 'AC',
      damageTier: 'medium' as const,
      effect: extras,
      ...(atk && typeof atk.fBonus === 'number' ? { bonusOverride: atk.fBonus } : {}),
      ...(str(a.fOnHit) ? { hitText: str(a.fOnHit) } : {}),
    };
  });

  return {
    name: str(t.fName) || 'Imported trap',
    level: typeof t.fLevel === 'number' && t.fLevel >= 1 ? Math.min(30, t.fLevel) : 1,
    type: enumVal(t.fType) === 1 ? 'hazard' : 'trap',
    flavor: [str(t.fReadAloud), str(t.fDescription)].filter(Boolean).join('\n'),
    perceptionTier: 'moderate',
    disableSkill: 'Thievery',
    disableTier: 'moderate',
    countermeasures: [...counters, ...skillLines].join('\n'),
    attacks,
  };
}

export function mapChallenge(c: Record<string, unknown>): { name: string; payload: Record<string, unknown> } {
  const skills = (unlist(c.fSkills) as Array<Record<string, unknown>>).map(s => ({
    key: Math.random().toString(36).slice(2),
    skill: str(s.fSkillName) || 'Athletics',
    tier: 'moderate',
    note: str(s.fDetails).slice(0, 300),
  }));
  const complexity = typeof c.fComplexity === 'number'
    ? Math.min(5, Math.max(1, c.fComplexity)) : 1;
  return {
    name: str(c.fName) || 'Imported skill challenge',
    payload: {
      name: str(c.fName) || 'Imported skill challenge',
      level: typeof c.fLevel === 'number' && c.fLevel >= 1 ? Math.min(30, c.fLevel) : 1,
      complexity,
      primarySkills: skills,
      secondarySkills: [],
      goal: str(c.fNotes) || str(c.fDetails),
      success: str(c.fSuccess),
      failure: str(c.fFailure),
    },
  };
}

/** Parse a .library or .masterplan buffer into importable prep. Throws on
 *  non-Masterplan NRBF or parse failure — callers show the message. */
export function parseMasterplanFile(buf: Uint8Array): MasterplanImportResult {
  const { root } = parseNrbf(buf);
  const r = root as Record<string, unknown> | null;
  const type = (r?.$type as string) ?? '';

  if (type === 'Masterplan.Data.Library') {
    return {
      kind: 'library',
      name: str(r!.fName) || 'Masterplan library',
      traps: (unlist(r!.fTraps) as Array<Record<string, unknown>>).map(mapTrap),
      challenges: (unlist(r!.fSkillChallenges) as Array<Record<string, unknown>>).map(mapChallenge),
      skipped: {
        creatures: unlist(r!.fCreatures).length,
        magicItems: unlist(r!.fMagicItems).length,
        tiles: unlist(r!.fTiles).length,
        artifacts: unlist(r!.fArtifacts).length,
      },
    };
  }

  if (type === 'Masterplan.Data.Project') {
    // Projects embed a library of their own plus the plot. MVP imports the
    // embedded library's traps/challenges; plot→scenes is the follow-up
    // (needs a real project file to verify against).
    const lib = r!.fLibrary as Record<string, unknown> | null;
    return {
      kind: 'project',
      name: str(r!.fName) || 'Masterplan project',
      traps: lib ? (unlist(lib.fTraps) as Array<Record<string, unknown>>).map(mapTrap) : [],
      challenges: lib ? (unlist(lib.fSkillChallenges) as Array<Record<string, unknown>>).map(mapChallenge) : [],
      skipped: {
        creatures: lib ? unlist(lib.fCreatures).length : 0,
        magicItems: lib ? unlist(lib.fMagicItems).length : 0,
        tiles: lib ? unlist(lib.fTiles).length : 0,
        artifacts: lib ? unlist(lib.fArtifacts).length : 0,
      },
    };
  }

  throw new Error(`Not a Masterplan file (root type: ${type || 'unknown'})`);
}
