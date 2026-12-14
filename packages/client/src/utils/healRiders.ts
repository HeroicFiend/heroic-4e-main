/**
 * 0.8.351 (V-CTABLE — C-TABLE's owed item; a user's campaign table): the heals a card's Hit or Effect line gives,
 * read for the by-hand table the way shared/rules/tempHpRiders reads temporary hit points. The table applied a card's
 * damage and its temporary hit points (0.8.347/0.8.349, with a token-click pick for "one ally"), but every heal —
 * Healing Word's "The target can spend a healing surge and regain 1d6 additional hit points", Healing Strike's "you or
 * one ally within 5 squares of you can spend a healing surge", Cure Light Wounds' "regains hit points as if it had spent
 * a healing surge" — stayed by hand.
 *
 *   surge     — the recipient SPENDS a healing surge (its surge value) plus the extra the card prints;
 *   asIfSurge — the recipient regains its surge value without spending one (Cure Light Wounds, Lay on Hands);
 *   fixed     — "regains 1d6 hit points" / "regains 10 hit points".
 * "The target" reads the card's Target line ("You or one ally in burst" → you or one ally in the burst's reach;
 * "One creature" / "You or one creature" → the creature picked). A "Level N:" line replaces the extra at or above N.
 * FAIL CLOSED: a subject the table cannot place ("one ally adjacent to your spirit companion") or an amount it cannot
 * put in numbers is left out — the card stays by hand there, as before. Pure.
 */
import type { TempHpContext } from '@heroic4e/shared/rules/tempHpRiders.js';
import { SPLIT_AFTER_DOT_SEMI } from '@heroic4e/shared/rules/lookbehindFree.js';

export type HealRecipient = 'self' | 'ally' | 'selfOrAlly' | 'creature' | 'selfOrCreature' | 'allies'
  /** 0.8.353 (V-CTABLE2): "you and each ally within 5 squares of you" — the user and every ally in range. */
  | 'selfAndAllies'
  /** 0.8.353: "each target" — every creature the card was used on. */
  | 'targets'
  /** 0.8.353: Healing Spirit's second clause — "one ally adjacent to your spirit companion, other than the target". */
  | 'allyNearCompanion';

export interface HealGrant {
  who: HealRecipient;
  kind: 'surge' | 'asIfSurge' | 'fixed';
  /** The extra (surge) or the whole amount (fixed) as a dice expression ("2d6", "1d6+3", "4"), or null for none. */
  dice: string | null;
  /** Squares from the user the recipient may be (null: the card names none — any distance). */
  range: number | null;
  /** The matched clause (audit trail / toast). */
  text: string;
  /** 0.8.353 (V-CTABLE2): "as if it had spent two healing surges" — surge values regained (asIfSurge; default 1). */
  surges?: number;
  /** 0.8.353: only bloodied recipients ("each bloodied ally", "one bloodied ally adjacent to you"). */
  bloodiedOnly?: boolean;
  /** 0.8.353: lands only when the grant before it was taken ("If the target does so, …"), never on that creature. */
  afterPrevious?: boolean;
  /** 0.8.353: the user spends the surge, not optional ("You spend a healing surge and regain …"). */
  mandatory?: boolean;
  /** 0.8.363 (L7QZ06ei — Warforged Resolve: "If you are bloodied, you also regain hit points equal to 3 + one-half
   *  your level"): the clause holds only while the card's USER is bloodied. The lead condition was swallowed with the
   *  subject's other lead words, and the heal landed on a hero at full hit points. */
  userBloodiedOnly?: boolean;
}

/** 0.8.363 (L7QZ06ei): a lead "If/While <who> is bloodied," — whose bloodied state the clause waits on. */
const BLOODIED_LEAD = /^(?:if|while|when)\s+(you are|you're|the target is|the ally is|that ally is|he or she is|it is|they are)\s+bloodied,\s*/i;

const ABILITY: Record<string, string> = {
  strength: 'Str', constitution: 'Con', dexterity: 'Dex', intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
};

function modOf(ctx: TempHpContext, word: string): number | null {
  const short = ABILITY[word.toLowerCase()];
  if (!short) return null;
  const ab = ctx.abilities ?? {};
  const full = word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  const score = ab[full] ?? ab[short] ?? ab[short.toLowerCase()];
  return typeof score === 'number' ? Math.floor((score - 10) / 2) : null;
}

/** "1d6" / "2d6 + Charisma modifier" / "your Wisdom modifier" / "5 + your Wisdom modifier" / "10" → a dice expression,
 *  or null when the words are not one of those shapes. */
export function healAmountDice(phrase: string, ctx: TempHpContext): string | null {
  const s = phrase.trim().toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '').replace(/^equal to /, '')
    // 0.8.353 (V-CTABLE2): "plus" reads as "+" ("10 plus your Charisma modifier").
    .replace(/,?\s+plus\s+(?:additional hit points equal to\s+)?/g, ' + ');
  const parts = s.split(/\s*\+\s*/);
  let dice = '';
  let flat = 0;
  for (const p of parts) {
    let m = p.match(/^(\d+)d(\d+)$/);
    if (m) { dice += `${dice ? '+' : ''}${m[1]}d${m[2]}`; continue; }
    m = p.match(/^(\d+)$/);
    if (m) { flat += parseInt(m[1], 10); continue; }
    m = p.match(/^(?:your )?(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier$/);
    if (m) { const v = modOf(ctx, m[1]); if (v == null) return null; flat += v; continue; }
    m = p.match(/^(?:one-half|half) your level$/);
    if (m) { flat += Math.floor(ctx.level / 2); continue; }
    // 0.8.353 (V-CTABLE2): "your level", "twice your Wisdom modifier", "your Strength or Charisma modifier" (the higher).
    m = p.match(/^your level$/);
    if (m) { flat += ctx.level; continue; }
    m = p.match(/^(twice|two times|three times) (?:your )?(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier$/);
    if (m) { const v = modOf(ctx, m[2]); if (v == null) return null; flat += (m[1] === 'three times' ? 3 : 2) * v; continue; }
    m = p.match(/^(?:your )?(strength|constitution|dexterity|intelligence|wisdom|charisma) or (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier$/);
    if (m) { const a = modOf(ctx, m[1]); const b = modOf(ctx, m[2]); if (a == null || b == null) return null; flat += Math.max(a, b); continue; }
    return null;
  }
  if (!dice) return flat > 0 ? String(flat) : null;
  return flat ? `${dice}${flat > 0 ? '+' : ''}${flat}` : dice;
}

/** The squares a card reaches from its Range / attack-type line ("Close burst 5" → 5, "Melee touch" → 1). */
export function cardReach(line: string | null | undefined): number | null {
  const s = (line ?? '').toLowerCase();
  let m = s.match(/burst (\d+)/);
  if (m) return parseInt(m[1], 10);
  m = s.match(/ranged (\d+)/);
  if (m) return parseInt(m[1], 10);
  if (/melee touch|melee 1\b|touch/.test(s)) return 1;
  m = s.match(/melee (\d+)/);
  if (m) return parseInt(m[1], 10);
  if (/personal/.test(s)) return 0;
  return null;
}

/** Who "the target" is, from the card's Target line. */
function targetRecipient(targetLine: string | null | undefined): HealRecipient | null {
  const t = (targetLine ?? '').toLowerCase().trim();
  if (!t) return null;
  if (/^you or one ally\b/.test(t)) return 'selfOrAlly';
  if (/^one ally\b/.test(t)) return 'ally';
  if (/^you or one creature\b/.test(t)) return 'selfOrCreature';
  if (/^one creature\b/.test(t)) return 'creature';
  if (/^you$/.test(t) || /^personal/.test(t)) return 'self';
  if (/^each ally\b|^all allies\b/.test(t)) return 'allies';
  return null;
}

// 0.8.353 (V-CTABLE2): "you and each (bloodied) ally", "each (bloodied) ally", "each target", "you or an ally", "that
// ally", "one (bloodied) ally adjacent to you" join the subjects. Group 1 = the subject, group 2 = "within N squares",
// group 3 = "adjacent to you" (range 1).
const SUBJECT = String.raw`(?:[^.;]*?\bdamage,?\s+and\s+)?(?:(?:if|when|on|also|in addition|and)\b[^,]*,\s*)*(you or one ally|you or an ally|you and each bloodied ally|you and each ally|one bloodied ally|one ally|each bloodied ally|each ally|each target|that ally|the ally|the target|you)(?:\s+(?:within (\d+) squares?(?: of you)?|in the (?:burst|blast|zone)|(adjacent to you)))?`;

function recipientOf(subject: string, targetLine: string | null | undefined): HealRecipient | null {
  const s = subject.toLowerCase().replace(/ bloodied/, '');
  if (s === 'you or one ally' || s === 'you or an ally') return 'selfOrAlly';
  if (s === 'one ally' || s === 'that ally' || s === 'the ally') return 'ally';
  if (s === 'you and each ally') return 'selfAndAllies';
  if (s === 'each ally') return 'allies';
  if (s === 'each target') return 'targets';
  if (s === 'you') return 'self';
  if (s === 'the target') return targetRecipient(targetLine);
  return null;
}

/** The heals a Hit or Effect line states, in the order written. `targetLine` is the card's Target, `reach` the squares
 *  its Range reaches (the recipient's range when the clause names none). */
export function parseHealGrants(
  text: string | null | undefined,
  ctx: TempHpContext,
  targetLine?: string | null,
  reach?: number | null,
): HealGrant[] {
  if (!text || !/healing surge|hit points/i.test(text)) return [];
  const lines = text.split(/\r\n|\r|\n|\t/).map(l => l.trim()).filter(Boolean);
  // "Level 6: 2d6 additional hit points." — the highest gate reached replaces the extra.
  let levelExtra: string | null = null;
  for (const l of lines) {
    const m = l.match(/^level (\d+):\s*(.+?)\s+(?:additional )?hit points?\.?$/i);
    if (m && parseInt(m[1], 10) <= ctx.level) levelExtra = m[2].replace(/\s+additional$/i, '');
  }
  const out: HealGrant[] = [];
  const main = lines.filter(l => !/^level \d+:/i.test(l)).join(' ');
  for (const raw of main.split(SPLIT_AFTER_DOT_SEMI)) {
    let sentence = raw.trim();
    // 0.8.363 (L7QZ06ei): "If you are bloodied, you also regain …" holds only while the user is bloodied; "If the target is
    // bloodied, …" only for a bloodied recipient. Read off before the subject, which would otherwise swallow it.
    const lead = BLOODIED_LEAD.exec(sentence);
    const leadFlag: Pick<HealGrant, 'userBloodiedOnly' | 'bloodiedOnly'> = !lead ? {}
      : /^you/i.test(lead[1]) ? { userBloodiedOnly: true } : { bloodiedOnly: true };
    if (lead) sentence = sentence.slice(lead[0].length);
    const push = (g: HealGrant): void => { out.push({ ...g, ...leadFlag }); };
    // 0.8.353 (V-CTABLE2): Healing Spirit's second clause — after the target spends its surge, one ally adjacent to the
    // shaman's spirit companion (not the target) regains the dice; the card's "Level N:" lines scale it.
    const spirit = /^(?:if (?:the target|it|he or she|they) does so,\s*)?one ally adjacent to your spirit companion(?:,\s*other than the target,)?\s+regains? (\d+d\d+(?:\s*\+\s*[^.,;]+?)?|\d+) hit points/i.exec(sentence);
    if (spirit) {
      const dice = healAmountDice(levelExtra ?? spirit[1], ctx);
      if (dice) push({ who: 'allyNearCompanion', kind: 'fixed', dice, range: null, text: sentence, afterPrevious: true });
      continue;
    }
    // 0.8.353: "You spend a healing surge and regain additional hit points equal to …" — the user's own, not optional.
    const ownSpend = /^you spend a healing surge and regain (?:an additional |additional )?(.+?)\s*(?:additional )?hit points(?: equal to (.+?))?(?=[.,;]|$)/i.exec(sentence);
    if (ownSpend) {
      const own = ownSpend[1] && ownSpend[1].toLowerCase() !== 'additional' ? ownSpend[1] : ownSpend[2] ?? null;
      const dice = own ? healAmountDice(own.replace(/^additional\s+/i, ''), ctx) : null;
      if (own && !dice) continue;
      push({ who: 'self', kind: 'surge', dice, range: 0, text: sentence, mandatory: true });
      continue;
    }
    // 0.8.353: "regains hit points equal to his or her healing surge value[, plus additional hit points equal to …]" —
    // the surge value without spending one (Mass Cure Light Wounds, Renew the Troops, Victorious Surge).
    const surgeValue = new RegExp(`^(?:.*?\\b(?:instead,?\\s+))?${SUBJECT}\\s+(?:also\\s+)?regains? hit points equal to (?:his or her|its|their|your) healing surge value(?:\\s*(?:,?\\s*plus|\\+)\\s+(?:additional hit points equal to\\s+)?(.+?))?(?=[.;]|$)`, 'i').exec(sentence);
    if (surgeValue) {
      const who = recipientOf(surgeValue[1], targetLine);
      if (!who) continue;
      const dice = surgeValue[4] ? healAmountDice(surgeValue[4], ctx) : null;
      if (surgeValue[4] && !dice) continue;
      const range = surgeValue[2] ? parseInt(surgeValue[2], 10) : surgeValue[3] ? 1 : (reach ?? null);
      push({ who, kind: 'asIfSurge', dice, range, text: sentence, ...(/bloodied/i.test(surgeValue[1]) ? { bloodiedOnly: true } : {}) });
      continue;
    }
    const surge = new RegExp(`^${SUBJECT}\\s+(?:also\\s+)?can spend a healing surge(?:\\s+and regains? (?:an additional |additional )?(.+?)\\s*(?:additional )?hit points(?: equal to (.+?))?)?(?=[.,;]|$)`, 'i').exec(sentence);
    // "as if it had spent a healing surge" / "as if he or she had spent two healing surges" / "as if you had each spent"
    const asIf = new RegExp(`^(?:.*?\\b(?:instead,?\\s+))?${SUBJECT}\\s+(?:also\\s+)?regains? hit points as if (?:(?:he or she|it|they|you|the target)(?: had)?)?(?: each)?(?: had)? spen(?:t|ding) (a|two|three) healing surges?`, 'i').exec(sentence)
      ?? new RegExp(`(?:^|\\.\\s+|instead,?\\s+)${SUBJECT}\\s+(?:also\\s+)?regains? hit points as if (?:(?:he or she|it|they|you|the target)(?: had)?)?(?: each)?(?: had)? spen(?:t|ding) (a|two|three) healing surges?`, 'i').exec(sentence);
    const fixed = new RegExp(`^${SUBJECT}\\s+(?:also\\s+)?regains? (\\d+d\\d+(?:\\s*\\+\\s*[^.,;]+?)?|\\d+) hit points(?=[.,;]|$|\\s)`, 'i').exec(sentence)
      // 0.8.353: "regains hit points equal to your level + your Intelligence modifier" — the amount after "equal to".
      ?? new RegExp(`^${SUBJECT}\\s+(?:also\\s+)?regains? hit points equal to ([^.;]+?)(?=[.;]|$)`, 'i').exec(sentence);
    const m = surge ?? asIf ?? fixed;
    if (!m) continue;
    const who = recipientOf(m[1], targetLine);
    if (!who) continue;
    // Group 2: "within N squares"; group 3: "adjacent to you" (range 1).
    const range = m[2] ? parseInt(m[2], 10) : m[3] ? 1 : (reach ?? null);
    const bloodied = /bloodied/i.test(m[1]) ? { bloodiedOnly: true } : {};
    if (surge) {
      // "regain 1d6 additional hit points" / "regain additional hit points equal to your Charisma modifier"
      // A "Level N:" line scales the extra only when this clause prints one (Healing Spirit's level lines are its
      // second clause's, not the surge's).
      const own = surge[4] && surge[4].toLowerCase() !== 'additional' ? surge[4] : surge[5] ?? null;
      const phrase = own ? (levelExtra ?? own) : null;
      const dice = phrase ? healAmountDice(phrase.replace(/^additional\s+/i, ''), ctx) : null;
      if (phrase && !dice) continue; // an extra the table cannot put in numbers: by hand
      push({ who, kind: 'surge', dice, range, text: sentence, ...bloodied });
    } else if (asIf) {
      const n = asIf[4]?.toLowerCase() === 'three' ? 3 : asIf[4]?.toLowerCase() === 'two' ? 2 : 1;
      push({ who, kind: 'asIfSurge', dice: null, range, text: sentence, ...(n > 1 ? { surges: n } : {}), ...bloodied });
    } else if (fixed) {
      const dice = healAmountDice(levelExtra ?? fixed[4], ctx);
      if (!dice) continue;
      push({ who, kind: 'fixed', dice, range, text: sentence, ...bloodied });
    }
  }
  return out;
}

/** 0.8.353 (V-CTABLE2): grants that land on more than one creature at once — each recipient's seat is offered its own
 *  surge (the common brief's seat rule), never spent for it. */
export function isGroupGrant(g: Pick<HealGrant, 'who'>): boolean {
  return g.who === 'allies' || g.who === 'selfAndAllies' || g.who === 'targets';
}

/** 0.8.353: the shaman's spirit companion on a by-hand table — a token of the same owner as the shaman's, with no
 *  character of its own, named for a spirit (the table has no companion link; this is the token the player placed). */
export function spiritCompanionToken<T extends { id: string; name: string; ownerId?: string | null; characterId?: string | null }>(
  tokens: readonly T[], actor: { id: string; ownerId?: string | null },
): T | null {
  const mine = tokens.filter(t => t.id !== actor.id && !t.characterId && /\bspirit\b/i.test(t.name)
    && (!actor.ownerId || t.ownerId === actor.ownerId));
  return mine.length === 1 ? mine[0] : mine.find(t => /companion/i.test(t.name)) ?? null;
}

/** 0.8.353 (V-CTABLE2 — heals on a monster's card): a stat block speaks of its creature by name or as "it" ("The war
 *  priest regains 10 hit points", "each ally within 5 squares of the war priest", "each ally within 5 squares of it");
 *  the heal grammar reads a card's user as "you". The creature's own name (and "the <name>") becomes "you" — at the
 *  start of a sentence "You" — and "of it" / "of the <name>" after a distance becomes "of you". Pure. */
export function monsterHealVoice(text: string, name: string): string {
  if (!text) return '';
  const esc = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = text;
  if (esc) out = out.replace(new RegExp(`\\b(?:the\\s+)?${esc}\\b`, 'gi'), 'you');
  out = out.replace(/\b(squares?) of it\b/gi, '$1 of you');
  out = out.replace(/(^|[.;]\s+)it regains\b/gi, '$1you regain');
  out = out.replace(/(^|[.;]\s+)you regains\b/gi, '$1you regain');
  return out;
}

/** 0.8.353: squares between two tokens' footprints (Chebyshev; 1 = adjacent). */
export function footprintGap(a: { x: number; y: number; size?: number }, b: { x: number; y: number; size?: number }): number {
  const sa = Math.max(1, a.size ?? 1);
  const sb = Math.max(1, b.size ?? 1);
  const dx = Math.max(b.x - (a.x + sa - 1), a.x - (b.x + sb - 1), 0);
  const dy = Math.max(b.y - (a.y + sa - 1), a.y - (b.y + sb - 1), 0);
  return Math.max(dx, dy);
}
