/**
 * 0.8.353 (lane O-MOVE-HEADS — the provoke sentences O-CONJ-C left as notes; prod text re-read 2026-11-06 from
 * the live site's /api/entries). Run after readers/provokesWhen-1105.ts (`refineProvokesWhen`) on a hero card, and over a monster
 * power's notes (`refineMonsterProvokes1106`). Each reading lands a `provokes` condition (engine/provokingActs.ts, widened by
 * engine/provokingActs1106.ts):
 *
 *  Viper's Strike (08166591…, Warlord Attack 1): "If the target shifts before the start of your next turn, it provokes an
 *    opportunity attack from an ally of your choice." — from 'allyOfChoice' (the source's pick as the shift provokes).
 *    The same sentence on Ghesh's (MME p.142) and Gharash Vren's (H3 p.22) Viper's Strike, "… of Ghesh's next turn … from an
 *    ally of Ghesh's choice", "… before the end of Gharash Vren's next turn … from an ally of Vren's choice".
 *  Bond of Foresight (a0a4a550…, Avenger Attack 5): "When the target hits or misses you or shifts, the target provokes an
 *    opportunity attack from you (save ends)." — acts 'attackSource' + 'shift'.
 *  Disorienting Strike (23a686b1…, Herald of Madness Attack 11): "The target and any enemy who starts its turn adjacent to the
 *    target provoke opportunity attacks from you when shifting or teleporting. This effect lasts until the end of your next
 *    turn." — the target's half ('shift' + 'teleport'); the creatures that start a turn beside it stay by hand.
 *  Thug's Trick (35614cdd…): "Until the end of your next turn, enemies you flank provoke opportunity attacks from you if they
 *    shift." — on the user, `holder: 'flanked'`.
 *  Fell the Foe (12060913…): "The attack knocks the foe prone, in addition to its normal effects. Until the end of your next
 *    turn, if the opponent attempts to stand, it provokes an opportunity attack from you if you are adjacent to the target."
 *  Sly Gambit (b5b82a10…): "Until the end of your next turn, either you gain a +4 power bonus to AC, or the target provokes
 *    opportunity attacks when shifting or making melee attacks." — the either/or as a `choose` (it had compiled the +4 AC
 *    unconditionally and noted the other half).
 *  Realm of Battle (2905efba…): "While within the zone, any enemy takes 5 radiant damage at the start of its turn and provokes
 *    opportunity attacks when it shifts." — the zone's start-of-turn damage is the ENEMIES' (it had ridden the zone's ally
 *    filter, so the allies took it) and the shift provokes (`ZoneEffects.shiftProvokes`).
 *  Dragotha's Curse: "the target provokes opportunity attacks when it shifts (save ends)"; Blackstar Prowler's Blackstar Charge:
 *    "When the target stands up, it provokes opportunity attacks from adjacent blackstar prowlers." (no clock: the next
 *    stand-up — `once`).
 */
import type { DurationWord, Effect, PowerDef, ProvokeAct, ConditionData } from '../types.js';
import { readProvokesSentence } from './provokesWhen-1105.js';

type Provokes = NonNullable<ConditionData['provokes']>;
interface Read { acts: ProvokeAct[]; from: Provokes['from']; duration: DurationWord; named?: string; once?: boolean; adjacentOnly?: boolean; holder?: 'flanked' }

const CLOCK: Array<[RegExp, DurationWord]> = [
  [/\s+(?:before|until) the end of your next turn$/i, 'eont'],
  [/\s+(?:before|until) the start of your next turn$/i, 'sont'],
  [/\s+until the end of the encounter$/i, 'encounter'],
];
const HEAD_CLOCK: Array<[RegExp, DurationWord]> = [
  [/^until the end of your next turn,?\s+/i, 'eont'],
  [/^until the start of your next turn,?\s+/i, 'sont'],
];

/** A monster's "<its name>'s next turn" / "<its name>'s choice" is the owner's own ("your"). */
function ownerWords(s: string, ownerName?: string): string {
  if (!ownerName) return s;
  const own = ownerName.toLowerCase().replace(/[,]/g, ' ').split(/\s+/).filter(Boolean);
  return s.replace(/\b((?:[A-Z][a-z'-]+ ){0,3}[A-Z][a-z'-]+)'s (next turn|choice)\b/g, (all, who: string, what: string) =>
    who.toLowerCase().split(/\s+/).every(w => own.includes(w)) ? `your ${what}` : all);
}

function actsOf(text: string): ProvokeAct[] | null {
  const parts = text.trim().replace(/^(?:it|the target|they)\s+/i, '').replace(/\bhits or misses you\b/i, 'attacks you')
    .split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map(x => x.trim().toLowerCase()).filter(Boolean);
  const acts: ProvokeAct[] = [];
  for (const t of parts) {
    if (/^(?:stands?|standing) up$|^attempts to stand(?: up)?$|^stands$/.test(t)) acts.push('standUp');
    else if (/^shift(?:s|ing)?$/.test(t)) acts.push('shift');
    else if (/^teleport(?:s|ing)?$/.test(t)) acts.push('teleport');
    else if (/^attacks you$/.test(t)) acts.push('attackSource');
    else if (/^(?:makes?|making) (?:a )?melee attacks?$/.test(t)) acts.push('meleeAttack');
    else return null;
  }
  return acts.length ? [...new Set(acts)] : null;
}

/** One of the 1106 sentence shapes; null when it is not one. `ownerName` = a monster's own name. */
export function readProvokesSentence1106(sentence: string, ownerName?: string): Read | null {
  let s = ownerWords(sentence.trim().replace(/\.$/, ''), ownerName).replace(/^(?:and|then)\s+/i, '').trim();
  let head: DurationWord | null = null;
  for (const [re, w] of HEAD_CLOCK) { const m = re.exec(s); if (m) { head = w; s = s.slice(m[0].length); break; } }
  let save = false;
  { const m = /\s*\(save ends\)$/i.exec(s); if (m) { save = true; s = s.slice(0, m.index); } }
  const OA = String.raw`provokes?\s+(?:an\s+)?opportunity\s+attacks?`;
  let m: RegExpExecArray | null;
  // Viper's Strike: "If the target shifts before the start of your next turn, it provokes an opportunity attack from an ally
  // of your choice."
  if ((m = new RegExp(String.raw`^(?:if|when|whenever) the target (.+?),\s+(?:it|the target) ${OA} from an ally of your choice$`, 'i').exec(s))) {
    let acts = m[1];
    let clock: DurationWord | null = head;
    for (const [re, w] of CLOCK) { const c = re.exec(acts); if (c) { clock = w; acts = acts.slice(0, c.index); break; } }
    const read = actsOf(acts);
    if (!read || !(clock ?? (save ? 'saveEnds' : null))) return null;
    return { acts: read, from: 'allyOfChoice', duration: clock ?? 'saveEnds' };
  }
  // Bond of Foresight: "When the target hits or misses you or shifts, the target provokes an opportunity attack from you
  // (save ends)."
  if ((m = new RegExp(String.raw`^(?:if|when|whenever) the target (.+?),\s+(?:it|the target) ${OA} from you$`, 'i').exec(s)) && (save || head)) {
    const read = actsOf(m[1]);
    if (!read || !read.includes('attackSource')) return null;
    return { acts: read, from: 'source', duration: save ? 'saveEnds' : head! };
  }
  // Thug's Trick: "enemies you flank provoke opportunity attacks from you if they shift"
  if (head && (m = new RegExp(String.raw`^enemies you flank provoke opportunity attacks from you (?:if|when|whenever) they (.+)$`, 'i').exec(s))) {
    const read = actsOf(m[1]);
    return read ? { acts: read, from: 'source', duration: head, holder: 'flanked' } : null;
  }
  // Fell the Foe: "if the opponent attempts to stand, it provokes an opportunity attack from you if you are adjacent to the target"
  if (head && (m = new RegExp(String.raw`^(?:if|when|whenever) the (?:opponent|target|foe) (.+?),\s+it ${OA} from you if you are adjacent to (?:the target|it|the opponent)$`, 'i').exec(s))) {
    const read = actsOf(m[1]);
    return read ? { acts: read, from: 'source', duration: head, adjacentOnly: true } : null;
  }
  // Blackstar Prowler: "When the target stands up, it provokes opportunity attacks from adjacent blackstar prowlers."
  if ((m = new RegExp(String.raw`^(?:when|the next time) the target stands up,\s+it ${OA} from adjacent ([a-z' -]+?)s?$`, 'i').exec(s))) {
    return { acts: ['standUp'], from: 'adjacentNamed', named: m[1].toLowerCase().trim(), duration: head ?? (save ? 'saveEnds' : 'encounter'), once: !head && !save };
  }
  return null;
}

/** "The target and any enemy who starts its turn adjacent to the target provoke opportunity attacks from you when shifting or
 *  teleporting." with "This effect lasts until …" after it: the target's half, and the part left by hand. */
function readSpreadSentence(sentence: string, lineText: string): { read: Read; left: string } | null {
  const m = /^the target and (any enemy who starts its turn adjacent to the target) provoke opportunity attacks from you when (.+?)\.?$/i.exec(sentence.trim());
  if (!m) return null;
  const acts = actsOf(m[2]);
  const lasts = /this effect lasts until the end of your next turn/i.test(lineText) ? 'eont' as const : null;
  if (!acts || !lasts) return null;
  return { read: { acts, from: 'source', duration: lasts }, left: `${m[1]} also provokes opportunity attacks from you when ${m[2]} — by hand` };
}

function conditionOf(r: Read, who: 'target' | 'self'): Effect {
  const provokes: Provokes = { acts: r.acts, from: r.from, ...(r.named ? { named: r.named } : {}), ...(r.once ? { once: true } : {}), ...(r.adjacentOnly ? { adjacentOnly: true } : {}), ...(r.holder ? { holder: r.holder } : {}) };
  return { kind: 'condition', condition: 'provokes', duration: r.duration, who, data: { provokes } } as Effect;
}

function dropNote(def: PowerDef, notes: string[], n: string): void {
  const i = notes.indexOf(n);
  if (i >= 0) notes.splice(i, 1);
  if (def.notAutomated) { def.notAutomated = def.notAutomated.filter(x => x !== n); if (!def.notAutomated.length) delete def.notAutomated; }
}

/** The hero card's lines (`compilePcPower`'s input), for the line a sentence sits on. */
export interface CardLines { hitLine?: string | null; effectLine?: string | null; missLine?: string | null }

/** Read the 1106 sentences out of a card's notes onto the line each was printed in. Mutates `def` and `notes`. */
export function refineProvokesWhen1106(def: PowerDef, notes: string[], lines: CardLines, ownerName?: string): void {
  const where = (n: string): 'hit' | 'effect' | 'miss' => {
    const probe = n.trim().replace(/\.$/, '').toLowerCase();
    if ((lines.effectLine ?? '').toLowerCase().includes(probe)) return 'effect';
    if ((lines.missLine ?? '').toLowerCase().includes(probe)) return 'miss';
    return 'hit';
  };
  const put = (key: 'hit' | 'effect' | 'miss', e: Effect): void => {
    (key === 'hit' ? def.hit : key === 'miss' ? def.miss : def.effect).push(e);
    // A triggered card (Fell the Foe) answers with a copy of its Effect line taken before this reader ran.
    const then = def.trigger?.then.effects;
    if (key === 'effect' && then && then !== def.effect) then.push(e);
  };
  for (const n of [...notes]) {
    const key = where(n);
    const lineText = (key === 'effect' ? lines.effectLine : key === 'miss' ? lines.missLine : lines.hitLine) ?? '';
    const spread = readSpreadSentence(n, lineText);
    if (spread) {
      put(key, conditionOf(spread.read, 'target'));
      const i = notes.indexOf(n);
      notes[i] = spread.left;
      if (def.notAutomated) def.notAutomated = def.notAutomated.map(x => x === n ? spread.left : x);
      continue;
    }
    // Fell the Foe's "The attack knocks the foe prone, in addition to its normal effects."
    if (/^the attack knocks the (?:foe|target|opponent) prone(?:,? in addition to its normal effects)?\.?$/i.test(n.trim())) {
      put(key, { kind: 'knockProne', who: 'target' } as Effect);
      dropNote(def, notes, n);
      continue;
    }
    // Sly Gambit's either/or: "either you gain a +4 power bonus to AC, or the target provokes … when shifting or making melee attacks"
    const gamble = /^the target provokes opportunity attacks when (.+?)\.?$/i.exec(n.trim());
    if (gamble && /either you gain a \+(\d+) power bonus to ac,? or the target provokes opportunity attacks when/i.test(lineText)) {
      const acts = actsOf(gamble[1]);
      const list = key === 'hit' ? def.hit : key === 'miss' ? def.miss : def.effect;
      const bonus = list.findIndex(e => e.kind === 'defenseBonus' && (e as { who?: string }).who === 'self');
      if (acts && bonus >= 0) {
        const ac = list[bonus];
        const clock = (ac as { duration?: DurationWord }).duration ?? 'eont';
        list.splice(bonus, 1, { kind: 'choose', who: 'self', then: [], options: [
          { label: `You gain ${/\+(\d+)/.exec(lineText)?.[0] ?? '+4'} power bonus to AC`, then: [ac] },
          { label: `The target provokes opportunity attacks when it ${acts.map(a => a === 'shift' ? 'shifts' : 'makes melee attacks').join(' or ')}`, then: [conditionOf({ acts, from: 'any', duration: clock }, 'target')] },
        ] } as Effect);
        dropNote(def, notes, n);
        continue;
      }
    }
    const read = readProvokesSentence1106(n, ownerName) ?? (ownerName ? monsterPlain(n, ownerName) : null);
    if (!read) continue;
    put(key, conditionOf(read, read.holder ? 'self' : 'target'));
    dropNote(def, notes, n);
  }
}

/** A monster's sentence in the 1105 shapes ("the target provokes opportunity attacks when it shifts (save ends)"). */
function monsterPlain(n: string, ownerName: string): Read | null {
  const r = readProvokesSentence(ownerWords(n, ownerName));
  return r ? { acts: r.acts, from: r.from, duration: r.duration } : null;
}

/** Realm of Battle's zone: "While within the zone, any enemy takes N <type> damage at the start of its turn and provokes
 *  opportunity attacks when it shifts." — the start-of-turn damage is the enemies', and their shift provokes. */
export function refineZoneProvokes1106(def: PowerDef, lines: CardLines): void {
  const text = `${lines.hitLine ?? ''} ${lines.effectLine ?? ''}`;
  const m = /while within the zone, any enemy takes \d+ [a-z]+ damage at the start of its turn( and provokes opportunity attacks when it shifts)?/i.exec(text);
  if (!m) return;
  for (const e of [...def.hit, ...def.effect]) {
    if (e.kind !== 'zone') continue;
    const z = e.effects;
    if (!z.onStartTurn?.length) continue;
    z.filters = { ...(z.filters ?? {}), onStartTurn: 'enemy' };
    if (m[1]) z.shiftProvokes = 'enemy';
  }
}

/** A monster trait that makes an enemy's act provoke (`Passives.provokeTraits`); null when the trait is not one of these. */
export function provokeTrait1106(name: string, desc: string): NonNullable<import('../types.js').Passives['provokeTraits']>[number] | null {
  const d = desc.replace(/\s+/g, ' ').trim();
  // Fanatical Aura ✦ Aura 1: "Any enemy that starts its turn adjacent to the cultist provokes opportunity attacks if it moves
  // or shifts out of this aura." — a walk out of it provokes by the rules already; the SHIFT out of it is the trait's.
  let m = /^(?:aura (\d+)\s*)?any enemy that starts its turn adjacent to (?:the |this )?[a-z' -]+ provokes opportunity attacks if it (?:moves or shifts|shifts) out of (?:this|the) aura\.?$/i.exec(d);
  if (m) {
    const radius = Number(m[1] ?? /\baura (\d+)\b/i.exec(`${name} ${desc}`)?.[1] ?? 1);
    return { kind: 'shiftOutOfAura', radius, label: name };
  }
  // Swarming Wretches.
  m = /^while (two|three|2|3) or more creatures with [a-z' -]+ are adjacent to the same enemy, that enemy provokes opportunity attacks from adjacent creatures when it stands(?: up)?\.?$/i.exec(d);
  if (m) return { kind: 'standsAmong', count: ({ two: 2, three: 3 } as Record<string, number>)[m[1].toLowerCase()] ?? Number(m[1]), label: name };
  return null;
}

/** The Reaving Axe Greater Style feats (Brute 4e5e8711…, Slayer 11c1b9e8…, Tyrant 3f02ed80…): "Whenever you score a critical
 *  hit against an enemy, you also knock that enemy prone, and the first time it stands up before the end of your next turn,
 *  it provokes an opportunity attack." — under the feat's carried scope ("When you are attacking with a one-handed axe and
 *  you have proficiency with that weapon"). A crit trigger: prone, then a `provokes` condition on the stand-up, once. */
export function critProneProvokes1106(sentence: string, label: string, scope: import('../types.js').Predicate | null): import('../types.js').TriggerDef | null {
  if (!/^whenever you score a critical hit against an enemy, you (?:also )?knock (?:that enemy|it|the target) prone, and the first time it stands up before the end of your next turn, it provokes (?:an )?opportunity attacks?\.?$/i.test(sentence.trim())) return null;
  return {
    when: 'crit', who: 'self', ...(scope ? { filter: { ownerIs: scope } } : {}),
    then: { effects: [{ kind: 'knockProne', who: 'target' } as Effect, conditionOf({ acts: ['standUp'], from: 'any', duration: 'eont', once: true }, 'target')] },
    actionCost: 'none', auto: true, label,
  };
}
