/**
 * Character export composable.
 * Ties together all export formats: print, JSON, .dnd4e XML, Foundry VTT.
 */

import { useRouter } from 'vue-router';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useSheetData } from './useSheetData.js';
import { exportDnd4eXml, type ExportLayout, type Dnd4eWeaponNumbers } from '../export/exportDnd4eXml.js';
import { buildDnd4eWeaponNumbers, type WeaponNumbersMath } from '../export/dnd4eWeaponNumbers.js';
import { critRowFor, criticalLineOfRow, itemCritForRow, type ItemCrit } from '../export/critDice.js';
import { isImplementCapable } from '../utils/implementCapable.js';
import { unarmedWeaponContext } from '../utils/unarmedAttack.js';
import { loadExportLayout, retryUnhydratedGear, type ExportLayoutSheet, type ExportLayoutStore, type GearRowLike } from '../export/exportLayout.js';
import { exportFoundryVttJson } from '../export/exportFoundryVtt.js';
import { exportRoll20Json, exportRoll20ChatSetAttr } from '../export/exportRoll20.js';
import { exportRoll20MacrosText, sheetPowersInOrder } from '../export/exportRoll20Macros.js';
import { useSheetPowerCards } from './useSheetPowerCards.js';
import { logAnalyticsEvent } from '../firebase.js';
import { fetchWithBackoff } from '../utils/fetchBackoff.js';
import { useToast } from './useToast.js';

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'character';
}

/** 0.8.351: the copy helper moved to utils/clipboard (every client copy goes through it); re-exported for callers. */
export { copyTextToClipboard } from '../utils/clipboard.js';
import { copyTextToClipboard } from '../utils/clipboard.js';

export function useExport() {
  const store = useBuilderV3Store();
  const toast = useToast();
  const sheet = useSheetData();
  const router = useRouter();

  function charLabel(): string {
    const name = safeFilename(store.characterName);
    return `${name}_L${store.level}`;
  }

  function printSheet() {
    logAnalyticsEvent('character_export', { format: 'print' });
    router.push('/sheet/print');
  }

  function downloadHeroicJson() {
    logAnalyticsEvent('character_export', { format: 'heroic-json' });
    const payload = store.serializePayload();
    const json = JSON.stringify(payload, null, 2);
    downloadFile(json, `${charLabel()}.heroic4e.json`, 'application/json');
  }

  /** The interpreter bundles the .dnd4e construction tree is laid out from: the race, class, path, destiny,
   *  theme and background closures, plus every element a resolved choice points at (a chosen racial trait
   *  or class-feature option is not in its parent's closure). Best effort — with no API the exporter falls
   *  back to the hand-built shape. */
  async function dnd4eLayout(): Promise<ExportLayout | undefined> {
    const apiBase = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    // export/exportLayout.ts: the bundles (now with the character's <Level> elements) and the names/ids a
    // `requires` reads (0.8.318).
    return loadExportLayout({
      store: store as unknown as ExportLayoutStore,
      sheet: sheet as unknown as ExportLayoutSheet,
      getJson: async (path) => {
        const res = await fetchWithBackoff(`${apiBase}${path}`);
        return res.ok ? res.json() : null;
      },
      postJson: async (path, body) => {
        const res = await fetchWithBackoff(`${apiBase}${path}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        return res.ok ? res.json() : null;
      },
    });
  }

  /** 0.8.349: the sheet's own workup per power and wielded weapon, for the .dnd4e's `<Weapon>` blocks (they went out
   *  empty before). Best effort — any failure exports the blocks empty, as before. */
  async function dnd4eWeaponNumbers(): Promise<Dnd4eWeaponNumbers | undefined> {
    try {
      await Promise.all([cards.loadPowerDetails(), cards.loadEntryDetails()]);
      const pm = cards.powerMath;
      await pm.contextsResolved();
      // 0.8.351: a context for every weapon the character carries (the builder lists them all on the powers they fit).
      // A weapon not in hand counts when it is a catalogue item (ID_FMP_WEAPON_*, a magic weapon): a class's own weapon
      // options (a Hexblade's six pact blades, ID_WOG_HEXBLADE_TRAIT_WEAPON_*) are not loot the builder lists.
      const carriedRows = store.selectedEquipmentList.filter(row => !!row.equippedSlot
        || /^ID_[A-Z]+_(?:WEAPON|MAGIC_ITEM)_/.test(String(row.internalId ?? '')));
      const carried = (await Promise.all(carriedRows.map(row => pm.basicContextFor(row).catch(() => null))))
        .filter((c): c is NonNullable<typeof c> => !!c);
      // 0.8.353 (E-EXPORT3): every implement carried (quantity at least one), in inventory order — the builder lists each
      // on an implement power (ShadarKai_Wizard6.dnd4e: its wand and its staff); the sheet works one out.
      const implementRows = store.selectedEquipmentList.filter(row => (row.quantity ?? 1) > 0 && isImplementCapable(row as Parameters<typeof isImplementCapable>[0]));
      const carriedImplements = (await Promise.all(implementRows.map(row => pm.implementContextFor(row).catch(() => null))))
        .filter((c): c is NonNullable<typeof c> => !!c);
      type Ctx = Parameters<typeof pm.workupFor>[1];
      return buildDnd4eWeaponNumbers(
        sheetPowersInOrder(sheet),
        cards.powerDetailMap.value,
        { ...(pm as unknown as WeaponNumbersMath), carried: { value: carried }, carriedImplements: { value: carriedImplements } },
        // 0.8.351: undefined = the sheet's own weapon/implement, a context = that one, null = none in hand.
        (power, weapon, implement) => pm.workupFor(power,
          weapon as Parameters<typeof pm.workupFor>[1], implement as Parameters<typeof pm.workupFor>[2]),
        // The empty hand for the Unarmed block: the character's size and any feature's unarmed die.
        {
          unarmed: unarmedWeaponContext({ modifications: store.context?.modifications, size: store.size }),
          level: store.level,
          // 0.8.353 (E-EXPORT3): the block's Conditions — the card's own reminders, read with the same item the numbers were.
          conditionsFor: (power, how, ctx) => pm.remindersFor(power,
            how === 'weapon' || how === 'empty' ? (ctx as Ctx) : how === 'plain' ? null : undefined,
            how === 'implement' ? (ctx as Ctx) : how === 'weapon' ? undefined : null),
          // …and its crit elements, from the item's card (its attached magic item's Critical line first).
          critFor: (label) => {
            const row = sheet.equipment.value.find(e => (e.baseName ?? e.name) === label || e.name === label);
            if (!row) return null;
            const base = fieldsOfCard(row.id ?? '') ?? (row.internalId ? fieldsOfCard(row.internalId) : null);
            const ench = row.enchantment ? (fieldsOfCard(row.enchantUuid ?? '') ?? (row.enchantment.id ? fieldsOfCard(row.enchantment.id) : null)) : null;
            return { critical: criticalLineOfRow(row, fieldsOfCard), enhancement: row.enhancement ?? null,
              properties: [base?.Property, ench?.Property] };
          },
        },
      );
    } catch {
      return undefined;
    }
  }

  /** Resolve once the sheet's headline numbers (HP, defenses, gear count) have held still for `quietMs`, or after
   *  `maxMs` whatever they do. Cheap: a few reads every 150 ms. */
  async function settleSheet(quietMs = 700, maxMs = 6000): Promise<void> {
    const sig = (): string => {
      const d = store.defenses as unknown as Record<string, unknown> | null | undefined;
      return JSON.stringify([store.hp, d, store.selectedEquipmentList?.length ?? 0]);
    };
    const start = Date.now();
    let last = sig();
    let stableSince = Date.now();
    while (Date.now() - start < maxMs) {
      await new Promise(r => setTimeout(r, 150));
      const now = sig();
      if (now !== last) { last = now; stableSince = Date.now(); }
      else if (Date.now() - stableSince >= quietMs) return;
    }
  }

  async function downloadDnd4eXml() {
    logAnalyticsEvent('character_export', { format: 'dnd4e' });
    // The offline Character Builder needs the compendium internal id on every power it is handed; a
    // power whose meta fetch has not landed would go out name-only and shift the builder's positional
    // slots. Wait for the cache (a re-ask when an earlier fetch failed), then write.
    try { await sheet.ensurePowerMeta(); } catch { /* offline: the exporter keeps unresolved powers out of the slots */ }
    // Gear rules arrive a moment after a character opens; exported in that moment, a Hunter came out with the
    // armor's AC missing (17 → 15, 0.8.317 round trips), and with the API refusing reads for a while a Dwarf's
    // armor was still missing a minute later (AC 15 for 23). Wait for the store's equipment reads to land (it
    // says when they have), saying so when it takes a while, then for the numbers to stop moving.
    const hydration = store as unknown as { equipmentHydrating?: boolean; equipmentHydrated?: (ms: number) => Promise<boolean> };
    if (hydration.equipmentHydrating && hydration.equipmentHydrated) {
      const slow = setTimeout(() => toast.info("Waiting for your gear's rules to load before exporting…"), 2000);
      const landed = await hydration.equipmentHydrated(60_000);
      clearTimeout(slow);
      if (!landed) toast.warn("Your gear's rules are still loading; this export may be missing some item bonuses.");
    }
    // 0.8.349: a read that failed settles as quietly as one that landed — name the held gear whose base never came.
    // 0.8.351: read those items again (twice at most, saying so) before warning about what is still missing.
    const gearStore = store as unknown as { selectedEquipmentList?: GearRowLike[]; retryEquipmentRules?: () => Promise<void> };
    const bare = await retryUnhydratedGear({
      rows: () => gearStore.selectedEquipmentList ?? [],
      retry: gearStore.retryEquipmentRules,
      onRetry: (names, attempt, of) => toast.info(`Retrying the rules for ${names.join(', ')}… (try ${attempt} of ${of})`),
      attempts: 2,
      pauseMs: 1500,
    });
    if (bare.length) toast.warn(`The rules for ${bare.join(', ')} did not load, so this export is missing their numbers. Reopen the character and export again.`);
    await settleSheet();
    let layout: ExportLayout | undefined;
    try { layout = await dnd4eLayout(); } catch { layout = undefined; }
    const xml = exportDnd4eXml(sheet, layout, await dnd4eWeaponNumbers());
    downloadFile(xml, `${charLabel()}.dnd4e`, 'application/xml');
  }

  async function downloadFoundryJson() {
    logAnalyticsEvent('character_export', { format: 'foundry' });
    // 0.8.349: the gear's cards, for a weapon's Critical line (best effort — without them the system's default stands).
    try { await cards.loadEntryDetails(); } catch { /* offline: no crit formula */ }
    const json = exportFoundryVttJson(sheet, row => itemCritForRow(row, fieldsOfCard));
    downloadFile(json, `${charLabel()}.foundry-4e.json`, 'application/json');
  }

  function downloadRoll20Json() {
    logAnalyticsEvent('character_export', { format: 'roll20' });
    const json = exportRoll20Json(sheet);
    downloadFile(json, `${charLabel()}.roll20-4e.json`, 'application/json');
  }

  function downloadRoll20ChatSetAttr() {
    logAnalyticsEvent('character_export', { format: 'roll20-chatsetattr' });
    const txt = exportRoll20ChatSetAttr(sheet);
    downloadFile(txt, `${charLabel()}.roll20-setattr.txt`, 'text/plain');
  }

  async function copyRoll20ChatSetAttr(): Promise<boolean> {
    logAnalyticsEvent('character_export', { format: 'roll20-chatsetattr-copy' });
    return copyTextToClipboard(exportRoll20ChatSetAttr(sheet));
  }

  // ── Roll20 macros & text (free games) ──
  // Power cards carry the computed attack/damage the macro needs, and their
  // details load on demand: this composable asks for them only when the user
  // picks this format (manualLoad), so opening the modal costs nothing.
  const cards = useSheetPowerCards({ manualLoad: true });

  /** A loaded card's fields by uuid or internal id (the sheet cards' entry-detail cache). */
  const fieldsOfCard = (id: string) => cards.entryDetailMap.value.get(id)?.fields ?? null;

  /** 0.8.349: the crit a power card rolls — its implement's Critical line for an implement power, the main-hand
   *  weapon's for a weapon power (Roll20's Crit row: maximized dice plus these). 0.8.351: the whole line (alternates,
   *  riders), and the same row the sheet card's Critical line reads (critDice.ts critRowFor). */
  function critForCard(card: { keywords?: string[] | null; attackType?: string | null }): ItemCrit | null {
    const impl = cards.powerMath.implement.value as { baseName?: string; name?: string } | null;
    const row = critRowFor(card, sheet.equipment.value, { implementName: impl?.baseName ?? impl?.name ?? null });
    return row ? itemCritForRow(row, fieldsOfCard) : null;
  }

  async function buildRoll20Macros(): Promise<string> {
    await Promise.all([cards.loadPowerDetails(), cards.loadEntryDetails()]);
    try { await cards.powerMath.contextsResolved(); } catch { /* the implement row falls back to the implement slot */ }
    const built = sheetPowersInOrder(sheet).map(p => cards.buildPowerCard(p));
    return exportRoll20MacrosText(sheet, built, cards.featureSnippet, critForCard);
  }

  async function downloadRoll20Macros() {
    logAnalyticsEvent('character_export', { format: 'roll20-macros' });
    downloadFile(await buildRoll20Macros(), `${charLabel()}.roll20-macros.txt`, 'text/plain');
  }

  async function copyRoll20Macros(): Promise<boolean> {
    logAnalyticsEvent('character_export', { format: 'roll20-macros-copy' });
    return copyTextToClipboard(await buildRoll20Macros());
  }

  return {
    printSheet, downloadHeroicJson, downloadDnd4eXml, downloadFoundryJson,
    downloadRoll20Json, downloadRoll20ChatSetAttr, copyRoll20ChatSetAttr,
    downloadRoll20Macros, copyRoll20Macros,
  };
}
