/**
 * 0.8.351 (lane O-CONJ-C): a card that makes an act of its target PROVOKE for a while — the `provokes` condition
 * (engine/provokingActs.ts). Read out of the card's notes (the effect grammar left each sentence whole), onto the line it
 * was printed in, for the plain shapes only:
 *
 *   [Until <clock>,] the target provokes (an) opportunity attack(s) [from you | from your allies | from you and your allies]
 *     (whenever | when | if) it <acts> [before the end of your next turn | on its next turn | …] [(save ends)]
 *       — Conquering Blow, Keep It Down, Sundered Bravery, Demand Obedience, Opportunistic Shove, Weapon Master's Strike,
 *         Vertigo, Ponderous Strike, Eternal Vigilance, Hounding Beast, Disabling Missile
 *   [Until <clock>,] (whenever | if) the target <acts> [<clock>], (it | that action) provokes (an) opportunity attack(s)
 *     [from …] [for doing so]
 *       — Warning Strike, Divine Retribution, Mountainfall Stomp, Might of the Ogre ("and if it stands up …")
 *
 * <acts>: stands up (from prone); shifts; attacks; makes close attacks; makes melee attacks; makes an attack that does not
 * include you as a target — joined by "or". A sentence with no clock, or with an act the engine does not watch
 * (teleporting, hitting or missing you), stays a note.
 */
import type { DurationWord, Effect, PowerDef, ProvokeAct } from '../types.js';

type From = 'any' | 'source' | 'sourceAllies' | 'sourceAndAllies';

const CLOCK_HEAD: Record<string, DurationWord> = {
  'the end of your next turn': 'eont',
  'the start of your next turn': 'sont',
  'the end of the encounter': 'encounter',
  'the end of your turn': 'thisTurn',
};
const CLOCK_TAIL: Array<[RegExp, DurationWord]> = [
  [/\s+(?:before|until) the end of your next turn$/i, 'eont'],
  [/\s+(?:before|until) the start of your next turn$/i, 'sont'],
  [/\s+(?:on|during) its next turn$/i, 'eotnt'],
  [/\s+until the end of the encounter$/i, 'encounter'],
];

const FROM = String.raw`(?:\s+from\s+(you and your allies|you|your allies))?`;
const OA = String.raw`provokes?\s+(?:an\s+)?opportunity\s+attacks?`;

/** "stands up or shifts", "shifts or makes an attack that does not include you as a target" → the acts; null = an act
 *  the engine does not watch is named. */
function readActs(text: string): ProvokeAct[] | null {
  const parts = text.trim().replace(/^(?:it|the target)\s+/i, '').split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map(x => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const acts: ProvokeAct[] = [];
  for (const raw of parts) {
    const t = raw.replace(/^(?:it|the target)\s+/i, '').toLowerCase();
    if (/^(?:stands?|standing) up(?: from (?:being )?prone)?$|^attempts to stand(?: up)?$/.test(t)) acts.push('standUp');
    else if (/^shift(?:s|ing)?$/.test(t)) acts.push('shift');
    else if (/^(?:makes?|making|uses?|using) (?:an? )?(?:attack|attack power)s? that (?:does|do)(?:n't| not) include you as (?:a|the|one of its) targets?$/.test(t)) acts.push('attackNotSource');
    else if (/^(?:makes?|making) (?:a )?close attacks?$/.test(t)) acts.push('closeAttack');
    else if (/^(?:makes?|making) (?:a )?melee attacks?$/.test(t)) acts.push('meleeAttack');
    else if (/^(?:attacks|attacking|makes? (?:an )?attacks?|making (?:an )?attacks?)$/.test(t)) acts.push('attack');
    else return null;
  }
  return [...new Set(acts)];
}

const fromOf = (w: string | undefined): From => !w ? 'any' : /and your allies/i.test(w) ? 'sourceAndAllies' : /^your allies$/i.test(w) ? 'sourceAllies' : 'source';

/** Read one sentence; null when it is not one of the plain shapes. */
export function readProvokesSentence(sentence: string): { acts: ProvokeAct[]; from: From; duration: DurationWord } | null {
  let s = sentence.trim().replace(/\.$/, '').replace(/^(?:and|then)\s+/i, '').trim();
  let duration: DurationWord | null = null;
  const save = /\s*\(save ends\)$/i.exec(s);
  if (save) { duration = 'saveEnds'; s = s.slice(0, save.index); }
  const head = /^until (the end of your next turn|the start of your next turn|the end of the encounter|the end of your turn),?\s+/i.exec(s);
  if (head) { duration = CLOCK_HEAD[head[1].toLowerCase()] ?? duration; s = s.slice(head[0].length); }
  const tailClock = (text: string): { text: string; clock: DurationWord | null } => {
    for (const [re, w] of CLOCK_TAIL) { const m = re.exec(text); if (m) return { text: text.slice(0, m.index), clock: w }; }
    return { text, clock: null };
  };
  // A: the target provokes … (whenever|when|if) it <acts> [clock]
  const a = new RegExp(String.raw`^(?:the target|it)\s+${OA}${FROM}\s+(?:whenever|when|if)\s+(.+)$`, 'i').exec(s);
  if (a) {
    const t = tailClock(a[2]);
    const acts = readActs(t.text);
    const clock = t.clock ?? duration;
    if (!acts || !clock) return null;
    return { acts, from: fromOf(a[1]), duration: clock };
  }
  // B: (whenever|if|when) the target <acts> [clock], (it|that action) provokes … [from …] [for doing so]
  const b = new RegExp(String.raw`^(?:whenever|if|when)\s+(?:the target|it|the opponent)\s+(.+?),\s+(?:it|that action|the target)\s+${OA}${FROM}(?:\s+for doing so)?$`, 'i').exec(s);
  if (b) {
    const t = tailClock(b[1]);
    const acts = readActs(t.text);
    const clock = t.clock ?? duration;
    if (!acts || !clock) return null;
    return { acts, from: fromOf(b[2]), duration: clock };
  }
  return null;
}

/** Read the sentences out of the card's notes onto the line each was printed in. Mutates `def` and `notes`. */
export function refineProvokesWhen(def: PowerDef, notes: string[]): void {
  const lines: Array<{ key: 'hit' | 'miss' | 'effect'; text: string | undefined }> = [
    { key: 'hit', text: def.text?.hit }, { key: 'effect', text: def.text?.effect }, { key: 'miss', text: def.text?.miss },
  ];
  for (const n of [...notes]) {
    const read = readProvokesSentence(n);
    if (!read) continue;
    const probe = n.trim().replace(/\.$/, '').toLowerCase();
    const where = lines.find(l => (l.text ?? '').toLowerCase().includes(probe))?.key ?? 'hit';
    const effect: Effect = { kind: 'condition', condition: 'provokes', duration: read.duration, who: 'target', data: { provokes: { acts: read.acts, from: read.from } } };
    (where === 'hit' ? def.hit : where === 'miss' ? def.miss : def.effect).push(effect);
    notes.splice(notes.indexOf(n), 1);
    if (def.notAutomated) {
      def.notAutomated = def.notAutomated.filter(x => x !== n);
      if (!def.notAutomated.length) delete def.notAutomated;
    }
  }
}
