/**
 * 0.8.351 (lane O-CONJ-A — 9nSCH171vRGEqjICQaGR; owed from 0.8.348): a hit that UNLOCKS a named follow-up
 * card against its target for a while —
 *
 *   Fire Hawk, Hit: "1d8 + Wisdom modifier fire damage. Until the start of your next turn, you can use the Fire Hawk
 *   Attack against the target."
 *
 * The follow-up card (Fire Hawk Attack: Opportunity Action, Ranged 10, Trigger "The target takes any action that can
 * provoke opportunity attacks") prints the event; the parent prints the clock and whom "the target" is. The sentence
 * compiles to a `grantTrigger` naming the card (`fromCard`): when the hit lands, the engine binds the CARD'S OWN trigger
 * to this target and grants it to the user on this clock (engine/provokeFollowUps.ts `fromCardTrigger`). The trigger
 * here is only a placeholder carrying the label; a card the bar does not have, or one whose trigger the engine does
 * not take, is said in the log when the hit lands rather than granted.
 *
 * Read only for the plain shape: "Until <the start|the end> of your next turn, you can use (the) <Card> (power) against
 * the target." Anything else stays a note.
 */
import type { DurationWord, Effect, PowerDef } from '../types.js';

const UNLOCK = /^until (the start of your next turn|the end of your next turn|the end of your turn),?\s+you can use (?:the )?(?:power )?([A-Z][A-Za-z' -]*?)(?: power)? against the target\.?$/i;

const CLOCK: Record<string, DurationWord> = {
  'the start of your next turn': 'sont',
  'the end of your next turn': 'eont',
  'the end of your turn': 'thisTurn',
};

/** Read the unlock sentence out of the card's notes onto the line it was printed in. Mutates `def` and `notes`. */
export function refineFollowUpGrants(def: PowerDef, notes: string[]): void {
  const lines: Array<{ key: 'hit' | 'miss' | 'effect'; text: string | undefined }> = [
    { key: 'hit', text: def.text?.hit }, { key: 'effect', text: def.text?.effect }, { key: 'miss', text: def.text?.miss },
  ];
  const read = (n: string): RegExpExecArray | null => UNLOCK.exec(n.trim());
  for (const n of [...notes]) {
    const m = read(n);
    if (!m) continue;
    const clock = CLOCK[m[1].toLowerCase()];
    const card = m[2].trim();
    if (!clock || !card || card.toLowerCase() === def.name.trim().toLowerCase()) continue;
    const where = lines.find(l => (l.text ?? '').toLowerCase().includes(n.trim().replace(/\.$/, '').toLowerCase()))?.key ?? 'hit';
    const grant: Effect = {
      kind: 'grantTrigger', fromCard: card, duration: clock,
      trigger: { when: 'enemyProvokes', actionCost: 'opportunity', then: { usePower: card }, label: card },
    };
    const list = where === 'hit' ? def.hit : where === 'miss' ? def.miss : def.effect;
    list.push(grant);
    notes.splice(notes.indexOf(n), 1);
    if (def.notAutomated) {
      def.notAutomated = def.notAutomated.filter(x => x !== n);
      if (!def.notAutomated.length) delete def.notAutomated;
    }
  }
}
