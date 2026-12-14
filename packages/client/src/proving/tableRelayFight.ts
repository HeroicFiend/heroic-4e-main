/**
 * 0.8.367 (lane C, the 0.8.366 list: "a player's by-hand effect relay does not go into the engine"): a player's by-hand
 * change to a creature they do not own reaches the DM's tab as a relay (utils/tableRelay). At a table run by hand the DM's
 * tab writes the token. In a fight the TABLE runs that write went to the token only — the fight never heard of it, and the
 * next mirror pass painted the fight's numbers back (or the relay waited, unlanded, until the fight ended: the DM's relay
 * watch was off for the whole fight).
 *
 * Here a relay's landing (tableRelay `relayLanding`'s action) becomes the host commands the DM's own hand sends for the
 * same change (proving/tableEngineEdits): a condition with its duration (`conditionEdit`, the picker's path — lane F1),
 * a mark or a designation with its marker, hit points and temporary hit points (`hpAfter`, `tempHpAfter` → SetHp),
 * ongoing damage, a defence bonus (`defenseBonusCommands`), a push / pull / slide square (`Place`), and a player's
 * damage request (the engine's own damage, typed, so resistances and temporary hit points count).
 * What the engine does not carry from a relay is returned as `notCarried` words — said on the DM's screen with who sent it
 * (`relayNotCarriedLine`), and logged. The DM's own hand edits (tableEngineEdits) carry hit points, conditions and defence
 * bonuses and nothing else, so attack, damage, save and speed bonuses, resistances, regeneration and next-attack riders
 * stay the DM's to keep by hand.
 * Pure: no Vue, no Firestore.
 */
import type { Combatant, Command } from '@heroic4e/shared/combat/types.js';
import { relayLanding, type RelayAction } from '../utils/tableRelay.js';
import { conditionEdit, hpAfter, tempHpAfter } from './tableEngineEdits.js';
import { defenseBonusCommands, engineDuration } from './tableConditions.js';

export interface FightRelayCtx {
  /** The engine creature the relay is for (the token's id is its id). */
  c: Pick<Combatant, 'id' | 'conditions' | 'hp' | 'maxHp' | 'tempHp'>;
  /** A creature's id by its name (a marker, a grabber), else null. */
  idOfName: (name: string) => string | null;
  /** Is this creature id seated in the fight? */
  inFight: (id: string) => boolean;
}

export interface FightRelayOut { commands: Command[]; notCarried: string[] }

type TurnDuration = 'saveEnds' | 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'untilEndOfThisTurn' | 'encounter' | string;

/** The table's duration for a relayed effect (landEffectRelay's reading), for conditionEdit. */
export function relayDuration(d: TurnDuration, whose: string | null): { type: string; whose?: string } {
  if ((d === 'untilEndOfNextTurn' || d === 'untilStartOfNextTurn') && whose) return { type: d, whose };
  // "until the end of your turn" — the sender's next-turn clock, counted this round (0.8.365 lane R2 item 8).
  if (d === 'untilEndOfThisTurn' && whose) return { type: 'untilEndOfNextTurn', whose };
  if (d === 'saveEnds') return { type: 'saveEnds' };
  return { type: 'encounter' };
}

const DEFENSE_KEYS = new Set(['all', 'ac', 'fortitude', 'reflex', 'will']);

/** The host commands that land one relay action in the fight. */
export function relayFightCommands(a: RelayAction, ctx: FightRelayCtx): FightRelayOut {
  const { c, idOfName, inFight } = ctx;
  const out: FightRelayOut = { commands: [], notCarried: [] };
  const on = (id: string, source: string | null, d: { type: string; whose?: string } | null) =>
    out.commands.push(...conditionEdit(c, id, true, idOfName, source, d, inFight));
  switch (a.kind) {
    case 'designate': on(a.conditionId, a.source, null); break;
    case 'move': out.commands.push({ type: 'Place', actorId: 'host', targetId: c.id, pos: { x: a.x, y: a.y, elev: 0 } } as Command); break;
    case 'temp-hp': out.commands.push({ type: 'SetHp', actorId: 'host', targetId: c.id, hp: c.hp, tempHp: tempHpAfter(c.tempHp, a.amount, false) }); break;
    case 'heal': { const n = hpAfter(c, 'heal', a.amount); out.commands.push({ type: 'SetHp', actorId: 'host', targetId: c.id, hp: n.hp, tempHp: n.tempHp }); break; }
    case 'add-condition': on(a.conditionId, a.source, relayDuration(a.duration, a.whose)); break;
    case 'remove-condition':
    case 'remove-effect': out.commands.push(...conditionEdit(c, a.conditionId, false)); break;
    case 'add-effect': {
      const d = relayDuration(a.duration, a.whose);
      for (const id of a.conditions ?? []) on(id, a.source, d);
      // A named effect with only numbers on defences is the engine's power bonus; otherwise it goes in as the condition
      // (an engine condition) or the noted chip by its name, as the DM's picker sends it.
      const bonusKeys = Object.keys(a.bonuses ?? {});
      const defenceKeys = bonusKeys.filter(k => DEFENSE_KEYS.has(k));
      const defenceOnly = bonusKeys.length > 0 && defenceKeys.length === bonusKeys.length;
      // 0.8.367 (lane C follow-up): the defence numbers go in whenever the effect has any (the DM hand's own path), beside
      // the effect's chip when it carries other numbers too — they had been dropped with the rest.
      if (defenceKeys.length) {
        const defence = Object.fromEntries(defenceKeys.map(k => [k, a.bonuses![k]]));
        out.commands.push(...defenseBonusCommands(c.id, defence, engineDuration(d, false, c.id, inFight), 'by hand'));
      }
      if (!defenceOnly) on(a.conditionId, a.source, d);
      if (a.ongoing && a.ongoing.amount > 0) {
        out.commands.push({ type: 'ApplyEffect', actorId: 'host', targetId: c.id, label: 'by hand',
          effect: { kind: 'ongoing', amount: Math.floor(a.ongoing.amount), type: a.ongoing.type && a.ongoing.type !== 'untyped' ? a.ongoing.type : 'untyped', who: 'target' } } as Command);
      }
      for (const k of bonusKeys) if (!DEFENSE_KEYS.has(k)) out.notCarried.push(`${k} ${a.bonuses![k] > 0 ? '+' : ''}${a.bonuses![k]}`);
      for (const k of Object.keys(a.resist ?? {})) out.notCarried.push(`resist ${k} ${a.resist![k]}`);
      if (a.regeneration) out.notCarried.push(`regeneration ${a.regeneration}`);
      if (a.nextAttack) out.notCarried.push('a next-attack rider');
      break;
    }
  }
  return out;
}

/** A player's damage request on one target (apply-damage relay) → the engine's own damage, typed. */
export function relayDamageCommand(targetId: string, amount: number, damageType: string | null | undefined, sourceId: string | null): Command | null {
  const n = Math.max(0, Math.floor(amount));
  if (!n) return null;
  const type = damageType && damageType !== 'untyped' ? damageType.split(/[\s,/]+/).filter(Boolean) : [];
  return { type: 'ApplyEffect', actorId: 'host', targetId, label: 'by hand', ...(sourceId ? { sourceId } : {}),
    effect: { kind: 'damage', damage: { flat: n, type, auto: true }, who: 'target' } } as Command;
}

/** The relay checks (tableRelay `relayLanding`) for a creature the fight seats: as at any table, except that a
 *  character's temporary hit points land too — in a fight the table runs the fight holds a hero's numbers, not its player's
 *  live sheet (the engine writes the sheet back when the fight ends). */
export function fightRelayLanding(
  p: Parameters<typeof relayLanding>[0], tokens: Parameters<typeof relayLanding>[1], grid?: Parameters<typeof relayLanding>[2],
): ReturnType<typeof relayLanding> {
  const list = p.kind === 'temp-hp' ? tokens.map(t => (t.id === p.tokenId ? { ...t, characterId: null } : t)) : tokens;
  return relayLanding(p, list, grid);
}

/** 0.8.367 (lane C follow-up): the line the DM's screen shows for what a relay's effect brings that the fight does not carry. */
export function relayNotCarriedLine(creature: string, sender: string, what: string, notCarried: readonly string[]): string {
  return `${creature}: ${sender}'s ${what} — the fight does not carry ${notCarried.join(', ')}. Keep ${notCarried.length === 1 ? 'it' : 'them'} by hand.`;
}

// ── 0.8.367 (lane C fix round, the verifier's item 1): a player's by-hand change from the manual floor ────────────────
/** What a player's by-hand change (PlayableNotesPanel's "By hand" floor) becomes as a relay to the DM's table, when the
 *  creature is not the player's own and the engine will not take it from a seat (a condition or a mark on a monster,
 *  damage to it — "ask the DM"). The DM tab running the fight lands it in the fight (landRelayInFight / approveTableApply),
 *  as it lands a relay at a by-hand table. `none`: a change the relay does not carry (a bonus, forced movement) — the
 *  player is told to ask the DM. */
export type ManualRelayPlan =
  | { kind: 'effect'; conditionId: string; duration: 'saveEnds' | 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter'; words: string }
  | { kind: 'damage'; amount: number; damageType: string | null; words: string }
  | { kind: 'heal'; amount: number; words: string }
  | { kind: 'temp-hp'; amount: number; words: string }
  | { kind: 'none'; words: string };

type ManualEffect = { kind: string; condition?: string; duration?: unknown; damage?: { flat?: number; type?: string[] }; amount?: number; tempHp?: number };

const RELAY_CONDITIONS = new Set(['blinded', 'dazed', 'deafened', 'dominated', 'grabbed', 'helpless', 'immobilized', 'marked', 'petrified', 'prone', 'restrained',
  'slowed', 'stunned', 'surprised', 'unconscious', 'weakened', 'insubstantial', 'invisible']);

/** The floor's clock word as a relay's duration ("eont" → until the end of your next turn …). */
export function manualRelayDuration(d: unknown): 'saveEnds' | 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter' {
  if (d === 'saveEnds') return 'saveEnds';
  if (d === 'eont' || d === 'thisTurn') return 'untilEndOfNextTurn';
  if (d === 'sont') return 'untilStartOfNextTurn';
  return 'encounter';
}

export function manualRelayPlan(effect: ManualEffect): ManualRelayPlan {
  switch (effect.kind) {
    case 'knockProne': return { kind: 'effect', conditionId: 'prone', duration: 'encounter', words: 'prone' };
    case 'mark': return { kind: 'effect', conditionId: 'marked', duration: manualRelayDuration(effect.duration), words: 'marked' };
    case 'condition': {
      const c = effect.condition ?? '';
      return RELAY_CONDITIONS.has(c)
        ? { kind: 'effect', conditionId: c, duration: manualRelayDuration(effect.duration), words: c }
        : { kind: 'none', words: c || 'that condition' };
    }
    case 'damage': {
      const n = Math.max(0, Math.floor(effect.damage?.flat ?? 0));
      const type = (effect.damage?.type ?? []).join(' ') || null;
      return n ? { kind: 'damage', amount: n, damageType: type, words: `${n}${type ? ` ${type}` : ''} damage` } : { kind: 'none', words: 'no damage' };
    }
    case 'heal':
      if (effect.tempHp) return { kind: 'temp-hp', amount: Math.floor(effect.tempHp), words: `${Math.floor(effect.tempHp)} temporary hit points` };
      if (effect.amount) return { kind: 'heal', amount: Math.floor(effect.amount), words: `${Math.floor(effect.amount)} hit points of healing` };
      return { kind: 'none', words: 'that healing' };
    case 'push': case 'pull': case 'slide': return { kind: 'none', words: `the ${effect.kind}` };
    default: return { kind: 'none', words: 'that change' };
  }
}

/** A creature's state as this seat's view shows it — compared before and after a relay lands, to say it landed. */
export function relayLandedSignature(c: { hp?: number; tempHp?: number; wound?: string; bloodied?: boolean; conditions?: Array<{ kind: string; label?: string }>; marks?: unknown } | null | undefined): string {
  if (!c) return '';
  return [c.hp ?? '', c.tempHp ?? '', c.wound ?? '', c.bloodied ? 1 : 0, (c.conditions ?? []).map(x => `${x.kind}:${x.label ?? ''}`).sort().join(','), JSON.stringify(c.marks ?? null)].join('|');
}
