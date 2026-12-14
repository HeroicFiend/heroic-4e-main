/**
 * S11 (E2): the compendium BASE a homebrew weapon/armor names ("Longsword") — its list row (identity) and its
 * equipment-details row (dice, group, hands, armor bonus, rules). Null when the compendium has no mundane item of
 * that name. Moved out of EquipmentStep.vue in 0.8.349 so an accepted campaign gift (utils/campaignGifts.ts) builds
 * the same base + enchantment row the Gear step does.
 */
export async function resolveHomebrewBase(baseName: string, apiBase = ''): Promise<{ row: any; detail: any } | null> {
  try {
    const listUrl = `${apiBase}/api/builder/equipment?nameExact=${encodeURIComponent(baseName)}&limit=3&level=30`;
    const res = await fetch(listUrl);
    if (!res.ok) return null;
    const items: any[] = (await res.json()).items ?? [];
    // A base is a mundane item: never a magic template of its own, never homebrew.
    const row = items.find(i => !i.isHomebrew && !i.magicItemType) ?? items.find(i => !i.isHomebrew) ?? null;
    if (!row) return null;
    const dUrl = `${apiBase}/api/interpreter/equipment-details`;
    const dRes = await fetch(dUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [row.id] }) });
    const detail = dRes.ok ? ((await dRes.json()).items?.[0] ?? {}) : {};
    return { row, detail };
  } catch { return null; }
}
