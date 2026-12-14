import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardToOmnichronHtml } from '../../packages/client/src/components/powercards/omnichronFormat.ts';
import type { PowerCard } from '../../packages/client/src/components/powercards/types.ts';

const base = (over: Partial<PowerCard>): PowerCard =>
  ({ id: 'x', name: 'Twin Strike', usage: 'At-Will', keywords: ['Martial', 'Weapon'], powerType: 'Attack', ...over });

test('export uses the omnichron header colour per usage', () => {
  assert.match(cardToOmnichronHtml(base({ usage: 'At-Will' })), /background-color:#407040/);
  assert.match(cardToOmnichronHtml(base({ usage: 'Encounter' })), /background-color:#704040/);
  assert.match(cardToOmnichronHtml(base({ usage: 'Daily' })), /background-color:#404040/);
});

test('export includes name, type line, keywords, and the diamond separator', () => {
  const html = cardToOmnichronHtml(base({ typeLine: 'Ranger Attack 1' }));
  assert.match(html, /Twin Strike/);
  assert.match(html, /Ranger Attack 1/);
  assert.match(html, /Martial, Weapon/);
  assert.match(html, /&#9670;/); // ♦
});

test('export emits only the stat lines that have content, with bold labels', () => {
  const html = cardToOmnichronHtml(base({ hit: '1[W] damage per attack.', target: 'One or two creatures' }));
  assert.match(html, /<span style="font-weight:bold;">Hit:<\/span> 1\[W\] damage per attack\./);
  assert.match(html, /<span style="font-weight:bold;">Target:<\/span> One or two creatures/);
  assert.doesNotMatch(html, /Miss:/);   // no miss provided
});

test('export escapes HTML-special characters in text', () => {
  const html = cardToOmnichronHtml(base({ hit: 'push 1 & mark <until> end' }));
  assert.match(html, /push 1 &amp; mark &lt;until&gt; end/);
});

test('export is a self-contained div (no external image dependency)', () => {
  const html = cardToOmnichronHtml(base({ flavor: 'Two blades, one motion.' }));
  assert.doesNotMatch(html, /url\(/);   // omnichron's dead bg image is dropped
  assert.match(html, /^<div style="font-family:arial/);
});
