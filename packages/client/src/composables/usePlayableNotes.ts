/**
 * Playable notes, step 2 (plans/proving-grounds/PLAYABLE-NOTES-PLAN.md): the lines the delve could not automate for
 * the viewer's own creatures, as they happen, each with the by-hand offers `suggestFromNote` reads from its words.
 *
 * A note arrives with the engine's `NotAutomated` event — when the power resolves, when its trigger fires, at the
 * boundary the engine noticed — so it appears when it matters, not in the Start summary. The power's targets come
 * from the `PowerUsed` event that preceded it. Applying an offer is the existing `ApplyEffect` command with the
 * power's user as its source and the label "by hand: <power>" (the host lets a seat apply to itself, to its own
 * power's targets, or a helpful effect to its side; the DM applies anything).
 *
 * Lines are kept per USE (`useKey`): the panel shows one entry per use with its lines inside, and keeps the last few
 * uses — a card that prints seven descriptive sentences (Wild Shape) takes one entry, not the whole panel.
 */
import { ref } from 'vue';
import { suggestFromNote, withClock, type NoteSuggestion } from '@heroic4e/shared/combat/noteSuggestions.js';
import { isNoPlayEffect, noteFamilyOf } from '@heroic4e/shared/combat/families.js';
import type { Command, DurationWord, Effect, EncounterEvent, PlayerView } from '@heroic4e/shared/combat/types.js';

export interface PlayableNote {
  id: string;
  /** The use the line belongs to (one panel entry per use); `manual:<actor>` for "By hand…" itself. */
  useKey: string;
  actorId: string;
  actorName: string;
  /** The power the line belongs to ('' when the engine's note named none). */
  powerName: string;
  text: string;
  offers: NoteSuggestion[];
  /** The creatures the power's use targeted. */
  targetIds: string[];
}

export interface RecipientChoice { id: string; name: string; suggested: boolean }

/** How many uses the panel keeps (newest first). */
const MAX_USES = 4;

export function usePlayableNotes(deps: {
  onEvents: (cb: (events: EncounterEvent[], v: PlayerView) => void) => () => void;
  /** The combatants this viewer plays (a seat's hero; the DM's monsters). */
  mine: () => ReadonlySet<string>;
}) {
  const notes = ref<PlayableNote[]>([]);
  const lastUse = new Map<string, { powerId: string; powerName: string; targetIds: string[] }>();
  const useSeq = new Map<string, number>();
  let seq = 0;

  /** Add a line: after the lines of its own use (reading order), or as the newest use; then keep the last few uses. */
  function place(note: PlayableNote): void {
    // The same line from the same creature replaces its older copy (a power used twice shows once, newest).
    const rest = notes.value.filter(n => !(n.actorId === note.actorId && n.text === note.text && n.useKey !== note.useKey));
    const at = rest.map(n => n.useKey).lastIndexOf(note.useKey);
    const next = at >= 0 ? [...rest.slice(0, at + 1), note, ...rest.slice(at + 1)] : [note, ...rest];
    const keep = [...new Set(next.map(n => n.useKey))].slice(0, MAX_USES);
    notes.value = next.filter(n => keep.includes(n.useKey));
  }

  const stop = deps.onEvents((events, v) => {
    for (const e of events) {
      const b = e.body;
      if (b.type === 'PowerUsed') {
        lastUse.set(b.combatantId, { powerId: b.powerId, powerName: b.powerName, targetIds: [...b.targetIds] });
        useSeq.set(b.combatantId, (useSeq.get(b.combatantId) ?? 0) + 1);
        continue;
      }
      if (b.type !== 'NotAutomated' || !b.combatantId || !deps.mine().has(b.combatantId)) continue;
      // The party's lines only: the host's seat also controls every monster, and a monster's unread line is the
      // brain's and the DM's business (a solo player hosting a practice delve would see the monsters' card text).
      if (v.combatants.find(c => c.id === b.combatantId)?.side !== 'party') continue;
      // A line the residual policy classifies as no play effect — a rule the engine already enforces, a change of form
      // the delve does not model, flavor — is accounted, not a gap: there is nothing to apply by hand.
      if (isNoPlayEffect(noteFamilyOf(b.text))) continue;
      const use = lastUse.get(b.combatantId);
      const same = use && (!b.powerId || b.powerId === use.powerId) ? use : null;
      const powerName = same?.powerName ?? '';
      const useKey = `${b.combatantId}:${b.powerId ?? ''}:${useSeq.get(b.combatantId) ?? 0}`;
      const offers = suggestFromNote(b.text, powerName ? { sourceLabel: powerName } : {});
      // A sentence the compiler split from the one before it ("…gains resistance to all damage until the end of your
      // next turn." + "The resistance equals your Constitution modifier.") reads whole when the two are joined: when
      // the joined text offers more than the two did apart, they become one line.
      const prev = [...notes.value].reverse().find(n => n.useKey === useKey);
      if (prev) {
        const joined = `${prev.text.replace(/\.?\s*$/, '.')} ${b.text}`;
        const both = suggestFromNote(joined, powerName ? { sourceLabel: powerName } : {});
        if (both.length > prev.offers.length + offers.length) {
          prev.text = joined;
          prev.offers = both;
          notes.value = [...notes.value];
          continue;
        }
      }
      place({
        id: `pn${++seq}`, useKey, actorId: b.combatantId,
        actorName: v.combatants.find(c => c.id === b.combatantId)?.name ?? '',
        powerName, text: b.text, offers, targetIds: same?.targetIds ?? [],
      });
    }
  });

  /** Step 4: the manual floor on its own (the hero panel's "By hand…") — no line, no offer; the player picks the
   *  creature and the change. One per creature at a time. */
  function openManual(actorId: string, actorName: string, targetIds: string[] = []): void {
    const useKey = `manual:${actorId}`;
    const open = notes.value.find(n => n.useKey === useKey);
    // 0.8.367 (lane C fix round): "By hand… on <creature>" from the Targets panel opens the floor for the hero acting,
    // aimed at that creature (it had opened with the creature as the actor: "Kobold 1 (you)", refused as not your seat).
    // A floor already open for this hero is aimed again at the new creature.
    if (open) {
      if (targetIds.length && open.targetIds.join() !== targetIds.join()) { dismiss(useKey); } else return;
    }
    place({ id: `pn${++seq}`, useKey, actorId, actorName, powerName: '', text: '', offers: [], targetIds: [...targetIds] });
  }

  /** Dismiss one use's entry (every line of it). */
  function dismiss(useKey: string): void {
    notes.value = notes.value.filter(n => n.useKey !== useKey);
  }

  /** Who an offer can go to: the creatures the line names first, then everyone else on the board (the host still
   *  decides whether this viewer may apply it there). */
  function recipients(note: PlayableNote, offer: NoteSuggestion, v: PlayerView | null): RecipientChoice[] {
    const all = (v?.combatants ?? []).filter(c => c.kind !== 'object' && c.wound !== 'dead');
    const actor = all.find(c => c.id === note.actorId);
    // 0.8.348 (P-PRINT; 0.8.330, Mark of the Vigilante): a mark is never yours to wear — the engine refuses
    // "a creature cannot mark itself", and a Personal card's only target is its user, so the list led with the hero.
    // A mark lists everyone but the marker, the enemies first.
    const marks = isMarkEffect(offer.effect);
    const live = marks ? all.filter(c => c.id !== note.actorId) : all;
    const namedIds = offer.to === 'self' ? [note.actorId]
      : offer.to === 'targets' ? note.targetIds
        : offer.to === 'ally' ? live.filter(c => actor && c.side === actor.side && c.id !== note.actorId).map(c => c.id)
          : [];
    const named = new Set<string>(marks && !namedIds.some(id => id !== note.actorId)
      ? live.filter(c => actor && c.side !== actor.side).map(c => c.id)
      : namedIds);
    const first = live.filter(c => named.has(c.id));
    const rest = live.filter(c => !named.has(c.id));
    const label = (c: { id: string; name: string }) => (c.id === note.actorId ? `${c.name} (you)` : c.name);
    return [...first.map(c => ({ id: c.id, name: label(c), suggested: true })), ...rest.map(c => ({ id: c.id, name: label(c), suggested: false }))];
  }

  /** A mark (or the marked condition) — the effect no creature may put on itself. */
  function isMarkEffect(e: Effect | undefined): boolean {
    return !!e && (e.kind === 'mark' || (e.kind === 'condition' && (e as { condition?: string }).condition === 'marked'));
  }

  /** The command for one offer on one creature. `asHost`: the DM applies it (any creature). */
  function command(note: PlayableNote, offer: NoteSuggestion, targetId: string, clock: DurationWord | null, asHost: boolean): Command {
    return {
      type: 'ApplyEffect',
      actorId: asHost ? 'host' : note.actorId,
      targetId,
      effect: offer.needsClock && clock ? withClock(offer, clock) : offer.effect,
      sourceId: note.actorId,
      label: `by hand: ${note.powerName || 'a noted line'}`,
    };
  }

  return { notes, dismiss, recipients, command, openManual, stop };
}
