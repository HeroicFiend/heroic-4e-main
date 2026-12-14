/**
 * Shared power/feat/item card pipeline for ALL sheet layouts.
 *
 * Extracted verbatim from SheetResponsivePage so Dense and Classic render
 * the same computed math, feat reminders, and companion powers as the
 * main layout (they showed book text only — the maintainer, 2026-07-30). One
 * pipeline, one test surface: a fix here reaches every layout.
 *
 * Layout-specific concerns stay in the pages and arrive as getters:
 *   sessionMode/attackAdjust — Responsive's session mode folds condition
 *     penalties into the computed attack lines.
 *   claimedPowerIds — Responsive's custom card sections pull powers out
 *     of their default usage groups.
 */
import { ref, computed, watch, onMounted } from 'vue';
import { useSheetData, type SheetPower } from './useSheetData.js';
import { type PowerCardData } from '../components/cards/PowerCardV3.vue';
import { collectExtraLines, bookOrderSlots, withStoredOrder } from '../components/powercards/types.js';
import { type FeatCardData } from '../components/cards/FeatCard.vue';
import { type ItemCardData } from '../components/cards/ItemCard.vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { weaponGrantsFromText, weaponReach, withReach, type WeaponReach } from '../utils/weaponReach.js';
import { rangeLineWithFeatures } from '../utils/weaponRangeFlags.js';
import type { WeaponPropertyGrant } from '@heroic4e/shared/combat/traitSentences.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { usePowerMath, useComputedPowersToggle, formatWorkupLines, rangedBasicAbilityForWeapon, type SheetWeaponContext } from './usePowerMath.js';
import { splitUniversalActions } from '../utils/basicActions.js';
import { attackCardBreakdown, damageCardBreakdown } from '../utils/statBreakdowns.js';
import type { StatBreakdownData } from '@heroic4e/shared/rules/statBreakdown.js';
import { annotatePowerText, type PowerTextMathContext } from '@heroic4e/shared/rules/powerText.js';
import { powerTextAdditionsFor } from '@heroic4e/shared/rules/powerTextAdditions.js';
import { moderateDc } from '@heroic4e/shared/rules/skillDcs.js';
import { parseUsageRule, unprintedSkillChecks } from '@heroic4e/shared/combat/effectText.js';
import { checkRequirement } from '../utils/requirementCheck.js';
import { itemPowerField } from '../utils/itemFields.js';
import { baseEntryId } from '../utils/entryId.js';
import { optionalCloseAreaAttackType } from './usePowerUsage.js';
import { encounterUsesFor } from '../utils/encounterUses.js';
import { critCardLine, critRowFor, itemCritForRow, maximizeDamage, type ItemCrit } from '../export/critDice.js';
import { kiFocusCritLine } from '../utils/kiFocusAttunement.js';
import { loneStageAttack } from '../utils/stageAttack.js';

export interface PowerDetailFull {
  fields: Record<string, string>;
  /** The stored printed order of the power's lines (migration 105), from the API beside `fields`. */
  fieldOrder?: string[] | null;
  description: string;
  actionType: string | null;
  /** Full range string ("Ranged 10", "Close burst 3") — cards prefer this
   *  over the bare base type, which loses the range. */
  attackTypeDetail: string | null;
  sourceBook: string | null;
  powerUsage: string | null;
  keywords: string[];
  /** 'Melee' | 'Ranged' when the power is usable as a basic attack
   *  (_BasicAttack modify — Eldritch Bolt et al., quality-sweep W5). */
  basicAttack?: string | null;
  /** Divine Sanction rider text (paladin sanction powers). */
  sanctionText?: string | null;
}

export interface EntryDetail {
  fields: Record<string, string>;
  description: string;
  sourceBook: string | null;
  enhancement: number | null;
  goldCost: number | null;
  category: string;
}

type WorkupAdjust = Parameters<typeof formatWorkupLines>[2];

export type ComputedCardLines = {
  computedAttack?: string | null; computedAttackTitle?: string | null;
  computedHit?: string | null; computedHitTitle?: string | null;
  computedDpr?: string | null;
  /** Attack-line ability choice (Razor Storm's Str/Con/Dex): the candidates
   *  and the player's locked pick, if any — the card offers the lock. */
  abilityCandidates?: string[];
  abilityPick?: string | null;
  /** Off-hand weapon numbers for a two-weapon power's SECONDARY attack —
   *  appended to the ' Attack'/' Hit' extra lines, never the primary. */
  computedSecondaryAttack?: string | null;
  computedSecondaryHit?: string | null;
  /** The SAME workup terms the title strings are folded from, kept
   *  structured so the card can show "+1 enhancement (Longsword +1)" as
   *  rows with type badges instead of one comma-joined sentence. Read-only
   *  relabelling — no number here is computed a second time. */
  attackBreakdown?: StatBreakdownData | null;
  hitBreakdown?: StatBreakdownData | null;
  /** 0.8.351 (E-EXPORT2, owed list item 37): the Critical line — maximized damage plus the wielded weapon's or
   *  implement's crit dice, its alternates and riders (export/critDice.ts critCardLine). Only when the item has one. */
  computedCrit?: string | null;
};

export interface SheetPowerCardOptions {
  /** Session mode active? Folds attackAdjust into computed lines. */
  sessionMode?: () => boolean;
  /** Condition/situational attack adjustment (session mode). */
  attackAdjust?: () => WorkupAdjust;
  /** Powers claimed by custom sections leave their default groups. */
  claimedPowerIds?: () => Set<string>;
  /** Skip the on-mount detail fetches — for consumers (Power Card Studio)
   *  that only need the character-scoped line builders, not the sheet's
   *  full card pipeline. */
  manualLoad?: boolean;
}

export function useSheetPowerCards(opts: SheetPowerCardOptions = {}) {
  const sheet = useSheetData();
  const v3Store = useBuilderV3Store();
  const prefs = usePreferencesStore();
  const powerMath = usePowerMath();

  const computedPowers = useComputedPowersToggle();
  // First visit defaults to YOUR numbers — the site's whole point is the
  // character's math, and "the bonus doesn't show" reports kept tracing back
  // to this sitting on book text. An explicit book-text choice
  // ('0' in storage) is respected forever.
  if (localStorage.getItem('heroic4e_sheet_computed_powers') === null) {
    computedPowers.value = true;
  }

  // ── Power details (loaded on mount for full power cards) ─────
  const powerDetailMap = ref<Map<string, PowerDetailFull>>(new Map());

  /** Companion sub-power cards, keyed by their owning parent's id. */
  const companionsByParent = ref<Map<string, SheetPower[]>>(new Map());

  const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

  async function loadPowerDetails() {
    const allPowers = sheet.powers.value;
    if (allPowers.length === 0) return;
    const map = new Map<string, PowerDetailFull>();
    // S11 (E1): item-granted powers carry their card fields inline (parsed
    // from the item's Power line) — seed their details and fetch nothing.
    for (const p of allPowers) {
      if (!p.fields) continue;
      map.set(p.id, {
        fields: p.fields,
        description: '',
        actionType: p.fields['Action Type'] ?? null,
        attackTypeDetail: p.fields['Attack Type'] ?? null,
        sourceBook: p.itemName ?? 'Item',
        powerUsage: p.fields['Power Usage'] ?? p.usage ?? null,
        keywords: p.keywords ?? [],
      });
    }
    const allIds = [...new Set(allPowers.filter(p => !p.fields).map(p => p.id))];
    // Homebrew powers resolve locally — the server has never heard of them.
    const homebrewIds = allIds.filter(id => id?.startsWith('homebrew:'));
    const ids = allIds.filter(id => !id?.startsWith('homebrew:'));

    if (homebrewIds.length > 0) {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      await Promise.all(homebrewIds.map(async (id) => {
        try {
          const { entry } = await getHomebrewEntryDetail(id);
          const e = entry as Record<string, any>;
          map.set(id, {
            fields: e.fields ?? {},
            description: e.description ?? '',
            actionType: e.actionType ?? null,
            attackTypeDetail: e.attackTypeDetail ?? null,
            sourceBook: 'Homebrew',
            powerUsage: e.powerUsage ?? null,
            keywords: e.keywords ?? [],
          });
        } catch { /* placeholder handled upstream */ }
      }));
    }

    try {
      if (ids.length > 0) {
        const res = await fetch(`${API_BASE}/api/builder/power-details`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        });
        const data = await res.json();
        for (const p of data.powers) {
          const detail = {
            fields: p.fields,
            fieldOrder: p.fieldOrder ?? null,
            description: p.description,
            actionType: p.actionType ?? null,
            attackTypeDetail: p.attackTypeDetail ?? null,
            sourceBook: p.sourceBook ?? null,
            powerUsage: p.powerUsage ?? null,
            keywords: p.keywords ?? [],
            basicAttack: p.basicAttack ?? null,
            sanctionText: p.sanctionText ?? null,
            // The companion read below was dead since the feature shipped —
            // this literal never copied companionIds off the API row, so
            // daily-form encounter attacks (warden forms, 0.8.138 server
            // work) and migration-026 companions never got their trackable
            // card (a user's reopen; the cast hid it from the checker).
            companionIds: p.companionIds ?? [],
          };
          map.set(p.id, detail);
          // Granted powers are keyed by internal id on the sheet.
          if (p.internalId) map.set(p.internalId, detail);
        }
      }
      // Companion sub-powers (migration 026): a parent's details carry
      // companionIds ("Shrieking Wind Attack" for Shrieking Wind Spirits).
      // Fetch those details too and surface each as a card right after its
      // parent — the child self-describes via its own Requirement line.
      const owned = new Set(sheet.powers.value.map(p => p.id));
      const wanted: Array<{ parentId: string; ids: string[] }> = [];
      for (const p of sheet.powers.value) {
        const d = map.get(p.id) as { companionIds?: string[] } | undefined;
        const cids = (d?.companionIds ?? []).filter(cid => !owned.has(cid));
        if (cids.length) wanted.push({ parentId: p.id, ids: cids });
      }
      if (wanted.length > 0) {
        const allIds = [...new Set(wanted.flatMap(w => w.ids))];
        const cRes = await fetch(`${API_BASE}/api/builder/power-details`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: allIds }),
        });
        const cData = await cRes.json();
        const spById = new Map<string, SheetPower>();
        for (const c of cData.powers ?? []) {
          map.set(c.id, {
            fields: c.fields, fieldOrder: c.fieldOrder ?? null, description: c.description,
            actionType: c.actionType ?? null, attackTypeDetail: c.attackTypeDetail ?? null,
            sourceBook: c.sourceBook ?? null, powerUsage: c.powerUsage ?? null,
            keywords: c.keywords ?? [],
          });
          spById.set(c.id, {
            id: c.id, name: c.name, usage: c.powerUsage ?? null, type: 'Attack',
            level: c.level ?? null, attackType: c.attackTypeDetail ?? null,
            keywords: c.keywords ?? [], displayText: c.displayText ?? null,
            className: c.className ?? null,
          });
        }
        // Dedupe by NAME too: the owned-id check above compares internal
        // ids against companion UUIDs, so a power granted directly AND
        // linked as a companion listed twice (Icewrought Sentinel's form
        // attack — a user's follow-up on the warden ticket).
        const ownedNames = new Set(sheet.powers.value.map(p => p.name.toLowerCase()));
        companionsByParent.value = new Map(wanted.map(w =>
          [w.parentId, w.ids.map(id => spById.get(id))
            .filter((x): x is SheetPower => !!x && !ownedNames.has(x.name.toLowerCase()))]));
      } else {
        companionsByParent.value = new Map();
      }
      powerDetailMap.value = map;
    } catch (e) {
      if (map.size > 0) powerDetailMap.value = map;
      console.error('Failed to load power details:', e);
    }
  }

  // ── Feat & equipment details (loaded on mount) ──────────────
  const entryDetailMap = ref<Map<string, EntryDetail>>(new Map());

  async function loadEntryDetails() {
    const featIds = sheet.feats.value.items.map(f => f.id).filter(Boolean) as string[];
    // Duplicate equipped copies carry instance-suffixed ids — fetch by the
    // real entry uuid (consumers look the map up via baseEntryId too).
    const equipIds = sheet.equipment.value.map(e => baseEntryId(e.id)).filter(Boolean);
    // Enchantment TEMPLATES too — composite items ("Echo tome +
    // Demonomicon +6") keep the granted power on the enchantment entry,
    // which was never fetched, so it could never surface.
    const enchantIds = (v3Store.selectedEquipmentList ?? [])
      .map(e => (e as { enchantment?: { id?: string } }).enchantment?.id)
      .filter((id): id is string => !!id);
    // Granted class-feature details feed the summon-scoped riders
    // (Rimetongue Caller's Frostbite Summoning: "creatures you summon
    // gain the frostbite aura" never reached the summon cards).
    const featureIds = [...v3Store.grantedIds].filter(id => id.includes('CLASS_FEATURE'));
    // Racial trait text for the sheet's at-a-glance snippets
    // ("does not tell you what racial features do").
    const traitIds = sheet.racialTraits.value.items.map((t: { id?: string }) => t.id).filter(Boolean) as string[];
    const allIds = [...new Set([...featIds, ...equipIds, ...enchantIds, ...featureIds, ...traitIds])];
    if (allIds.length === 0) return;
    const homebrewIds = allIds.filter(id => id.startsWith('homebrew:'));
    const serverIds = allIds.filter(id => !id.startsWith('homebrew:'));
    const map = new Map<string, EntryDetail>();

    if (homebrewIds.length > 0) {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      await Promise.all(homebrewIds.map(async (id) => {
        try {
          const { entry } = await getHomebrewEntryDetail(id);
          const e = entry as Record<string, any>;
          map.set(id, {
            fields: e.fields ?? {},
            description: e.description ?? '',
            sourceBook: 'Homebrew',
            enhancement: null,
            goldCost: e.goldCost ?? null,
            category: e.category ?? 'homebrew',
          });
        } catch { /* missing homebrew degrades to name-only */ }
      }));
    }

    try {
      if (serverIds.length > 0) {
        // Respect VITE_API_URL like every other API call — this was the one
        // relative fetch in the client, so it silently broke whenever the
        // client and API live on different origins (e.g. dev-vs-prod-API).
        const base = import.meta.env.VITE_API_URL || window.location.origin;
        const res = await fetch(new URL('/api/builder/entry-details', base), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: serverIds }),
        });
        if (!res.ok) throw new Error(`entry-details ${res.status}`);
        const data = await res.json();
        for (const e of data.entries) {
          const detail = {
            fields: e.fields ?? {},
            description: e.description ?? '',
            sourceBook: e.sourceBook ?? null,
            enhancement: e.enhancement ?? null,
            goldCost: e.goldCost ?? null,
            category: e.category ?? '',
          };
          map.set(e.id, detail);
          // Granted features are looked up by INTERNAL id (that's all the
          // grant chain knows) — key both.
          if (e.internalId) map.set(e.internalId, detail);
        }
      }
      entryDetailMap.value = map;
    } catch (e) {
      if (map.size > 0) entryDetailMap.value = map;
      console.error('Failed to load entry details:', e);
    }
  }

  if (!opts.manualLoad) {
    onMounted(() => {
      loadPowerDetails();
      loadEntryDetails();
    });
    // Reload if data changes (e.g. after loading a character on the sheet page)
    watch(() => sheet.powers.value.length, loadPowerDetails);
    watch(() => sheet.feats.value.items.length + sheet.equipment.value.length, loadEntryDetails);
  }

  function buildFeatCard(f: { name: string; id?: string; detail?: string }): FeatCardData {
    const d = f.id ? entryDetailMap.value.get(f.id) : null;
    return {
      name: f.name,
      prerequisite: d?.fields?.Prerequisite ?? d?.fields?.Prerequisites ?? null,
      // Only 2 of 3,712 feats carry a Benefit field — the text lives in
      // description, so keying on Benefit alone rendered every feat card
      // as an empty box (2026-07-30). Short Description last:
      // better a one-liner than a blank card.
      benefit: d?.fields?.Benefit
        ?? (d?.description ? d.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : null)
        ?? d?.fields?.['Short Description'] ?? null,
      sourceBook: d?.sourceBook ?? null,
      grantedBy: f.detail ?? null,
    };
  }

  /** One-line at-a-glance text for a feature/trait chip (
   *  the name-only buttons made every feature a lookup). */
  function featureSnippet(id?: string): string | null {
    if (!id) return null;
    const d = entryDetailMap.value.get(id) ?? entryDetailMap.value.get(baseEntryId(id));
    const raw = d?.fields?.Benefit ?? d?.description ?? d?.fields?.['Short Description'] ?? '';
    const line = String(raw).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) return null;
    return line.length > 160 ? line.slice(0, 160) + '…' : line;
  }

  function buildItemCard(e: { name: string; id: string; slot: string | null; goldCost: number | null; equipped?: boolean; quantity?: number }): ItemCardData {
    const d = entryDetailMap.value.get(e.id);
    // Throwable-weapon range from the item's own modify rules (Axe of the
    // Dwarvish Lords "Range 5/10" — quality-sweep W5: the Range field was
    // written by 161 items and read by nothing).
    const stored = v3Store.selectedEquipmentList.find((it: { id: string }) => it.id === e.id) as
      { rawRules?: Array<{ tag?: string; attrs?: Record<string, string> }> } | undefined;
    const rangeMod = (stored?.rawRules ?? []).find(n =>
      n?.tag === 'modify' && (n.attrs?.Field ?? n.attrs?.field) === 'Range'
      && (n.attrs?.name ?? 'this') === 'this' && n.attrs?.value);
    const baseProps = d?.fields?.Property ?? d?.fields?.Properties ?? null;
    return {
      name: e.name,
      slot: e.slot,
      itemType: d?.category ?? null,
      enhancement: d?.enhancement ?? null,
      level: null,
      goldCost: d?.goldCost ?? e.goldCost,
      properties: rangeMod
        ? [`Throwable — range ${rangeMod.attrs!.value}.`, baseProps].filter(Boolean).join(' ')
        : baseProps,
      // Power fields have variant names ("Utility Power (Consumable ✦ …)") —
      // pattern-match, don't exact-key.
      power: (() => { const p = itemPowerField(d?.fields); return p ? `${p.label}: ${p.text}` : null; })(),
      critical: d?.fields?.Critical ?? null,
      sourceBook: d?.sourceBook ?? null,
      equipped: e.equipped,
      quantity: e.quantity,
    };
  }

  /** Inline math for non-attack rules text ("10 + one-half your level",
   *  "your Wisdom modifier") — appended values, book text untouched. Rides
   *  the same ⚡ My numbers toggle as the attack/damage workups. */
  const annotateCtx = computed<PowerTextMathContext>(() => {
    const a = v3Store.totalAbilities;
    const mod = (v: number) => Math.floor(((v ?? 10) - 10) / 2);
    return {
      level: v3Store.level,
      abilityMods: {
        Str: mod(a.Str), Con: mod(a.Con), Dex: mod(a.Dex),
        Int: mod(a.Int), Wis: mod(a.Wis), Cha: mod(a.Cha),
      },
      surgeValue: v3Store.surgeValue ?? null,
    };
  });
  function ann(text: string | null | undefined): string | null {
    const s = text ?? null;
    if (!s || !computedPowers.value) return s;
    try { return annotatePowerText(s, annotateCtx.value); } catch { return s; }
  }

  /** Summon/companion stat PROSE ("Intelligence vs. Reflex; 2d10 +
   *  Intelligence modifier damage") — the workup machinery never saw it,
   *  so summons showed book text while every normal power computed.
   *  Runs the REAL workup per phrase (implement enhancement,
   *  expertise, feat bonuses included) and appends the character's
   *  numbers. Summoning-keyword powers only; additive; fail-closed. */
  function annotateSummonMath(
    text: string | null | undefined,
    p: SheetPower,
    keywords: string[],
    /** Collects one "where the number comes from" breakdown per unique
     *  phrase — rendered as boxed Summon attack / Summon damage lines at
     *  the card's bottom ("it helps to see what's already
     *  added", then "it completely blends in" → distinct box + labels). */
    notes?: Array<{ kind: 'attack' | 'damage'; text: string }>,
  ): string | null {
    const s = text ?? null;
    if (!s || !computedPowers.value) return s;
    // Conjurations that attack (Rime Beasts) use the same stat-prose
    // convention as summons — same treatment (round 2).
    if (!keywords.some(k => k.toLowerCase() === 'summoning' || k.toLowerCase() === 'conjuration')) return s;
    const base = {
      id: p.id, name: p.name, keywords,
      attackType: p.attackType ?? null,
      className: p.className ?? null, usage: p.usage ?? null,
    };
    const fmtTerms = (terms: Array<{ label: string; value: number }>) =>
      [...terms].filter(t => t.value !== 0)
        .sort((a, b) => b.value - a.value)
        .map(t => `${t.value >= 0 ? '+' : ''}${t.value} ${t.label}`).join(', ');
    const addNote = (kind: 'attack' | 'damage', line: string) => {
      if (notes && !notes.some(n => n.text === line)) notes.push({ kind, text: line });
    };
    let out = s;
    // Attack phrases: "Intelligence vs. Reflex" → "… (+30)"
    out = out.replace(
      /\b(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)\s+vs\.?\s+(AC|Fortitude|Reflex|Will)(?!\s*\([+\-−])/g,
      (m, ab: string, def: string) => {
        try {
          const wu = powerMath.workupFor({ ...base, fields: { Attack: `${ab} vs. ${def}` } });
          if (!wu.attack) return m;
          addNote('attack', `+${wu.attack.total} vs ${def} = ${fmtTerms(wu.attack.terms)}`);
          return `${m} (+${wu.attack.total})`;
        } catch { return m; }
      });
    // Damage phrases: "2d10 + Intelligence modifier damage" → "… (2d10+16)"
    out = out.replace(
      // Skip only our own already-appended "(2d10+35)" shape — summon text
      // uses parentheticals for bloodied variants ("(3d10 + … against
      // bloodied creatures)"), which must not suppress the base phrase.
      // Damage-type run covers compound types — "fire and lightning
      // damage" (Balor), "lightning and radiant damage" (Couatl) — one
      // optional word wasn't enough (round 2).
      /\b(\d+d\d+(?:\s*\+\s*\d+)?\s*\+\s*(?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)\s+modifier)((?:\s+[a-z]+){0,3}?)\s+damage(?!\s*\(\d+d\d+\+\d+\))/g,
      (m, dmg: string) => {
        try {
          const wu = powerMath.workupFor({ ...base, fields: { Hit: `${dmg} damage` } });
          if (!wu.damage) return m;
          addNote('damage', `${wu.damage.expression} = ${dmg.match(/^\d+d\d+/)?.[0] ?? 'dice'}${wu.damage.terms.filter(t => t.value !== 0).length ? ', ' + fmtTerms(wu.damage.terms) : ''}`);
          return `${m} (${wu.damage.expression})`;
        } catch { return m; }
      });
    return out;
  }

  function buildPowerCard(p: SheetPower): PowerCardData {
    const d = powerDetailMap.value.get(p.id);
    let keywords = [...p.keywords];

    // Apply keyword modifications from feats/items
    const mods = cardModifications(p);
    const optionalAttackType = optionalCloseAreaAttackType(d?.attackTypeDetail ?? p.attackType, mods);
    const modNotes: string[] = [];
    const proseModLines: NonNullable<PowerCardData['extraLines']> = [];
    // Select-targeted keyword additions (Arcane Admixture: "add Thunder to
    // one arcane power you know") — merging here means every keyword-scoped
    // bonus (Elemental Empowerment, Resounding Thunder, theme buckets…)
    // sees the admixed keyword in the workup below.
    for (const kw of ((v3Store as any).powerKeywordAdditions?.[p.id] ?? [])) {
      if (!keywords.includes(kw)) {
        keywords.push(kw);
        modNotes.push(`+${kw} (admixture)`);
      }
    }
    // A toggled "change the damage type to X" rider (Power of Poison on its
    // associated powers, the Widow of Arach-Tinilith's divine attacks):
    // the card's damage keywords become X BEFORE the workup, so riders keyed
    // on the new type fold in and the computed Hit prints it.
    const DAMAGE_KWS = ['Fire', 'Cold', 'Lightning', 'Thunder', 'Radiant', 'Necrotic', 'Psychic', 'Poison', 'Acid', 'Force'];
    const dealsDamage = /\bdamage\b/i.test(d?.fields?.Hit ?? '') || keywords.some(k => DAMAGE_KWS.includes(k));
    // 0.8.362 (C1KXpVa5): a Requirement that names the weapon ("You must use this power with shuriken") picks the
    // weapon the card is worked out with — a carried one when the hand holds none (utils/requiredWeapon.ts).
    // 0.8.369 (zscinBIK): with the power's class (the card's own, then its display line "Rogue Attack 1") — a feature
    // that lets another weapon stand in (Versatile Duelist's one-handed heavy blade) covers one class's powers.
    const reqWeapon = d ? powerMath.requiredWeaponFor({ keywords, attackType: p.attackType ?? d.fields?.['Attack Type'] ?? null, requirement: d.fields?.Requirement ?? null,
      className: p.powerClass ?? d.fields?.Class ?? null, display: d.fields?.Display ?? p.displayText ?? null }) : null;
    const reqCtx = reqWeapon && 'ctx' in reqWeapon ? reqWeapon.ctx : undefined;
    /** 0.8.369: a weapon in hand or carried meets the Requirement through a feature — no equipment warning. */
    const reqVia = reqWeapon && 'via' in reqWeapon ? reqWeapon.via ?? null : null;
    const retype = dealsDamage
      ? powerMath.retypeFor({ name: p.name, keywords, attackType: p.attackType ?? null, className: p.className ?? null, usage: p.usage ?? null }, reqCtx)
      : null;
    if (retype) {
      const newType = retype.charAt(0).toUpperCase() + retype.slice(1);
      keywords = keywords.filter(k => !DAMAGE_KWS.includes(k));
      keywords.push(newType);
      modNotes.push(`Damage → ${newType}`);
    }
    if (mods) {
      for (const mod of mods) {
        const valLC = mod.value.toLowerCase();
        // "Change damage type to X"
        const damageMatch = valLC.match(/change damage type to (\w+)/);
        if (damageMatch) {
          const newType = damageMatch[1].charAt(0).toUpperCase() + damageMatch[1].slice(1);
          // Remove old damage keywords and add new
          const damageTypes = ['Fire', 'Cold', 'Lightning', 'Thunder', 'Radiant', 'Necrotic', 'Psychic', 'Poison', 'Acid', 'Force'];
          keywords = keywords.filter(k => !damageTypes.includes(k));
          if (!keywords.includes(newType)) keywords.push(newType);
          modNotes.push(`Damage → ${newType}`);
        }
        // "gains the X keyword"
        const gainsMatch = valLC.match(/gains? the (\w+) keyword/);
        if (gainsMatch) {
          const newKw = gainsMatch[1].charAt(0).toUpperCase() + gainsMatch[1].slice(1);
          if (!keywords.includes(newKw)) keywords.push(newKw);
          modNotes.push(`+${newKw}`);
        } else if (!damageMatch && !(optionalAttackType && mod.field?.toLowerCase() === 'attack type') && mod.value.length > 20 && mod.field && !isUsageSpecial(mod)) {
          // Prose riders (style feats: Impending Doom Style writes each
          // augmented power's effect as the modify VALUE) — the card showed
          // the feat name with no effect text (a user's Twin Strike).
          proseModLines.push({ key: `mod:${mod.field}`, label: mod.field, text: mod.value });
        }
      }
    }

    // Blast/burst size math (":size" buckets — Resounding Thunder folds in,
    // Enlarge Spell surfaces as "+1 more"). Only rewrites the range line when
    // ⚡ My numbers is on, same contract as the attack/damage workups
    // (Winged Horde read "Area burst 1" with both feats taken).
    let rangeLine = d?.attackTypeDetail ?? p.attackType;
    if (optionalAttackType) rangeLine = optionalAttackType.display;
    // 0.8.351 (O-TRAITS — "the sheet prints no reach"): a melee weapon card reaches as far as the weapon in hand — its
    // Reach property, or a feature or feat that gives it reach — "Melee weapon, reach 2" (utils/weaponReach.ts).
    if (rangeLine && keywords.some(k => /^weapon$/i.test(k))) rangeLine = withReach(rangeLine, heldWeaponReach()) ?? rangeLine;
    // 0.8.353 (O-GEAR2): a ranged weapon card prints the range a feature gives the weapon in hand (Crossbow Savant 20/40).
    // (The print sheet's compact list applies the same two through `weaponRangeLine` below.)
    if (rangeLine && keywords.some(k => /^weapon$/i.test(k))) rangeLine = rangeLineWithFeatures(rangeLine, heldRangedWeapon(), usageFeatures(), weaponGrants()) ?? rangeLine;
    let sizeLine: { key: string; label: string; text: string } | null = null;
    if (computedPowers.value && rangeLine) {
      const m = rangeLine.match(/^(Area|Close)\s+(burst|blast)\s+(\d+)/i);
      if (m) {
        const adj = powerMath.areaSizeFor({ name: p.name, keywords, attackType: rangeLine, className: p.className ?? null, usage: p.usage ?? null });
        const autoTotal = adj.auto.reduce((s, a) => s + a.value, 0);
        if (autoTotal !== 0 || adj.optional.length > 0) {
          const base = parseInt(m[3], 10);
          if (autoTotal !== 0) {
            rangeLine = rangeLine.replace(m[0], `${m[1]} ${m[2]} ${base + autoTotal}`);
          }
          const parts = [
            ...(autoTotal !== 0 ? [`${m[2]} ${base}${adj.auto.map(a => ` ${a.value >= 0 ? '+' : ''}${a.value} ${a.source.replace(/ \((Feat|feat)\)$/, '')}`).join('')}`] : []),
            ...adj.optional.map(o => `${o.value >= 0 ? '+' : ''}${o.value} more if you ${o.condition.replace(/^take /i, 'take ')}`),
          ];
          sizeLine = { key: 'area-size', label: 'Size', text: parts.join('; ') };
        }
      }
    }

    // Summon stat prose gets per-phrase workups; the collected breakdowns
    // render as Summon math lines below (wants to see what's
    // already added, like normal computed lines' workup).
    const summonNotes: Array<{ kind: 'attack' | 'damage'; text: string }> = [];
    const summonAnnotatedExtras = (buildExtraLines(d?.fields) ?? [])
      .map(ln => ({ ...ln, text: annotateSummonMath(ln.text, p, keywords, summonNotes) ?? ln.text }));

    const card = {
      name: p.name,
      usage: p.usage,
      type: p.type,
      level: p.level,
      // Full range ("Ranged 10", "Close burst 3") when details have loaded —
      // the bare base type loses the range (a user's tracker report).
      attackType: rangeLine,
      keywords,
      className: p.className,
      display: p.displayText,
      actionType: d?.actionType ?? null,
      // Multi-attack powers label their first attack 'Primary Attack'/'Primary
      // Target' — without the fallbacks those cards had no attack or target
      // line (the offline CB printed cards with the same hole).
      attack: d?.fields?.Attack ?? d?.fields?.['Primary Attack'] ?? null,
      target: d?.fields?.Target ?? d?.fields?.Targets ?? d?.fields?.['Primary Target'] ?? null,
      hit: ann(d?.fields?.Hit),
      miss: ann(d?.fields?.Miss),
      effect: ann(d?.fields?.Effect),
      special: ann(modNotes.length > 0
        ? [d?.fields?.Special, `Modified: ${modNotes.join(', ')}`].filter(Boolean).join('. ')
        : d?.fields?.Special ?? null),
      trigger: ann(d?.fields?.Trigger),
      // Book order: these print ABOVE the effect — fixed slots on
      // the card; buildExtraLines skips them via its consumed set below.
      requirement: d?.fields?.Requirement ?? null,
      // Best-effort loadout check: only patterns we truly understand can
      // say 'unmet' (two melee weapons vs longsword+shield, UX audit) —
      // anything ambiguous renders neutrally.
      // 0.8.369 (zscinBIK): a weapon IN HAND that meets the line through a feature (the broadsword of a rogue with
      // Versatile Duelist, for "You must be wielding a light blade") is not an equipment error.
      requirementUnmet: d?.fields?.Requirement && !(reqVia && reqWeapon && ('held' in reqWeapon || ('ctx' in reqWeapon && !reqWeapon.carried)))
        ? checkRequirement(d.fields.Requirement, v3Store.selectedEquipmentList) === 'unmet'
        : false,
      prerequisite: d?.fields?.Prerequisite ?? d?.fields?.Prerequisites ?? null,
      extraLines: [
        ...(sizeLine ? [sizeLine] : []),
        ...(reqWeapon ? [{ key: 'required-weapon', label: 'Weapon', text: 'none' in reqWeapon ? reqWeapon.none
          : 'held' in reqWeapon ? `Worked out with the ${reqWeapon.held.name} in hand, which meets the Requirement through ${reqWeapon.via}.`
          : `Worked out with the ${reqWeapon.ctx.name}${reqWeapon.carried ? ' (carried)' : ''}, ${reqWeapon.via ? `which meets the Requirement through ${reqWeapon.via}` : 'the weapon the Requirement names'}.` }] : []),
        ...(d?.basicAttack ? [{ key: 'basic-attack', label: 'Basic Attack', text: `Can be used as a ${d.basicAttack.toLowerCase()} basic attack.` }] : []),
        ...(d?.sanctionText ? [{ key: 'sanction', label: 'Divine Sanction', text: ann(d.sanctionText) ?? d.sanctionText }] : []),
        ...summonAnnotatedExtras,
        ...healingLines(p, keywords, d ? Object.values(d.fields ?? {}).join(' ') : null),
        ...tempHpLines(p, keywords.map(k => k.toLowerCase())),
        ...frostComboLines(keywords),
        ...wieldedItemPowerLines(keywords),
        ...kiFocusCritLines(keywords),
        ...summonFeatureLines(keywords),
        ...proseModLines.map(l => ({ ...l, text: ann(l.text) ?? l.text })),
        ...featLinesFor(p.name, p.id),
        ...conditionalFeatLines(p, d, keywords),
        ...checkDcLines(d),
        // 0.8.348 (D-LEADERS): a feat's extra uses of this card (Fight On on Inspiring Word) in the count.
        ...usesLines(p, d),
        // Bottom of the card, in their own boxed style — mid-card bold
        // lines "completely blend in".
        ...summonNotes.map((n, i) => ({
          key: `summon-math:${i}`,
          label: n.kind === 'attack' ? 'Summon attack' : 'Summon damage',
          text: n.text,
        })),
      ],
      flavor: d?.fields?.['Flavor Text'] ?? null,
      sourceBook: d?.sourceBook ?? null,
      powerId: p.id,
      // 0.8.363 (50wfMDuJ): an effect-first card's nested attack, worked out (its numbers ride the nested lines below); a
      // secondary line the card's own workup produced (an off-hand weapon's) is kept over it.
      ...(reqWeapon && 'none' in reqWeapon ? {} : stageComputedLines(p, d, keywords, retype, reqCtx)),
      ...(reqWeapon && 'none' in reqWeapon ? {} : computedLines(p, d, keywords, retype, reqCtx)),
    } as PowerCardData;
    // Secondary-attack numbers ride the secondary lines themselves
    // (a user's Dual Strike: the off-hand end's attack/damage).
    const cl = card as PowerCardData & ComputedCardLines;
    if ((cl.computedSecondaryAttack || cl.computedSecondaryHit) && card.extraLines) {
      // The data spells secondary lines several ways (' Secondary Attack'
      // on Dual Strike/Surprising Stab, bare ' Attack' on stance follow-ups).
      const ATK_KEYS = new Set([' Attack', ' Secondary Attack', 'Secondary Attack']);
      const HIT_KEYS = new Set([' Hit', ' Secondary Hit', 'Secondary Hit']);
      let atkDone = false; let hitDone = false;
      card.extraLines = card.extraLines.map(l => {
        if (!atkDone && ATK_KEYS.has(l.key) && cl.computedSecondaryAttack) { atkDone = true; return { ...l, text: `${l.text}   →   ${cl.computedSecondaryAttack}` }; }
        if (!hitDone && HIT_KEYS.has(l.key) && cl.computedSecondaryHit) { hitDone = true; return { ...l, text: `${l.text}   →   ${cl.computedSecondaryHit}` }; }
        return l;
      });
    }
    // 0.8.367 (RITQlUX3): the book's order on the sheet card (and the printed sheet that draws it) —
    // Thundering Armor's Primary Target / Effect / Secondary Target / Attack / Hit, an Effect that comes before the
    // attack above it.
    if (d?.fields) {
      const f = d.fields;
      const pickKey = (...ks: string[]) => ks.find(k => f[k]?.trim()) ?? null;
      Object.assign(card, bookOrderSlots(withStoredOrder(f, d.fieldOrder), { target: pickKey('Target', 'Targets', 'Primary Target'), attack: pickKey('Attack', 'Primary Attack') }, card.extraLines));
    }
    return card;
  }

  // ── Feat effects on power cards (a user's three modes) ─────
  // Selected feats whose benefit text names one of this character's powers
  // surface on that power's card: 'name' = reminder line, 'full' = the whole
  // benefit text, 'off' = nothing. Multi-word power names match
  // case-insensitively (feat text writes "call spirit companion" in
  // lowercase); single words require exact case so "when you charge" prose
  // never claims the Charge power. Word boundaries both sides.
  const featMentionsByPower = computed(() => {
    const map = new Map<string, Array<{ name: string; text: string }>>();
    if (prefs.powerCardFeatMode === 'off') return map;
    const feats = sheet.feats.value.items;
    const powers = sheet.powers.value;
    for (const f of feats) {
      const desc = entryDetailMap.value.get(f.id ?? '')?.description ?? '';
      if (!desc) continue;
      const descLower = desc.toLowerCase();
      for (const p of powers) {
        const nm = p.name;
        const multiWord = nm.includes(' ');
        if (!nm || (!multiWord && nm.length < 6)) continue;
        if (nm.toLowerCase() === f.name.toLowerCase()) continue;
        const hay = multiWord ? descLower : desc;
        const needle = multiWord ? nm.toLowerCase() : nm;
        const idx = hay.indexOf(needle);
        if (idx === -1) continue;
        const before = idx === 0 ? '' : desc[idx - 1];
        const after = desc[idx + nm.length] ?? '';
        if (/[A-Za-z0-9]/.test(before) || /[A-Za-z0-9]/.test(after)) continue;
        const key = nm.toLowerCase();
        if (!map.has(key)) map.set(key, []);
        // A power can appear twice on the sheet (class-granted + selected —
        // Call Spirit Companion) — don't record the same feat twice for it.
        if (!map.get(key)!.some(x => x.name === f.name)) {
          map.get(key)!.push({ name: f.name, text: desc.trim() });
        }
      }
    }
    return map;
  });

  /** Lines an "Add text to power" rule puts on this card, labelled with the
   *  entry that adds them. Authored in the homebrew rules editor (or imported
   *  from a .part `<modify>`), so they are never hidden by the feat-text
   *  preference — the author asked for this line on this card by name. */
  function addedTextLines(
    powerName: string, powerId?: string | null,
  ): NonNullable<PowerCardData['extraLines']> {
    const rows = powerTextAdditionsFor(v3Store.powerTextAdditions, { name: powerName, id: powerId });
    return rows.map((r, i) => ({
      key: `added-text:${r.label}:${i}`,
      label: r.label,
      text: ann(r.text) ?? r.text,
      rider: true,
    }));
  }

  function featLinesFor(powerName: string, powerId?: string | null): NonNullable<PowerCardData['extraLines']> {
    const added = addedTextLines(powerName, powerId);
    const feats = featMentionsByPower.value.get(powerName.toLowerCase());
    if (!feats?.length || prefs.powerCardFeatMode === 'off') return added;
    if (prefs.powerCardFeatMode === 'name') {
      return [...added, { key: 'feats', label: feats.length === 1 ? 'Feat' : 'Feats', text: feats.map(f => f.name).join(', ') }];
    }
    // Full text runs through the same math annotator as the power's own lines
    // ("equal to your Intelligence modifier" gets the actual number —
    // a user's follow-up on the tracker).
    return [...added, ...feats.map(f => ({ key: `feat:${f.name}`, label: `Feat — ${f.name}`, text: ann(f.text) ?? f.text }))];
  }

  /** Healing-bonus lines for healing-keyword powers — Healer's Brooch's
   *  universal +N, Holy Healer's Weapon's power-scoped bucket, and the
   *  surge-conditional armor/gloves riders (2026-08-03). */
  function healingLines(p: SheetPower, keywords: string[], powerText?: string | null): NonNullable<PowerCardData['extraLines']> {
    // No healing-keyword gate here: scoped riders target non-Healing powers
    // too (Rageblood Armor's regen on Rage powers) — collectHealingBonuses
    // gates the plain-'Healing' entries itself.
    const { fold, reminders } = powerMath.healingFor({
      name: p.name,
      keywords,
      attackType: p.attackType ?? null,
      className: p.className ?? null,
      usage: p.usage ?? null,
      text: powerText ?? null,
    });
    const out: NonNullable<PowerCardData['extraLines']> = [];
    const total = fold.reduce((s, f) => s + f.value, 0);
    if (total !== 0) {
      const srcs = [...new Set(fold.map(f => f.source.replace(/\s*\([^)]*\)\s*$/, '')))].join(', ');
      out.push({ key: 'healing-bonus', label: 'Healing bonus', text: `${total >= 0 ? '+' : ''}${total} to hit points restored by this power (${srcs}).` });
    }
    for (const [i, r] of reminders.entries()) {
      out.push({ key: `healing-cond:${i}`, label: 'Healing bonus', text: r.text });
    }
    return out;
  }

  /** Temp-HP riders for the Invigorating keyword family (
   *  errata-checked: the trained-in-Endurance requirement from Martial
   *  Power stands). Three sources compose:
   *  - Invigorating keyword: on a hit, temp HP = Con mod IF trained in
   *    Endurance (the card states the requirement either way);
   *  - Battlerager Vigor (fighter feature): temp HP = Con mod on melee /
   *    close weapon hits, on those cards;
   *  - Dwarven Stoneblood (feat): +2/+4/+6 by tier to invigorating temp HP. */
  /** The classic "frostcheese" chain: a Frost weapon makes the
   *  attack COLD; Lasting Frost gives the first target hit with a cold
   *  power vulnerable 5 cold until EoNT; Wintertouched grants CA against
   *  cold-vulnerable targets. Surface the combined reminder on weapon
   *  attack cards when the pieces are present — the +5 is a target-state
   *  effect, so it rides as a reminder, never a fold. */
  function frostComboLines(keywords: string[]): NonNullable<PowerCardData['extraLines']> {
    const feats = (v3Store.selectedFeatList ?? []).map(f => (f.name ?? '').toLowerCase());
    const lasting = feats.some(n => n.includes('lasting frost'));
    const winter = feats.some(n => n.includes('wintertouched'));
    if (!lasting && !winter) return [];
    const kw = keywords.map(k => k.toLowerCase());
    const frostWeapon = (v3Store.selectedEquipmentList ?? []).some(e =>
      (e.equippedSlot === 'mainHand' || e.equippedSlot === 'offHand')
      && /frost/i.test(e.enchantment?.name ?? e.name ?? ''));
    const coldCapable = kw.includes('cold') || (kw.includes('weapon') && frostWeapon);
    if (!coldCapable) return [];
    const parts: string[] = [];
    if (frostWeapon && !kw.includes('cold')) parts.push('Frost weapon: this attack can deal cold damage (making it a cold power)');
    if (lasting) parts.push('Lasting Frost: 1/turn, the first target you hit with a cold power gains vulnerable 5 cold until the end of your next turn');
    if (winter) parts.push('Wintertouched: you have combat advantage against targets vulnerable to cold');
    return [{ key: 'frost-combo', label: 'Frost combo', text: parts.join('. ') + '.' }];
  }

  /** Granted class features that modify YOUR SUMMONS ("Creatures you
   *  summon gain the frostbite aura" — Rimetongue Caller's Frostbite
   *  Summoning, and ~25 similar features in the data) ride every
   *  Summoning/Conjuration card, the same way feat mentions do.
   *  Text-matched, so any class/path/destiny feature with
   *  summon-scoped phrasing qualifies. */
  const SUMMON_SCOPE_RE = /\bcreatures? you summon\b|\bsummoned creatures?\b|\byour summoned\b/i;
  function summonFeatureLines(keywords: string[]): NonNullable<PowerCardData['extraLines']> {
    const kw = keywords.map(k => k.toLowerCase());
    if (!kw.includes('summoning') && !kw.includes('conjuration')) return [];
    const out: NonNullable<PowerCardData['extraLines']> = [];
    const featureIds = [...new Set([
      ...[...v3Store.grantedIds].filter(id => id.includes('CLASS_FEATURE')),
      ...Object.values(v3Store.resolvedChoices ?? {}).filter(
        (v): v is string => typeof v === 'string' && v.includes('CLASS_FEATURE')),
    ])];
    for (const id of featureIds) {
      const d = entryDetailMap.value.get(id);
      if (!d?.description) continue;
      const text = d.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!SUMMON_SCOPE_RE.test(text)) continue;
      const name = v3Store.nameMap[id] ?? d.fields?.['Name'] ?? 'Feature';
      out.push({ key: `summon-feature:${id}`, label: name, text: ann(text) ?? text });
    }
    return out;
  }

  /** 0.8.351 (B-RULES2, decision 13): a weapon power drawing on the attuned ki focus's enhancement takes its
   *  critical hit effect too (Ki Focuses: "your choice determines which enhancement bonus, critical hit effects …") —
   *  the delve rolled the focus's crit dice since 0.8.348, the sheet never said so. One line on weapon cards. */
  function kiFocusCritLines(keywords: string[]): NonNullable<PowerCardData['extraLines']> {
    const ki = powerMath.kiFocusDrawn.value;
    if (!ki || !keywords.some(k => k.toLowerCase() === 'weapon')) return [];
    const d = entryDetailMap.value.get(baseEntryId(ki.id)) ?? (ki.internalId ? entryDetailMap.value.get(ki.internalId) : undefined);
    return [kiFocusCritLine(ki, d?.fields?.Critical ?? null)];
  }

  /** A wielded item that GRANTS a power (Demonomicon's encounter utility)
   *  surfaces it beside the item's passive riders on matching cards —
   *  the passives showed but the granted power didn't ("add the
   *  Demonomicon's Encounter Utility Power to this area"). Implement
   *  items ride implement cards, weapons ride weapon cards. */
  function wieldedItemPowerLines(keywords: string[]): NonNullable<PowerCardData['extraLines']> {
    const kw = keywords.map(k => k.toLowerCase());
    const wantsImplement = kw.includes('implement');
    const wantsWeapon = kw.includes('weapon');
    if (!wantsImplement && !wantsWeapon) return [];
    const out: NonNullable<PowerCardData['extraLines']> = [];
    for (const e of v3Store.selectedEquipmentList ?? []) {
      if (e.equippedSlot !== 'mainHand' && e.equippedSlot !== 'offHand') continue;
      const d = entryDetailMap.value.get(baseEntryId(e.id));
      // Composite items keep the granted power on the ENCHANTMENT template
      // ("Echo tome + Demonomicon +6" — the Demonomicon carries the
      // utility), the base decides weapon-vs-implement placement.
      const ench = e.enchantment?.id ? entryDetailMap.value.get(e.enchantment.id) : undefined;
      if (!d && !ench) continue;
      const isWeapon = ((d ?? ench)?.category ?? '').toLowerCase().includes('weapon');
      if (isWeapon ? !wantsWeapon : !wantsImplement) continue;
      const power = itemPowerField(ench?.fields) ?? itemPowerField(d?.fields);
      if (!power) continue;
      out.push({
        key: `item-power:${e.id}`,
        label: `${e.enchantment?.name ?? e.name} — ${power.label}`,
        text: ann(power.text) ?? power.text,
      });
    }
    return out;
  }

  function tempHpLines(p: SheetPower, keywords: string[]): NonNullable<PowerCardData['extraLines']> {
    const out: NonNullable<PowerCardData['extraLines']> = [];
    const conMod = Math.floor(((v3Store.totalAbilities?.Con ?? 10) - 10) / 2);
    // Data name is "Dwarf Stoneblood" (NOT "Dwarven" — v0.6.178 shipped an
    // exact-match miss against a name written from memory; a user caught
    // it same-day). Substring match tolerates both just in case.
    const stoneblood = ((v3Store as { selectedFeatList?: Array<{ name: string }> }).selectedFeatList ?? [])
      .some(f => /stoneblood/i.test(f.name ?? ''));
    const stonebloodBonus = stoneblood ? (v3Store.level >= 21 ? 6 : v3Store.level >= 11 ? 4 : 2) : 0;
    const trainedEndurance = (v3Store.trainedSkillNames ?? []).includes('Endurance');

    if (keywords.some(k => k.toLowerCase() === 'invigorating')) {
      const amount = conMod + stonebloodBonus;
      out.push({
        key: 'invigorating',
        label: 'Invigorating',
        text: trainedEndurance
          ? `On a hit: you gain ${amount} temporary hit points (Con modifier${stoneblood ? ' + Dwarf Stoneblood' : ''}; requires Endurance training — you have it).`
          : `On a hit: you would gain temporary hit points equal to your Constitution modifier, but only while trained in Endurance (Martial Power).`,
      });
    }

    const hasBattlerager = [...(v3Store.grantedNames ?? [])].some(n => String(n).includes('Battlerager Vigor'));
    const atk = (p.attackType ?? '').toLowerCase();
    if (hasBattlerager && keywords.includes('weapon') && (atk.startsWith('melee') || atk.startsWith('close'))) {
      // 0.8.311 (tracker): Vigor's Con modifier ADDS to what the power itself grants — on an Invigorating
      // card with Endurance training that is twice the modifier. Say the total on the card, not two halves.
      const invigorating = keywords.some(k => k.toLowerCase() === 'invigorating');
      const vigor = conMod + stonebloodBonus;
      const total = invigorating && trainedEndurance ? vigor + conMod + stonebloodBonus : vigor;
      out.push({
        key: 'battlerager',
        label: 'Battlerager Vigor',
        text: invigorating
          ? (trainedEndurance
            ? `On a hit: you gain ${total} temporary hit points in all — ${vigor} from Battlerager Vigor plus the power's own ${conMod + stonebloodBonus} (Invigorating, Endurance trained).`
            : `On a hit: you gain ${vigor} temporary hit points (Con modifier${stoneblood ? ' + Dwarf Stoneblood' : ''}); the Invigorating half would double it once you are trained in Endurance.`)
          : `On a hit: you gain ${vigor} temporary hit points (Con modifier${stoneblood ? ' + Dwarf Stoneblood' : ''}).`,
      });
    }
    return out;
  }

  /** Situational feat bonuses that MATCH this power but stay out of the fold
   *  (their condition gates them) — one reminder line each, so a taken feat
   *  is never invisible (Destructive Wizardry showed nothing at
   *  all). Deduped by source; obeys the same off/name/full toggle. */
  // Curated prose riders: feat halves the data never modeled as rules —
  // the numeric bonus computes, the tactical rider was invisible
  // (a user's six-feat sweep, 2026-08-28). Shown on cards the rider
  // plausibly touches; advisory text carries its own conditions.
  function quickenedChoices(): string[] {
    // Every "choose a power you know" answer, through the store's one key
    // (0.8.326: the Powers step now writes "Power:<source>"; older saves
    // carry "Existing Power:<source>", which the helper still reads).
    const out = new Set<string>();
    for (const s of (v3Store.pendingSelections ?? []) as Array<{ selectionType: string; existing?: boolean; sourceEntryId: string }>) {
      if (s.selectionType !== 'Power' || !s.existing) continue;
      const v = v3Store.existingPowerChoice(s.sourceEntryId);
      if (v) out.add(String(v));
    }
    for (const [k, v] of Object.entries(v3Store.resolvedChoices ?? {})) {
      if (k.startsWith('Existing Power:')) out.add(String(v));
    }
    return [...out];
  }

  const FEAT_RIDERS: Array<{ feat: string; text: (level: number, p?: { id?: string }) => string;
    applies: (p: { keywords: string[]; attackType: string | null; usage: string | null; className: string | null; id?: string }) => boolean }> = [
    {
      feat: 'Tome Expertise',
      text: () => 'Enemies adjacent to your conjurations and summoned creatures grant combat advantage (fear-immune enemies excepted) — Tome Expertise.',
      applies: p => p.keywords.some(k => /summoning|conjuration/i.test(k)),
    },
    {
      feat: 'Staff Expertise',
      text: () => "With your staff: ranged and area implement attacks don't provoke opportunity attacks — Staff Expertise.",
      applies: p => /ranged|area/i.test(p.attackType ?? '') && p.keywords.some(k => /implement/i.test(k)),
    },
    {
      feat: 'Staff Expertise',
      text: () => "Melee staff attacks reach +1 — Staff Expertise.",
      applies: p => /melee/i.test(p.attackType ?? '') && p.keywords.some(k => /weapon/i.test(k)),
    },
    {
      feat: 'Arcane Prodigy',
      text: l => `Arcane Prodigy: once per encounter (free action), +${l >= 21 ? 4 : l >= 11 ? 3 : 2} to your next damage roll.`,
      applies: p => p.keywords.some(k => /arcane/i.test(k)),
    },
    {
      feat: 'Quickened Spellcasting',
      // Choice-aware: once the Powers step's "Choices on Powers You Know"
      // pick is made, only the chosen at-will carries the line (as ✓);
      // unchosen, every eligible at-will gets the nudge.
      text: (l, p) => quickenedChoices().includes(p?.id ?? '')
        ? '✓ Your Quickened Spellcasting pick — once per encounter, use this power as a MINOR action.'
        : 'Quickened Spellcasting: once per encounter, your chosen arcane at-will can be a MINOR action. (Pick which one in the Powers step.)',
      applies: p => (p.usage ?? '') === 'At-Will' && p.keywords.some(k => /arcane/i.test(k))
        && (quickenedChoices().length === 0 || quickenedChoices().includes((p as { id?: string }).id ?? '')),
    },
    {
      feat: 'Explosive Spellcasting',
      text: () => "On a crit (wielding a crit-damage implement): deal the implement's extra crit damage to any single target you hit — Explosive Spellcasting.",
      applies: p => /area|close/i.test(p.attackType ?? '') && p.keywords.some(k => /arcane/i.test(k)),
    },
    {
      feat: 'Spell Accuracy',
      text: () => "Spell Accuracy: omit up to your Wisdom-modifier squares from this power's area.",
      applies: p => /area|close/i.test(p.attackType ?? '') && (p.className ?? '').toLowerCase() === 'wizard',
    },
  ];

  function characterFeatNames(): Set<string> {
    const names = new Set<string>();
    for (const f of v3Store.selectedFeatList) names.add(f.name.toLowerCase());
    for (const n of v3Store.grantedNames ?? []) names.add(String(n).toLowerCase());
    return names;
  }

  /** 0.8.317 (E1 — "103 skill-check powers print no DC"): a check whose success or failure the card acts on, printed
   *  with no DC, defense, size table or opposing check, is made in the delve against the MODERATE DC for the
   *  character's level (Rules Compendium p.126); the card says which number that is, beside its own text. A check the
   *  card uses only through its result (a jump, an initiative) gets no line — there is no DC to print. */
  /** 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): the build's `modify` rules on this card, looked up by its
   *  name AND its ids. Improved Pact Weapon's rule names Well of Light by internal id (ID_FMP_POWER_13747), and the card
   *  looked the map up by name only, so the White Well hexblade's second use never reached the sheet. */
  function cardModifications(p: SheetPower): Array<{ field: string; value: string; source: string }> {
    const out: Array<{ field: string; value: string; source: string }> = [];
    const seen = new Set<string>();
    for (const key of new Set([p.name, p.id, p.internalId].filter((k): k is string => !!k).map(k => k.toLowerCase()))) {
      for (const m of v3Store.powerModifications.get(key) ?? []) {
        const sig = `${m.field}|${m.value}|${m.source}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push(m);
      }
    }
    return out;
  }

  /** A `modify Field="Special"` usage sentence — counted on the card's "Uses per encounter" line, not printed again. */
  function isUsageSpecial(mod: { field?: string; value: string }): boolean {
    return (mod.field ?? '').trim().toLowerCase() === 'special' && !!parseUsageRule(mod.value)?.per;
  }

  /** 0.8.351 (O-TRAITS): the weapon-property grants the character's features and feats print (Halfling Short Bow
   *  Hunter, Bladestorm Technique, Bladed Stalker …) — the same readers the delve seat uses. */
  function weaponGrants(): WeaponPropertyGrant[] {
    return usageFeatures().flatMap(f => weaponGrantsFromText(f.name, f.text));
  }

  /** 0.8.351 (O-TRAITS): the reach of the weapon a melee weapon card swings — the main hand's weapon, else the off hand's
   *  (the delve's `weaponAndImplementReachWeapon` order); null for the ordinary 1. */
  function heldWeaponReach(): WeaponReach | null {
    const rows = (v3Store.selectedEquipmentList ?? []) as Array<{ name: string; equippedSlot?: string | null; weaponGroup?: string | null; weaponProperties?: string | null }>;
    const asWeapon = (e: (typeof rows)[number] | undefined) => (e?.weaponGroup ? { name: e.name, weaponGroup: e.weaponGroup, properties: e.weaponProperties ?? null } : null);
    const main = asWeapon(rows.find(e => e.equippedSlot === 'mainHand'));
    const off = asWeapon(rows.find(e => e.equippedSlot === 'offHand'));
    const grants = weaponGrants();
    return weaponReach(main, grants, off) ?? (main ? null : weaponReach(off, grants, null));
  }

  /** A weapon card's range line with the held weapon's reach (O-TRAITS) and a feature's range change (O-GEAR2) — the
   *  cards' own line, and the print sheet's compact power list (0.8.353 U-VERIFY-BUILDER: it printed the raw line). */
  function weaponRangeLine(rangeLine: string | null | undefined, keywords: readonly string[]): string | null {
    if (!rangeLine || !keywords.some(k => /^weapon$/i.test(k))) return rangeLine ?? null;
    const reached = withReach(rangeLine, heldWeaponReach()) ?? rangeLine;
    return rangeLineWithFeatures(reached, heldRangedWeapon(), usageFeatures(), weaponGrants()) ?? reached;
  }

  /** 0.8.353 (O-GEAR2): the main hand's weapon with its printed Range (the item's entry detail), for the card's range line. */
  function heldRangedWeapon(): { name: string; range: string | null; groups: string[] } | null {
    const rows = (v3Store.selectedEquipmentList ?? []) as Array<{ id: string; name: string; equippedSlot?: string | null; weaponGroup?: string | null }>;
    const main = rows.find(e => e.equippedSlot === 'mainHand');
    if (!main?.weaponGroup) return null;
    const d = entryDetailMap.value.get(main.id) ?? entryDetailMap.value.get(baseEntryId(main.id));
    const range = String(d?.fields?.Range ?? '').trim() || null;
    return { name: main.name, range, groups: main.weaponGroup.split(/\s*,\s*/).filter(Boolean) };
  }

  /** The class features, paragon path and epic destiny features, and feats with their printed text — what can add uses
   *  to a card, give a weapon reach, or change its range. 0.8.353 (U-VERIFY-BUILDER): `sheet.classFeatures` leaves the
   *  path/destiny features out (they have their own sheet sections), so Crossbow Savant — a Cloaked Sniper feature, the
   *  only source of O-GEAR2's "range 20/40" — never reached a card in a browser; the path sections are read here too. */
  function usageFeatures(): Array<{ name: string; text: string }> {
    const text = (id?: string) => entryDetailMap.value.get(id ?? '')?.description ?? '';
    return [
      ...sheet.classFeatures.value.items.map((f: { name: string; id?: string }) => ({ name: f.name, text: text(f.id) })),
      ...(sheet.paragonPath.value?.items ?? []).map((f: { name: string; id?: string }) => ({ name: f.name, text: text(f.id) })),
      ...(sheet.epicDestiny.value?.items ?? []).map((f: { name: string; id?: string }) => ({ name: f.name, text: text(f.id) })),
      ...sheet.feats.value.items.map(f => ({ name: f.name, text: text(f.id) })),
    ];
  }

  /** 0.8.348 (D-LEADERS — Fight On) / 0.8.351 (Improved Pact Weapon, Improved Power Strike): the card's uses per encounter
   *  when the build changes them — a feat's or feature's sentence, or a Special usage rule on the card (`encounterUsesFor`). */
  function encounterUsesOf(p: SheetPower, d?: PowerDetailFull) {
    // A granted card's sheet usage can read 'Feature' until its group is resolved; the card's own Power Usage decides.
    if (!/^encounter/i.test(p.usage ?? '') && !/^encounter/i.test(d?.powerUsage ?? '')) return null;
    return encounterUsesFor(p.name, d?.fields?.Special ?? null, v3Store.level || 1, usageFeatures(), cardModifications(p),
      id => v3Store.nameMap[id] ?? null);
  }

  function usesLines(p: SheetPower, d?: PowerDetailFull): NonNullable<PowerCardData['extraLines']> {
    const line = encounterUsesOf(p, d)?.line;
    return line ? [line] : [];
  }

  /** How many times the session "Use" button can be pressed on this card before it reads used (1 for most cards). */
  function usesPerEncounter(p: SheetPower): number {
    return Math.max(1, encounterUsesOf(p, powerDetailMap.value.get(p.id))?.uses ?? 1);
  }

  function checkDcLines(d?: PowerDetailFull): NonNullable<PowerCardData['extraLines']> {
    const f = d?.fields;
    if (!f) return [];
    const skills = unprintedSkillChecks([f['Hit'], f['Miss'], f['Effect'], f[' Hit'], f[' Miss'], f[' Effect']]);
    if (!skills.length) return [];
    const level = v3Store.level || 1;
    return [{ key: 'check-dc', label: 'Check DC', rider: true,
      text: `${skills.join(', ')} ${skills.length > 1 ? 'checks' : 'check'}: DC ${moderateDc(level)} — the card prints none; this is the moderate DC for level ${level} (Rules Compendium), the number the delve uses.` }];
  }

  function conditionalFeatLines(p: SheetPower, d?: PowerDetailFull, mergedKeywords?: string[]): NonNullable<PowerCardData['extraLines']> {
    if (prefs.powerCardFeatMode === 'off') return [];
    const seen = new Set<string>();
    const out: NonNullable<PowerCardData['extraLines']> = [];
    for (const r of powerMath.remindersFor({
      // The name reaches feat-association buckets (Power of Poison's four
      // powers by name).
      name: p.name,
      // Merged keywords include select-targeted additions (Arcane Admixture's
      // Thunder) — matching the workup, so Echoes of Thunder / Resounding
      // Thunder reminders reach the admixed power too (a user's L30 sweep).
      keywords: mergedKeywords?.length ? mergedKeywords
        : p.keywords?.length ? p.keywords : (d?.keywords ?? []),
      attackType: p.attackType ?? d?.fields?.['Attack Type'] ?? null,
      className: p.className ?? null,
      usage: p.usage ?? null,
    })) {
      // Full condition text — a 40-char prefix merged the two White Lotus
      // riposte feats (identical opening clause) into one line.
      const dedupeKey = `${r.source}:${r.condition}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      // value 0 = prose rider (Enlarge Spell) — the text carries everything.
      const applied = (r as { applied?: boolean }).applied === true;
      // A type switch with no number of its own (the Widow of Arach-Tinilith:
      // "deal poison damage … instead") reads as the choice it is.
      const retypeTo = /\bchange\s+(?:the\s+|its\s+)?damage\s+type\s+to\s+([a-z]+)/i.exec(r.condition)?.[1];
      const text = r.value === 0 && retypeTo
        ? `You can deal ${retypeTo.toLowerCase()} damage with this power instead${applied ? ' — ✓ applied above' : ' — switch it on in the row above the powers'}`
        : r.value === 0
        ? r.condition
        : `${r.value >= 0 ? '+' : ''}${r.value} ${r.target} ${r.condition.replace(/^if\s+/i, 'if ')}${applied ? ' — ✓ applied to the numbers above' : ''}`;
      out.push({
        key: `cond-feat:${dedupeKey}`,
        label: r.source,
        text,
        // Character-layer line, not the power's own text: the card groups
        // these below a divider so a power's Effect can't read as just
        // another feat note (L9emKTsX).
        rider: true,
        applied,
      });
    }
    // Curated prose riders (see FEAT_RIDERS above).
    {
      const have = characterFeatNames();
      const kw = (mergedKeywords?.length ? mergedKeywords
        : p.keywords?.length ? p.keywords : (d?.keywords ?? [])).map(k => k.toLowerCase());
      const probe = {
        keywords: kw,
        attackType: (p.attackType ?? d?.fields?.['Attack Type'] ?? null),
        usage: p.usage ?? null,
        className: p.className ?? null,
        id: p.id,
      };
      for (const r of FEAT_RIDERS) {
        if (!have.has(r.feat.toLowerCase())) continue;
        if (!r.applies(probe)) continue;
        const key = `rider:${r.feat}:${p.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ key, label: r.feat, text: r.text(v3Store.level, { id: p.id }), rider: true });
      }
    }
    return out;
  }

  /** Secondary/tertiary attacks, Requirement, Sustain, Aftereffect, … — the
   *  stat lines the fixed card fields don't carry. Annotated like the rest. */
  function buildExtraLines(fields: Record<string, string> | undefined): PowerCardData['extraLines'] {
    if (!fields) return undefined;
    const consumed = new Set<string>(['Hit', 'Miss', 'Effect', 'Special', 'Trigger', 'Requirement', 'Prerequisite', 'Prerequisites']);
    for (const [main, ...variants] of [['Attack', 'Primary Attack'], ['Target', 'Targets', 'Primary Target']]) {
      consumed.add(fields[main]?.trim() ? main : (variants.find(v => fields[v]?.trim()) ?? main));
    }
    return collectExtraLines(fields, consumed)
      ?.map(ln => ({ ...ln, text: ann(ln.text) ?? ln.text }));
  }

  /** 0.8.351 (E-EXPORT2): the Critical line of the item a power's attack is made with (export/critDice.ts critRowFor),
   *  read from the gear's loaded cards; null when the cards have not loaded or nothing is held. */
  function cardCrit(keywords: readonly string[] | null | undefined, attackType: string | null | undefined,
    weaponCtx: { baseName?: string; name?: string } | null): ItemCrit | null {
    const impl = powerMath.implement.value as { baseName?: string; name?: string } | null;
    const wpn = (weaponCtx ?? powerMath.weapon.value) as { baseName?: string; name?: string; unarmed?: boolean } | null;
    const row = critRowFor({ keywords, attackType }, sheet.equipment.value,
      { implementName: impl?.baseName ?? impl?.name ?? null, weaponName: (wpn as { unarmed?: boolean } | null)?.unarmed ? null : wpn?.baseName ?? wpn?.name ?? null });
    if (!row) return null;
    return itemCritForRow(row, id => entryDetailMap.value.get(id)?.fields ?? null);
  }

  /** Computed attack/hit lines for the card when the toggle is on.
   *  Fail-closed: no details, no parse, or toggle off → book text shows. */
  /**
   * 0.8.363 (50wfMDuJ — Roots of Stone): an EFFECT-FIRST card prints its only attack as the nested block after the
   * Effect line (" Attack" / " Hit", no bare Attack line — utils/stageAttack.ts), so `computedLines` had no attack to work
   * out and the nested lines kept their book text with My numbers on. The nested attack is worked out with the same weapon
   * the card's own would be, and its numbers ride the nested lines (the extraLines pass in buildPowerCard).
   */
  function stageComputedLines(p: SheetPower, d: PowerDetailFull | undefined, keywords: string[], retype?: string | null,
    requiredWeapon?: SheetWeaponContext): Pick<ComputedCardLines, 'computedSecondaryAttack' | 'computedSecondaryHit'> {
    if (!computedPowers.value || !d) return {};
    const stage = loneStageAttack(d.fields);
    if (!stage) return {};
    try {
      const powerArg = {
        id: p.id, name: p.name,
        keywords: keywords.length > 0 ? keywords : (d.keywords ?? []),
        attackType: p.attackType ?? d.fields?.['Attack Type'] ?? null,
        fields: { ...d.fields, Attack: stage.attack, ...(stage.hit ? { Hit: stage.hit } : {}) },
        className: p.className ?? null,
        usage: p.usage ?? d.powerUsage ?? null,
        damageRetype: retype ?? null,
      };
      const cond = opts.sessionMode?.() ? (opts.attackAdjust?.() ?? null) : null;
      const swu = powerMath.workupFor(powerArg, requiredWeapon);
      const out = formatWorkupLines(swu, stage.hit, cond, v3Store.level, stage.attack, { attackType: d.attackTypeDetail ?? powerArg.attackType });
      return { computedSecondaryAttack: out.computedAttack, computedSecondaryHit: out.computedHit };
    } catch {
      return {};
    }
  }

  function computedLines(p: SheetPower, d: PowerDetailFull | undefined, keywords: string[], retype?: string | null,
    /** 0.8.362: the weapon a Requirement picked (powerMath.requiredWeaponFor) — the card's numbers are that weapon's. */
    requiredWeapon?: SheetWeaponContext): ComputedCardLines {
    if (!computedPowers.value || !d) return {};
    try {
      const powerArg = {
        id: p.id,
        name: p.name,
        keywords: keywords.length > 0 ? keywords : (d.keywords ?? []),
        attackType: p.attackType ?? d.fields?.['Attack Type'] ?? null,
        fields: d.fields,
        className: p.className ?? null,
        usage: p.usage ?? d.powerUsage ?? null,
        damageRetype: retype ?? null,
      };
      const idU = (p.id ?? '').toUpperCase();
      const nm = (p.name ?? '').toLowerCase();
      const basicKind = idU.includes('MELEE_BASIC_ATTACK') || nm === 'melee basic attack' ? 'melee'
        : idU.includes('RANGED_BASIC_ATTACK') || nm === 'ranged basic attack' ? 'ranged' : null;
      const rangedWeapons = basicKind === 'ranged'
        ? [powerMath.weapon.value, ...powerMath.rbaVariants.value]
          .filter((ctx): ctx is NonNullable<typeof ctx> => !!ctx && !!rangedBasicAbilityForWeapon(ctx))
        : [];
      // The Core card describes an attack with a ranged weapon. If the
      // character has no projectile or printed thrown mode, do not borrow
      // the held melee weapon's proficiency, [W], or enhancement.
      if (basicKind === 'ranged' && rangedWeapons.length === 0) return {};
      const wu = powerMath.workupFor(powerArg, basicKind === 'ranged' ? rangedWeapons[0] : requiredWeapon);
      // Session mode: fold active-condition penalties into the numbers
      // (tier 3 of the conditions integration — blinded/prone/restrained
      // reduce the attack total, weakened annotates halved damage).
      const cond = opts.sessionMode?.() ? (opts.attackAdjust?.() ?? null) : null;
      const lines: ComputedCardLines = formatWorkupLines(wu, d.fields?.Hit ?? null, cond, v3Store.level, d.fields?.Attack ?? d.fields?.['Primary Attack'] ?? null, { attackType: d.attackTypeDetail ?? powerArg.attackType });
      // Same terms, structured. A player asking "is my Curse in this?" gets
      // rows with named sources instead of a title attribute a phone can't
      // even show.
      lines.attackBreakdown = wu.attack
        ? attackCardBreakdown(wu.attack, cond ? { total: cond.attackPenalty, sources: cond.attackPenaltySources } : null)
        : null;
      lines.hitBreakdown = (wu.damage && lines.computedHit)
        ? damageCardBreakdown(wu.damage, { halved: !!cond?.halveDamage })
        : null;
      // Choose-at-creation powers: expose the choice so the card renders a
      // lock control instead of silently best-of-ing.
      if ((wu.attack?.candidates?.length ?? 0) > 1) {
        lines.abilityCandidates = wu.attack!.candidates;
        lines.abilityPick = (v3Store as { abilityPicks?: Record<string, string> }).abilityPicks?.[p.id] ?? null;
      }

      // Wielding redesign: basic attacks get one appended line per OTHER
      // wielded weapon (off-hand melee, Monk Unarmed Strike) so
      // dual-wielders and monks see every weapon's numbers on the one
      // card. The primary numbers stay the main hand's.
      // Two-weapon class powers whose text attacks with the OFF-HAND weapon
      // (Dual Strike, Surprising Stab, Ruinous Assault) get the off-hand
      // variant lines too — only basics did, so the secondary weapon (or a
      // double weapon's other end) never showed numbers.
      const fieldsBlob = Object.values(d.fields ?? {}).join(' ');
      const wantsOffhandLines = basicKind !== null
        || ((/off-hand weapon|wielding two melee weapons/i.test(fieldsBlob)
          || ' Secondary Attack' in (d.fields ?? {}))
          && (d.keywords ?? []).some(k => /weapon/i.test(k)));
      // Only the verified Hack and Hew card repeats with the current weapon.
      // A secondary [W] hit alone does not establish same-weapon semantics.
      const secAtk = d.fields?.[' Secondary Attack'] ?? d.fields?.['Secondary Attack'];
      const secHit = d.fields?.[' Secondary Hit'] ?? d.fields?.['Secondary Hit'] ?? d.fields?.[' Hit'];
      const hackAndHew = ['ID_FMP_POWER_10474', 'BC3C7746-2428-4150-A8AB-3C51B1903C93']
        .includes(baseEntryId(p.id).toUpperCase());
      const sameWeaponSecondary = hackAndHew && !!secAtk && !!secHit && /\[W\]/i.test(secHit)
        && !/off.hand|two melee weapons/i.test(fieldsBlob);
      if (sameWeaponSecondary) {
        const secondaryArg = { ...powerArg, fields: { ...d.fields, Attack: secAtk, 'Primary Attack': secAtk, Hit: secHit } };
        const secondary = formatWorkupLines(powerMath.workupFor(secondaryArg), secHit, cond, v3Store.level, secAtk);
        lines.computedSecondaryAttack = secondary.computedAttack;
        lines.computedSecondaryHit = secondary.computedHit;
      }
      if (wantsOffhandLines && !sameWeaponSecondary) {
        const primary = (powerMath.weapon.value?.baseName ?? powerMath.weapon.value?.name ?? '').toLowerCase();
        const variants = (basicKind === 'ranged' ? rangedWeapons.slice(1) : powerMath.mbaVariants.value)
          .filter(ctx => (ctx.baseName ?? ctx.name).toLowerCase() !== primary);
        for (const ctx of variants) {
          try {
            const vwu = powerMath.workupFor(powerArg, ctx);
            const vlines = formatWorkupLines(vwu, d.fields?.Hit ?? null, cond, v3Store.level, d.fields?.Attack ?? d.fields?.['Primary Attack'] ?? null);
            const label = ctx.baseName ?? ctx.name;
            if (basicKind) {
              // Basic attacks: every wielded weapon appends to the one card.
              if (vlines.computedAttack) {
                lines.computedAttack = `${lines.computedAttack ? lines.computedAttack + '   ·   ' : ''}${label}: ${vlines.computedAttack}`;
              }
              if (vlines.computedHit) {
                lines.computedHit = `${lines.computedHit ? lines.computedHit + '   ·   ' : ''}${label}: ${vlines.computedHit}`;
              }
            } else {
              // Two-weapon class powers: the off-hand numbers belong on the
              // SECONDARY attack lines, not appended to the primary
              // ("listing both attack bonuses for the primary
              // attack... the secondary isn't showing any numbers"). The
              // secondary workup must use the SECONDARY attack/hit lines —
              // Surprising Stab's secondary hits AC while its primary hits
              // Reflex (round 4).
              const secAtk = d.fields?.[' Secondary Attack'] ?? d.fields?.[' Attack'] ?? null;
              const secHit = d.fields?.[' Secondary Hit'] ?? d.fields?.[' Hit'] ?? null;
              const secArg = {
                ...powerArg,
                fields: {
                  ...d.fields,
                  ...(secAtk ? { Attack: secAtk, 'Primary Attack': secAtk } : {}),
                  ...(secHit ? { Hit: secHit } : {}),
                },
              };
              const swu = powerMath.workupFor(secArg, ctx);
              const slines = formatWorkupLines(swu, secHit ?? d.fields?.Hit ?? null, cond, v3Store.level, secAtk ?? d.fields?.Attack ?? null);
              if (slines.computedAttack && !lines.computedSecondaryAttack) {
                lines.computedSecondaryAttack = `${label}: ${slines.computedAttack}`;
              }
              if (slines.computedHit && !lines.computedSecondaryHit) {
                lines.computedSecondaryHit = `${label}: ${slines.computedHit}`;
              }
            }
          } catch { /* variant fails closed — primary lines stand */ }
        }
      }
      // 0.8.351 (E-EXPORT2): the Critical line, when the item this attack is made with prints one (or is magic).
      // A weapon attack drawing on an attuned ki focus takes the focus's critical effect instead — B-RULES2's own
      // "Critical (<ki focus>)" line says so (kiFocusCritLines); the weapon's line would contradict it.
      // 0.8.362: a weapon a Requirement picked crits with its own line (or its ki focus's, when it draws on one).
      const kiDrawn = requiredWeapon ? /\(ki focus: /.test(requiredWeapon.name)
        : !!powerMath.kiFocusDrawn?.value && (powerArg.keywords ?? []).some(k => String(k).toLowerCase() === 'weapon');
      try {
        const crit = kiDrawn ? null : cardCrit(powerArg.keywords, powerArg.attackType, basicKind === 'ranged' ? rangedWeapons[0] ?? null : requiredWeapon ?? null);
        const max = wu.damage?.expression ? maximizeDamage(wu.damage.expression) : null;
        // Only an attack that deals damage adds crit dice (a power with no damage roll printed "5d6 damage" alone).
        const line = crit && max ? critCardLine(max, crit) : null;
        if (line) lines.computedCrit = line;
      } catch { /* no crit line */ }
      return lines;
    } catch {
      return {};
    }
  }

  /** Character-scoped rider lines for SESSION-MODE cards — the same extras
   *  buildPowerCard appends (Divine Sanction, healing bonuses, temp HP,
   *  frost combo, prose feat mods, feat mentions, conditional feat
   *  reminders). PowerCardInteractive renders the power's own fields
   *  itself, so these are the lines that exist only because of who is
   *  playing — they vanished the moment a combat session started
   *  (Call Spirit Companion's Spirit of Vigor reminder). */
  function sessionRiderLines(p: SheetPower): NonNullable<PowerCardData['extraLines']> {
    const d = powerDetailMap.value.get(p.id);
    const keywords = p.keywords?.length ? [...p.keywords] : [...(d?.keywords ?? [])];
    for (const kw of ((v3Store as any).powerKeywordAdditions?.[p.id] ?? [])) {
      if (!keywords.includes(kw)) keywords.push(kw);
    }
    // Prose feat/style riders (Impending Doom Style et al.) — same filter
    // buildPowerCard applies to powerModifications.
    const proseModLines: NonNullable<PowerCardData['extraLines']> = [];
    for (const mod of cardModifications(p)) {
      const valLC = mod.value.toLowerCase();
      if (/change damage type to \w+/.test(valLC) || /gains? the \w+ keyword/.test(valLC)) continue;
      if (isUsageSpecial(mod)) continue;
      if (mod.value.length > 20 && mod.field) {
        proseModLines.push({ key: `mod:${mod.field}`, label: mod.field, text: ann(mod.value) ?? mod.value });
      }
    }
    return [
      ...(d?.sanctionText ? [{ key: 'sanction', label: 'Divine Sanction', text: ann(d.sanctionText) ?? d.sanctionText }] : []),
      ...healingLines(p, keywords, d ? Object.values(d.fields ?? {}).join(' ') : null),
      ...tempHpLines(p, keywords.map(k => k.toLowerCase())),
      ...frostComboLines(keywords),
      ...wieldedItemPowerLines(keywords),
      ...kiFocusCritLines(keywords),
      ...summonFeatureLines(keywords),
      ...proseModLines,
      ...featLinesFor(p.name, p.id),
      ...conditionalFeatLines(p, d, keywords),
      ...checkDcLines(d),
      ...usesLines(p, d),
    ];
  }

  function getPowerWithDetails(p: SheetPower) {
    const detail = powerDetailMap.value.get(p.id);
    // Annotate a COPY for display — the cached fields feed the damage-line
    // parser (workupFor), which must never see appended "(17)" values.
    const fields = { ...(detail?.fields ?? {}) };
    // ' Hit'/' Miss' (leading space) are a secondary attack's own lines —
    // annotate them like the primary's. Augment blocks (048 shape:
    // "Hit (Augment 2)") get the same damage annotation.
    for (const k of ['Effect', 'Hit', 'Miss', ' Hit', ' Miss', 'Special', 'Trigger'] as const) {
      if (fields[k]) fields[k] = ann(fields[k]) ?? fields[k];
    }
    for (const k of Object.keys(fields)) {
      if (/^(Hit|Miss|Effect) \(Augment \d+\)$/.test(k)) fields[k] = ann(fields[k]) ?? fields[k];
    }
    // Summon stat prose lives in its own keys (' Standard action',
    // 'Intrinsic Nature', 'Symbiosis') — compute those attacks/damage too,
    // with the term breakdowns as a Summon math field.
    // Merge select-targeted keyword additions (Arcane Admixture can target
    // a SUMMON — a user's marilith is admixed Cold) so keyword-scoped damage
    // buckets match the card view's math.
    const kw = [...(p.keywords?.length ? p.keywords : (detail?.keywords ?? []))];
    for (const added of ((v3Store as any).powerKeywordAdditions?.[p.id] ?? [])) {
      if (!kw.includes(added)) kw.push(added);
    }
    if (kw.some(k => k.toLowerCase() === 'summoning')) {
      const summonNotes: Array<{ kind: 'attack' | 'damage'; text: string }> = [];
      for (const k of Object.keys(fields)) {
        fields[k] = annotateSummonMath(fields[k], p, kw, summonNotes) ?? fields[k];
      }
      const atk = summonNotes.filter(n => n.kind === 'attack').map(n => n.text);
      const dmg = summonNotes.filter(n => n.kind === 'damage').map(n => n.text);
      if (atk.length) fields['Summon attack'] = atk.join('  ·  ');
      if (dmg.length) fields['Summon damage'] = dmg.join('  ·  ');
    }
    return {
      ...p,
      // Full range string when details have loaded (see buildPowerCard note)
      attackType: detail?.attackTypeDetail ?? p.attackType,
      // Standard/Minor/Move/Free/Immediate Interrupt/Immediate Reaction —
      // buildPowerCard's non-session sibling (above) has carried this since
      // actionType existed; this session-card builder never did, so the one
      // action a power costs disappeared the moment Play Mode started
      // (a user's report, tracker 2026-09-12: "action requirements are
      // hidden" while Play Mode is active).
      actionType: detail?.actionType ?? null,
      fields,
      fieldOrder: detail?.fieldOrder ?? null,
      description: detail?.description ?? '',
    };
  }

  /** 0.8.349: the build-decided usage group of a power (select-scoped Power Usage modify), or null. */
  function sheetUsageOverride(p: { id: string; internalId?: string | null; name: string }): 'At-Will' | 'Encounter' | 'Daily' | null {
    const map: Map<string, string> | undefined = (v3Store as any).powerUsageOverrides;
    if (!map?.size) return null;
    const raw = (map.get((p.internalId ?? '').toLowerCase()) ?? map.get(p.id.toLowerCase()) ?? map.get(p.name.toLowerCase()) ?? '').toLowerCase();
    return raw.startsWith('at-will') ? 'At-Will' : raw.startsWith('encounter') ? 'Encounter' : raw.startsWith('daily') ? 'Daily' : null;
  }

  /** Power groups for display: feature-granted powers move into their real
   *  usage group (At-Will/Encounter/Daily/Utility) once details load — a flat
   *  'Feature' bucket hid the single most important fact about a power
   *  (feedback from issue rIFffu6S). Unresolved ones stay under 'Feature'. */
  const displayPowerGroups = computed((): Record<string, SheetPower[]> => {
    const src = sheet.powersByUsage.value;
    const groups: Record<string, SheetPower[]> = {
      'At-Will': [...(src['At-Will'] ?? [])],
      'Encounter': [...(src['Encounter'] ?? [])],
      'Daily': [...(src['Daily'] ?? [])],
      'Utility': [...(src['Utility'] ?? [])],
    };
    const hasRangedBasicWeapon = [powerMath.weapon.value, ...powerMath.rbaVariants.value]
      .some(w => !!rangedBasicAbilityForWeapon(w));
    if (!hasRangedBasicWeapon) {
      for (const key of Object.keys(groups)) {
        groups[key] = groups[key].filter(p => {
          const id = (p.id ?? '').toUpperCase();
          return !id.includes('RANGED_BASIC_ATTACK') && p.name.toLowerCase() !== 'ranged basic attack';
        });
      }
    }
    // Multiclass initiate grants (Pact Initiate → Dire Radiance): an
    // at-will ATTACK from a class the character only COUNTS AS is usable
    // once per encounter (PHB p.208) — CB files it under Encounter, the
    // At-Will band overstated it (x7HU6jJs).
    const ownClasses = new Set(
      [v3Store.className, ...(v3Store.hybridClassNames ?? [])]
        .filter(Boolean).map(c => String(c).toLowerCase()));
    const countsAsClasses = new Set(
      [...v3Store.grantedIds]
        .filter(id => id.startsWith('ID_INTERNAL_COUNTSASCLASS_'))
        .map(id => id.slice('ID_INTERNAL_COUNTSASCLASS_'.length).replace(/_/g, ' ').toLowerCase()));
    const leftovers: SheetPower[] = [];
    for (const p of src['Feature'] ?? []) {
      const det = powerDetailMap.value.get(p.id);
      const raw = (det?.powerUsage ?? '').toLowerCase();
      let key = raw.startsWith('at-will') ? 'At-Will'
        : raw.startsWith('encounter') ? 'Encounter'
        : raw.startsWith('daily') ? 'Daily'
        : raw.includes('utility') ? 'Utility'
        : null;
      const detFields = det?.fields ?? {};
      const detClass = (v3Store.nameMap[detFields['Class'] ?? ''] ?? p.className ?? '').toLowerCase();
      if (key === 'At-Will' && detFields['Power Type'] !== 'Utility'
        && detClass && !ownClasses.has(detClass) && countsAsClasses.has(detClass)) {
        key = 'Encounter';
      }
      // 0.8.349 (qewUw6Zj0nWbsbU5zYrm): a usage the build decided for this pick — the half-elf's Dilettante
      // power is an encounter power (at-will again with Versatile Master; stores/builder-v3 powerUsageOverrides).
      const override = sheetUsageOverride(p);
      if (override) key = override;
      if (key) groups[key].push({ ...p, usage: key });
      else leftovers.push(p);
    }
    if (leftovers.length > 0) groups['Feature'] = leftovers;
    // 0.8.353 (U-VERIFY-DELVE and U-VERIFY-BUILDER found it independently; O-ITEMS2's "not driven" line): an equipped
    // item's power cards (useSheetData's 'Item' group, S11 E1) were never passed through here, so the Digital/Dense/Classic
    // sheets showed no item power, and O-ITEMS2's "Mark used" toggle and "Magic item dailies" line, which hang off this
    // group, never rendered. Only the print page (powersByUsage) had them.
    if ((src['Item'] ?? []).length > 0) groups['Item'] = [...src['Item']];
    // Companion sub-powers slot in right after their parent, same group.
    if (companionsByParent.value.size > 0) {
      for (const key of Object.keys(groups)) {
        const withCompanions: SheetPower[] = [];
        for (const p of groups[key]) {
          withCompanions.push(p);
          for (const c of companionsByParent.value.get(p.id) ?? []) withCompanions.push(c);
        }
        groups[key] = withCompanions;
      }
    }
    // Utility powers keep their group but show their real recharge on the card
    // (At-Will/Encounter/Daily) — a flat "Utility" badge hid when they refresh.
    groups['Utility'] = groups['Utility'].map(p => {
      const raw = powerDetailMap.value.get(p.id)?.powerUsage;
      return raw ? { ...p, usage: raw } : p;
    });
    // 0.8.363 (mKZD36FJ): the six actions every character has get their own group, first and collapsed
    // by default on the sheets (utils/basicActions.ts).
    const out = splitUniversalActions(groups);
    // Powers claimed by custom sections render there instead
    const claimed = opts.claimedPowerIds?.() ?? null;
    if (claimed && claimed.size > 0) {
      for (const key of Object.keys(out)) {
        out[key] = out[key].filter(p => !claimed.has(p.id));
      }
    }
    return out;
  });

  /** Ids of every power that recharges on a short rest (usage starts with
   *  "Encounter" — includes encounter-recharge utilities, whose usage
   *  displayPowerGroups rewrites to the real recharge). Fed to the session
   *  Short Rest modal so it can reset the used ones; it previously read the
   *  deleted V2 builder store, which is empty on V3-loaded sheets. */
  const encounterRechargeIds = computed((): string[] => {
    const ids: string[] = [];
    for (const list of Object.values(displayPowerGroups.value)) {
      for (const p of list) {
        if ((p.usage ?? '').toLowerCase().startsWith('encounter')) ids.push(p.id);
      }
    }
    return ids;
  });

  /** Character-scoped rider lines for a hydrated compendium entry — the
   *  sheet card extras (healing bonuses, invigorating temp HP, feat
   *  mentions, conditional feat reminders, area-size adjustments) packaged
   *  for consumers outside the sheet pipeline (Power Card Studio's bake).
   *  Same store context as baking numbers: meaningful only while the
   *  character is active. Returns the lines plus the range line rewritten
   *  with auto size bonuses (null = leave the card's range alone). */
  function riderLinesForEntry(entry: {
    id?: string; name?: string; keywords?: string[] | null;
    attackTypeDetail?: string | null; attackType?: string | null;
    className?: string | null; powerUsage?: string | null;
    level?: number | null; fields?: Record<string, string> | null;
  }): { lines: NonNullable<PowerCardData['extraLines']>; rangeLine: string | null } {
    const keywords = [...(entry.keywords ?? [])];
    const p: SheetPower = {
      id: entry.id ?? '',
      name: entry.name ?? '',
      usage: entry.powerUsage ?? null,
      type: null,
      level: entry.level ?? null,
      attackType: entry.attackTypeDetail ?? entry.fields?.['Attack Type'] ?? entry.attackType ?? null,
      keywords,
      displayText: null,
      className: entry.className ?? null,
    };

    let rangeLine: string | null = null;
    let sizeLine: { key: string; label: string; text: string } | null = null;
    const baseRange = p.attackType;
    const m = baseRange?.match(/^(Area|Close)\s+(burst|blast)\s+(\d+)/i);
    if (m && baseRange) {
      const adj = powerMath.areaSizeFor({ keywords, attackType: baseRange, className: p.className, usage: p.usage });
      const autoTotal = adj.auto.reduce((s, a) => s + a.value, 0);
      if (autoTotal !== 0 || adj.optional.length > 0) {
        const base = parseInt(m[3], 10);
        if (autoTotal !== 0) rangeLine = baseRange.replace(m[0], `${m[1]} ${m[2]} ${base + autoTotal}`);
        const parts = [
          ...(autoTotal !== 0 ? [`${m[2]} ${base}${adj.auto.map(a => ` ${a.value >= 0 ? '+' : ''}${a.value} ${a.source.replace(/ \((Feat|feat)\)$/, '')}`).join('')}`] : []),
          ...adj.optional.map(o => `${o.value >= 0 ? '+' : ''}${o.value} more if you ${o.condition.replace(/^take /i, 'take ')}`),
        ];
        sizeLine = { key: 'area-size', label: 'Size', text: parts.join('; ') };
      }
    }

    return {
      lines: [
        ...(sizeLine ? [sizeLine] : []),
        ...healingLines(p, keywords, entry.fields ? Object.values(entry.fields).join(' ') : null),
        ...tempHpLines(p, keywords.map(k => k.toLowerCase())),
        ...wieldedItemPowerLines(keywords),
        ...kiFocusCritLines(keywords),
        ...summonFeatureLines(keywords),
        ...featLinesFor(p.name, p.id),
        ...conditionalFeatLines(p, undefined, keywords),
      ],
      rangeLine,
    };
  }

  return {
    computedPowers,
    /** 0.8.349: the workup instance the cards use — the .dnd4e export reads the same numbers for its Weapon blocks. */
    powerMath,
    powerDetailMap,
    entryDetailMap,
    companionsByParent,
    loadPowerDetails,
    loadEntryDetails,
    ann,
    buildPowerCard,
    buildFeatCard,
    featureSnippet,
    buildItemCard,
    featLinesFor,
    conditionalFeatLines,
    riderLinesForEntry,
    sessionRiderLines,
    usesPerEncounter,
    weaponGrants,
    heldWeaponReach,
    heldRangedWeapon,
    weaponRangeLine,
    computedLines,
    getPowerWithDetails,
    displayPowerGroups,
    encounterRechargeIds,
  };
}
