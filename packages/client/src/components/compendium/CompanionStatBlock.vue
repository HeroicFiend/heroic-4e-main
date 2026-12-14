<script setup lang="ts">
/**
 * A companion / summoned-creature stat block, rendered from the CR-separated
 * export text (see utils/companionBlock.ts for why it needs parsing at all).
 *
 * Mobile first: reported this from a phone, so the layout is a single
 * column of label/value rows that reads at 390px and only widens the
 * statistics into two columns once there is room.
 */
import type { CompanionBlock, CompanionPower } from '../../utils/companionBlock.js';

defineProps<{ block: CompanionBlock }>();

const ICON_GLYPH: Record<string, string> = {
  aura: '◉', melee: '⚔', ranged: '\u{1F3F9}', close: 'ᖖ', area: '✻',
};

function usageClass(tag: string): string {
  const t = tag.toLowerCase();
  if (t.startsWith('at-will')) return 'usage--atwill';
  if (t.startsWith('encounter')) return 'usage--encounter';
  if (t.startsWith('daily')) return 'usage--daily';
  if (t.startsWith('recharge')) return 'usage--recharge';
  if (t.startsWith('aura')) return 'usage--aura';
  return '';
}

function powerIcon(p: CompanionPower): string | null {
  return p.icon ? ICON_GLYPH[p.icon] ?? null : null;
}
</script>

<template>
  <div class="csb">
    <header class="csb-header">
      <h3 class="csb-name">{{ block.name }}</h3>
      <p v-if="block.subtitle" class="csb-sub">{{ block.subtitle }}</p>
      <p v-if="block.typeLine" class="csb-type">{{ block.typeLine }}</p>
    </header>

    <div v-if="block.stats.length" class="csb-stats">
      <div v-for="(s, i) in block.stats" :key="'s' + i" class="csb-stat">
        <span v-if="s.label" class="csb-stat-label">{{ s.label }}</span>
        <span class="csb-stat-value">{{ s.value }}</span>
      </div>
    </div>

    <section v-for="(section, si) in block.sections" :key="'sec' + si" class="csb-section">
      <h4 class="csb-heading">{{ section.heading }}</h4>
      <article v-for="(p, pi) in section.powers" :key="'p' + pi" class="csb-power">
        <div class="csb-power-head">
          <span v-if="powerIcon(p)" class="csb-icon" aria-hidden="true"><UiGlyph :glyph="powerIcon(p)" /></span>
          <span class="csb-power-name">{{ p.name }}</span>
          <span v-if="p.keywords" class="csb-keywords">({{ p.keywords }})</span>
          <span
            v-for="(t, ti) in p.tags"
            :key="'t' + ti"
            class="csb-tag"
            :class="usageClass(t)"
          >{{ t }}</span>
        </div>
        <p
          v-for="(ln, li) in p.lines"
          :key="'l' + li"
          class="csb-line"
          :class="{ 'csb-line--indent': ln.indent }"
        >
          <strong v-if="ln.label">{{ ln.label }}:</strong>
          {{ ln.text }}
        </p>
      </article>
    </section>

    <div v-if="block.abilities.length" class="csb-abilities">
      <div v-for="(a, i) in block.abilities" :key="'a' + i" class="csb-ability">
        <strong>{{ a.label }}</strong> {{ a.value }}
      </div>
    </div>

  </div>
</template>

<style scoped>
.csb {
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.86rem;
  line-height: 1.45;
  color: var(--text-primary, #e8e8e8);
  background: color-mix(in srgb, #2a1a0a 40%, var(--bg-card, #1e2228));
  border: 2px solid #8b6914;
  border-radius: 8px;
  overflow: hidden;
  /* Long unbroken stat strings ("HP your bloodied value; Healing Surges
     none, but…") must wrap, not push the page sideways on a phone. */
  overflow-wrap: anywhere;
}

.csb-header {
  padding: 10px 12px 8px;
  background: linear-gradient(135deg, #4a2a0a, #2a1a08);
  border-bottom: 2px solid #8b6914;
}
.csb-name { margin: 0; font-size: 1.05rem; font-weight: 700; color: #fff; }
.csb-sub { margin: 2px 0 0; font-size: 0.75rem; color: #d4a850; font-weight: 600; }
.csb-type { margin: 2px 0 0; font-size: 0.75rem; color: #b89860; font-style: italic; }

.csb-stats {
  padding: 8px 12px;
  border-bottom: 1px solid #6b4a14;
  display: grid;
  grid-template-columns: 1fr;
  gap: 3px 16px;
}
.csb-stat { display: block; }
.csb-stat-label {
  color: #d4a850;
  font-family: system-ui, sans-serif;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  margin-right: 5px;
}
.csb-stat-value { font-size: 0.82rem; }

.csb-section { padding: 8px 12px 4px; border-bottom: 1px solid #4a3a14; }
.csb-section:last-of-type { border-bottom: none; }
.csb-heading {
  margin: 0 0 6px;
  font-family: system-ui, sans-serif;
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #b89860;
  border-bottom: 1px solid #4a3a14;
  padding-bottom: 3px;
}

.csb-power { margin-bottom: 10px; }
.csb-power:last-child { margin-bottom: 4px; }
.csb-power-head {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 7px;
}
.csb-icon { color: #d4a850; font-size: 0.8rem; }
.csb-power-name { font-weight: 700; color: #fff; font-size: 0.9rem; }
.csb-keywords { font-size: 0.74rem; color: #b89860; font-style: italic; }
.csb-tag {
  font-family: system-ui, sans-serif;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #b89860;
}
.usage--atwill { color: #6b6; }
.usage--encounter { color: #c66; }
.usage--daily { color: #bbb; }
.usage--recharge { color: #68c; }
.usage--aura { color: #d4a850; }

.csb-line { margin: 2px 0 0; padding-left: 10px; font-size: 0.82rem; color: #ddd; }
.csb-line--indent { padding-left: 24px; color: #c4b48c; }
.csb-line strong {
  color: #d4a850;
  font-family: system-ui, sans-serif;
  font-size: 0.72rem;
  font-weight: 700;
}

.csb-abilities {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px 12px;
  padding: 8px 12px;
  border-top: 1px solid #6b4a14;
  font-size: 0.8rem;
}
.csb-ability strong { color: #d4a850; font-family: system-ui, sans-serif; font-size: 0.72rem; }

/* Two statistics columns and three ability columns once there's width.
   Below this the single column is the point, not a fallback. */
@media (min-width: 560px) {
  .csb-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .csb-abilities { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
