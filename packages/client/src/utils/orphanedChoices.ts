/**
 * Skill Training picks whose granting entry is gone (0.8.331 — owed since 0.8.330).
 *
 * A resolved choice is keyed `<selection type>:<source entry id>[:<index>]` — the select that asked lives on the
 * source entry (a feat, a class feature, a racial trait). When that entry stops being part of the build (a removed
 * feat, a changed class, a pick made under the 0.8.330 batch-bundle bug that scoped a feat's bundle to the race and
 * class chains), its `Skill Training:<source>` pick stayed in `resolvedChoices`: the choice VALUE's bundle is still
 * fetched at restore, so the skill kept being trained and the pick rode every save ("Skill Training: …" on the
 * export). `Power:` picks already had this guard (recompute skips a pick whose source is in no live bundle); the
 * same rule now covers Skill Training, and the store strips such picks from the state once the build's bundles
 * have loaded and from every save (never on the server: the save is the client's own Firestore document).
 *
 * A source is LIVE when its entry is in one of the build's loaded bundles — the same `allAvailable` list the
 * recompute evaluates from. Only entry-shaped sources are judged: a key whose source is not an id (a skill name, a
 * marker) is left alone.
 */

import { isHomebrewId } from './homebrewResolve.js';

const SOURCE_SCOPED = 'Skill Training:';

/** The source entry id a choice key names (`Skill Training:ID_FMP_FEAT_1:0` → `ID_FMP_FEAT_1`). */
export function choiceSourceOf(key: string): string {
  return key.split(':')[1] ?? '';
}

/** The `Skill Training:` keys of `choices` whose source entry is not in `liveSources`. */
export function orphanedSkillTrainingKeys(
  choices: Readonly<Record<string, unknown>>,
  liveSources: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  for (const key of Object.keys(choices)) {
    if (!key.startsWith(SOURCE_SCOPED)) continue;
    const src = choiceSourceOf(key);
    if (!(src.startsWith('ID_') || isHomebrewId(src))) continue;
    if (!liveSources.has(src)) out.push(key);
  }
  return out;
}

/** `choices` without `keys` (a new object; the input is not touched). */
export function withoutChoiceKeys<T>(choices: Readonly<Record<string, T>>, keys: readonly string[]): Record<string, T> {
  if (!keys.length) return { ...choices };
  const drop = new Set(keys);
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(choices)) if (!drop.has(k)) out[k] = v;
  return out;
}
