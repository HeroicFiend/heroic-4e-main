/**
 * 0.8.365: keep the builder store's `campaignSourceRules` in step with the campaigns the open character is linked to
 * (the character document's `campaignIds`; utils/campaignSourceRules.ts has the rule). Mounted by the builder and the
 * sheet. Reads only: the character, then each linked campaign and its settings/sources document (members may read
 * both). A campaign the viewer cannot read, or one with no rules, adds nothing.
 */
import { watch } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { campaignRulesEmpty, mergeCampaignRules, type CampaignSourceRules } from '../utils/campaignSourceRules.js';

let seq = 0;

export async function readLinkedCampaignRules(charId: string): Promise<{ names: string[]; rules: CampaignSourceRules } | null> {
  const [{ loadCharacter }, { getCampaign, loadCampaignSourceRules }] = await Promise.all([
    import('../firebase.js'), import('../firebaseCampaigns.js'),
  ]);
  const ch = await loadCharacter(charId).catch(() => null);
  const ids = Array.isArray((ch as { campaignIds?: unknown } | null)?.campaignIds)
    ? ((ch as unknown as { campaignIds: unknown[] }).campaignIds.filter((c): c is string => typeof c === 'string' && !!c))
    : [];
  if (!ids.length) return null;
  const names: string[] = [];
  const all: CampaignSourceRules[] = [];
  await Promise.all(ids.slice(0, 8).map(async (cid) => {
    const [camp, rules] = await Promise.all([getCampaign(cid).catch(() => null), loadCampaignSourceRules(cid)]);
    if (!camp || campaignRulesEmpty(rules)) return;
    names.push(camp.name || 'your campaign');
    all.push(rules);
  }));
  if (!all.length) return null;
  return { names: names.sort(), rules: mergeCampaignRules(all) };
}

export function useCampaignSourceRules(): { refresh: () => Promise<void> } {
  const store = useBuilderV3Store();
  async function refresh(): Promise<void> {
    const id = store.charId ?? store.readOnlyCharId;
    const mine = ++seq;
    if (!id) { store.campaignSourceRules = null; return; }
    const found = await readLinkedCampaignRules(id).catch(() => null);
    if (mine !== seq) return;
    store.campaignSourceRules = found;
  }
  watch(() => store.charId ?? store.readOnlyCharId, () => { void refresh(); }, { immediate: true });
  return { refresh };
}
