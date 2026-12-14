/**
 * 0.8.322 (NWuG1J5i0wkO9bj8PcPt + TM4ujA8z45oPo1SdvK0b — the Fey Beast Tamer's displacer beast "did load
 * into its seat but the token was invisible"; Zf0zKx6RorrHZ004sWd6 — the Animal Master's raven "never
 * appeared"): the hero's OWN companions (`PcSetup.companions`, seated by heroSetup from the sheet's companion cards)
 * reached the engine — they occupied squares, took hits and were listed in the tracker — but nothing ever made a
 * BOARD TOKEN for them. The map layer draws tokens, and only the hired delve companion (`spawnCompanionToken`) and the
 * heroes got one. This is the token an owned companion stands on: its id is the engine combatant's id, so the
 * position mirror (`useEngineMirrors`) moves it as the engine moves the creature, and it belongs to the owner's seat.
 */
import type { Combatant, MonsterSetup } from '@heroic4e/shared/combat/types.js';
import type { MapToken } from '../engine/types.js';

/** The board token for a companion the hero's own sheet seats (a fey beast, an animal minion, a ranger's beast). */
export function ownedCompanionToken(c: MonsterSetup, ownerUid: string, floor: number): MapToken {
  const name = c.name || 'Companion';
  return {
    id: c.id, name, x: c.pos.x, y: c.pos.y, size: c.size ?? 'medium',
    color: 0x3f8f5f, initials: name.charAt(0).toUpperCase(), statusEffects: [],
    elevation: c.pos.elev ?? 0, hidden: false, ownerId: ownerUid,
    visionRange: 8, isPlayerControlled: true, alignment: 'ally',
    currentHp: c.maxHp, maxHp: c.maxHp,
    encounterLabel: c.companion?.label ?? 'Companion',
    floor,
  };
}

/**
 * 0.8.367 (lane S): a creature a Summoning power makes DURING the fight ("You create a Medium obedient servant in an
 * unoccupied square within range") is a combatant the engine adds mid-fight; the board drew no token for it, in a delve
 * or a fight the table runs, so it stood, took hits and attacked unseen. Its token, made by the mirror
 * (useEngineMirrors) the first time it sees the creature: its id is the combatant's, it belongs to the summoner's seat.
 */
export function summonedCreatureToken(c: Pick<Combatant, 'id' | 'name' | 'pos' | 'sizeCells' | 'hp' | 'maxHp' | 'companion'>, ownerUid: string, floor: number): MapToken {
  const name = c.name || c.companion?.label || 'Summoned creature';
  const bySize: Record<number, MapToken['size']> = { 1: 'medium', 2: 'large', 3: 'huge', 4: 'gargantuan' };
  return {
    id: c.id, name, x: c.pos.x, y: c.pos.y, size: bySize[c.sizeCells] ?? 'medium',
    color: 0x3f8f5f, initials: name.charAt(0).toUpperCase(), statusEffects: [],
    elevation: c.pos.elev ?? 0, hidden: false, ownerId: ownerUid,
    visionRange: 0, isPlayerControlled: true, alignment: 'ally',
    currentHp: c.hp, maxHp: c.maxHp,
    encounterLabel: `Summoned ${name}`,
    floor,
  };
}
