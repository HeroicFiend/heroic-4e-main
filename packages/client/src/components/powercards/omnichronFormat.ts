/**
 * Interop with the classic omnichron Power Card Creator
 * (tools.omnichron.net/dnd/pow.html), reverse-engineered from its live source.
 *
 * Two formats:
 *  1. `<data>` XML — the tool's own re-import format. A `head` block with 9
 *     ordered <value>s, then one `element` block per stat line.
 *  2. The generated HTML `<div>` card (what people paste on forums, often
 *     prefixed "notextile.").
 *
 * parseOmnichron() accepts either and returns cards.
 * cardToOmnichronHtml() emits a self-contained card in the same visual style
 * (minus the tool's dead external background image).
 */
import type { PowerCard, PowerUsage } from './types.js';
import { newCardId } from './types.js';

// The keyword/action separator in omnichron output is a diamond — but which
// codepoint varies (♦ U+2666, ◆ U+25C6 from &#9670;, ◊ U+25CA, • U+2022).
const DIAMOND = /[♦◆◊•]/;

// Usage ↔ omnichron header colour.
const USAGE_TO_COLOR: Record<string, string> = { 'at-will': '#407040', 'encounter': '#704040', 'daily': '#404040' };
function colorToUsage(hex: string): PowerUsage {
  const h = (hex || '').toLowerCase();
  if (h === '#407040') return 'At-Will';
  if (h === '#704040') return 'Encounter';
  if (h === '#404040') return 'Daily';
  return '';
}
function normUsage(u: string): PowerUsage {
  const s = (u || '').toLowerCase();
  if (s.includes('at-will') || s.includes('at will')) return 'At-Will';
  if (s.includes('encounter')) return 'Encounter';
  if (s.includes('daily')) return 'Daily';
  if (s.includes('utility')) return 'Utility';
  return '';
}

/** Map an omnichron element label onto a PowerCard field. Unknown labels are
 *  folded into `effect` so nothing is silently dropped. */
function applyElement(card: PowerCard, rawLabel: string, text: string): void {
  const label = rawLabel.replace(/:\s*$/, '').trim().toLowerCase();
  const t = (text || '').trim();
  if (!t && !label) return;
  const map: Record<string, keyof PowerCard> = {
    'prerequisite': 'prerequisite', 'requirement': 'requirement', 'trigger': 'trigger',
    'target': 'target', 'targets': 'target', 'attack': 'attack', 'hit': 'hit',
    'miss': 'miss', 'effect': 'effect', 'sustain': 'sustain', 'special': 'special',
  };
  const field = map[label];
  if (field) { (card as any)[field] = t; return; }
  // Unknown label (e.g. "Secondary Attack") → append to effect, keeping its label.
  const line = rawLabel ? `${rawLabel.replace(/:\s*$/, '')}: ${t}` : t;
  card.effect = card.effect ? `${card.effect}\n${line}` : line;
}

// ── Import ───────────────────────────────────────────────────

export function parseOmnichron(input: string): PowerCard[] {
  const text = (input || '').replace(/^\s*notextile\.\s*/i, '').trim();
  if (!text) return [];
  if (/<data[\s>]/i.test(text)) return parseDataXml(text);
  if (/<div/i.test(text)) return [parseHtmlCard(text)].filter(Boolean) as PowerCard[];
  return [];
}

function textOf(node: Element | null): string {
  return (node?.textContent ?? '').trim();
}

function parseDataXml(xml: string): PowerCard[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) return [];
  const blocks = [...doc.getElementsByTagName('block')];
  const card: PowerCard = { id: newCardId(), name: '', usage: '', keywords: [], powerType: 'Attack' };
  let hasHead = false;
  for (const block of blocks) {
    const type = textOf(block.getElementsByTagName('type')[0]).toLowerCase();
    for (const el of [...block.getElementsByTagName('element')]) {
      const values = [...el.children].filter(c => c.tagName === 'value').map(v => (v.textContent ?? '').trim());
      if (type === 'head') {
        hasHead = true;
        card.name = values[0] || '';
        card.typeLine = values[1] || undefined;
        card.usage = normUsage(values[4]) || colorToUsage(values[2]);
        card.flavor = values[3] || undefined;
        card.keywords = (values[5] || '').split(',').map(s => s.trim()).filter(Boolean);
        card.actionType = values[6] || undefined;
        card.attackType = [values[7], values[8]].filter(Boolean).join(' ') || undefined;
      } else {
        applyElement(card, values[0] || '', values[1] || '');
      }
    }
  }
  return hasHead || card.name ? [card] : [];
}

function parseHtmlCard(html: string): PowerCard | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = doc.body.querySelector('div');
  if (!root) return null;
  const card: PowerCard = { id: newCardId(), name: '', usage: '', keywords: [], powerType: 'Attack' };
  const divs = [...root.children].filter(c => c.tagName === 'DIV') as HTMLElement[];

  // Header: the div whose text colour is white; children are name (bold) + typeline.
  const header = divs.find(d => /color:\s*#fff/i.test(d.getAttribute('style') || ''));
  if (header) {
    const kids = [...header.children] as HTMLElement[];
    card.name = textOf(kids.find(k => /bold/i.test(k.getAttribute('style') || '')) || kids[0] || null);
    card.typeLine = textOf(kids.find(k => /float:\s*right/i.test(k.getAttribute('style') || '')) || null) || undefined;
    const bg = (header.getAttribute('style') || '').match(/background-color:\s*(#[0-9a-f]{6})/i)?.[1] || '';
    card.usage = colorToUsage(bg);
  }
  // Flavour: italic div.
  const flavorDiv = divs.find(d => /italic/i.test(d.getAttribute('style') || ''));
  if (flavorDiv) card.flavor = textOf(flavorDiv) || undefined;

  // Usage/keyword + action line: the padding-left div with bold spans and <br>.
  const metaDiv = divs.find(d => /padding-left/i.test(d.getAttribute('style') || '') && d.querySelector('span'));
  if (metaDiv) {
    const lines = (metaDiv.innerHTML || '').split(/<br\s*\/?>/i);
    const line1 = new DOMParser().parseFromString(lines[0] || '', 'text/html').body;
    // "Usage ♦ Keywords"
    const parts1 = (line1.textContent || '').split(DIAMOND).map(s => s.trim());
    if (parts1[0]) card.usage = normUsage(parts1[0]) || card.usage;
    if (parts1[1]) card.keywords = parts1[1].split(',').map(s => s.trim()).filter(Boolean);
    if (lines[1]) {
      const parts2 = (new DOMParser().parseFromString(lines[1], 'text/html').body.textContent || '').split(DIAMOND).map(s => s.trim());
      if (parts2[0]) card.actionType = parts2[0];
      if (parts2[1]) card.attackType = parts2[1];
    }
  }
  // Remaining divs: each a "Label: text" stat line.
  for (const d of divs) {
    if (d === header || d === flavorDiv || d === metaDiv) continue;
    const labelSpan = d.querySelector('span[style*="bold"], span');
    if (!labelSpan) continue;
    const label = textOf(labelSpan);
    const full = textOf(d);
    const body = full.startsWith(label) ? full.slice(label.length).trim() : full;
    if (label) applyElement(card, label, body);
  }
  return card.name || card.hit || card.effect ? card : null;
}

// ── Export ───────────────────────────────────────────────────

function esc(s: string | undefined): string {
  return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function statDiv(label: string, text: string | undefined): string {
  if (!text) return '';
  return `\t<div style="padding:0px 0px 0px 5px;">\n\t\t<span style="font-weight:bold;">${label}:</span> ${esc(text)}\n\t</div>\n`;
}

/** Emit a self-contained omnichron-style HTML card. */
export function cardToOmnichronHtml(card: PowerCard): string {
  const color = USAGE_TO_COLOR[(card.usage || '').toLowerCase()] || '#404040';
  const kw = (card.keywords || []).filter(Boolean).join(', ');
  let out = `<div style="font-family:arial;font-size:8pt;width:350px;line-height:10.5pt;">\n`;
  out += `\t<div style="background-color:${color};color:#FFFFFF;padding:1px 5px 0px 5px;width:340px;height:16px;">\n`;
  out += `\t\t<div style="font-weight:bold;float:left;">${esc(card.name || 'Unnamed Power')}</div>\n`;
  out += `\t\t<div style="float:right;">${esc(card.typeLine || '')}</div>\n\t</div>\n`;
  if (card.flavor) {
    out += `\t<div style="background-color:#DDDDCC;font-style:italic;padding:1px 5px 3px 5px;">${esc(card.flavor)}</div>\n`;
  }
  const metaLine1 = [card.usage ? `<span style="font-weight:bold;">${esc(card.usage)}</span>` : '', kw ? `<span style="font-weight:bold;">${esc(kw)}</span>` : '']
    .filter(Boolean).join(' &#9670; ');
  const metaLine2 = [card.actionType ? `<span style="font-weight:bold;">${esc(card.actionType)}</span>` : '', card.attackType ? `<span style="font-weight:bold;">${esc(card.attackType)}</span>` : '']
    .filter(Boolean).join(' &#9670; ');
  if (metaLine1 || metaLine2) {
    out += `\t<div style="padding-left:5px;">\n`;
    if (metaLine1) out += `\t\t${metaLine1}${metaLine2 ? '<br>' : ''}\n`;
    if (metaLine2) out += `\t\t${metaLine2}\n`;
    out += `\t</div>\n`;
  }
  out += statDiv('Prerequisite', card.prerequisite);
  out += statDiv('Requirement', card.requirement);
  out += statDiv('Trigger', card.trigger);
  out += statDiv('Target', card.target);
  out += statDiv('Attack', card.attack);
  out += statDiv('Hit', card.hit);
  out += statDiv('Miss', card.miss);
  out += statDiv('Effect', card.effect);
  for (const ln of card.extraLines ?? []) { if (!ln.hidden) out += statDiv(ln.label, ln.text); }
  out += statDiv(card.sustainLabel || 'Sustain', card.sustain);
  out += statDiv('Special', card.special);
  out += `</div>`;
  return out;
}
