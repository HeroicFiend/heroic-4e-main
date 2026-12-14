/**
 * Target-line parsing (table-complete follow-up).
 *
 * A power's Target line decides WHO a template preselects: a fireball
 * ("Each creature in the area") catches allies and enemies alike, a
 * dragonborn's breath ("Each creature in blast") likewise, a warlord's
 * shout ("You and each ally in burst") is friendly-only and includes the
 * caster. Sides are relative to the ATTACKER — a monster's "each enemy"
 * means the party.
 *
 * FAIL SOFT: unparseable lines return null and the caller keeps its
 * conservative default (enemies only) — the target chips stay toggleable
 * either way, so the table can always override.
 */

export type TargetKind = 'enemies' | 'allies' | 'creatures';

export interface ParsedTargetLine {
  kind: TargetKind;
  /** Whether the caster themself is a target when inside the area:
   *  'always'   — the line says so ("you and each ally")
   *  'never'    — the line excludes them ("each creature other than you",
   *               "each ally", "each enemy")
   *  'ifInArea' — RAW default for "each creature": an AREA burst includes
   *               its caster when they stand in it; close attacks never
   *               target their creator unless the line says so. */
  self: 'always' | 'never' | 'ifInArea';
}

export function parseTargetLine(line: string | null | undefined): ParsedTargetLine | null {
  if (!line) return null;
  const s = line.toLowerCase();

  // Friendly-with-self first — "you and each ally within/in ...", "you
  // and one ally", "you or an ally".
  if (/\byou\s+(?:and|or)\s+(?:each|every|all|one|an|up to \w+)?\s*all(?:y|ies)\b/.test(s)) {
    return { kind: 'allies', self: 'always' };
  }
  // Triggered powers name their target in the trigger — the template
  // still preselects the right side when aimed.
  const trig = s.match(/\btriggering\s+(enemy|creature|character|ally)\b/);
  if (trig) {
    return trig[1] === 'ally' ? { kind: 'allies', self: 'never' }
      : trig[1] === 'enemy' ? { kind: 'enemies', self: 'never' }
      : { kind: 'creatures', self: 'never' };
  }
  // "the enemy/creature you hit", "the enemy you missed", "the attacking
  // creature" — follow-up attacks against a hostile.
  if (/\b(?:enemy|creature)\s+you\s+(?:hit|missed)\b/.test(s) || /\battacking\s+creature\b/.test(s)) {
    return { kind: 'enemies', self: 'never' };
  }
  // Friendly-only: "each ally in burst", "one willing ally", "one or two
  // allies", "your beast companion".
  if (/\b(?:each|every|all|one|two|three|up to \w+)\b[^.;]{0,20}?\ball(?:y|ies)\b/.test(s)
    || /\byour\s+(?:beast\s+companion|spirit\s+companion)\b/.test(s)) {
    return { kind: 'allies', self: 'never' };
  }
  // Hostile: "each enemy in burst", "one enemy", "one or two enemies".
  if (/\b(?:each|every|all|one|two|three)\b[^.;]{0,20}?\benem(?:y|ies)\b/.test(s)) {
    return { kind: 'enemies', self: 'never' };
  }
  // Everyone: "each creature in burst/area", "any creature", "all
  // creatures" — with the explicit self-exclusion variant checked first.
  if (/\bcreatures?\b.*\bother than you\b/.test(s)) {
    return { kind: 'creatures', self: 'never' };
  }
  if (/\b(?:each|every|all|any|one|two|three)\b[^.;]{0,20}?\b(?:creatures?|characters?)\b/.test(s)) {
    return { kind: 'creatures', self: 'ifInArea' };
  }
  return null;
}

/** Does "Miss:" text mean half damage? ("Half damage.", "Half damage,
 *  and ...") — 4e's overwhelmingly dominant miss rider. */
export function missMeansHalfDamage(missText: string | null | undefined): boolean {
  return !!missText && /\bhalf damage\b/i.test(missText);
}

/** Complete simple creature-type target lines, shared by compilers. Unknown qualifiers stay out. */
export function parseTargetCreatureTypes(line:string|null|undefined):string[]|null {
  let s=(line??'').toLowerCase().trim().replace(/[.]$/,'').replace(/^(?:one|each|every|all|any|a|an|two|three)\s+/,'');
  s=s.replace(/\s+in (?:the )?(?:burst|blast|area)$/,'').replace(/\s+(?:creatures?|enemies|enemy)$/,'');
  const types=s.split(/\s+or\s+/).map(x=>x.replace(/^(?:a|an)\s+/,'').replace(/\s+creatures?$/,''));
  const known=new Set(['undead','demon','devil','dragon','construct','humanoid','beast','magical beast','animate','aberrant','elemental','fey','immortal','natural','shadow']);
  return types.length&&types.every(x=>known.has(x))?[...new Set(types)]:null;
}
