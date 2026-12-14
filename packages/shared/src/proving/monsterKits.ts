/**
 * Proving Grounds — quick monster kits for the sim battery (test world).
 *
 * MM3-curve monsters as engine `MonsterSetup`s so thousands of fights can
 * run without a database: attack = level+5 vs AC / level+3 vs NADs,
 * defenses level+14 / level+12, damage scaling with level, one role power
 * each. Close cousins of the client's generateQuickMonster, deliberately
 * independent (shared never imports client code). Real statblocks go
 * through compileMonster; these are the control group.
 */

import type { CombatantId, Controller, MonsterSetup, Position, PowerDef, GroupRole } from '../combat/types.js';
import { MONSTER_XP_BY_LEVEL } from './budget.js';

export type QuickRole = 'brute' | 'soldier' | 'skirmisher' | 'artillery' | 'lurker' | 'controller';
export const QUICK_ROLES: readonly QuickRole[] = ['brute', 'soldier', 'skirmisher', 'artillery', 'lurker', 'controller'];

export interface QuickKitOptions {
  /** Adds a minor-action "Inspiring Word"-style ally heal (leader kit). */
  leaderHeal?: boolean;
  /** Adds a pre-expended nuke that recharges when first bloodied. */
  bloodiedNuke?: boolean;
  /** Adds an at-will single-target stun (CC-throttle tests). */
  stunner?: boolean;
  /** Adds a minor-action jab (dragon-bite pattern). */
  minorJab?: boolean;
  /** Adds an at-will push rider (shove-into-hazard tests). */
  pusher?: boolean;
}

function dmgFor(level: number, heavy: boolean): string {
  const mod = 3 + Math.floor(level / 2);
  return heavy ? `2d8+${mod + 2}` : `1d8+${mod}`;
}

function melee(id: string, name: string, bonus: number, vs: 'ac' | 'fort' | 'ref' | 'will', dice: string, extra: Partial<PowerDef> = {}): PowerDef {
  return {
    id, name, action: 'standard', usage: { kind: 'atWill' }, keywords: [], kind: 'attack',
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs, bonus, kind: 'melee' },
    hit: [{ kind: 'damage', damage: { dice, type: [] } }], miss: [], effect: [],
    ...extra,
  };
}

/** MM3 minion damage: a fixed number, roughly the standard's average
 *  halved (4 at level 1, +1 per two levels). No riders, no limited powers. */
export function minionDamage(level: number): number {
  return 4 + Math.floor(level / 2);
}

function kitPowers(level: number, role: QuickRole, opts: QuickKitOptions, groupRole: GroupRole): PowerDef[] {
  if (groupRole === 'minion') {
    const ranged = role === 'artillery';
    const p = melee('p-basic', ranged ? 'Minion Shot' : 'Minion Strike', level + 5, 'ac', String(minionDamage(level)), { basic: ranged ? 'ranged' : 'melee' });
    if (ranged) { p.area = { kind: 'ranged', range: 10, long: 20 }; p.attack = { vs: 'ac', bonus: level + 5, kind: 'ranged' }; }
    return [p];
  }
  const heavy = role === 'brute' || role === 'lurker';
  const basic = melee('p-basic', 'Basic Strike', level + 5, 'ac', dmgFor(level, heavy), { basic: 'melee' });
  const powers: PowerDef[] = [basic];
  switch (role) {
    case 'artillery':
      powers.push({
        id: 'p-shot', name: 'Long Shot', action: 'standard', usage: { kind: 'atWill' }, keywords: [], kind: 'attack',
        area: { kind: 'ranged', range: 10, long: 20 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ref', bonus: level + 5, kind: 'ranged' },
        hit: [{ kind: 'damage', damage: { dice: dmgFor(level, true), type: [] } }], miss: [], effect: [],
      });
      break;
    case 'controller':
      powers.push({
        id: 'p-clutch', name: 'Grasping Murk', action: 'standard', usage: { kind: 'recharge', value: 4 }, keywords: [], kind: 'attack',
        area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
        attack: { vs: 'fort', bonus: level + 3, kind: 'area' },
        hit: [{ kind: 'damage', damage: { dice: dmgFor(level, false), type: [] } }, { kind: 'condition', condition: 'slowed', duration: 'saveEnds' }],
        miss: [], effect: [],
      });
      break;
    case 'soldier':
      basic.hit.push({ kind: 'mark', duration: 'eotnt' });
      break;
    case 'skirmisher':
      powers.push(melee('p-dart', 'Darting Strike', level + 7, 'ac', dmgFor(level, true), {
        usage: { kind: 'encounter' },
        hit: [{ kind: 'damage', damage: { dice: dmgFor(level, true), type: [] } }, { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }],
      }));
      break;
    case 'lurker':
      powers.push(melee('p-ambush', 'Shadow Fang', level + 7, 'ac', `3d8+${3 + Math.floor(level / 2)}`, { usage: { kind: 'recharge', value: 5 } }));
      break;
    case 'brute':
      powers.push(melee('p-slam', 'Crushing Slam', level + 5, 'fort', dmgFor(level, true), {
        usage: { kind: 'encounter' },
        hit: [{ kind: 'damage', damage: { dice: dmgFor(level, true), type: [] } }, { kind: 'knockProne' }],
      }));
      break;
  }
  if (opts.leaderHeal) {
    powers.push({
      id: 'p-rally', name: 'Rallying Word', action: 'minor', usage: { kind: 'encounter' }, keywords: ['healing'], kind: 'utility',
      area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'ally' },
      hit: [], miss: [], effect: [{ kind: 'heal', amount: 10, who: 'target' }],
    });
  }
  if (opts.bloodiedNuke) {
    powers.push(melee('p-rebirth', 'Savage Rebirth', level + 7, 'ac', `3d10+${3 + Math.floor(level / 2)}`, { usage: { kind: 'rechargeWhenBloodied' } }));
  }
  if (opts.stunner) {
    powers.push({
      id: 'p-stun', name: 'Stunning Gaze', action: 'standard', usage: { kind: 'atWill' }, keywords: [], kind: 'attack',
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'will', bonus: level + 3, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '1d6+2', type: [] } }, { kind: 'condition', condition: 'stunned', duration: 'saveEnds' }],
      miss: [], effect: [],
    });
  }
  if (opts.minorJab) {
    powers.push(melee('p-jab', 'Tail Jab', level + 5, 'ac', `1d6+${Math.floor(level / 2)}`, { action: 'minor' }));
  }
  if (opts.pusher) {
    powers.push(melee('p-shove', 'Shoving Slam', level + 5, 'fort', `1d8+${Math.floor(level / 2)}`, {
      hit: [{ kind: 'damage', damage: { dice: `1d8+${Math.floor(level / 2)}`, type: [] } }, { kind: 'forcedMove', move: 'push', squares: 2 }],
    }));
  }
  return powers;
}

export interface QuickBase {
  id: CombatantId;
  name?: string;
  pos: Position;
  controller?: Controller;
  roomId?: string | null;
  alerted?: boolean;
  hidden?: boolean;
}

/** A quick MM3-curve monster of the given level/role/weight. */
export function quickMonsterSetup(level: number, role: QuickRole, groupRole: GroupRole, base: QuickBase, opts: QuickKitOptions = {}): MonsterSetup {
  const hpBase = groupRole === 'minion' ? 1
    : Math.round((24 + 8 * level) * (role === 'brute' ? 1.3 : role === 'lurker' || role === 'artillery' ? 0.8 : 1))
      * (groupRole === 'elite' ? 2 : groupRole === 'solo' ? 4 : 1);
  const ac = level + 14 + (role === 'soldier' ? 2 : role === 'brute' || role === 'artillery' ? -2 : 0);
  const nad = level + 12;
  const powers = kitPowers(level, role, opts, groupRole);
  // DMG p.57 through level 40 (S12: the paragon and epic bands; the table used to stop at 20).
  const xpBase = MONSTER_XP_BY_LEVEL[Math.max(1, Math.min(40, Math.round(level)))] ?? 100;
  const xp = groupRole === 'minion' ? Math.round(xpBase / 4) : groupRole === 'elite' ? xpBase * 2 : groupRole === 'solo' ? xpBase * 5 : xpBase;
  return {
    kind: 'monster',
    id: base.id,
    name: base.name ?? `${role[0].toUpperCase()}${role.slice(1)} ${groupRole === 'minion' ? 'Minion' : `L${level}`}`,
    side: 'enemy',
    controller: base.controller ?? 'brain',
    pos: base.pos,
    ...(base.roomId !== undefined ? { roomId: base.roomId } : {}),
    ...(base.alerted !== undefined ? { alerted: base.alerted } : {}),
    ...(base.hidden !== undefined ? { hidden: base.hidden } : {}),
    level,
    role,
    groupRole,
    size: 'medium',
    maxHp: hpBase,
    speed: role === 'skirmisher' ? 7 : 6,
    defenses: { ac, fort: nad, ref: nad, will: nad },
    abilities: { str: 14 + Math.floor(level / 4), con: 14, dex: 14 + (role === 'skirmisher' ? 2 : 0), int: 10, wis: 12, cha: 10 },
    initiativeBonus: Math.floor(level / 2) + 2 + (role === 'skirmisher' || role === 'lurker' ? 2 : 0),
    saveBonus: groupRole === 'elite' ? 2 : groupRole === 'solo' ? 5 : 0,
    actionPoints: groupRole === 'elite' ? 1 : groupRole === 'solo' ? 2 : 0,
    powers,
    xp,
    ...(opts.bloodiedNuke ? { expendedPowerIds: ['p-rebirth'] } : {}),
    passives: { auras: [], resist: [], vulnerable: [], immune: [], traits: [], triggers: [], features: [] },
  };
}
