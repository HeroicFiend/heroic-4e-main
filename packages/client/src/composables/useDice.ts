/**
 * useDice — client-side dice rolling with optional Firestore persistence.
 *
 * Supports: XdY, XdYkhZ (keep highest), XdYklZ (keep lowest), +/- chains.
 * Examples: "1d20+5", "2d6+3", "4d6kh3", "1d20+1d6+2"
 */

import { ref } from 'vue';
import { serverTimestamp } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { saveDiceRoll, watchDiceRolls, newDiceRollId } from '../firebaseCampaigns.js';
import type { FirestoreDiceRoll } from '@heroic4e/shared';

/** 0.8.347 (qqtX1gzFz9A8cDC9kJ6g — "dice rolling twice"): the shared-log ids of rolls THIS client already
 *  tumbled on screen before writing them (a resolved attack animates its d20s and damage, then saves them). The log's
 *  echo of those ids must not tumble them a second time. Module-wide, so every reader of the log sees one set. */
const locallyShown = new Set<string>();
function noteLocallyShown(id: string): void {
  locallyShown.add(id);
  if (locallyShown.size > 400) {
    const oldest = locallyShown.values().next().value;
    if (oldest) locallyShown.delete(oldest);
  }
}

export interface DieResult {
  value: number;
  dropped: boolean;
}

export interface RollGroup {
  dice: DieResult[];
  sides: number;
  modifier: number;
  subtotal: number;
}

export interface RollResult {
  expression: string;
  groups: RollGroup[];
  results: number[];  // all kept die values (flat)
  total: number;
  label: string | null;
  timestamp: number;
  /** True if the first d20 in the expression rolled a natural 20. */
  isCritical: boolean;
  /** True if the first d20 in the expression rolled a natural 1. */
  isFumble: boolean;
  /** Local history only: rolls that never reach the shared `dice` log. 'dm' = a "Roll to DM" (posted as a roll
   *  message into the DM conversation instead); 'local' = a hidden attacker's roll, kept on the resolving DM's
   *  screen. Every member reads the dice log, so nothing private is written there (the rules refuse isPrivate). */
  privateTo?: 'dm' | 'local';
  /** A "Roll to DM"'s delivery, for the roller's history ("sent to DM"). */
  privateState?: 'sending' | 'sent' | 'failed';
  /** Identifies a private local roll so its delivery state can be updated. */
  localId?: string;
}

// ── Parser ──────────────────────────────────────────────────

function rollDie(sides: number): number {
  return Math.floor(Math.random() * sides) + 1;
}

export function parseDiceExpression(expr: string): RollResult {
  const normalized = expr.replace(/\s+/g, '').toLowerCase();
  const groups: RollGroup[] = [];

  const parts = normalized.replace(/^([^+-])/, '+$1').match(/[+-][^+-]*/g) ?? [];

  for (const part of parts) {
    const sign = part[0] === '-' ? -1 : 1;
    const body = part.slice(1);

    const diceMatch = body.match(/^(\d*)d(\d+)(?:k([hl])(\d+))?$/);
    if (diceMatch) {
      const count = Math.min(parseInt(diceMatch[1] || '1', 10), 100);
      const sides = Math.min(parseInt(diceMatch[2], 10), 10000);
      const keepDir = diceMatch[3] as 'h' | 'l' | undefined;
      const keepCount = diceMatch[4] ? Math.min(parseInt(diceMatch[4], 10), count) : null;

      const dice: DieResult[] = Array.from({ length: count }, () => ({
        value: rollDie(sides),
        dropped: false,
      }));

      if (keepDir && keepCount !== null) {
        const indexed = dice.map((d, i) => ({ d, i }));
        const sorted = [...indexed].sort((a, b) =>
          keepDir === 'h' ? b.d.value - a.d.value : a.d.value - b.d.value,
        );
        const keepIndices = new Set(sorted.slice(0, keepCount).map(x => x.i));
        dice.forEach((d, i) => { d.dropped = !keepIndices.has(i); });
      }

      const subtotal = sign * dice.filter(d => !d.dropped).reduce((s, d) => s + d.value, 0);
      groups.push({ dice, sides, modifier: 0, subtotal });
    } else {
      const flat = parseInt(body, 10);
      if (!isNaN(flat)) {
        groups.push({ dice: [], sides: 0, modifier: sign * flat, subtotal: sign * flat });
      }
    }
  }

  const total = groups.reduce((s, g) => s + g.subtotal, 0);
  const results = groups.flatMap(g => g.dice.filter(d => !d.dropped).map(d => d.value));

  // Detect natural 20/1 on the first d20 group
  const firstD20 = groups.find(g => g.sides === 20 && g.dice.length > 0);
  const firstD20Value = firstD20?.dice.find(d => !d.dropped)?.value ?? null;
  const isCritical = firstD20Value === 20;
  const isFumble = firstD20Value === 1;

  return { expression: normalized, groups, results, total, label: null, timestamp: Date.now(), isCritical, isFumble };
}

// ── Composable ───────────────────────────────────────────────

export interface DiceOptions {
  /** 0.8.363 (Discord Dec 1; utils/logAudience): what the players may read of a roll's name and label —
   *  a creature they know by its label is named by it; null = the roll is about a creature hidden from them and stays out
   *  of the shared log (this screen's own history keeps it). Absent = written as it is. */
  route?: (roll: { rollerName: string; label: string | null }) => { rollerName: string; label: string | null } | null;
}

export function useDice(campaignId?: string, diceOpts: DiceOptions = {}) {
  const lastRoll = ref<RollResult | null>(null);
  const rollHistory = ref<RollResult[]>([]);
  const diceLog = ref<FirestoreDiceRoll[]>([]);
  let unsubscribeDiceLog: (() => void) | null = null;

  function roll(expression: string, label?: string): RollResult {
    const result = parseDiceExpression(expression);
    result.label = label ?? null;
    lastRoll.value = result;
    rollHistory.value = [result, ...rollHistory.value].slice(0, 20);
    return result;
  }

  /** Roll and write it to the shared dice log — PUBLIC: every member reads that log. A private roll goes through
   *  rollPrivate() and a roll message instead (campaign messaging, "Roll to DM"). */
  async function rollAndSave(
    expression: string,
    opts?: { label?: string; charId?: string; displayName?: string; damageType?: string | null },
  ): Promise<RollResult> {
    const result = roll(expression, opts?.label);

    if (campaignId) {
      const user = getAuth().currentUser;
      const named = { rollerName: opts?.displayName ?? user?.displayName ?? user?.email ?? 'Unknown', label: result.label ?? null };
      const shown = user ? (diceOpts.route ? diceOpts.route(named) : named) : null;
      if (user && shown) {
        await saveDiceRoll(campaignId, {
          rollerUid: user.uid,
          rollerName: shown.rollerName,
          expression: result.expression,
          results: result.results,
          total: result.total,
          label: shown.label,
          damageType: opts?.damageType ?? null,
          // Always false: the rules refuse a private dice doc (it was readable by every member).
          isPrivate: false,
          charId: opts?.charId ?? null,
          timestamp: serverTimestamp(),
        });
      }
    }
    return result;
  }

  /**
   * A "Roll to DM": rolled here, kept in this client's history marked 'dm' / 'sending', and NEVER written to the
   * shared dice log. The caller posts it as a roll message and reports back with setPrivateState().
   */
  function rollPrivate(expression: string, label?: string): RollResult {
    const result = parseDiceExpression(expression);
    result.label = label ?? null;
    result.privateTo = 'dm';
    result.privateState = 'sending';
    result.localId = `pr-${result.timestamp}-${Math.random().toString(36).slice(2, 8)}`;
    lastRoll.value = result;
    rollHistory.value = [result, ...rollHistory.value].slice(0, 20);
    return result;
  }

  function setPrivateState(localId: string, state: NonNullable<RollResult['privateState']>): void {
    rollHistory.value = rollHistory.value.map(r => (r.localId === localId ? { ...r, privateState: state } : r));
  }

  /** Persist a roll that ALREADY happened (targeted-attack resolution rolls
   *  its own d20s/damage) into the shared dice log + local history, without
   *  re-rolling. `expression`/`total` overrides let situational modifiers
   *  (cover −2, CA +2) show the effective numbers the table actually used.
   *  `localOnly` (a hidden attacker's rolls): this client's history only, no
   *  shared write — the dice log can't hold anything private any more. */
  async function saveResult(
    result: RollResult,
    opts?: {
      label?: string; charId?: string; displayName?: string; localOnly?: boolean;
      damageType?: string | null; expression?: string; total?: number;
      /** The caller already animated this roll here — the shared log's echo of it is not tumbled again. */
      shownLocally?: boolean;
    },
  ): Promise<void> {
    const entry: RollResult = {
      ...result,
      expression: opts?.expression ?? result.expression,
      total: opts?.total ?? result.total,
      label: opts?.label ?? result.label,
      ...(opts?.localOnly ? { privateTo: 'local' as const } : {}),
    };
    rollHistory.value = [entry, ...rollHistory.value].slice(0, 20);
    if (opts?.localOnly) return;
    if (!campaignId) return;
    const user = getAuth().currentUser;
    if (!user) return;
    let id: string | undefined;
    if (opts?.shownLocally) {
      id = newDiceRollId(campaignId);
      noteLocallyShown(id);
    }
    await saveDiceRoll(campaignId, {
      rollerUid: user.uid,
      rollerName: opts?.displayName ?? user.displayName ?? user.email ?? 'Unknown',
      expression: entry.expression,
      results: entry.results,
      total: entry.total,
      label: entry.label,
      damageType: opts?.damageType ?? null,
      isPrivate: false,
      charId: opts?.charId ?? null,
      timestamp: serverTimestamp(),
    }, id);
  }

  function watchLog(maxEntries = 30) {
    if (!campaignId) return;
    unsubscribeDiceLog?.();
    unsubscribeDiceLog = watchDiceRolls(campaignId, maxEntries, (rolls) => {
      diceLog.value = rolls;
    });
  }

  function stopWatchLog() {
    unsubscribeDiceLog?.();
    unsubscribeDiceLog = null;
  }

  // Quick-roll helpers
  function d(sides: number, opts?: { label?: string; modifier?: number }) {
    const mod = opts?.modifier ?? 0;
    const expr = mod === 0 ? `1d${sides}` : mod > 0 ? `1d${sides}+${mod}` : `1d${sides}${mod}`;
    return rollAndSave(expr, { label: opts?.label });
  }

  return { lastRoll, rollHistory, diceLog, roll, rollAndSave, rollPrivate, setPrivateState, saveResult, watchLog, stopWatchLog, d, locallyShown };
}
