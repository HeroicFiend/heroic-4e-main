/**
 * 0.8.353 (lane O-REROLL-D) — the CHECK rerolls 0.8.351 left by hand, and the reroll riders of the `reaction.reroll`
 * family: the card text the failed-check window (`engine/checkWindow.ts`) and the attack-roll reveal answer.
 *
 * Feature / feat sentences (`readCheckRerollFeature`, a pre-pass of `rerollGrantText.readRerollFeature`):
 *   - an expended power as the price — "If your fade away is not expended, you can reroll a Stealth check and use either
 *     result. Doing so expends fade away." (Fading Sneak, Honeyed Words, Guardian of the Towering Oak): `TriggerDef.expends`,
 *     offered to a seat;
 *   - Silent Shadows' per-ally bonus ("+1 for each such ally, to a maximum of +5") and its head ("within 5 squares of an
 *     ally that also has this feat"): `rerollCheck.bonusPerAlly`, `filter.allyWithFeature`, the feat's own flag;
 *   - "In addition, when you make an Endurance check, you roll twice and use either result." (Mul's Stamina);
 *   - a check with a PURPOSE the delve rolls: "any skill check made as a countermeasure to a trap" (Thymaran Engineer —
 *     the trap's disarm), "Bluff checks made to gain combat advantage and can reroll each such check once" (Sambrese Rake —
 *     the feint): `filter.checkPurpose`;
 *   - the action point's grant to the party — "each ally that can see and hear you can reroll all failed skill checks until
 *     the end of your next turn. The ally must keep the second result." (Counseled Action);
 *   - the reaction family: Luck of the Genies (a natural 1 on a save or a check), Shield of Ill Fortune (a natural 1 on an
 *     attack roll), Destiny Claimed (forced rerolls refused), Darren Gambler (+2 to the reroll, combat advantage granted
 *     when it comes in lower), Triggered Chaos / Plague of Chance (what the enemy's forced reroll does after Second Chance),
 *     Imminent Luck's power (the reroll's card kept when the reroll comes in lower).
 *
 * Power and item lines (`liftCheckRerollD`, a pre-pass of `parseEffectText`, and `readCheckRerollItemCard` for the item
 * powers that print no trigger): "Reroll that check, using the second result even if it's lower" (Choker of Eloquence,
 * Imperial Oration — "Use this power after you roll a Bluff or Diplomacy check"), "Reroll an Acrobatics check or an
 * Athletics check you just rolled. Use the new result." (Dynamic Belt, Boots of Balance), "Grant the ally the ability to
 * reroll the skill check, with a power bonus equal to your Wisdom modifier" (Crucial Advice), the standing grants of Dead Rat
 * Stealth, Trapfinding, Skaivani's Anklets, Guildmaster's Gloves and the Elixir of Luck, Profound Flashback's three d20s.
 *
 * What stays by hand is said (the checks the delve never rolls — rituals, balance, monster knowledge, ability checks; a
 * price after the roll — Traveler's Gift of Action; Avandra's Luck's luck tokens).
 */
import type { AbilityKey, Effect, PowerDef, TriggerDef } from './types.js';
import { skillListOf } from './rerollDiceText.js';
import { SPLIT_AFTER_DOT_BANG_QUERY_CAP } from '../rules/lookbehindFree.js';

type Line = { text: string; verdict: 'automated' | 'noted'; note?: string; family?: string };
export interface CheckRerollFeatureRead { rest: string; triggers: TriggerDef[]; lines: Line[]; features: string[]; modifiers: import('./types.js').Modifier[] }

function keyOf(label: string): string {
  const words = label.toLowerCase().match(/[a-z0-9]+/g) ?? ['grant'];
  return words.map((w, i) => (i === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1))).join('');
}
const sentencesOf = (text: string): string[] => text.split(SPLIT_AFTER_DOT_BANG_QUERY_CAP).map(s => s.trim()).filter(Boolean);
const KNOWLEDGE = ['arcana', 'dungeoneering', 'history', 'nature', 'religion'];
/** The Intelligence- and Charisma-based skills (Ribbon of Limitless Questions). */
const INT_CHA = ['arcana', 'history', 'religion', 'bluff', 'diplomacy', 'intimidate', 'streetwise'];
const ABIL_WORD: Record<string, AbilityKey> = { strength: 'str', constitution: 'con', dexterity: 'dex', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
/** "a Stealth check", "a Bluff check or a Diplomacy check", "an Acrobatics check or an Athletics check" → the skills. */
function skillsOf(list: string): string[] | null {
  return skillListOf(list.replace(/\bchecks?\b/gi, ' ').replace(/\s+/g, ' ').trim());
}

/** The feature pre-pass. Each sentence read is taken out of `rest`; what it adds comes back with its line. */
export function readCheckRerollFeature(text: string, name: string): CheckRerollFeatureRead {
  const out: CheckRerollFeatureRead = { rest: text, triggers: [], lines: [], features: [], modifiers: [] };
  const label = name;
  const take = (m: RegExpExecArray): void => { out.rest = (out.rest.slice(0, m.index) + ' ' + out.rest.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim(); };
  let m: RegExpExecArray | null;

  // Fading Sneak, Honeyed Words, Guardian of the Towering Oak.
  if ((m = /If your ([a-z' -]+?) is not expended, you can reroll (an? [A-Za-z]+ check(?:,? or an? [A-Za-z]+ check)*) and use either result\.\s*Doing so expends \1\./i.exec(out.rest))) {
    const skills = skillsOf(m[2]);
    if (skills) {
      out.triggers.push({ when: 'skillCheckFailed', who: 'self', filter: { skill: skills }, then: { effects: [{ kind: 'rerollCheck', keep: 'higher' }] },
        expends: [m[1].toLowerCase().trim()], actionCost: 'none', auto: false, offer: true, offerDefault: 'decline', label, feature: keyOf(label) });
      take(m);
      out.lines.push({ text: m[0], verdict: 'automated' });
    }
  }
  // Silent Shadows.
  if ((m = /Whenever you roll a result you dislike on an? ([A-Za-z]+) check and you are within (\d+) squares of an ally that also has this feat, you can reroll the \1 check with a \+(\d+) bonus for each such ally, to a maximum of \+(\d+)\.\s*You can then use the best result\./i.exec(out.rest))) {
    const skills = skillsOf(m[1]);
    if (skills) {
      const feature = keyOf(label);
      const within = parseInt(m[2], 10);
      out.features.push(feature);
      out.triggers.push({ when: 'skillCheckFailed', who: 'self', filter: { skill: skills, allyWithFeature: { feature, within } },
        then: { effects: [{ kind: 'rerollCheck', keep: 'higher', bonusPerAlly: { feature, within, max: parseInt(m[4], 10) } }] }, actionCost: 'none', auto: true, label, feature });
      take(m);
      out.lines.push({ text: m[0], verdict: 'automated' });
    }
  }
  // Mul's Stamina: "In addition, when you make an Endurance check, you roll twice and use either result."
  if ((m = /(?:In addition, )?(?:when|whenever) you make (an? [A-Za-z]+ check(?:,? or an? [A-Za-z]+ check)*), you roll twice and use either result\./i.exec(out.rest))) {
    const skills = skillsOf(m[1]);
    if (skills) {
      out.triggers.push({ when: 'skillCheckFailed', who: 'self', filter: { skill: skills }, then: { effects: [{ kind: 'rerollCheck', keep: 'higher' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
      take(m);
      out.lines.push({ text: m[0], verdict: 'automated' });
    }
  }
  // Thymaran Engineer: "You may reroll any skill check made as a countermeasure to a trap, keeping the second result."
  if ((m = /You (?:may|can) reroll any skill check made as a countermeasure to a trap, keeping the second result\./i.exec(out.rest))) {
    out.triggers.push({ when: 'skillCheckFailed', who: 'self', filter: { checkPurpose: ['disarm'] }, then: { effects: [{ kind: 'rerollCheck', keep: 'second' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
  }
  // Sambrese Rake: "You gain a +3 bonus to Bluff checks made to gain combat advantage and can reroll each such check once. You
  // must use the second result. Also, when you succeed on such a check, you can shift 1 square as part of the action."
  if ((m = /You gain a \+(\d+) bonus to Bluff checks made to gain combat advantage and can reroll each such check once\.\s*You must use the second result\./i.exec(out.rest))) {
    out.triggers.push({ when: 'skillCheckFailed', who: 'self', filter: { skill: ['bluff'], checkPurpose: ['feint'] }, then: { effects: [{ kind: 'rerollCheck', keep: 'second' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    take(m);
    out.lines.push({ text: 'can reroll each such check once. You must use the second result.', verdict: 'automated' });
    out.lines.push({ text: `+${m[1]} bonus to Bluff checks made to gain combat advantage`, verdict: 'noted', note: `the +${m[1]} to a feint's Bluff check is not added to the delve's roll (its reroll is made) — add it by hand`, family: 'skill.bonus' });
  }
  // Counseled Action.
  if ((m = /When you spend an action point to take an extra action, each ally that can see and hear you can reroll all failed skill checks until the end of your next turn\.\s*The ally must keep the second result\./i.exec(out.rest))) {
    const grant: Effect = { kind: 'grantTrigger', who: 'eachAlly', duration: 'eont', grant: { uses: 'standing' },
      trigger: { when: 'skillCheckFailed', who: 'self', then: { effects: [{ kind: 'rerollCheck', keep: 'second' }] }, actionCost: 'none', auto: true, label, feature: `${keyOf(label)}Grant` } };
    out.triggers.push({ when: 'spendActionPoint', who: 'self', then: { effects: [grant] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
  }
  // Luck of the Genies: "Whenever you roll a natural 1 on a saving throw or a skill check, you can reroll it."
  if ((m = /Whenever you roll a natural 1 on a saving throw or a skill check, you can reroll it\./i.exec(out.rest))) {
    out.triggers.push({ when: 'saveFailed', who: 'self', filter: { naturalAtMost: 1 }, then: { effects: [{ kind: 'rerollSave' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    out.triggers.push({ when: 'skillCheckFailed', who: 'self', filter: { naturalAtMost: 1 }, then: { effects: [{ kind: 'rerollCheck', keep: 'second' }] }, actionCost: 'none', auto: true, label, feature: `${keyOf(label)}Check` });
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
  }
  // Shield of Ill Fortune: "Whenever you roll a natural 1 on an attack roll, you can reroll it. If you roll a second natural
  // 1, you can't reroll it." — the second sentence is the rule of one reroll per roll.
  if ((m = /Whenever you roll a natural 1 on an attack roll, you can reroll it\.\s*If you roll a second natural 1, you can't reroll it\./i.exec(out.rest))) {
    out.triggers.push({ when: 'missed', who: 'self', filter: { naturalAtMost: 1 }, then: { effects: [{ kind: 'rerollAttack' }] }, actionCost: 'none', auto: true, label, feature: keyOf(label) });
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
    // "In addition, when any enemy rolls a natural 1 on an attack roll against you, that enemy is stunned until the end of
    // your next turn, and you can slide the enemy 3 squares as an immediate reaction." — the stun lands on the miss; the
    // slide is the immediate reaction (offered to a seat).
    const more = /In addition, when any enemy rolls a natural 1 on an attack roll against you, that enemy is stunned until the end of your next turn, and you can slide the enemy (\d+) squares as an immediate reaction\./i.exec(out.rest);
    if (more) {
      out.triggers.push({ when: 'enemyMissesMe', who: 'enemy', filter: { naturalAtMost: 1 }, then: { effects: [{ kind: 'condition', condition: 'stunned', duration: 'eont', who: 'target' } as Effect] }, actionCost: 'none', auto: true, label, feature: `${keyOf(label)}Stun` });
      out.triggers.push({ when: 'enemyMissesMe', who: 'enemy', filter: { naturalAtMost: 1 }, then: { effects: [{ kind: 'forcedMove', move: 'slide', squares: parseInt(more[1], 10), who: 'target' } as Effect] }, actionCost: 'immediateReaction', label: `${label} (slide)`, feature: `${keyOf(label)}Slide` });
      take(more);
      out.lines.push({ text: more[0], verdict: 'automated' });
    }
  }
  // Destiny Claimed: "You cannot be forced to reroll any roll. If you choose to reroll when you would be forced to do so, you
  // can make two rolls and take the higher result." — the forced reroll is refused (keeping the roll is the holder's call,
  // and keeping a hit is never worse for the hit than a best-of-two that may miss).
  if ((m = /You cannot be forced to reroll any roll\.\s*If you choose to reroll when you would be forced to do so, you can make two rolls and take the higher result\./i.exec(out.rest))) {
    out.features.push('destinyClaimed');
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
  }
  // Darren Gambler: "When you reroll an attack roll, skill check, or ability check, you gain a +2 bonus to the roll. If the
  // second result is less than the first, you grant combat advantage to all attackers until the end of your next turn."
  if ((m = /When you reroll an attack roll, skill check, or ability check, you gain a \+(\d+) bonus to the roll\.\s*If the second result is less than the first, you grant combat advantage to all attackers until the end of your next turn\./i.exec(out.rest))) {
    out.modifiers.push({ source: label, applies: 'reroll', type: 'untyped', value: parseInt(m[1], 10), predicate: { kind: 'always' } });
    out.features.push('darrenGambler');
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
  }
  // Triggered Chaos: "When you use your second chance racial power, you gain an additional benefit based on the result of the
  // reroll. If the enemy's reroll is an even number, you can slide the enemy 1 square after the attack. If the enemy's reroll
  // is an odd number, you can shift 1 square after the attack."
  if ((m = /When you use your second chance racial power, you gain an additional benefit based on the result of the reroll\.\s*If the enemy's reroll is an even number, you can slide the enemy 1 square after the attack\.\s*If the enemy's reroll is an odd number, you can shift 1 square after the attack\./i.exec(out.rest))) {
    out.features.push('triggeredChaos');
    take(m);
    out.lines.push({ text: m[0], verdict: 'automated' });
  }
  // Plague of Chance: "When you use second chance and the rerolled attack roll misses, the attacker takes fire and necrotic
  // damage equal to your level and cannot see you until the end of your next turn. If you have the Student of the Plague
  // feat, the attacker also takes fire and necrotic damage equal to your level if the rerolled attack roll hits."
  if ((m = /When you use second chance and the rerolled attack roll misses, the attacker takes fire and necrotic damage equal to your level and cannot see you until the end of your next turn\.(\s*If you have the Student of the Plague feat, the attacker also takes fire and necrotic damage equal to your level if the rerolled attack roll hits\.)?/i.exec(out.rest))) {
    out.features.push('plagueOfChance');
    take(m);
    out.lines.push({ text: m[0].replace(m[1] ?? '', '').trim(), verdict: 'automated' });
    if (m[1]) out.lines.push({ text: m[1].trim(), verdict: 'noted', note: 'the Student of the Plague rider (damage on a rerolled hit) is by hand — the feat is not read here', family: 'reaction.reroll' });
  }
  return out;
}

/**
 * The power/item line pre-pass: the check-reroll sentences 0.8.351's reader left (`liftRerollCheck`), each read whole.
 * `abilities` resolves "a power bonus equal to your Wisdom modifier".
 */
export function liftCheckRerollD(text: string, label: string, abilities?: Record<AbilityKey, number>): { rest: string; effects: Effect[] } {
  const effects: Effect[] = [];
  const kept: string[] = [];
  const mod = (w: string): number | null => (abilities ? Math.max(0, Math.floor(((abilities[ABIL_WORD[w.toLowerCase()]] ?? 10) - 10) / 2)) : null);
  const list = sentencesOf(text);
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    let m: RegExpExecArray | null;
    // "You don't expend the use of the power that gave you the reroll." (Imminent Luck, on `rerollLower`)
    if (/^You don't expend the use of the power that gave you the reroll\.?$/i.test(s)) { effects.push({ kind: 'keepRerollUse' }); continue; }
    // "Reroll that check, using the second result(, even if it's lower)." (Choker of Eloquence, Imperial Oration)
    if (/^Reroll that check, using the (?:second|new) result(?:,? even if it'?s lower)?\.?$/i.test(s)) { effects.push({ kind: 'rerollCheck', keep: 'second' }); continue; }
    // "Grant the ally the ability to reroll the skill check, with a power bonus equal to your Wisdom modifier." (Crucial Advice)
    if ((m = /^Grant the ally the ability to reroll the skill check(?:, with a (?:power )?bonus equal to your (strength|constitution|dexterity|intelligence|wisdom|charisma) modifier|, with an? \+(\d+) (?:power )?bonus)?\.?$/i.exec(s))) {
      const b = m[1] ? mod(m[1]) : m[2] ? parseInt(m[2], 10) : 0;
      if (b == null) { kept.push(s); continue; }
      effects.push({ kind: 'rerollCheck', keep: 'second', ...(b ? { bonus: b } : {}) });
      continue;
    }
    // "If an ally is the target, the ally can reroll the skill check, using either result." (Slick Negotiator — the ally's half)
    if (/^If an ally is the target, the ally can reroll the skill check, using either result\.?$/i.test(s)) { effects.push({ kind: 'rerollCheck', keep: 'higher' }); continue; }
    // "You can You or the ally rerolls the check and uses the new result." (Crown of Command, after the item head's cut)
    if (/^(?:You can )?You or the ally rerolls the check and uses the new result\.?$/i.test(s)) { effects.push({ kind: 'rerollCheck', keep: 'second' }); continue; }
    // "The target can reroll the skill check with a +2 power bonus." (Problem Solver)
    if ((m = /^The target can reroll the skill check with an? \+(\d+) (?:power )?bonus\.?$/i.exec(s))) { effects.push({ kind: 'rerollCheck', keep: 'second', bonus: parseInt(m[1], 10) }); continue; }
    // "Reroll the check with a +2 power bonus and use either result." (Ribbon of Limitless Questions)
    if ((m = /^Reroll the (?:skill )?check with an? \+(\d+) (?:power )?bonus and use either result\.?$/i.exec(s))) { effects.push({ kind: 'rerollCheck', keep: 'higher', bonus: parseInt(m[1], 10) }); continue; }
    // "Reroll the Perception or Stealth check and use either result." (Inquisitive Shadowing)
    if ((m = /^Reroll the ([A-Za-z]+)(?: or ([A-Za-z]+))? check and use either result\.?$/i.exec(s)) && skillsOf(`${m[1]}${m[2] ? ` or ${m[2]}` : ''}`)) { effects.push({ kind: 'rerollCheck', keep: 'higher' }); continue; }
    // "Until the end of the encounter, you gain a +2 power bonus to Stealth checks and Thievery checks. If you dislike the
    // result of a Stealth check or a Thievery check, you can end this effect as a free action to reroll the check with a +5
    // bonus." (Dead Rat Stealth) — a grant spent by its use, the power's own conditions ended with it.
    if ((m = /^If you dislike the result of (an? [A-Za-z]+ check(?: or an? [A-Za-z]+ check)*), you can end this effect as a free action to reroll the check with an? \+(\d+) bonus\.?$/i.exec(s))) {
      const skills = skillsOf(m[1]);
      if (!skills) { kept.push(s); continue; }
      effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'once' },
        trigger: { when: 'skillCheckFailed', who: 'self', filter: { skill: skills }, then: { effects: [{ kind: 'rerollCheck', keep: 'second', bonus: parseInt(m[2], 10) }, { kind: 'endEffects', which: 'all', who: 'self', ownLabel: true } as Effect] },
          actionCost: 'free', auto: false, offer: true, offerDefault: 'decline', label, feature: `${keyOf(label)}Reroll` } });
      continue;
    }
    // "Until the end of the encounter, you can reroll Thievery checks to disable the trap. You must use the second result."
    // (Trapfinding) — every disarm check of the encounter.
    if ((m = /^Until the end of the encounter, you can reroll ([A-Za-z]+) checks to disable the trap\.?$/i.exec(s)) && skillsOf(m[1])) {
      const keep = /^You must use the second result\.?$/i.test(list[i + 1] ?? '') ? (i++, 'second' as const) : 'second' as const;
      // The check that set the card off is rerolled now (`rerollCheck`); the grant answers the encounter's later ones.
      effects.push({ kind: 'rerollCheck', keep }, { kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'standing' },
        trigger: { when: 'skillCheckFailed', who: 'self', filter: { skill: skillsOf(m[1])!, checkPurpose: ['disarm'] }, then: { effects: [{ kind: 'rerollCheck', keep }] }, actionCost: 'none', auto: true, label, feature: `${keyOf(label)}Grant` } });
      continue;
    }
    // "Each time you make a Thievery check during this encounter, roll twice and take the higher result." (Guildmaster's Gloves)
    if ((m = /^Each time you make an? ([A-Za-z]+) check during this encounter, roll twice and take the higher result\.?$/i.exec(s)) && skillsOf(m[1])) {
      effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'standing' },
        trigger: { when: 'skillCheckFailed', who: 'self', filter: { skill: skillsOf(m[1])! }, then: { effects: [{ kind: 'rerollCheck', keep: 'higher' }] }, actionCost: 'none', auto: true, label, feature: `${keyOf(label)}Grant` } });
      continue;
    }
    // "While this bonus is in effect, when you make an Acrobatics check or Athletics check and roll 5 or lower, you can reroll
    // the check." (Skaivani's Anklets — the bonus is "until the end of your next turn")
    if ((m = /^While this bonus is in effect, when you make an? ([A-Za-z]+) check or (?:an? )?([A-Za-z]+) check and roll (\d+) or lower, you can reroll the check\.?$/i.exec(s)) && skillsOf(`${m[1]} or ${m[2]}`)) {
      const prev = list[i - 1] ?? '';
      const clock = /until the end of your next turn/i.test(prev) ? 'eont' as const : 'thisTurn' as const;
      effects.push({ kind: 'grantTrigger', who: 'self', duration: clock, grant: { uses: 'standing' },
        trigger: { when: 'skillCheckFailed', who: 'self', filter: { skill: skillsOf(`${m[1]} or ${m[2]}`)!, naturalAtMost: parseInt(m[3], 10) }, then: { effects: [{ kind: 'rerollCheck', keep: 'second' }] }, actionCost: 'none', auto: true, label, feature: `${keyOf(label)}Grant` } });
      continue;
    }
    // "Once before the end of the encounter, you can reroll a failed skill check, attack roll, or saving throw. You must use
    // the second result." (Elixir of Luck) — one grant, three heads.
    if (/^Once before the end of the encounter, you can reroll a failed skill check, attack roll, or saving throw\.?$/i.test(s)) {
      if (/^You must use the second result\.?$/i.test(list[i + 1] ?? '')) i++;
      effects.push({ kind: 'grantTrigger', who: 'self', duration: 'encounter', grant: { uses: 'once' },
        trigger: { when: 'missed', who: 'self', alsoWhen: 'saveFailed', also: [{ when: 'skillCheckFailed' }], then: { effects: [{ kind: 'rerollAttack' }, { kind: 'rerollSave' }, { kind: 'rerollCheck', keep: 'second' }] },
          actionCost: 'none', auto: false, offer: true, offerDefault: 'decline', label, feature: `${keyOf(label)}Grant` } });
      continue;
    }
    // "Reroll three d20s for the triggering roll, and use any result. If you roll the same number on any two dice, after you
    // complete the action related to the triggering roll, you are dazed until the end of your next turn." (Profound Flashback)
    if ((m = /^Reroll (two|three|four) d20s for the triggering roll, and use any result\.?$/i.exec(s))) {
      const rolls = ({ two: 2, three: 3, four: 4 } as Record<string, number>)[m[1].toLowerCase()];
      const dazed = /^If you roll the same number on any two dice, after you complete the action related to the triggering roll, you are dazed until the end of your next turn\.?$/i.test(list[i + 1] ?? '');
      if (dazed) i++;
      effects.push({ kind: 'rerollAttack', rolls, ...(dazed ? { dazedOnDoubles: true } : {}) } as Effect, { kind: 'rerollCheck', keep: 'higher', rolls, ...(dazed ? { dazedOnDoubles: true } : {}) });
      continue;
    }
    kept.push(s);
  }
  return { rest: effects.length ? kept.join(' ') : text, effects };
}

/**
 * The item powers whose reroll names its own moment (no Trigger line): "Use this power after you roll a Bluff or Diplomacy
 * check." / "Reroll an Acrobatics check or an Athletics check you just rolled." / "You can use this power when you or an ally
 * within 5 squares of you rolls a poor Diplomacy or Intimidate check." — the card's trigger is the failed check of those
 * skills, its answer the reroll. Returns true when it set the trigger.
 */
export function readCheckRerollItemCard(def: PowerDef, effectLine: string | null | undefined, label: string, notes: string[]): boolean {
  const text = String(effectLine ?? '').replace(/\s+/g, ' ').trim();
  if (!text || def.trigger) return false;
  let m: RegExpExecArray | null;
  let head: { who: 'self' | 'ally'; skills: string[]; range?: number; alsoSelf?: boolean } | null = null;
  let keep: 'second' | 'higher' = 'second';
  if ((m = /^Use this power after you roll an? ([A-Za-z]+) or ([A-Za-z]+) check\.\s*Reroll that check, using the (?:second|new) result(?:,? even if it'?s lower)?\.?$/i.exec(text))) {
    const skills = skillsOf(`${m[1]} or ${m[2]}`);
    if (skills) head = { who: 'self', skills };
  } else if ((m = /^Reroll (an? [A-Za-z]+ check(?: or an? [A-Za-z]+ check)?) you just (?:rolled|made)\.\s*Use the new result\.?$/i.exec(text))) {
    const skills = skillsOf(m[1]);
    if (skills) head = { who: 'self', skills };
  } else if ((m = /^You can use this power when you or an ally within (\d+) squares of you rolls a poor ([A-Za-z]+) or ([A-Za-z]+) check\.\s*You or the ally rerolls the check and uses the new result\.?$/i.exec(text))) {
    const skills = skillsOf(`${m[2]} or ${m[3]}`);
    if (skills) head = { who: 'ally', skills, range: parseInt(m[1], 10), alsoSelf: true };
  }
  if (!head) return false;
  def.trigger = {
    when: 'skillCheckFailed', who: head.who, filter: { skill: head.skills, ...(head.range ? { range: head.range } : {}) },
    ...(head.alsoSelf ? { also: [{ when: 'skillCheckFailed' as const, who: 'self' as const, filter: { skill: head.skills } }] } : {}),
    then: { effects: [{ kind: 'rerollCheck', keep }] }, actionCost: 'free', label, feature: keyOf(label),
  };
  def.effect = (def.effect ?? []).filter(e => e.kind !== 'rerollCheck');
  for (let i = notes.length - 1; i >= 0; i--) if (/\breroll\b/i.test(notes[i]) && /\bcheck\b/i.test(notes[i])) notes.splice(i, 1);
  return true;
}

/** Ribbon of Limitless Questions' head: "You fail an Intelligence- or Charisma-based skill check during a skill challenge". */
export function readCheckHeadD(s: string): { when: 'skillCheckFailed' | 'rerollLower'; who: 'self' | 'ally'; filter?: NonNullable<TriggerDef['filter']>; also?: NonNullable<TriggerDef['also']> } | null {
  const t = s.trim().replace(/\.$/, '').toLowerCase();
  let m: RegExpExecArray | null;
  // Imminent Luck: "You use a power that gives you a reroll, and the reroll is lower than the original roll" (`rerollLower`).
  if (/^you use a power that gives you a reroll, and the reroll is lower than the original roll$/.test(t)) return { when: 'rerollLower', who: 'self' };
  if (/^you fail an intelligence- or charisma-based skill check during a skill challenge$/.test(t)) return { when: 'skillCheckFailed', who: 'self', filter: { skill: [...INT_CHA], checkPurpose: ['challenge'] } };
  // "An ally within 10 squares of you fails a check with a skill in which you're trained" (Problem Solver); "An ally within
  // range that you can see or hear makes a skill check using a skill in which you're trained" (Crucial Advice — the
  // range is the card's own).
  if ((m = /^an ally within (\d+) squares of you fails a check with a skill in which you(?:'| a)re trained$/.exec(t))) return { when: 'skillCheckFailed', who: 'ally', filter: { range: parseInt(m[1], 10), skillTrainedByOwner: true } };
  if (/^an ally within range that you can see or hear makes a skill check using a skill in which you(?:'| a)re trained$/.test(t)) return { when: 'skillCheckFailed', who: 'ally', filter: { skillTrainedByOwner: true } };
  // "You make a Perception or Stealth check opposed by another creature and dislike the result" (Inquisitive Shadowing): the
  // delve's Stealth check opposed by a creature is Hide (against passive Perception); its Perception search is not a check
  // with a DC, so that half has nothing to answer.
  if ((m = /^you make a ([a-z]+) or ([a-z]+) check opposed by another creature and dislike the result$/.exec(t))) {
    const skills = skillListOf(`${m[1]} or ${m[2]}`);
    if (skills) return { when: 'skillCheckFailed', who: 'self', filter: { skill: skills, checkPurpose: ['hide'] } };
  }
  // "Use this power after you roll a Bluff or Diplomacy check." (Choker of Eloquence, Imperial Oration — the item head's words)
  if ((m = /^(?:after|when) you roll an? ([a-z]+) or ([a-z]+) check$/.exec(t))) {
    const skills = skillListOf(`${m[1]} or ${m[2]}`);
    if (skills) return { when: 'skillCheckFailed', who: 'self', filter: { skill: skills } };
  }
  // "You can use this power when you or an ally within 5 squares of you rolls a poor Diplomacy or Intimidate check." (Crown
  // of Command) — the ally's head, and the user's own as a second head (`also`).
  if ((m = /^(?:when )?you or an ally within (\d+) squares of you rolls a poor ([a-z]+) or ([a-z]+) check$/.exec(t))) {
    const skills = skillListOf(`${m[2]} or ${m[3]}`);
    if (skills) return { when: 'skillCheckFailed', who: 'ally', filter: { skill: skills, range: parseInt(m[1], 10) }, also: [{ when: 'skillCheckFailed', who: 'self', filter: { skill: skills } }] };
  }
  // "You find a trap with a Perception check" (Trapfinding): the delve finds a trap by passive Perception, and the card's use
  // — "until the end of the encounter, you can reroll Thievery checks to disable the trap" — first matters when a disarm
  // check fails; it is answered there (the failed check rerolled, the rest of the encounter's disarm checks granted).
  if (/^you find a trap with a perception check$/.test(t)) return { when: 'skillCheckFailed', who: 'self', filter: { skill: ['thievery'], checkPurpose: ['disarm'] } };
  // "You or an ally in the burst makes a Bluff, Diplomacy, Intimidate, or Streetwise check and dislikes the result" (Slick
  // Negotiator) — the ally's half (its reroll); the user's own half is a +3 to the check, which the delve does not add.
  if ((m = /^you or an ally in the burst makes a ([a-z, ]+?) check and dislikes the result$/.exec(t))) {
    const skills = skillListOf(m[1].replace(/,? or /, ', '));
    if (skills) return { when: 'skillCheckFailed', who: 'ally', filter: { skill: skills } };
  }
  return null;
}

export { KNOWLEDGE };

/**
 * A card whose head lists a skill check beside an attack roll or a saving throw — "You make an attack roll, a skill check, or
 * an ability check, and you dislike the result" (Profound Flashback), "One ally within range of you misses on an attack
 * roll, fails a saving throw, or fails a skill check" (Fated Outcome), "You make an attack roll, a saving throw, or a skill
 * check and dislike the result" (Fool's Luck): the failed check is a further head (`also` → `skillCheckFailed`), answered by
 * a reroll of the check with the same bonus the attack reroll carries. Returns the trigger to use (unchanged when it does
 * not apply). The ability check stays unrolled (the delve rolls none).
 */
export function withSkillCheckHead(trigger: TriggerDef, triggerLine: string, effect: Effect[]): TriggerDef {
  if (!/\bskill checks?\b/i.test(triggerLine) || /\bto perform a ritual\b|\bduring a skill challenge\b/i.test(triggerLine)) return trigger;
  if (!['madeAttackRoll', 'missed', 'allyMisses', 'saveFailed'].includes(trigger.when)) return trigger;
  if ((trigger.also ?? []).some(h => h.when === 'skillCheckFailed')) return trigger;
  const fx = trigger.then.effects ?? [];
  const attack = fx.find((e): e is Extract<Effect, { kind: 'rerollAttack' }> => e.kind === 'rerollAttack');
  const save = fx.find((e): e is Extract<Effect, { kind: 'rerollSave' }> => e.kind === 'rerollSave');
  if (!attack && !save && !fx.some(e => e.kind === 'rollTwice')) return trigger;
  const ally = trigger.who === 'ally' || trigger.when === 'allyMisses';
  const range = trigger.filter?.range;
  const head = { when: 'skillCheckFailed' as const, who: ally ? 'ally' as const : 'self' as const, ...(ally && range ? { filter: { range } } : {}) };
  let effects = fx;
  if (!fx.some(e => e.kind === 'rerollCheck')) {
    const bonus = attack?.bonus ?? save?.bonus ?? 0;
    const check: Effect = { kind: 'rerollCheck', keep: fx.some(e => e.kind === 'rollTwice') ? 'higher' : 'second', ...(bonus ? { bonus } : {}) };
    effects = [...fx, check];
    effect.push(check);
  }
  return { ...trigger, also: [...(trigger.also ?? []), head], then: { ...trigger.then, effects } };
}

/** The rerolls the stage-one reroll rolls for a card read with several dice (Profound Flashback's three d20s). */
export function attackRerollDiceOf(trigger: TriggerDef | null | undefined): { rolls: number; dazedOnDoubles: boolean } | null {
  const e = (trigger?.then.effects ?? []).find((x): x is Extract<Effect, { kind: 'rerollAttack' }> => x.kind === 'rerollAttack');
  const rolls = (e as { rolls?: number } | undefined)?.rolls;
  return rolls && rolls > 1 ? { rolls, dazedOnDoubles: !!(e as { dazedOnDoubles?: boolean }).dazedOnDoubles } : null;
}
