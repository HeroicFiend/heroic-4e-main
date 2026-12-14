/**
 * Ghost template powers (Dragon 420) → studio power cards.
 *
 * Ghost powers are not compendium entries, so the studio's id-based
 * character import can't hydrate them — the sheet showed them but the
 * studio never did (2026-08-01). This converts the blocks directly; same
 * level + cause-of-death filter as the sheet's GhostTemplateCard.
 * 0.8.369: the blocks are site content (data/characterTemplates.ts loads
 * them); callers wait for it and pass it in, so no ghost power is left out.
 */
import type { PowerCard, PowerUsage } from './types.js';
import { blankCard, newCardId } from './types.js';
import { ghostPowersFor, type CharacterTemplatesContent, type GhostPowerBlock } from '../../data/characterTemplates.js';

const GHOST_LINE_FIELDS: Record<string, keyof PowerCard> = {
  requirement: 'requirement', trigger: 'trigger', target: 'target',
  attack: 'attack', hit: 'hit', miss: 'miss', effect: 'effect',
  sustain: 'sustain', special: 'special',
};

export function ghostPowerCard(p: GhostPowerBlock): PowerCard {
  const card: PowerCard = {
    ...blankCard(),
    id: newCardId(),
    name: p.name,
    usage: (p.usage as PowerUsage) || 'At-Will',
    keywords: [...p.keywords],
    actionType: p.action,
    attackType: p.range,
    flavor: p.flavor,
    level: p.level,
    typeLine: `Ghost${p.level > 1 ? ` Level ${p.level}` : ''}`,
    sourceBook: 'Dragon 420',
    powerType: p.lines.some(l => /^attack:/i.test(l)) ? 'Attack' : 'Utility',
  };
  const extras: Array<{ key: string; label: string; text: string }> = [];
  for (const line of p.lines) {
    const m = line.match(/^([A-Za-z ]+):\s*(.*)$/);
    const key = m?.[1].trim().toLowerCase();
    const field = key ? GHOST_LINE_FIELDS[key] : undefined;
    if (m && field && !(card as any)[field]) (card as any)[field] = m[2];
    else if (m) extras.push({ key: m[1], label: m[1], text: m[2] });
    else extras.push({ key: 'Effect', label: '', text: line });
  }
  if (extras.length) card.extraLines = extras;
  return card;
}

/** Ghost power cards for a template + level; [] when no ghost template or no content. */
export function ghostCardsFor(
  template: { id: string; causeOfDeath?: string } | null | undefined,
  level: number,
  content: CharacterTemplatesContent | null | undefined,
): PowerCard[] {
  if (template?.id !== 'ghost' || !content) return [];
  return ghostPowersFor(content, template.causeOfDeath, level).map(ghostPowerCard);
}
