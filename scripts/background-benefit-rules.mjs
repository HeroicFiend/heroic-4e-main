/** Narrow, unconditional background prose patterns used by data curation only. */
const SKILLS = ['Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy',
  'Dungeoneering', 'Endurance', 'Heal', 'History', 'Insight', 'Intimidate',
  'Nature', 'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery'];
const list = text => text.split(/,?\s+and\s+|,\s*/).map(s => s.trim()).filter(Boolean);

export function backgroundBenefitRules(benefit, languageIds = {}) {
  const rules = [];
  // Start at the individual "you add" clause, never at a previous language
  // clause. Only accept whole whitelisted lists; choices/conditions stay prose.
  const clauses = benefit.split(/[.;]/).filter(sentence =>
    /^you\b/i.test(sentence.trim()) && !/\b(if|when|unless|while|instead|may|can|choose)\b/i.test(sentence)
  ).flatMap(sentence => sentence.split(/(?:,\s*(?:and\s+)?(?=you\b)|\s+and\s+(?=you\b))/i));
  for (const clause of clauses) {
    const skill = /^you add(?:s)? (.+?) to your class skill list$/i.exec(clause.trim());
    if (skill) {
      const names = list(skill[1]);
      if (names.length && names.every(n => SKILLS.includes(n))) {
        for (const name of names) rules.push({ tag: 'modify', attrs: {
          name, type: 'Skill Training', Field: 'UniversalClassSkill', value: 'true',
        } });
      }
    }
    const language = /^you add (.+?) to your list of languages known$/i.exec(clause.trim());
    if (language) {
      const names = list(language[1]);
      if (names.length && names.every(n => Object.hasOwn(languageIds, n))) {
        for (const name of names) rules.push({ tag: 'grant', attrs: { name: languageIds[name], type: 'Language' } });
      }
    }
  }
  // Preserve the original generator's skill bonus convention, including
  // Elfharrow's "Athletics checks and Nature checks".
  const bonus = benefit.match(/\+(\d+) bonus to ([^.]+)/i);
  if (bonus) {
    for (const name of list(bonus[2].replace(/\bchecks?\b/gi, ' ')).filter(n => SKILLS.includes(n))) {
      rules.push({ tag: 'statadd', attrs: { name: name + ' Misc', type: 'Background', value: '+' + bonus[1] } });
    }
  }
  return rules;
}
