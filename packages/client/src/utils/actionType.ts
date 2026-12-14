/**
 * The action a power costs, as the one word every compact surface prints: the MM3 stat block and its plain-text
 * copy (utils/mm3Block.ts `actionWord`), the custom print sheet (customSheet `actionShort` reads that), and the
 * builder's one-line power rows (utils/powerRow.ts `shortAction`). One helper, so they cannot drift apart again
 * (0.8.317: cutting a trailing "action" printed "Immediate Re" for "Immediate Reaction"; the fix for that left the
 * data's glued "MoveAction" whole).
 *
 * Every spelling of entries.action_type in the live compendium (facet census, 2026-09-23): "Standard action",
 * "Standard Action", "Minor Action", "Minor action", "Minor", "Move Action", "Move action", "Move", "MoveAction"
 * (Noxious Step), "Free Action", "Free action", "Free", "Immediate Interrupt", "Immediate interrupt",
 * "Immediate Reaction", "Immediate reaction", "Immediate Rection" (Kinetic Chitin), "Opportunity Action",
 * "No Action", "No action", "See Ritual Card". The glued and misspelt forms are read the way the others are; a
 * value that names no action ("See Ritual Card") prints as the data wrote it.
 */

/** The book's word for each action, keyed by the lowercased stem left once " action" is cut off. */
const ACTION_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^standard$/, 'Standard'],
  [/^move$/, 'Move'],
  [/^minor$/, 'Minor'],
  [/^free$/, 'Free'],
  [/^opportunity$/, 'Opportunity'],
  [/^immediate interrupt$/, 'Immediate Interrupt'],
  // "Rection": one power's typo in the data (Kinetic Chitin).
  [/^immediate rea?ction$/, 'Immediate Reaction'],
  // "No Action" is a phrase of its own: cut its tail and the line reads "— No".
  [/^no$/, 'No action'],
];

/** "Standard action" → "Standard", "MoveAction" → "Move", "Immediate interrupt" → "Immediate Interrupt",
 *  "Immediate Reaction" stays whole, "No Action" → "No action"; '' for no action type at all. */
export function actionTypeWord(actionType: string | null | undefined): string {
  const raw = String(actionType ?? '').trim();
  if (!raw) return '';
  // Glued words come apart at the capital ("MoveAction" → "Move Action"); runs of space close up.
  const spaced = raw.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ');
  // `\s+`, never `\s*`: "Reaction" ENDS in "action".
  const stem = spaced.replace(/\s+actions?$/i, '').trim();
  const key = stem.toLowerCase();
  for (const [re, word] of ACTION_WORDS) if (re.test(key)) return word;
  return stem;
}
