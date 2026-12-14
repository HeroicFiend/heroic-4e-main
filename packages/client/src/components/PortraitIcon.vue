<script setup lang="ts">
/**
 * PortraitIcon — race/class medallions: deterministic curated-color
 * gradients with hand-drawn symbolic SVG glyphs.
 *
 * HISTORY (2026-08-23): this used to prefer AI-generated portrait PNGs
 * in /portraits/ with this SVG as the fallback. Those images are GONE
 * by policy — no AI-generated art assets on the site (the maintainer) — and
 * the medallion is the design, not the fallback. If real commissioned
 * art ever lands, reintroduce the image path deliberately.
 */

import { computed } from 'vue';

const props = withDefaults(defineProps<{
  name: string;
  type?: 'race' | 'class';
  size?: number;
}>(), {
  type: 'race',
  size: 48,
});

// ── SVG fallback ───────────────────────────────────────────
// Deterministic hash from name for consistent colors
function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

// Color palettes per race/class — curated for D&D feel
const RACE_COLORS: Record<string, [string, string]> = {
  human:       ['#8B7355', '#D4A574'],
  elf:         ['#2E5E4E', '#7CB89E'],
  eladrin:     ['#3B4F8A', '#9BB8ED'],
  dwarf:       ['#704214', '#C08840'],
  halfling:    ['#6B7B3A', '#B5C878'],
  dragonborn:  ['#8B2323', '#E05555'],
  tiefling:    ['#6B1A3A', '#C44068'],
  half_elf:    ['#4A6741', '#8AB87D'],
  half_orc:    ['#3E4A2E', '#7A8A5A'],
  gnome:       ['#6A4C93', '#B39CD0'],
  goliath:     ['#4A4A5A', '#8A8AA0'],
  deva:        ['#5A5A8A', '#B0B0E0'],
  shifter:     ['#5A4A2A', '#A08A5A'],
  githzerai:   ['#2A5A5A', '#6AB0B0'],
  minotaur:    ['#6A3020', '#B06050'],
  shardmind:   ['#2A4A6A', '#70A0D0'],
  wilden:      ['#2A5A2A', '#60B060'],
  changeling:  ['#5A5A6A', '#A0A0B0'],
  kalashtar:   ['#4A3A6A', '#9080B0'],
  warforged:   ['#4A4A4A', '#909090'],
  revenant:    ['#3A3A4A', '#707080'],
  mul:         ['#6A5030', '#B09060'],
  thri_kreen:  ['#5A6A2A', '#A0B060'],
  pixie:       ['#6A3A7A', '#C080E0'],
  satyr:       ['#6A4A20', '#C09050'],
  hamadryad:   ['#2A6A3A', '#60C070'],
  shade:       ['#2A2A3A', '#606070'],
  vryloka:     ['#5A1A2A', '#B04060'],
  bladeling:   ['#3A4A5A', '#708090'],
};

const CLASS_COLORS: Record<string, [string, string]> = {
  fighter:     ['#8B4513', '#D4A060'],
  wizard:      ['#2E1A6B', '#7B5CD0'],
  cleric:      ['#6A6A20', '#D0D060'],
  rogue:       ['#2A2A2A', '#707070'],
  ranger:      ['#2A5A2A', '#60B060'],
  paladin:     ['#6A5A20', '#D0B040'],
  warlock:     ['#4A1A4A', '#A040A0'],
  warlord:     ['#6A2A1A', '#D06040'],
  barbarian:   ['#6A3020', '#D07050'],
  bard:        ['#3A3A7A', '#8080D0'],
  druid:       ['#1A5A3A', '#40B070'],
  sorcerer:    ['#5A1A3A', '#C04080'],
  avenger:     ['#3A3A3A', '#808080'],
  invoker:     ['#5A5A1A', '#C0C040'],
  shaman:      ['#3A5A4A', '#70B090'],
  warden:      ['#3A4A2A', '#70A060'],
  ardent:      ['#5A2A4A', '#B060A0'],
  battlemind:  ['#2A4A5A', '#60A0B0'],
  psion:       ['#3A2A5A', '#8060B0'],
  monk:        ['#4A4A3A', '#A0A080'],
  runepriest:  ['#5A4A2A', '#B0A060'],
  seeker:      ['#2A5A4A', '#60B0A0'],
  assassin:    ['#1A1A2A', '#505060'],
  vampire:     ['#4A1A2A', '#A04060'],
  swordmage:   ['#2A3A6A', '#6080D0'],
  artificer:   ['#5A4A20', '#B0A050'],
  hexblade:    ['#3A1A4A', '#8040A0'],
  knight:      ['#5A4A3A', '#B0A080'],
  slayer:      ['#5A2A1A', '#B06040'],
  scout:       ['#3A5A2A', '#70B060'],
  berserker:   ['#6A2A2A', '#D06060'],
};

// Race-specific SVG icon paths (symbolic silhouettes)
const RACE_ICONS: Record<string, string> = {
  human:       'M24 12a6 6 0 1 0 0-0.1M16 28c0-4 3-7 8-7s8 3 8 7',
  elf:         'M24 12a6 6 0 1 0 0-0.1M14 8l4 4M34 8l-4 4M16 28c0-4 3-7 8-7s8 3 8 7',
  eladrin:     'M24 12a6 6 0 1 0 0-0.1M13 7l5 5M35 7l-5 5M20 4l4 2 4-2M16 28c0-4 3-7 8-7s8 3 8 7',
  dwarf:       'M24 14a6 6 0 1 0 0-0.1M18 16h12M16 28c0-3 3-5 8-5s8 2 8 5',
  halfling:    'M24 14a5 5 0 1 0 0-0.1M18 28c0-3 2-5 6-5s6 2 6 5',
  dragonborn:  'M24 12a6 6 0 1 0 0-0.1M16 6l3 4M32 6l-3 4M16 28c0-4 3-7 8-7s8 3 8 7',
  tiefling:    'M24 12a6 6 0 1 0 0-0.1M16 4l4 6M32 4l-4 6M16 28c0-4 3-7 8-7s8 3 8 7',
  default:     'M24 12a6 6 0 1 0 0-0.1M16 28c0-4 3-7 8-7s8 3 8 7',
};

// Class-specific SVG icon paths (weapon/symbol silhouettes)
const CLASS_ICONS: Record<string, string> = {
  fighter:     'M24 8v20M18 14h12M24 8l-3 3h6z',
  wizard:      'M24 8l-8 22M24 8l8 22M18 24h12M22 8h4l-2-4z',
  cleric:      'M24 10v16M18 18h12M24 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  rogue:       'M20 8l4 22M28 8l-4 22M18 14h12',
  ranger:      'M24 6v24M20 6l4 8 4-8M18 18l6-4 6 4',
  paladin:     'M24 8v18M18 16h12M20 8h8M24 8l-6 4M24 8l6 4',
  warlock:     'M24 10a8 8 0 1 0 0 16 8 8 0 0 0 0-16M24 14v8M20 18h8',
  warlord:     'M14 12h20l-4 4h-12zM18 18h12v6H18z',
  barbarian:   'M16 8l8 10 8-10M24 18v10M18 22h12',
  bard:        'M20 10c0-2 8-2 8 0v12c0 2-8 2-8 0zM20 16h8',
  druid:       'M24 8c-6 4-8 10-6 16M24 8c6 4 8 10 6 16M24 8v18',
  default:     'M24 10a8 8 0 1 0 0 16 8 8 0 0 0 0-16',
};

const normalizedName = computed(() =>
  props.name.toLowerCase().replace(/[-\s]+/g, '_').replace(/[^a-z_]/g, '')
);

const colors = computed((): [string, string] => {
  const lookup = props.type === 'race' ? RACE_COLORS : CLASS_COLORS;
  const found = lookup[normalizedName.value];
  if (found) return found;
  // Deterministic fallback from hash
  const h = hashStr(props.name);
  const hue = h % 360;
  return [`hsl(${hue}, 35%, 25%)`, `hsl(${hue}, 40%, 55%)`];
});

const iconPath = computed(() => {
  const lookup = props.type === 'race' ? RACE_ICONS : CLASS_ICONS;
  return lookup[normalizedName.value] || lookup.default;
});

const gradientId = computed(() => `pg-${normalizedName.value}-${props.type}`);
const initial = computed(() => props.name.charAt(0).toUpperCase());
/** Glyph + initial overprinted read as clutter — show the letter only
 *  when no specific symbolic glyph exists for this name. */
const hasSpecificIcon = computed(() => {
  const lookup = props.type === 'race' ? RACE_ICONS : CLASS_ICONS;
  return !!lookup[normalizedName.value];
});
</script>

<template>
  <svg
    :width="size"
    :height="size"
    :viewBox="'0 0 48 48'"
    class="portrait-icon"
    role="img"
    :aria-label="`${name} portrait`"
  >
    <defs>
      <linearGradient :id="gradientId" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" :stop-color="colors[0]" />
        <stop offset="100%" :stop-color="colors[1]" />
      </linearGradient>
    </defs>
    <circle cx="24" cy="24" r="23" :fill="`url(#${gradientId})`" stroke="rgba(255,255,255,0.2)" stroke-width="1.5" />
    <path v-if="hasSpecificIcon" :d="iconPath" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
    <text v-else x="24" y="30" text-anchor="middle" fill="rgba(255,255,255,0.9)" font-size="19" font-weight="700" font-family="Georgia, serif">{{ initial }}</text>
  </svg>
</template>

<style scoped>
.portrait-icon {
  flex-shrink: 0;
  border-radius: 50%;
  overflow: hidden;
}
</style>
