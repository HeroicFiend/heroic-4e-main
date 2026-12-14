/**
 * 0.8.359 — (tracker PjcL3MPb2OOgDT7wnIh3, "Whip does not have a weapon group"): "the whip is listed in the
 * description as being in the flail group but in the program logic it's in the non-existent whip weapon group … I
 * tested with Flail Expertise in a delve and it wasn't applying to whip attacks."
 *
 * The compendium row carried Group "Whip" (its own printed text says Flail; migration 096 corrects the row). But a
 * character keeps the group on its equipment row from the day the weapon was added, so every whip already on a sheet
 * says "Whip" whatever the compendium says now. A weapon's group text is therefore read HERE, wherever it becomes a
 * list — the builder's rules, the sheet's math and the delve's seat — and a group the game does not have is read as
 * the one the weapon belongs to.
 */

/** Groups the data has carried that are not weapon groups, and the group their weapons belong to. */
const NOT_A_GROUP: Readonly<Record<string, string>> = { whip: 'flail' };

/** "Heavy Blade, Polearm" / "Axe/Spear" → ['heavy blade', 'polearm']: lowercase, in order, no blanks, no repeats. */
export function weaponGroupList(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const raw of String(text ?? '').split(/[,/]/)) {
    const g = raw.trim().toLowerCase();
    if (!g) continue;
    const real = NOT_A_GROUP[g] ?? g;
    if (!out.includes(real)) out.push(real);
  }
  return out;
}
