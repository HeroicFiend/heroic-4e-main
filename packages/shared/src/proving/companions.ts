/**
 * Proving Grounds — companions (SOLO-PLAY-SPEC CHR-6, on the engine).
 *
 * DMG2 companion characters, digitally: monster-math allies with a
 * handful of powers, practice delves AND the Gauntlet (the maintainer's call:
 * "companion included please" — the board badges the entry and ranks by
 * real player count). They are engine combatants on the party's side,
 * `controller: 'brain'`, and the hero bot plays them by role
 * (`heroPlaybookFor`), so the Shield Sister marks and bodies and the
 * War Chanter keeps its Healing Word for the hero.
 *
 * The two archetypes patch solo's two structural holes:
 *  - Shield Sister (defender): marks, bodies, focus relief.
 *  - War Chanter (leader): a Healing Word every fight.
 *
 * Shared so the sim can measure solo-with-companion as its own cell
 * (§3.18) with the very statblocks the table fields.
 */

import type { Monster } from '../monsterTypes.js';
import type { CombatantId, MonsterSetup, Position } from '../combat/types.js';
import { monsterSetupFrom } from '../combat/compileMonster.js';

export interface CompanionDef {
  key: string;
  name: string;
  blurb: string;
  /** Party role for the hero bot's playbook. */
  role: 'defender' | 'leader' | 'striker' | 'controller';
  build: (level: number) => Monster;
}

function baseMonster(level: number): Omit<Monster, 'id' | 'name' | 'role' | 'powers'> {
  return {
    level,
    groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 14, cha: 12 },
    hp: 0, bloodiedValue: 0,
    ac: 16 + level, fortitude: 13 + level, reflex: 12 + level, will: 13 + level,
    initiative: 2 + Math.floor(level / 2),
    actionPoints: 0, savingThrows: 0, xp: 0,
    perception: 12, speed: 6, speedModifiers: [],
    resistances: [], immunities: [], vulnerabilities: [],
    senses: [], languages: ['Common'], skills: {},
    traits: [], equipment: [], alignment: 'Unaligned',
    description: '', tags: [], createdBy: '',
    createdAt: 0, updatedAt: 0,
  } as Omit<Monster, 'id' | 'name' | 'role' | 'powers'>;
}

export const COMPANIONS: CompanionDef[] = [
  {
    key: 'shield-sister',
    name: 'Shield Sister',
    blurb: 'A stalwart defender — marks foes, holds the line, takes the heat off you.',
    role: 'defender',
    build: (level) => {
      const hp = 28 + 7 * level;
      return {
        ...baseMonster(level),
        id: `companion-shield-sister-${level}`,
        name: 'Shield Sister',
        role: 'soldier',
        hp, bloodiedValue: Math.floor(hp / 2),
        description: 'A hired shield with a stubborn streak (companion).',
        powers: [
          {
            id: 'comp-strike', name: 'Shield Strike', actionType: 'standard', usage: 'at-will',
            keywords: ['weapon'], attackType: 'melee', range: 'Melee 1', targets: 'One creature',
            attackBonus: level + 5, defense: 'AC',
            hitDamage: `1d8+${3 + Math.floor(level / 2)} damage`,
            hitEffect: 'the target is marked until the end of its next turn.',
            isBasicAttack: true, sortOrder: 0,
          },
          {
            id: 'comp-slam', name: 'Bulwark Slam', actionType: 'standard', usage: 'encounter',
            keywords: ['weapon'], attackType: 'melee', range: 'Melee 1', targets: 'One creature',
            attackBonus: level + 5, defense: 'Fortitude',
            hitDamage: `2d8+${3 + Math.floor(level / 2)} damage`,
            hitEffect: 'the attacker pushes the target 1 square and the target is knocked prone.',
            sortOrder: 1,
          },
        ],
      } as Monster;
    },
  },
  {
    key: 'war-chanter',
    name: 'War Chanter',
    blurb: 'A battle-singer — swings a mace and keeps you on your feet with a healing word.',
    role: 'leader',
    build: (level) => {
      const hp = 22 + 5 * level;
      return {
        ...baseMonster(level),
        id: `companion-war-chanter-${level}`,
        name: 'War Chanter',
        role: 'soldier',
        hp, bloodiedValue: Math.floor(hp / 2),
        description: 'A wandering chanter who works for a share (companion).',
        powers: [
          {
            id: 'comp-mace', name: 'Chanting Mace', actionType: 'standard', usage: 'at-will',
            keywords: ['weapon'], attackType: 'melee', range: 'Melee 1', targets: 'One creature',
            attackBonus: level + 5, defense: 'AC',
            hitDamage: `1d8+${2 + Math.floor(level / 2)} damage`,
            isBasicAttack: true, sortOrder: 0,
          },
          {
            id: 'comp-word', name: 'Healing Word', actionType: 'minor', usage: 'encounter',
            keywords: ['healing'], attackType: 'close', range: 'Close burst 5',
            targets: 'One ally in burst',
            effect: `One ally in the burst regains ${10 + level} hit points.`,
            sortOrder: 1,
          },
        ],
      } as Monster;
    },
  },
];

export function companionByKey(key: string | null | undefined): CompanionDef | null {
  return COMPANIONS.find(c => c.key === key) ?? null;
}

/** The engine combatant for a companion: party side, brain-driven, the
 *  party role the hero bot reads. `id` must be the token id the map
 *  renders it under.
 *
 *  Update 1 (S7): it is an OWNED creature — `ownerId` is the hero whose
 *  seat brought it, and `companion.acts` is `ownTurn`, because a DMG2
 *  companion character rolls its own initiative and takes its own turn
 *  (unlike a summon or the ranger's beast, which act on their owner's).
 *  Ownership is what "adjacent to your companion" and the seat's own
 *  surfaces read; the tracker is unchanged. */
export function companionSetup(
  key: string, level: number, base: { id: string; pos: Position; roomId?: string | null; ownerId?: CombatantId | null },
): MonsterSetup | null {
  const def = companionByKey(key);
  if (!def) return null;
  const m = def.build(level);
  const setup = monsterSetupFrom(m, {
    id: base.id, name: m.name, pos: base.pos, side: 'party', controller: 'brain',
    ...(base.roomId !== undefined ? { roomId: base.roomId } : {}),
    alerted: true, hidden: false,
  });
  return {
    ...setup,
    role: def.role,
    ...(base.ownerId ? { ownerId: base.ownerId } : {}),
    companion: { kind: 'character' as const, acts: 'ownTurn' as const, label: def.name },
  };
}
