/**
 * 0.8.353 — lane O-GRAMMAR-D (the Nov 6 everything release): the Sustain lines O-GRAMMAR-A and O-GRAMMAR-C left by hand.
 * Pure readers: a card's first Sustain line read sentence by sentence into a `SustainSpec` (move the zone or conjuration,
 * repeat the attack, the sustain's requirements, what it costs its user) and the zone's own per-sustain list (`onSustain`:
 * a push, a pull, a heal or damage to the creatures in the zone). A line is read WHOLE or not at all — one sentence the
 * reader cannot place leaves the line said by hand, as before. No engine imports here.
 */
import type { ConditionKind, Effect, PowerDef, SustainRequirement, SustainSpec } from './types.js';
import { SPLIT_AFTER_DOT_BANG } from '../rules/lookbehindFree.js';

const SUSTAIN_HEAD = /^\s*sustain\s+(minor|move|standard)\s*:\s*/i;
/** A noun phrase of up to four words that persists: "The zone", "The wicker man", "The shadow bond", "Levitation". */
const PERSIST_WORDS = String.raw`(?:the |this |your |its )?(?:[a-z'-]+ ){0,3}?[a-z'-]+ (?:persists?|remains?|lasts?|continues?)(?: until the end of your next turn)?`;
const PERSIST_ONLY = new RegExp(String.raw`^(?:otherwise,\s*)?${PERSIST_WORDS}$`, 'i');
const PERSIST_LEAD = new RegExp(String.raw`^${PERSIST_WORDS},?\s*(?:and|but)\s+`, 'i');
const PERSIST_TAIL = new RegExp(String.raw`,?\s*and (?:the |this |your |its )(?:[a-z'-]+ ){0,3}?[a-z'-]+ (?:persists?|remains?|lasts?)(?: until the end of your next turn)?$`, 'i');
const WHEN_SUSTAIN_LEAD = /^when you sustain (?:this|the) power,\s*/i;
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export type SustainHost = 'zone' | 'conjuration' | 'use';

/** What the use keeps up — the host the Sustain command acts on: its zone, its conjuration, or the use itself (its conditions
 *  on the sustain clock and, when it puts none, a `sustainUse` marker). */
export function sustainHostOf(def: Pick<PowerDef, 'effect' | 'hit' | 'miss'> & { before?: Effect[] }): SustainHost {
  const all = [...(def.before ?? []), ...def.effect, ...def.hit, ...def.miss];
  if (all.some(e => e.kind === 'zone' && typeof e.duration === 'string' && /^sustain/.test(e.duration))) return 'zone';
  if (all.some(e => e.kind === 'conjure' && typeof e.duration === 'string' && /^sustain/.test(e.duration))) return 'conjuration';
  return 'use';
}

export interface SustainRead {
  action: 'minor' | 'move' | 'standard';
  spec: SustainSpec;
  /** The zone's own per-sustain list (the creatures in it), when the host is a zone. */
  zoneOnSustain: Effect[];
}

/** Sentence readers. Each returns true when it took the sentence. */
function readMove(s: string, host: SustainHost, spec: SustainSpec): boolean {
  if (host === 'use') return false;
  const it = String.raw`(?:it|the (?:zone|burst|cloud|[a-z'-]+(?: [a-z'-]+)?))`;
  let m = new RegExp(String.raw`^you can move ${it} (?:up to )?(\d+|one|two|three|four|five|six) squares?$`, 'i').exec(s);
  if (m) { spec.move = { squares: NUMBER_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10) }; return true; }
  if (new RegExp(String.raw`^you can move ${it} (?:up to )?your speed$`, 'i').test(s)) { spec.move = { squares: 'speed' }; return true; }
  if (new RegExp(String.raw`^you can move ${it} to a (?:different )?(?:unoccupied )?square within range$`, 'i').test(s)) { spec.move = { squares: 'range' }; return true; }
  m = /^(?:but )?you can move its cent(?:er|re) to your (?:location|square|space) when you sustain it$/i.exec(s);
  if (m && host === 'zone') { spec.move = { squares: 'range', toSelf: true }; return true; }
  return false;
}

function readRepeat(s: string, host: SustainHost, def: PowerDef, spec: SustainSpec, zoneOut: Effect[]): boolean {
  // Devastating Whirlwind: "The zone persists …, and you can repeat the attack against each creature in the zone, although this
  // attack has no effect on a miss" — an area burst card whose zone is its own area: the attack again from the zone's centre
  // (O-GRAMMAR-C's `atOrigin` stage), its miss line dropped when the line says so.
  if (host === 'zone' && def.attack && def.area.kind === 'areaBurst') {
    const m = /^(?:you |it )?(?:can )?(?:repeat (?:the|this) attack|make the attack again)(?: against each (?:creature|enemy|target) in the zone)?(,? although (?:this|the) attack has no effect on a miss)?$/i.exec(s);
    if (m) {
      const stage: PowerDef = { ...def, id: `${def.id}:sustained`, effect: [], miss: m[1] ? [] : def.miss };
      delete stage.before; delete stage.sustainSpec; delete stage.notAutomated;
      zoneOut.push({ kind: 'secondaryAttack', power: stage, who: 'atOrigin' });
      return true;
    }
  }
  // Only a card whose attack picks its own creature (melee or ranged, one target) is repeated by the sustain: an area attack
  // repeated "against each creature in the zone" needs the zone's own area (O-GRAMMAR-C's `atOrigin` stage) and stays said.
  const single = !!def.attack && (def.area.kind === 'melee' || def.area.kind === 'ranged') && def.targets.count === 'one';
  if (!single) return false;
  // A conjuration's or a zone's repeated attack is made from the user's square here only when the card's own attack is; one made
  // from the conjuration's square (Spiritual Weapon's "against an enemy in the weapon's square") is not this sentence.
  const verb = String.raw`(?:you |it |the [a-z'-]+(?: [a-z'-]+)? )?(?:can )?(?:repeat|repeats) (?:the|this|its) attack|(?:you |it |the [a-z'-]+(?: [a-z'-]+)? )?(?:can )?makes? (?:the|its) attack again`;
  if (new RegExp(String.raw`^(?:${verb})$`, 'i').test(s)) { spec.repeat = { target: host === 'use' ? 'same' : 'pick' }; return true; }
  if (/^repeat (?:the|this) attack against the same or a different target$/i.test(s)) { spec.repeat = { target: 'pick' }; return true; }
  if (/^(?:you )?repeat (?:the|this) attack against the (?:same )?target$/i.test(s)) { spec.repeat = { target: 'same' }; return true; }
  const asLong = /^(?:you )?repeat (?:the|this) attack against the target as long as the target is within range$/i.exec(s);
  if (asLong) { spec.repeat = { target: 'same' }; (spec.requires ??= []).push({ kind: 'targetWithin', squares: 'range' }); return true; }
  // Cast in Stone: "You repeat this attack against the same target, but only if the target is still petrified by this power."
  const still = /^(?:you )?repeat (?:the|this) attack against the same target, but only if the target is still (dazed|dominated|immobilized|petrified|restrained|slowed|stunned|weakened|blinded) by this power$/i.exec(s);
  if (still) { spec.repeat = { target: 'same' }; (spec.requires ??= []).push({ kind: 'targetHas', condition: still[1].toLowerCase() as ConditionKind }); return true; }
  return false;
}

function readRequirement(s: string, host: SustainHost, spec: SustainSpec): boolean {
  const req = (r: SustainRequirement): true => { (spec.requires ??= []).push(r); return true; };
  if (host === 'zone' && /^you must (?:be|remain|stay) (?:in|within|inside) the zone to sustain it$/i.test(s)) return req({ kind: 'ownerInZone' });
  if (host !== 'use') return false;
  if (/^you can sustain (?:the|this) [a-z' -]+? only if the target is bloodied$/i.test(s)) return req({ kind: 'targetBloodied' });
  if (/^you can sustain (?:the|this) [a-z' -]+? only if the target has at least 1 hit point$/i.test(s)) return req({ kind: 'targetHasHitPoints' });
  const within = /^if the target is within (\d+) squares of you, (?:the [a-z' -]+? persists?(?: until the end of your next turn)?|you can sustain (?:the|this) (?:effect|power))$/i.exec(s);
  if (within) return req({ kind: 'targetWithin', squares: parseInt(within[1], 10) });
  if (/^if the target is within range, (?:you can sustain (?:the|this) (?:effect|power)|the [a-z' -]+? persists?(?: until the end of your next turn)?)$/i.test(s)
    || /^the effect persists if the target is within range$/i.test(s)) return req({ kind: 'targetWithin', squares: 'range' });
  if (/^you (?:can't|cannot) sustain this power if you are bloodied$/i.test(s)) return req({ kind: 'ownerNotBloodied' });
  return false;
}

/** "On a miss, the power ends." / "On a miss, you can't sustain this power." / "You can continue to sustain this attack until you
 *  miss." — a repeat that misses ends what the use keeps up. */
function readEndOnMiss(s: string, spec: SustainSpec): boolean {
  if (!/^on a miss, (?:the power ends|you (?:can't|cannot) sustain this power)$/i.test(s) && !/^you can continue to sustain this (?:attack|power) until you miss$/i.test(s)) return false;
  if (!spec.repeat || spec.repeat.target !== 'same') return false;
  spec.repeat.endOnMiss = true;
  return true;
}

function readCost(s: string, spec: SustainSpec, parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): boolean {
  if (!/^you take \d+(?:d\d+)?(?: [a-z]+)? damage$/i.test(s)) return false;
  const r = parse(`${s}.`);
  if (r.notAutomated.length || r.effects.length !== 1 || r.effects[0].kind !== 'damage' || (r.effects[0] as { who?: string }).who !== 'self') return false;
  (spec.cost ??= []).push(r.effects[0]);
  return true;
}

/** A sentence about the zone's creatures: "you pull each enemy within the zone 1 square toward the origin of the zone's burst"
 *  (the zone's sustain is made from its centre, so the pull is toward it), "you push each enemy within it 1 square", "each target
 *  within the zone regains hit points equal to your Charisma modifier", "each enemy in it takes 1d6 radiant damage". */
function readOccupants(s: string, def: PowerDef, out: Effect[], parse: (text: string) => { effects: Effect[]; notAutomated: string[] }): boolean {
  const allyTargets = def.targets.filter === 'ally' || def.targets.filter === 'allyOrSelf';
  const t = s
    .replace(/\b(each (?:enemy|creature|ally|target)) (?:with)?in it\b/i, '$1 within the zone')
    .replace(/\beach target (with)?in the zone\b/i, `each ${allyTargets ? 'ally' : 'creature'} $1in the zone`)
    .replace(/\s+toward the origin of the zone's burst$/i, '')
    .replace(/\s+(?:toward|to) the (?:zone's )?(?:center|centre|origin square)$/i, '');
  if (!/\beach (?:enemy|creature|ally) (?:with)?in the zone\b/i.test(t)) return false;
  const r = parse(`${t.charAt(0).toUpperCase()}${t.slice(1)}.`);
  if (r.notAutomated.length || !r.effects.length) return false;
  if (!r.effects.every(e => /^each(?:Enemy|Creature|Ally)InArea$/.test(String((e as { who?: string }).who)) && (e.kind === 'damage' || e.kind === 'heal' || e.kind === 'forcedMove' || e.kind === 'condition'))) return false;
  out.push(...r.effects);
  return true;
}

/**
 * The card's (first) Sustain line, read whole into a `SustainSpec` and the zone's per-sustain list. Null when the line only
 * persists, when any sentence is not read, or when a sentence a reader took needs a host the card does not keep up.
 * `zoneSentence` is O-GRAMMAR-A's `readSustainLine` for one sentence (a resize, a roll, damage), so a line that mixes its
 * sentences with these still reads whole.
 */
export function readSustainSpec(line: string | null | undefined, def: PowerDef,
  parse: (text: string) => { effects: Effect[]; notAutomated: string[] },
  zoneSentence?: (sentenceLine: string) => Effect[] | null): SustainRead | null {
  const head = SUSTAIN_HEAD.exec(line ?? '');
  if (!head || !line) return null;
  const action = head[1].toLowerCase() as 'minor' | 'move' | 'standard';
  const body = line.replace(SUSTAIN_HEAD, '').replace(/\s+/g, ' ').trim();
  if (!body) return null;
  const host = sustainHostOf(def);
  const spec: SustainSpec = { text: body };
  const zoneOnSustain: Effect[] = [];
  let did = false;
  // Tree of Creation: "You must remain within the zone to sustain it, but you can move its center to your location …" — two
  // sentences joined by ", but you".
  const sentences = body.split(SPLIT_AFTER_DOT_BANG).flatMap(x => x.split(/,\s+but\s+(?=you\b)/i)).map(x => x.trim().replace(/[.]+$/, '')).filter(Boolean);
  for (let s of sentences) {
    s = s.replace(WHEN_SUSTAIN_LEAD, '');
    if (PERSIST_ONLY.test(s)) continue;
    s = s.replace(PERSIST_LEAD, '').replace(PERSIST_TAIL, '').trim();
    if (!s || PERSIST_ONLY.test(s)) continue;
    // "The zone persists, and you can move it 1 square" → "you can move it 1 square"; "You take 5 psychic damage and the zone
    // persists" → "You take 5 psychic damage".
    if (readMove(s, host, spec) || readRepeat(s, host, def, spec, zoneOnSustain) || readRequirement(s, host, spec) || readEndOnMiss(s, spec) || readCost(s, spec, parse)) { did = true; continue; }
    if (host === 'zone' && readOccupants(s, def, zoneOnSustain, parse)) { did = true; continue; }
    if (host === 'zone' && zoneSentence) {
      const list = zoneSentence(`Sustain ${action[0].toUpperCase()}${action.slice(1)}: ${s}.`);
      if (list?.length) { zoneOnSustain.push(...list); did = true; continue; }
    }
    return null;
  }
  if (!did) return null;
  // A requirement alone on a card that keeps nothing of its own up still needs its clock: the host is the use (its conditions).
  return { action, spec, zoneOnSustain };
}

/** The note O-GRAMMAR-A's reader wrote for this line ("Sustain: <body> — by hand when you sustain it"). */
export function sustainNoteFor(line: string): RegExp {
  const body = line.replace(SUSTAIN_HEAD, '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
  return new RegExp(String.raw`^Sustain: ${body.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\.? — by hand when you sustain it$`, 'i');
}

/**
 * The use itself is the host (no zone, no conjuration): its effects "until the end of your next turn" ride the user's sustain
 * clock instead (`{ kind: 'sustained' }`), so a sustain keeps them; a card that puts no such effect gets a `sustainUse` marker
 * on the user, which carries the use's targets for the repeated attack. Top-level effects only (a granted trigger's own clock
 * is its own). Returns how many clocks it moved.
 */
export function sustainTheUse(def: PowerDef, action: 'minor' | 'move' | 'standard', opts: { marker?: boolean } = {}): number {
  let moved = 0;
  for (const list of [def.hit, def.miss, def.effect]) {
    for (const e of list) {
      const d = (e as { duration?: unknown }).duration;
      // An effect that carries its own sustain (O-GRAMMAR-B's `affectedBy` window: `sustain`) is kept by its own rule.
      if ((e as { sustain?: unknown }).sustain) { moved += 1; continue; }
      if (d === 'eont' && e.kind !== 'zone' && e.kind !== 'conjure') { (e as { duration?: unknown }).duration = { kind: 'sustained', action }; moved += 1; }
    }
  }
  if (!moved && opts.marker !== false && !def.effect.some(e => e.kind === 'sustainUse')) def.effect.push({ kind: 'sustainUse', action });
  return moved;
}

/**
 * Item 3 (O-GRAMMAR-A's leftover): a BEAST FORM no toggle card of its owner's enters and whose card prints no end of its own (a
 * feat's or an item's beast form, a beast-form card on a hero with no Wild Shape) ended free. The druid's rule for beast form is
 * Wild Shape's: "You change from your humanoid form to beast form or vice versa" — a minor action (PHB2 p.83); the form lasts until
 * then (the stance clock). Null for any other stance or form, which keeps its own rule (free, or the price its clock prints).
 */
export function defaultBeastFormEnd(inst: { kind: string; sourceLabel?: string; data?: { form?: string; beastForm?: boolean; toggle?: boolean } | null }): 'minor' | null {
  // 0.8.361 (dvLWHAtaLpv5gthYuwwl): a toggle form is priced here too. It is left by its card when the hero holds one
  // (`toggleFormPower`); when none is found — a form entered by a card the sheet no longer carries, a label no card
  // of the hero's enters — it fell to "free", and a druid changed back for nothing.
  if (inst.kind !== 'stance' || inst.data?.form !== 'form') return null;
  return inst.data?.beastForm === true || String(inst.sourceLabel ?? '').toLowerCase() === 'beast' ? 'minor' : null;
}

/**
 * Item 3 (Mare's Body, Wizard Utility 16: "Until the end of the encounter, you transform your body from the waist down into the
 * body of a creature with more than two legs, such as a horse, a lizard, or a giant spider. While in this form, … gain +4 power
 * bonus to speed. When you move willingly, you can choose one adjacent ally, and for each square you move you can pull that ally 1
 * square. … You can end this form as a minor action."): a transformation printed with its clock first and its end in a sentence of
 * its own is the form the grammar already enters for "You assume the form of X until the end of the encounter or until you end the
 * form as a minor action" (Nightmare Form) — rewritten to that sentence, so the form is a stance with its printed end. The
 * movement rider ("When you move willingly, …") is a rule while in the form, not a pull made on the use: it had compiled to a pull
 * of an ally the moment the power was used (WRONG) — it comes out of the line and is said. Null when the line is not this shape.
 */
export function transformFormLine(line: string | null | undefined): { line: string; notes: string[] } | null {
  if (!line) return null;
  const sentences = line.replace(/\s+/g, ' ').trim().split(SPLIT_AFTER_DOT_BANG).map(s => s.trim()).filter(Boolean);
  const head = sentences.findIndex(s => /^until the end of the encounter, you transform your body\b.*\binto\b/i.test(s));
  const end = sentences.findIndex(s => /^you can end (?:this|the) form as a (minor|free|standard) action\.?$/i.test(s));
  if (head < 0 || end < 0) return null;
  const act = /as a (minor|free|standard) action/i.exec(sentences[end])![1].toLowerCase();
  const notes: string[] = [];
  const out: string[] = [];
  sentences.forEach((s, i) => {
    if (i === end) return;
    if (i === head) { out.push(`You assume the form of a transformed body until the end of the encounter or until you end the form as a ${act} action.`); return; }
    if (/^when you move willingly\b/i.test(s)) { notes.push(`${s.replace(/[.]+$/, '')} — by hand while in the form`); return; }
    // "While in this form, you retain your equipment and gain +4 power bonus to speed" — keeping the gear changes nothing the
    // engine models; the bonus is the form's.
    out.push(s.replace(/^(while in this form, you) retain your equipment and (gain) \+(\d+)/i, '$1 $2 a +$3'));
  });
  return { line: out.join(' '), notes };
}
