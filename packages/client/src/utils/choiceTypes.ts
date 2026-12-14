/**
 * 0.8.354 (WVnUP6qJFzmSsTNJPHEz): which choice types each builder step's inline picker answers, for the
 * things that step picks. A type left out here is a pick asked for on NO tab — the "1 choice remaining" badge counts
 * it and nothing renders it. The lists follow a survey of the live compendium (2026-11-10: 119 themes, 862
 * backgrounds, 579 paragon paths, 115 epic destinies), read rule by rule:
 *
 *   themes        Class Feature, Power, Language (Ghost of the Past, Scholar ×2, Wizard's Apprentice), Skill Training
 *   backgrounds   Language (Dragon Coast, Luruar, Explorer/Guide, Waterdeep … nine), Background Choice
 *   paragon paths Class Feature, Trait Package, Power, Proficiency (Weapon Training, Luck Blade), Familiar (Familiar
 *                 Forms, Second Familiar), Language (Well Traveled), Skill Training, Feat
 *   epic destinies Class Feature, Racial Trait (a destiny that hands out a racial power's ability/element picks), Power
 *
 * Skill Training picks are the Skills step's and Feat picks the Feats step's; slot-style Power picks ("…,encounter,7")
 * are the Powers step's slots and the inline picker skips them itself, so naming 'Power' here only adds the list-style
 * ones (Desert Manifestation, Heir of Siberys).
 */
export const THEME_CHOICE_TYPES: string[] = ['Class Feature', 'Power', 'Racial Trait', 'Language'];
// 0.8.358: 'Background Choice' was named in the survey above and missing from the list, so "Birth - Among Another
// Race" asked for its race on no tab; with it come the picks of a background's printed benefit (Noble Scion's
// knowledge skill, Windrise Ports' class skill) and 'Proficiency' (Gritty Sergeant, Noble Bred for War: a simple or
// military weapon). The book's ONE-benefit select is the scaffolding's own and is answered by the Details step's
// picker — its source is not in the background's bundle, so it is not drawn twice.
export const BACKGROUND_CHOICE_TYPES: string[] = ['Language', 'Background Choice', 'Proficiency'];
export const PATH_CHOICE_TYPES: string[] = [
  'Class Feature', 'Trait Package', 'Build', 'Power', 'Racial Trait', 'Race Ability Bonus', 'Language', 'Proficiency', 'Familiar',
];
