<script setup lang="ts">
/**
 * SB1 (4e Discord): a character as a monster-style stat block. 0.8.312 (4e Discord): rebuilt in the
 * MONSTER MANUAL 3 shape a user asked for — the name band, the two-column stat table, then the action bands (Traits,
 * Standard Actions, Move Actions, Minor Actions, Free Actions, Triggered Actions) with one line per power in the
 * book's grammar. 0.8.313: every line's WORDS come from utils/mm3Block.ts (shared with the plain-text copy and
 * unit-tested from Node); this component only lays them out. Paper colours on screen and on paper — the whole
 * point is that it looks like the book. Same family as MonsterStatBlock.vue (which companions use).
 */
import { computed, onMounted, ref } from 'vue';
import { keepParentheticals as kp } from '../../utils/keepParentheticals.js';
import { abilityGrid, bandsOf, basicOf, contextOf, iconOf, actionNote, powerHeader, powerKey, powerLeftOut, powerLines, powerTextKey, skillsLine, stripLevelScaling, tierLine, traitItems, traitItemsAll, typeLine, usageClass, usageWord, type CharacterStatBlockData, type StatBlockPower } from '../../utils/mm3Block.js';
import { MM3_BAND_LINES, MM3_PER_LINE, MM3_PER_LINE_COMPACT, itemLines, needsExplicitPrintColumns, splitSections, wholeSections, type ColumnPart } from '../../utils/mm3Columns.js';

export type { CharacterStatBlockData, StatBlockPower };

const props = withDefaults(defineProps<{
  data: CharacterStatBlockData;
  compact?: boolean;
  /** 0.8.313: the block's power bands flow into two columns (a long sheet on one landscape page). */
  columns?: 1 | 2;
  /** 0.8.313: the footer's Feats line (the book has none; a player's sheet has). */
  showFeats?: boolean;
  /** 0.8.314 ("give the player edit options to change what the output says or to eliminate choices"):
   *  every trait and power grows a show/hide box and an editable text field, and the lines the MM3 filter left
   *  out come back greyed with the reason, so nothing is silently gone. */
  customize?: boolean;
}>(), { compact: false, columns: 1, showFeats: true, customize: false });

const emit = defineEmits<{
  (e: 'set-shown', key: string, shown: boolean, autoDropped: boolean): void;
  (e: 'set-text', key: string, text: string | null): void;
}>();

const ctx = computed(() => contextOf(props.data));
// Customize mode lists EVERY power the sheet has, including the ones the MM3 filter left out, so any of them
// can be switched back on. It empties `hidden` rather than force-filling `shown`: with `shown` filled, a power
// the player unticked vanished from the list too and only Reset could bring it back.
const bands = computed(() => bandsOf(props.data.powers, props.customize
  ? { ...ctx.value, overrides: { ...(ctx.value.overrides ?? {}), hidden: [], shown: props.data.powers.map(powerKey) } }
  : ctx.value));
const traits = computed(() => (props.customize
  ? traitItemsAll(props.data)
  : traitItems(props.data).map(t => ({ ...t, dropped: null as string | null, hidden: false }))));
const linesOf = (p: StatBlockPower) => powerLines(p, ctx.value);
const powerOff = (p: StatBlockPower) => (ctx.value.overrides?.hidden ?? []).includes(powerKey(p));
/** Why the filter left this power off, or '' — so Customize does not show a ticked Bull Rush that never prints. */
const powerWhy = (p: StatBlockPower): string => {
  if ((ctx.value.overrides?.shown ?? []).includes(powerKey(p))) return '';
  return powerLeftOut(p, props.data.powers, ctx.value) ?? '';
};
const powerPrints = (p: StatBlockPower) => !powerOff(p) && !powerWhy(p);
/** The line a band's print title rides on: the first one that PRINTS (Customize shows switched-off lines on
 *  screen and hides them on paper — a title on one of those would vanish with it). -1: nothing in it prints. */
const bandLead = (powers: StatBlockPower[]): number => (props.customize ? powers.findIndex(powerPrints) : 0);
const traitLead = computed(() => (props.customize ? traits.value.findIndex(t => !t.hidden && !t.dropped) : 0));
/** Customize's "left out: …" note in words, not the filter's slug. */
const WHY_TEXT: Record<string, string> = {
  'generic-basic': 'every character has it',
  'opportunity-attack': 'every creature has it; the book never prints it',
  'stat-bonus': 'the number is already on the block',
  'power-grant': 'the power it grants is on the block',
  'build-choice': 'a choice made while building',
  'proficiency': 'a proficiency, already counted',
  'ability-swap': 'an ability swap, already counted',
  'own-power': 'the power is on the block',
  'basic-attack-note': 'the basic-attack circle says it',
  'shown-in-senses': 'shown under Senses',
};
const whyText = (slug: string | null | undefined): string => (slug ? WHY_TEXT[slug] ?? slug.replace(/-/g, ' ') : '');
const editValue = (p: StatBlockPower, field: 'hit' | 'effect'): string => {
  const over = ctx.value.overrides?.text?.[powerTextKey(p, field)];
  if (over != null) return over;
  // The generated text as the BLOCK prints it — handing back the raw field would put the other tiers' numbers
  // back into the box, and saving it would reintroduce the scaling tail as the player's own words.
  const raw = (field === 'hit' ? p.card.computedHit ?? p.card.hit : p.card.effect) ?? '';
  return stripLevelScaling(raw, ctx.value.level) ?? raw;
};
const onText = (key: string, ev: Event) => {
  const v = (ev.target as HTMLTextAreaElement).value;
  emit('set-text', key, v.trim() ? v : null);
};
const onShown = (key: string, ev: Event, autoDropped: boolean) => emit('set-shown', key, (ev.target as HTMLInputElement).checked, autoDropped);
// 0.8.319 (the two-column block fails to print from Safari). The body is Traits and the action bands as
// sections, split into two column boxes in reading order (utils/mm3Columns.ts). Screen, and the print of a browser
// that carries CSS columns from page to page (Chrome, Firefox), flow the CSS columns straight through both boxes,
// as before; where the browser can't (WebKit: Safari, every iPad and iPhone browser), the boxes print side by side.
type BodySection = { kind: 'traits'; key: string; label: string; count: number } | { kind: 'band'; key: string; label: string; count: number; band: number };
const sections = computed((): BodySection[] => [
  ...(traits.value.length ? [{ kind: 'traits' as const, key: 'traits', label: 'Traits', count: traits.value.length }] : []),
  ...bands.value.map((b, i) => ({ kind: 'band' as const, key: b.key, label: b.label, count: b.powers.length, band: i })),
]);
/** Each section's print-title line (the first line that prints; -1 when none does). */
const leads = computed(() => sections.value.map(s => (s.kind === 'traits' ? traitLead.value : bandLead(bands.value[s.band].powers))));
/** A cut section's continuation: the line its "(continued)" title rides on when the boxes print side by side (the
 *  right box starts on page 1 beside Traits, so its first powers would otherwise sit under no title). -1: none. */
const contLead = (part: ColumnPart): number => {
  if (part.head || leads.value[part.section] >= part.start) return -1;
  const s = sections.value[part.section];
  if (!props.customize) return part.start;
  for (let i = part.start; i < part.end; i++) {
    const shown = s.kind === 'traits' ? !traits.value[i].hidden && !traits.value[i].dropped : powerPrints(bands.value[s.band].powers[i]);
    if (shown) return i;
  }
  return -1;
};
const powersOf = (part: ColumnPart): StatBlockPower[] => {
  const s = sections.value[part.section];
  return s.kind === 'band' ? bands.value[s.band].powers.slice(part.start, part.end) : [];
};
/** Each line's estimated printed height, 0 for a line that doesn't print (Customize's switched-off lines). */
const sectionWeights = computed(() => {
  const per = props.compact ? MM3_PER_LINE_COMPACT : MM3_PER_LINE;
  return sections.value.map((s, si) => {
    const w = s.kind === 'traits'
      ? traits.value.map(t => (props.customize && (t.hidden || !!t.dropped) ? 0 : itemLines(`${t.name} (${t.source})`, [t.detail], per)))
      : bands.value[s.band].powers.map(p => (props.customize && !powerPrints(p) ? 0 : itemLines(powerHeader(p), linesOf(p).map(l => `${l.label}: ${l.text}`), per)));
    const lead = leads.value[si];
    if (lead >= 0 && lead < w.length) w[lead] += MM3_BAND_LINES;
    return w;
  });
});
const columnParts = computed((): ColumnPart[][] => (props.columns === 2
  ? splitSections(sectionWeights.value)
  : [wholeSections(sections.value.map(s => s.count))]));
/** Decided in the browser after mount (a one-off layout test; see needsExplicitPrintColumns). */
const explicitPrint = ref(false);
onMounted(() => { explicitPrint.value = needsExplicitPrintColumns(); });
const skills = computed(() => skillsLine(props.data));
const grid = computed(() => abilityGrid(props.data));
const resists = computed(() => props.data.resistances.filter(r => r.kind === 'resist'));
const vulns = computed(() => props.data.resistances.filter(r => r.kind === 'vulnerable'));
</script>

<template>
  <div class="mm3" :class="{ compact, 'mm3--two': columns === 2, 'mm3--split': columns === 2 && explicitPrint }">
    <!-- Name band. 0.8.351 (P-PRINT2): in print, a table header group, so a block that runs onto a second page opens
         it with the name band again wherever the print engine repeats a table header (Firefox and Chrome, seen in
         their PDFs). The page-margin running head that Chrome and Edge drew never reached Firefox or Safari. -->
    <div class="mm3-thead">
    <div class="mm3-head">
      <div class="mm3-head-row">
        <span class="mm3-name">{{ data.name }}</span>
        <span class="mm3-role">Level {{ data.level }} {{ data.race }} {{ data.className }}</span>
      </div>
      <div class="mm3-head-row mm3-head-sub">
        <span>{{ typeLine(data) }}</span>
        <span class="mm3-xp">{{ tierLine(data) }}</span>
      </div>
    </div>
    </div>

    <div class="mm3-rest">

    <!-- Stat table: the book's two columns -->
    <div class="mm3-stats">
      <div class="mm3-col">
        <div><b>HP</b> {{ data.hp }}; <b>Bloodied</b> {{ data.bloodied }}</div>
        <div><b>AC</b> {{ data.ac }}, <b>Fortitude</b> {{ data.fort }}, <b>Reflex</b> {{ data.ref }}, <b>Will</b> {{ data.will }}</div>
        <div><b>Speed</b> {{ data.speed }}</div>
        <div><b>Healing Surges</b> {{ data.surges }}; <b>Surge Value</b> {{ data.surgeValue }}<template v-if="data.powerPoints">; <b>Power Points</b> {{ data.powerPoints }}</template></div>
        <div v-if="resists.length"><b>Resist</b> {{ resists.map(r => `${r.value} ${r.type}`).join(', ') }}</div>
        <div v-if="vulns.length"><b>Vulnerable</b> {{ vulns.map(r => `${r.value} ${r.type}`).join(', ') }}</div>
        <div v-if="data.savingThrowBonus || data.actionPoints != null"><template v-if="data.savingThrowBonus"><b>Saving Throws</b> +{{ data.savingThrowBonus }}; </template><template v-if="data.actionPoints != null"><b>Action Points</b> {{ data.actionPoints }}</template></div>
      </div>
      <div class="mm3-col mm3-col--right">
        <div><b>Initiative</b> {{ data.initiativeStr }}</div>
        <div><b>Perception</b> {{ data.passivePerception }}&nbsp;(passive)</div>
        <div><b>Insight</b> {{ data.passiveInsight }}&nbsp;(passive)</div>
        <div v-if="data.senses?.length">{{ data.senses.join(', ') }}</div>
      </div>
    </div>

    <div class="mm3-body">
      <!-- Traits, then the action bands. On paper each band's title is printed INSIDE its first printed line
           (.mm3-band--print), which never splits across a page, so a title can't end a page alone — Firefox ignores
           break-after: avoid (0.8.317). The standalone band is the screen's. 0.8.319: the sections sit in two column
           boxes (one in one-column mode); a band cut between them carries on in the second box without a title. -->
      <div v-for="(parts, ci) in columnParts" :key="ci" class="mm3-colbox">
        <template v-for="(part, pi) in parts" :key="`${sections[part.section].key}:${part.start}`">
          <div v-if="part.head" class="mm3-band mm3-band--screen">{{ sections[part.section].label }}</div>
          <div class="mm3-section" :class="{ 'mm3-section--first': ci === 0 && pi === 0, 'mm3-section--cut': part.cut, 'mm3-section--whole': part.head && !part.cut && part.end - part.start <= 3 }">
            <template v-if="sections[part.section].kind === 'traits'">
              <div v-for="(t, ti) in traits.slice(part.start, part.end)" :key="t.key" class="mm3-power" :class="{ 'mm3-off': customize && (t.hidden || !!t.dropped) }">
                <div v-if="part.start + ti === traitLead" class="mm3-band mm3-band--print" aria-hidden="true">Traits</div>
                <div v-else-if="part.start + ti === contLead(part)" class="mm3-band mm3-band--print mm3-band--cont" aria-hidden="true">Traits (continued)</div>
                <div class="mm3-power-head">
                  <input v-if="customize" class="mm3-box" type="checkbox" :checked="!t.hidden && !t.dropped" title="Print this line" @change="onShown(t.key, $event, !!t.dropped)">
                  <span class="mm3-power-name">{{ t.name }}</span><span class="mm3-src"> ({{ t.source }})</span>
                  <span v-if="customize && t.dropped" class="mm3-why"> — left out: {{ whyText(t.dropped) }}</span>
                </div>
                <textarea v-if="customize" class="mm3-edit" rows="2" :value="t.detail ?? ''" @change="onText(t.key, $event)"></textarea>
                <div v-else-if="t.detail" class="mm3-line">{{ kp(t.detail) }}</div>
              </div>
            </template>
            <template v-else>
              <div v-for="(p, pi2) in powersOf(part)" :key="powerKey(p)" class="mm3-power" :class="{ 'mm3-off': customize && !powerPrints(p) }">
                <div v-if="part.start + pi2 === leads[part.section]" class="mm3-band mm3-band--print" aria-hidden="true">{{ sections[part.section].label }}</div>
                <div v-else-if="part.start + pi2 === contLead(part)" class="mm3-band mm3-band--print mm3-band--cont" aria-hidden="true">{{ sections[part.section].label }} (continued)</div>
                <div class="mm3-power-head">
                  <input v-if="customize" class="mm3-box" type="checkbox" :checked="powerPrints(p)" title="Print this power" @change="onShown(powerKey(p), $event, !!powerWhy(p))">
                  <span class="mm3-icon" :class="{ 'mm3-icon--basic': !!basicOf(p) }" :title="basicOf(p) ? `${basicOf(p)} basic attack` : undefined">{{ iconOf(p) }}&#xFE0E;</span>
                  <span class="mm3-power-name">{{ p.card.name }}</span>
                  <span v-if="p.card.keywords?.length" class="mm3-kw"> ({{ p.card.keywords.join(', ') }})</span>
                  <span class="mm3-usage"> ✦ <span :class="usageClass(p)">{{ usageWord(p) }}</span></span>
                  <span v-if="actionNote(p)" class="mm3-src"> — {{ actionNote(p) }}</span>
                  <span v-if="customize && powerWhy(p)" class="mm3-why"> — left out: {{ whyText(powerWhy(p)) }}</span>
                </div>
                <div v-for="(line, li) in linesOf(p)" :key="li" class="mm3-line"><i>{{ line.label }}:</i> {{ kp(line.text) }}</div>
                <template v-if="customize">
                  <label class="mm3-editrow"><span>Hit</span><textarea class="mm3-edit mm3-edit--row" rows="2" :value="editValue(p, 'hit')" @change="onText(powerTextKey(p, 'hit'), $event)"></textarea></label>
                  <label class="mm3-editrow"><span>Effect</span><textarea class="mm3-edit mm3-edit--row" rows="2" :value="editValue(p, 'effect')" @change="onText(powerTextKey(p, 'effect'), $event)"></textarea></label>
                </template>
              </div>
            </template>
          </div>
        </template>
      </div>
    </div>

    <!-- Skills, abilities, footer -->
    <div class="mm3-foot">
      <div v-if="skills" class="mm3-line mm3-line--flat"><b>Skills</b> {{ skills }}</div>
      <div class="mm3-abilities">
        <span v-for="a in grid" :key="a.name"><b>{{ a.name.slice(0, 3) }}</b> {{ a.total }} ({{ a.checkStr }})</span>
      </div>
      <div class="mm3-line mm3-line--flat"><b>Alignment</b> {{ data.alignment || 'Unaligned' }}<template v-if="data.languages.length">&emsp;<b>Languages</b> {{ data.languages.join(', ') }}</template></div>
      <div v-if="data.equipment.length" class="mm3-line mm3-line--flat"><b>Equipment</b> {{ data.equipment.map(e => e.name).join(', ') }}</div>
      <div v-if="showFeats && data.feats.length" class="mm3-line mm3-line--flat"><b>Feats</b> {{ data.feats.map(f => f.name).join(', ') }}</div>
    </div>
    </div>
  </div>
</template>

<style scoped>
/* The book: cream paper, a charcoal name band, tan action bands, Georgia body. Same on screen and on paper. */
.mm3 {
  font-family: 'Georgia', 'Times New Roman', serif;
  font-size: 0.8rem;
  line-height: 1.35;
  color: #1c1a15;
  background: #f6f2e7;
  border: 1px solid #5c5240;
  border-radius: 3px;
  overflow: hidden;
}
.mm3.compact { font-size: 0.7rem; line-height: 1.28; }
.mm3-head { padding: 5px 10px 4px; background: #2b2822; color: #fff; break-after: avoid; }
.mm3-head-row { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.mm3-name { font-size: 1.08rem; font-weight: 700; }
.mm3-role { font-size: 0.82rem; font-weight: 700; }
.mm3-head-sub { font-size: 0.74rem; color: #e8e2d2; }
.mm3-xp { font-weight: 600; text-transform: capitalize; }
.mm3-stats { display: grid; grid-template-columns: 1.6fr 1fr; gap: 0 12px; padding: 5px 10px 6px; border-bottom: 1px solid #a89a78; break-inside: avoid; }
.mm3-col > div { padding: 1px 0; }
.mm3-col--right { border-left: 1px solid #d3c8ad; padding-left: 10px; }
.mm3 b { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 0.74rem; font-weight: 700; }
.mm3 i { font-style: normal; font-weight: 700; font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 0.72rem; }
.compact b, .compact i { font-size: 0.66rem; }
.mm3-band { background: #d9cdb0; border-top: 1px solid #a89a78; border-bottom: 1px solid #a89a78; padding: 2px 10px; font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 0.76rem; font-weight: 700; break-after: avoid; break-inside: avoid; }
.mm3-section { padding: 4px 10px 5px; }
/* A page may break BETWEEN powers, never inside one (a long paragon sheet runs past one page). */
.mm3-power { margin: 0 0 4px; break-inside: avoid; }
.mm3-power:last-child { margin-bottom: 0; }
.mm3-power-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 3px; }
/* 0.8.351 (P-PRINT2): the glyph as text, never the colour emoji — WebKit drew ⚔ as the emoji picture. A text
 * presentation selector follows the glyph in the template and font-variant-emoji asks the same, but WebKit on Windows
 * still fell back to the emoji font, so the symbol fonts that carry these glyphs in black come first. */
.mm3-icon { display: inline-flex; width: 1.15em; height: 1.15em; align-items: center; justify-content: center; font-size: 0.85em; font-variant-emoji: text; font-family: 'Segoe UI Symbol', 'Apple Symbols', 'Noto Sans Symbols 2', 'Noto Sans Symbols', 'DejaVu Sans', Georgia, serif; }
.mm3-icon--basic { border: 1.5px solid #1c1a15; border-radius: 50%; }
.mm3-power-name { font-weight: 700; }
.mm3-kw { font-style: italic; }
.mm3-usage { font-weight: 700; font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 0.72rem; }
.u-atwill { color: #3b7a2a; }
.u-encounter { color: #a8322b; }
.u-daily { color: var(--power-daily-ink); }
.u-utility { color: #2f5f8f; }
.mm3-src { color: #5c5240; font-size: 0.72rem; }
/* Customize mode: the boxes, the reason a line was left out, the inline editors. None of it prints. */
.mm3-why { color: #8a3a2a; font-size: 0.7rem; font-style: italic; }
.mm3-off { opacity: 0.45; }
.mm3-box { margin-right: 4px; }
.mm3-editrow { display: flex; align-items: flex-start; gap: 6px; padding-left: 14px; font-size: 0.7rem; color: #5c5240; }
.mm3-editrow > span { width: 3.4em; flex: none; padding-top: 3px; }
.mm3-edit { display: block; width: calc(100% - 16px); margin: 2px 0 2px 14px; font: inherit; font-size: 0.72rem; background: #fffdf6; color: #1c1a15; border: 1px solid #a89a78; border-radius: 2px; padding: 2px 4px; resize: vertical; }
.mm3-edit--row { width: 100%; margin-left: 0; }
.mm3-line { padding-left: 14px; }
.mm3-line--flat { padding-left: 0; }
.mm3-foot { padding: 5px 10px 7px; border-top: 1px solid #a89a78; break-inside: avoid; }
.mm3-abilities { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1px 8px; padding: 3px 0 4px; }
/* Two columns: the bands flow like a magazine page; each power stays whole. */
.mm3--two .mm3-body { column-count: 2; column-gap: 0; column-rule: 1px solid #a89a78; }
.mm3--two .mm3-band:first-child { border-top: 0; }
/* 0.8.319: the second column box's opening band sits mid-flow under CSS columns, so it keeps its rule. A section
 * cut between the boxes loses its bottom padding; the continuation's top padding makes the usual gap. */
.mm3--two .mm3-colbox + .mm3-colbox > .mm3-band--screen:first-child { border-top: 1px solid #a89a78; }
.mm3-section--cut { padding-bottom: 0; }
/* The print copy of a band title sits inside the band's first printed line; on screen the standalone band shows. */
.mm3-band--print { display: none; }
@media print {
  /* overflow: hidden (the rounded corners on screen) makes the block a clipping box, which some print engines
   * lay out as one unbreakable piece instead of letting the two columns run page to page (0.8.317). */
  .mm3 { background: #fff; border-color: #444; overflow: visible; }
  /* A block that runs onto a second page closes its border at the page edge and opens a fresh one on the next,
   * instead of an open-ended frame (0.8.317; checked in Chrome and Firefox prints — Safari may keep the open frame). */
  .mm3 { -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  .mm3--two:not(.mm3--split) .mm3-body { display: block; column-count: 2 !important; column-gap: 0; column-fill: balance; }
  /* 0.8.319 (Safari): a browser that can't carry CSS columns across pages (utils/mm3Columns.ts) prints the
   * two column boxes side by side as floats instead, which every print engine pages line by line: no power cut in
   * half, no line sliced at the page edge. Each column runs down every page, the left one read first. The rule
   * between them is drawn by both boxes on the same pixel, so it runs the length of the longer one. */
  .mm3--split .mm3-body { display: block; column-count: auto !important; column-rule: none; }
  .mm3--split .mm3-body::after { content: ''; display: block; clear: both; }
  .mm3--split .mm3-colbox { float: left; width: 50%; box-sizing: border-box; }
  .mm3--split .mm3-colbox:first-child { border-right: 1px solid #a89a78; }
  .mm3--split .mm3-colbox + .mm3-colbox { border-left: 1px solid #a89a78; margin-left: -1px; }
  /* A band cut between the boxes names itself again at the top of the right one — only there: under CSS columns
   * the continuation follows straight on in the same flow. */
  .mm3--two:not(.mm3--split) .mm3-band--cont { display: none; }
  .mm3-head { background: #2b2822 !important; color: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .mm3-band { background: #e4dac3 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .mm3-box, .mm3-editrow, .mm3-edit, .mm3-why { display: none !important; }
  .mm3-off { display: none !important; }
  /* The band title travels with its first line: a line never splits, so the title never ends a page alone.
   * The negative margin undoes the section's padding so it prints edge to edge, where the screen band sits. */
  .mm3-band--screen { display: none; }
  .mm3-band--print { display: block; margin: -4px -10px 4px; }
  .mm3--two .mm3-section--first .mm3-band--print { border-top: 0; }
  /* 0.8.348 (P-PRINT; a user's caveat that long PC blocks don't paginate): a band of three powers or fewer keeps to one
   * page (a page breaks between bands, not two lines into one); a longer band still breaks between its powers. The
   * name at the top of each continuation page is the page-margin running head (usePrintRunningHead, 0.8.317). */
  .mm3-section--whole { break-inside: avoid; }
  /* 0.8.351 (P-PRINT2; the name on every page): the block prints as a one-column table whose header group is
   * the name band, and a print engine that repeats a table's header on each page it runs onto opens every continuation
   * page with the band. Seen in Firefox's own PDF (WebDriver BiDi print) and in Chrome's (the page-margin copy of the
   * name is gone from SheetStatBlockPage, so Chrome does not print it twice). Safari is NOT observed: there is no WebKit
   * print-to-PDF on Windows, and if WebKit does not repeat a table header it prints the name on page 1 only, as before.
   * The table is fixed-layout at full width so the column boxes inside keep their widths. */
  .mm3 { display: table; width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; }
  .mm3-thead { display: table-header-group; break-inside: avoid; }
  .mm3-rest { display: table-row-group; }
}
</style>
