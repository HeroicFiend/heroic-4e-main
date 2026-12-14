/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00): a seat's side of the run's loot list.
 *
 *  - Give to <hero>: works out (through the sheet's own math, proving/lootEquip.ts) what the item does on that hero when
 *    its slot is free, and sends `GiveLoot` — worn at once, else carried.
 *  - Equip / Take off: the holder's seat puts a carried find on (replacing what it wears in that slot) or takes it off.
 *  - Keep on sheet: the holder's OWNER adds the item to the saved character — the character the run copy was made from,
 *    written by this client exactly as the table's "Add" writes a found item (useGiftInbox `addFoundItem`: carried and
 *    free, with a note of the run, idempotent). Then `KeepLoot` records it for the run's summary. Nothing else writes a
 *    character.
 */
import { computed, ref } from 'vue';
import type { Command, LootView, PlayerView } from '@heroic4e/shared/combat/types.js';
import { foundKeyFor, foundNoteFor, lootRows, lootSummaryLines, type LootHero } from '../proving/delveLoot.js';
import type { EquipHero, StampNumbers } from '../proving/lootEquip.js';

export interface DelveLootDeps {
  campaignId: () => string;
  view: () => PlayerView | null;
  /** The combatants this seat runs. */
  myIds: () => ReadonlySet<string>;
  uid: () => string | null;
  send: (cmd: Command) => Promise<{ accepted: boolean; reasons: string[] }>;
  toast: { success: (m: string) => void; error: (m: string) => void; info: (m: string, action?: undefined, ms?: number) => void };
}

type Clone = { id: string; ownerUid: string; payload?: Record<string, unknown> | null; sourceCharId?: string | null; name?: string };

export function useDelveLoot(deps: DelveLootDeps) {
  const busyId = ref<string | null>(null);

  const heroes = computed<LootHero[]>(() => {
    const v = deps.view();
    if (!v) return [];
    const mine = deps.myIds();
    return v.combatants.filter(c => c.side === 'party' && c.kind === 'pc' && c.wound !== 'dead')
      .map(c => ({ id: c.id, name: c.name, mine: mine.has(c.id) }));
  });
  const phase = computed(() => deps.view()?.phase ?? 'setup');
  const rows = computed(() => lootRows(deps.view()?.loot, heroes.value, {
    exploring: phase.value === 'exploration' || phase.value === 'cleared',
    ended: phase.value === 'ended',
  }));
  const summary = computed(() => lootSummaryLines(deps.view()?.loot, id => heroes.value.find(h => h.id === id)?.name ?? 'a hero'));

  const item = (lootId: string): LootView | null => deps.view()?.loot?.find(l => l.id === lootId) ?? null;
  const combatant = (id: string) => deps.view()?.combatants.find(c => c.id === id) ?? null;

  async function cloneOf(heroId: string): Promise<Clone | null> {
    const c = combatant(heroId);
    if (!c?.characterId) return null;
    const { loadCharacter } = await import('../firebase.js');
    return (await loadCharacter(c.characterId)) as unknown as Clone | null;
  }

  async function equipHero(heroId: string): Promise<EquipHero | null> {
    const c = combatant(heroId);
    const clone = await cloneOf(heroId);
    if (!c || !clone?.payload) return null;
    return {
      id: c.id, name: c.name, level: c.level, className: c.className ?? null,
      powerIds: (c.powers ?? []).map(p => p.id),
      payload: clone.payload,
      worn: (deps.view()?.loot ?? []).filter(l => l.heldBy === heroId && l.equipped),
    };
  }

  async function plan(heroId: string, l: LootView, replace: boolean) {
    const hero = await equipHero(heroId);
    if (!hero) return { kind: 'carry' as const, why: `${combatant(heroId)?.name ?? 'That hero'}'s run copy could not be read, so ${l.name} is carried.` };
    const [{ planLootEquip }, { deriveCharacterSnapshot }, { fetchEntryDetails }] = await Promise.all([
      import('../proving/lootEquip.js'), import('../utils/deriveCharacterSnapshot.js'), import('../proving/heroSetup.js'),
    ]);
    return planLootEquip(hero, l, replace, {
      derive: async (payload) => {
        const r = await deriveCharacterSnapshot(JSON.parse(JSON.stringify(payload)), { timeoutMs: 20_000 });
        return r.status === 'resolved' ? r.stamp as unknown as StampNumbers : null;
      },
      cards: ids => fetchEntryDetails(ids),
    });
  }

  async function run(lootId: string, fn: () => Promise<void>): Promise<void> {
    if (busyId.value) return;
    busyId.value = lootId;
    try { await fn(); } catch (e) {
      console.warn('[loot]', e);
      deps.toast.error('That did not go through — check your connection and try again.');
    } finally { busyId.value = null; }
  }

  async function give(lootId: string, toId: string): Promise<void> {
    await run(lootId, async () => {
      const l = item(lootId);
      const to = combatant(toId);
      if (!l || !to) return;
      const mine = deps.myIds();
      const actorId = mine.has(toId) ? toId : heroes.value.find(h => h.mine)?.id ?? [...mine][0];
      if (!actorId) { deps.toast.error('Only a hero in the party can hand out a find.'); return; }
      const p = await plan(toId, l, false);
      const res = await deps.send({ type: 'GiveLoot', actorId, lootId, toId, ...(p.kind === 'wear' ? { equip: p.equip } : {}) });
      if (!res.accepted) { deps.toast.error(res.reasons[0] ?? 'The delve refused it.'); return; }
      deps.toast.info(p.kind === 'wear'
        ? `${to.name} wears ${l.name} for the rest of the run.${p.equip.notes?.length ? ` ${p.equip.notes.join(' ')}` : ''}`
        : `${to.name} has ${l.name}. ${p.why}`, undefined, 7000);
    });
  }

  async function equip(lootId: string): Promise<void> {
    await run(lootId, async () => {
      const l = item(lootId);
      if (!l?.heldBy) return;
      const p = await plan(l.heldBy, l, true);
      if (p.kind === 'carry') { deps.toast.info(p.why, undefined, 7000); return; }
      const res = await deps.send({ type: 'EquipLoot', actorId: l.heldBy, lootId, equip: p.equip });
      if (!res.accepted) deps.toast.error(res.reasons[0] ?? 'The delve refused it.');
    });
  }

  async function takeOff(lootId: string): Promise<void> {
    await run(lootId, async () => {
      const l = item(lootId);
      if (!l?.heldBy) return;
      const res = await deps.send({ type: 'EquipLoot', actorId: l.heldBy, lootId, equip: null });
      if (!res.accepted) deps.toast.error(res.reasons[0] ?? 'The delve refused it.');
    });
  }

  /** Keep on sheet: the one write to a saved character, by its owner's own client. */
  async function keep(lootId: string): Promise<void> {
    await run(lootId, async () => {
      const l = item(lootId);
      if (!l?.heldBy || !l.entryId) return;
      const uid = deps.uid();
      const clone = await cloneOf(l.heldBy);
      if (!clone || !uid || clone.ownerUid !== uid) { deps.toast.error('Only the character\'s owner can keep it on the sheet.'); return; }
      const charId = clone.sourceCharId ?? null;
      if (!charId) { deps.toast.error('This run copy does not say which character it was made from, so there is no sheet to add it to.'); return; }
      const [{ addFoundItem }, { compendiumGiftItem }] = await Promise.all([import('./useGiftInbox.js'), import('../utils/giftOffer.js')]);
      const gift = compendiumGiftItem({
        id: l.entryId, internalId: l.internalId ?? l.entryId, name: l.name, category: 'item',
        magicItemType: l.itemType ?? null, rarity: null, itemSlot: null, goldCost: null, level: l.level ?? null, shortDescription: null,
      });
      const r = await addFoundItem(charId, gift, { key: foundKeyFor(deps.campaignId(), l.id, l.heldBy), note: foundNoteFor(deps.campaignId(), new Date()) });
      if (!r.ok) { deps.toast.error(r.error); return; }
      const res = await deps.send({ type: 'KeepLoot', actorId: l.heldBy, lootId });
      const who = combatant(l.heldBy)?.name ?? 'your character';
      deps.toast.success(`${l.name} is on ${who}'s sheet, carried${r.statsRefreshed ? '' : ' (the sheet’s numbers catch up at the next builder save)'} — equip it from the sheet or the builder.${res.accepted ? '' : ' (The run list could not record it, but the sheet has it.)'}`);
    });
  }

  return { busyId, rows, summary, give, equip, takeOff, keep };
}
