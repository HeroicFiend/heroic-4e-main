/**
 * Character sharing helpers — short share links and the Discord-markdown
 * statblock export ("Copy for Discord").
 *
 * The statblock reads the LIVE builder store (same computeds useCloudSave
 * caches) so it works for any loaded character regardless of payload
 * generation.
 */
import { grantTypesById, isGrantedPowerId } from './grantKinds.js';
import { siteOrigin } from '../site.js';

const ABILITY_ORDER = ['Str', 'Con', 'Dex', 'Int', 'Wis', 'Cha'] as const;

export function characterShareLink(charId: string): string {
  return `${siteOrigin()}/c/${charId}`;
}

const mod = (score: number) => Math.floor((score - 10) / 2);
const fmtMod = (m: number) => (m >= 0 ? `+${m}` : `${m}`);

interface StatblockStore {
  characterName: string;
  raceName: string | null;
  className: string | null;
  classDisplayName?: string | null;
  level: number;
  hp?: number;
  surges?: number;
  speed?: number;
  defenses?: { ac?: number; fortitude?: number; reflex?: number; will?: number };
  totalAbilities: Record<string, number>;
  selectedPowerMap: Record<string, { name: string }>;
  /** Level-valid subset of selectedPowerMap — preferred when present so
   *  orphaned picks from de-leveling never reach the statblock. */
  activePowerSelections?: Record<string, { name: string }>;
  selectedFeatList: Array<{ name: string }>;
  grantedIds?: Set<string>;
  nameMap?: Record<string, string>;
  /** The interpreter context — its applied entries' grant effects say what each granted id IS (grantKinds). */
  context?: { appliedEntries?: Parameters<typeof grantTypesById>[0] } | null;
}

/** Build the Discord-markdown statblock for the currently loaded character. */
export function buildDiscordStatblock(store: StatblockStore, charId: string | null): string {
  const name = store.characterName || 'Unnamed Character';
  const cls = store.classDisplayName || store.className || '?';
  const identity = `${store.raceName ?? '?'} ${cls} ${store.level}`;

  const d = store.defenses ?? {};
  const statLine = [
    store.hp != null ? `HP ${store.hp}` : null,
    d.ac != null ? `AC ${d.ac}` : null,
    d.fortitude != null ? `F ${d.fortitude} / R ${d.reflex ?? '?'} / W ${d.will ?? '?'}` : null,
    store.speed != null ? `Spd ${store.speed}` : null,
    store.surges != null ? `Surges ${store.surges}` : null,
  ].filter(Boolean).join(' · ');

  const abilityLine = ABILITY_ORDER
    .map(a => {
      const score = store.totalAbilities?.[a];
      return score != null ? `${a} ${score} (${fmtMod(mod(score))})` : null;
    })
    .filter(Boolean)
    .join(' · ');

  // Powers grouped by slot usage
  const groups: Record<string, string[]> = {};
  for (const [key, p] of Object.entries(store.activePowerSelections ?? store.selectedPowerMap ?? {})) {
    const usage = key.split(':')[0];
    (groups[usage] ??= []).push(p.name);
  }
  const powerLines: string[] = [];
  for (const [label, usage] of [['At-Will', 'At-Will'], ['Enc', 'Encounter'], ['Daily', 'Daily'], ['Utility', 'Utility']] as const) {
    if (groups[usage]?.length) powerLines.push(`**${label}:** ${groups[usage].join(' · ')}`);
  }
  // Feature-granted powers (spirit companions, Inspiring Word, racial powers).
  // Skip power-source scaffolding and the universal actions everyone has.
  const UNIVERSAL = new Set([
    'Melee Basic Attack', 'Ranged Basic Attack', 'Bull Rush Attack',
    'Grab Attack', 'Opportunity Attack', 'Second Wind',
  ]);
  // What the build's grant nodes typed (Power) — the Fey Beast Tamer's creature card has no POWER_ in its id —
  // else the id test; the same read as the sheet's Feature group (utils/grantKinds.ts).
  const grantTypes = grantTypesById(store.context?.appliedEntries);
  const granted = [...(store.grantedIds ?? [])]
    .filter(id => isGrantedPowerId(id, grantTypes))
    .map(id => store.nameMap?.[id])
    .filter((n): n is string => !!n && !UNIVERSAL.has(n));
  if (granted.length > 0) powerLines.push(`**Feature:** ${[...new Set(granted)].join(' · ')}`);

  const feats = (store.selectedFeatList ?? []).map(f => f.name);

  const lines = [
    `**${name}** — ${identity}`,
    statLine,
    abilityLine,
    ...powerLines,
    feats.length > 0 ? `**Feats:** ${feats.join(', ')}` : null,
    charId ? `🔗 ${characterShareLink(charId)}` : null,
  ].filter(Boolean);

  let text = lines.join('\n');
  // Discord message cap is 2000 chars — trim feats first if we're over.
  if (text.length > 1900 && feats.length > 0) {
    const shortFeats = `**Feats:** ${feats.slice(0, 10).join(', ')}, +${feats.length - 10} more`;
    text = lines.map(l => (typeof l === 'string' && l.startsWith('**Feats:**') ? shortFeats : l)).join('\n');
  }
  return text.slice(0, 1990);
}
