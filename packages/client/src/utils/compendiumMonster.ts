/**
 * Compendium monster → Monster converter.
 *
 * Compendium monster entries keep their statblock as classic-compendium HTML
 * in `description` (fields only carry Name/Level/Size/roles). This parses the
 * HTML into the shared Monster shape so pre-built monsters can be placed in
 * the VTT and imported into the Monster Builder.
 *
 * The parser is deliberately forgiving: anything it can't parse becomes an
 * effect-only power carrying the raw text, so the DM still sees every line.
 *
 * TWO statblock dialects live in the corpus and both are handled here:
 *   MM3  — <h2> sections, one `flavor alt` name line per power followed by
 *          `flavorIndent` label lines (`Attack:`, `Hit:`, `Miss:`,
 *          `Effect:`, `Trigger:`, `Attack (Opportunity Action):` …).
 *   MM1  — no <h2> at all; the name line carries "(standard, at-will)" /
 *          "(immediate reaction, when missed by a melee attack; at-will)"
 *          and one indent paragraph holds range, attack, damage and riders
 *          separated by semicolons.
 * The MonsterPower it produces feeds both the DM-facing panels and the
 * encounter engine's kit compiler (`shared/combat/compileMonster.ts`), so
 * the full range string, the target phrase, keywords and the trigger
 * fields all have to survive — a blast that arrives as "burst 1" makes the
 * engine target the wrong squares.
 */
import type {
  Monster, MonsterPower, MonsterTrait, MonsterRole, MonsterGroupRole,
  MonsterSize, MonsterOrigin, MonsterType, MonsterActionType, MonsterResistance,
} from '@heroic4e/shared';

import { parseMonsterDamagePacket } from '@heroic4e/shared/monsterDamage.js';
import { targetPredicateFrom } from '@heroic4e/shared/combat/targetText.js';

interface CompendiumEntry {
  id: string;             // uuid
  internalId?: string;
  name: string;
  level?: number | null;
  fields?: Record<string, string>;
  description?: string | null;
}

const stripTags = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/** Recharge dice glyphs — "Recharge ⚄ ⚅" is recharge 5. */
const DIE_GLYPHS: Record<string, number> = {
  '⚀': 1, '⚁': 2, '⚂': 3, '⚃': 4, '⚄': 5, '⚅': 6,
};

/** Words that mean "this parenthetical is the action/usage, not keywords". */
const ACTION_PAREN = /\b(standard|minor|move|free|immediate|opportunity|no action|at-will|at will|encounter|recharge|daily|round|sustain|when|triggered)\b/i;
/** An old-format attack-count clause printed before the attack: "Make two attacks", "The orc freak makes three
 *  claw attacks". The only preamble a stat block prints (see `attackPreamble`). */
const ATTACK_COUNT_CLAUSE = /^(?:(?:the|an?)\s+[^;]{1,60}?\s+|(?:it|he|she)\s+)?makes?\s+(?:two|three|four|five|six|\d+)\s+(?:[a-z'-]+\s+){0,3}attacks?\b[^;]{0,120}$/i;

/** Usage tokens that ride after the ✦ separator alongside real keywords. */
const USAGE_TOKEN = /^(at-will|at will|encounter|daily|recharge.*|aura \d+|\d+\/round|.*\/encounter)$/i;

/** The 4e range grammar, anchored to a clause start so trigger prose
 *  ("when missed by a melee attack") can never masquerade as a range. */
const RANGE_RE = /(?:^|[;.:]\s*)((?:reach\s+\d+(?=\s*(?:[;.(]|$))|range\s+\d+(?=\s*(?:[;.(]|$))|melee|ranged|close\s+(?:burst|blast)|area\s+(?:burst|wall))\b[^;(.]*)/i;

function normalizeRangeText(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim().replace(/[.,;:]+$/, '');
  if (/^reach\s+\d+$/i.test(s)) return s.replace(/^reach/i, 'Melee');
  // 0.8.318: some old entries print "Range 10; targets a dazed humanoid" (the Aboleth Overseer's Dominate) — the
  // stat block lost the range and the target line whole, and the kit had no range to measure.
  if (/^range\s+\d+$/i.test(s)) return s.replace(/^range/i, 'Ranged');
  return s.replace(/^(melee|ranged|close\s+burst|close\s+blast|area\s+burst|area\s+wall)/i,
    m => m.split(/\s+/).map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join(' '));
}

/** A target phrase that is only a count and a side: "one or two creatures", "2 enemies within range", "up to three
 *  allies", "the triggering enemy", "one creature in burst". */
const PLAIN_TARGETS = /^(?:(?:one|two|three|four|five|each|every|all|any|a|an|the triggering|\d+|one or two|one,? two,? or three|up to (?:two|three|four|five|\d+))\s+)?(?:enemies|enemy|creatures?|allies|ally)(?:\s+(?:in|within)\s+(?:the\s+)?(?:burst|blast|area|range|zone|wall))?$/i;

/** Range + target phrase from an Attack/Effect line or an old-format body. `targets` is what the kit reads;
 *  `targetText` is the printed phrase when the kit is not given it (see below). */
function rangeAndTargets(src: string): { range?: string; targets?: string; targetText?: string; consumed: string } {
  const m = RANGE_RE.exec(src);
  if (!m) {
    const t = /\btargets?\s+((?:each\s+|all\s+)?(?:enemies|enemy|creatures?|all(?:y|ies))[^;.]*)/i.exec(src);
    return { ...(t ? { targets: t[1].trim() } : {}), consumed: '' };
  }
  const start = (m.index ?? 0) + m[0].length - m[1].length;
  const after = src.slice(start + m[1].length);
  const paren = /^\s*\(([^)]*)\)/.exec(after);
  // 0.8.318: the whole clause right after the range ("; targets a dazed humanoid", "; targets one or two creatures"),
  // not only the enemies/creatures shapes — the stat block printed nothing for the rest. The kit takes the wider phrase
  // only when it can check it: a restriction it cannot read ("a dazed humanoid" — heroes carry no creature type) is a
  // manual leaf that refuses every target (targetText.ts), which would take the Aboleth Overseer's Dominate away
  // altogether. Such a phrase is printed (`targetText`) and the kit keeps its old reading.
  // "the target is immobilized" is an effect sentence, not a target phrase.
  const named = paren ? null : /^\s*[;,]?\s*targets?\s+(?!(?:is|are|takes?|gains?|falls?|grants?|must|can|cannot|has|have|slides?|shifts?|moves?|makes?|regains?|loses?|becomes?)\b)([^;.]+)/i.exec(after);
  const printed = paren ? paren[1].trim() : named ? named[1].trim() : undefined;
  const oldShape = !!named && /^(?:each\s+|all\s+)?(?:enemies|enemy|creatures?|all(?:y|ies))/i.test(named[1].trim());
  // The kit is handed a wider phrase only when it is a plain count and side ("one or two creatures", "2 enemies within
  // range") or a restriction it can check ("a dominated creature", "a Medium or smaller creature"). "hexed creatures",
  // "living creatures", "a dazed humanoid" keep the kit's old reading; the stat block prints them either way.
  const readable = (s: string): boolean => { const p = targetPredicateFrom(s); return !!p && p.kind !== 'manual'; };
  const kitReads = !!paren || oldShape || (!!printed && (PLAIN_TARGETS.test(printed) || readable(printed)));
  const targets = kitReads ? printed : undefined;
  return {
    range: normalizeRangeText(m[1]),
    ...(targets ? { targets } : {}),
    ...(printed && printed !== targets ? { targetText: printed } : {}),
    // A phrase the kit is not given stays in the text it reads, so it is still listed as not automated.
    consumed: src.slice(0, start + m[1].length + (paren?.[0].length ?? (targets ? named?.[0].length : undefined) ?? 0)),
  };
}

/** Labels the OLD format writes INLINE instead of on their own paragraph:
 *  "…; 2d6+4 lightning damage. Miss: Half damage. This attack does not
 *  provoke opportunity attacks." Left unsplit, the Miss text rode the hit
 *  rider and every such power applied "Half damage" as a hit effect. */
const INLINE_LABEL = /\b(Miss|Effect|Trigger|Aftereffect|Secondary Attack)\s*:\s*/g;

function splitInlineLabels(text: string): { body: string; parts: Record<string, string> } {
  const parts: Record<string, string> = {};
  const matches = [...text.matchAll(INLINE_LABEL)];
  if (matches.length === 0) return { body: text, parts };
  const body = text.slice(0, matches[0].index).trim();
  matches.forEach((m, i) => {
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;
    const key = m[1].toLowerCase();
    const chunk = text.slice(start, end).trim();
    parts[key] = parts[key] ? `${parts[key]} ${chunk}` : chunk;
  });
  return { body, parts };
}

interface LabeledLine { label: string; paren: string | null; text: string }

/** MM3 indent lines: "Attack (Opportunity Action): Melee 3 …" → parts. */
function labeledLines(bodyHtml: string): { labeled: LabeledLine[]; plain: string[] } {
  const labeled: LabeledLine[] = [];
  const plain: string[] = [];
  for (const chunk of bodyHtml.split(/<\/p>/i)) {
    const text = stripTags(chunk);
    if (!text) continue;
    const m = /^([A-Z][A-Za-z ]{0,26}?)\s*(?:\(([^)]*)\))?\s*:\s*([\s\S]*)$/.exec(text);
    if (m && /^(attack|hit|miss|effect|trigger|requirement|special|secondary attack|aftereffect|sustain|first failed saving throw|second failed saving throw|first failed save|second failed save|prerequisite)$/i.test(m[1].trim())) {
      labeled.push({ label: m[1].trim().toLowerCase(), paren: m[2] ? m[2].trim() : null, text: m[3].trim() });
    } else {
      plain.push(text);
    }
  }
  return { labeled, plain };
}

function parsePowers(html: string): { powers: MonsterPower[]; traits: MonsterTrait[] } {
  const powers: MonsterPower[] = [];
  const traits: MonsterTrait[] = [];

  // MM3-format blocks carry <h2> sections (Traits / Standard Actions /
  // Minor Actions / Triggered Actions). OLD-format blocks (Dragon
  // magazine, early MM) have NO <h2> at all — power lines sit directly
  // in 'flavor alt' paragraphs with the action type in parentheses
  // ("(standard; at-will)"). The old split found zero sections and
  // returned zero powers (blank Powers panel, 2026-08-12).
  const h2Sections = html.split(/<h2>/i).slice(1).map(section => {
    const headerEnd = section.indexOf('</h2>');
    return { header: stripTags(section.slice(0, headerEnd)).toLowerCase(), body: section.slice(headerEnd + 5) };
  });
  const sections = h2Sections.length > 0 ? h2Sections : [{ header: '', body: html }];
  let sort = 0;

  // Statblock footer lines that render as 'flavor alt' in the old format.
  const FOOTER = /^(Alignment|Str\b|Con\b|Equipment|Skills|Description|Published)/i;

  for (const { header, body } of sections) {
    const sectionIsTraits = header.includes('trait');
    const sectionAction: MonsterActionType =
      header.includes('minor') ? 'minor'
      : header.includes('move') ? 'move'
      : header.includes('triggered') ? 'triggered'
      : header.includes('free') ? 'free'
      : 'standard';

    // Power blocks: a 'flavor alt' paragraph (name line) followed by indent paragraphs
    const blocks = body.split(/<p class='flavor alt'>|<p class="flavor alt">/i).slice(1);
    for (const block of blocks) {
      const nameMatch = block.match(/<b>([^<]+)<\/b>/);
      if (!nameMatch) continue;
      const name = nameMatch[1].trim();
      if (FOOTER.test(name)) continue;
      const text = stripTags(block);

      // The name line ends at the first </p>; everything after it is the
      // power's body (MM3 label lines, or the MM1 one-paragraph blob).
      const headEnd = block.indexOf('</p>');
      const nameLineHtml = headEnd >= 0 ? block.slice(0, headEnd) : block.slice(0, 240);
      const bodyHtml = headEnd >= 0 ? block.slice(headEnd + 4) : '';
      const headText = stripTags(nameLineHtml);
      const { labeled, plain } = labeledLines(bodyHtml);
      const line = (label: string): string | undefined => labeled.find(l => l.label === label)?.text || undefined;
      const lineParen = (label: string): string | null => labeled.find(l => l.label === label)?.paren ?? null;
      const unlabeled = plain.join(' ').trim();

      // Old format: "(standard; at-will)" / "(minor 1/round, at-will)" /
      // "(immediate reaction, when …; encounter)" beside the name. Scoped
      // to the NAME LINE — scanning the body made MM3's "Effect (Free
      // Action):" line rewrite the power's own action type.
      const parenAction = headText.match(/\((standard|minor|move|free|immediate\s+interrupt|immediate\s+reaction|opportunity|triggered|no)\b/i)?.[1]?.toLowerCase() ?? null;
      const actionType: MonsterActionType =
        parenAction == null ? sectionAction
        : parenAction === 'minor' ? 'minor'
        : parenAction === 'move' ? 'move'
        : parenAction === 'free' ? 'free'
        : parenAction.startsWith('immediate') || parenAction === 'opportunity' || parenAction === 'triggered' ? 'triggered'
        : 'standard';

      // No attack line + no action parens (old format) = a trait like
      // "Snaky Body"; <h2> Traits sections stay traits regardless.
      const atkAnywhere = text.match(/([+-]\d+)\s*vs\.?\s*(AC|Fortitude|Reflex|Will)/i);
      if (sectionIsTraits || (h2Sections.length === 0 && !parenAction && !atkAnywhere)) {
        // "Acidic Blood (acid) Whenever the dragon takes damage…" — the
        // leading parenthetical is the trait's keywords, and leaving it in
        // front of the description defeats every "Whenever …," parser.
        const rawDesc = text.replace(name, '').trim();
        const kwm = /^\(([^)]*)\)\s*/.exec(rawDesc);
        const bloodiedOnly=!!kwm&&/^(?:only )?while bloodied$/i.test(kwm[1].trim());
        traits.push({
          id: `trait-${traits.length}`,
          name,
          description: (bloodiedOnly?'While bloodied, '+rawDesc.slice(kwm![0].length):(kwm ? rawDesc.slice(kwm[0].length) : rawDesc)).trim(),
          ...(kwm && !bloodiedOnly ? { keywords: kwm[1].split(/[,;]/).map(k => k.trim().toLowerCase()).filter(Boolean) } : {}),
        });
        continue;
      }

      // ── keywords ─────────────────────────────────────────────────────
      // "<b>Bite</b> (acid) ✦ <b>At-Will</b>" → ['acid'];
      // "<b>Vexing Cloud</b> (standard; sustain minor, encounter) ✦ Zone"
      // → ['zone'] (the parenthetical there is the action, not keywords).
      const afterName = stripTags(nameLineHtml.slice((nameMatch.index ?? 0) + nameMatch[0].length));
      const keywords: string[] = [];
      const pushKw = (raw: string): void => {
        for (const k of raw.split(/[,;]/).map(s => s.trim().toLowerCase()).filter(Boolean)) {
          if (!USAGE_TOKEN.test(k) && /^[a-z][a-z' -]*$/.test(k) && !keywords.includes(k)) keywords.push(k);
        }
      };
      const kwParen = afterName.match(/^\s*\(([^)]*)\)/);
      if (kwParen && !ACTION_PAREN.test(kwParen[1])) pushKw(kwParen[1]);
      for (const seg of afterName.split('✦').slice(1)) pushKw(stripTags(seg).replace(/[⚀-⚅]/g, '').trim());

      // ── usage ────────────────────────────────────────────────────────
      // 0.8.318: "(standard, recharges when first bloodied, encounter)" (Kethendtir's Breath Weapon) is the kit's
      // recharge-when-bloodied: usable once, back when first bloodied — not a plain encounter power.
      const rechargeCondMatch = headText.match(/\brecharges?\s+(when\b[^;),]*)/i);
      const usage = rechargeCondMatch ? 'recharge'
        : /encounter/i.test(headText) ? 'encounter'
        : /recharge/i.test(headText) ? 'recharge'
        : /daily/i.test(headText) ? 'daily' : 'at-will';
      const glyphValues = [...headText].map(c => DIE_GLYPHS[c]).filter((n): n is number => n != null);
      const rechargeValue = headText.match(/recharge\s*(\d)/i)
        ? parseInt(headText.match(/recharge\s*(\d)/i)![1], 10)
        : glyphValues.length > 0 ? Math.min(...glyphValues) : undefined;
      const sustainMatch = headText.match(/sustain\s+(minor|move|standard)/i);

      // ── trigger plumbing ─────────────────────────────────────────────
      // MM3 puts the response action in the label parens ("Attack
      // (Opportunity Action):"); MM1 puts it in the name-line parens.
      const respParen = (lineParen('attack') ?? lineParen('effect') ?? '') || (parenAction ?? '');
      const respSrc = `${respParen} ${parenAction ?? ''}`.toLowerCase();
      const triggerResponse: MonsterPower['triggerResponse'] | undefined =
        /opportunity/.test(respSrc) ? 'opportunity'
        : /immediate\s+interrupt/.test(respSrc) ? 'interrupt'
        : /immediate\s+reaction/.test(respSrc) ? 'reaction' : undefined;
      const triggerAction: MonsterPower['triggerAction'] | undefined =
        triggerResponse ? undefined
        : /free\s+action/.test(respSrc) ? 'free'
        : /no\s+action/.test(respSrc) ? 'none' : undefined;
      // ── range / targets / attack / damage ────────────────────────────
      const attackLine = line('attack');
      // Old-format bodies pack Miss/Effect/Trigger into the same sentence
      // run as the attack; split them before anything else reads the text.
      const inlineBody = splitInlineLabels(unlabeled);
      const inlineHit = splitInlineLabels(line('hit') ?? '');
      const body = inlineBody.body;
      const effectLine = line('effect') ?? inlineBody.parts.effect ?? inlineHit.parts.effect;
      const rangeSrc = attackLine ?? effectLine ?? body;
      const rt = rangeAndTargets(rangeSrc);

      // "(standard; usable only while bloodied, encounter)" — the name line's use condition.
      const requirementMatch = headText.match(/\b(usable only [^;),]+|only while bloodied)/i);
      // 0.8.330 (Savage Demise, Badger Hengeyokai Chanshi): the MM3 "Requirement:" line ("The hengeyokai must be in badger or
      // hybrid form.") was collected with the labelled lines and then read by nothing — the requirement was lost without a
      // word. It rides the same field as the old head's "usable only …"; the compiler checks it or reports it.
      const requirement = [requirementMatch?.[1]?.trim(), line('requirement')?.trim()].filter(Boolean).join('; ') || undefined;
      // MM3: an explicit "Trigger:" line. MM1: an inline "Trigger:" or the
      // "when …" clause inside the name-line parens — never the one inside the use condition ("usable only when
      // charging" is Hateful Charge's requirement, not also its trigger), unless a triggered power has no other.
      const headWhens = [...headText.matchAll(/\bwhen\b[^;),]*/gi)];
      const inRequirement = (w: RegExpMatchArray): boolean => !!requirementMatch && requirementMatch.index != null
        && w.index != null && w.index >= requirementMatch.index && w.index < requirementMatch.index + requirementMatch[0].length;
      // 0.8.318: "(standard, recharges when first bloodied)" is the power's recharge condition (the kit reads a recharge
      // with no die as recharge-when-bloodied), not also a trigger: the Aboleth Overseer's Psychic Slime printed
      // "Recharge 6+" and "Trigger: when first bloodied".
      const rechargeCondition = rechargeCondMatch?.[1]?.trim();
      const inRecharge = (w: RegExpMatchArray): boolean => !!rechargeCondMatch && rechargeCondMatch.index != null
        && w.index != null && w.index >= rechargeCondMatch.index && w.index < rechargeCondMatch.index + rechargeCondMatch[0].length;
      const headWhen = headWhens.find(w => !inRequirement(w) && !inRecharge(w))
        ?? (actionType === 'triggered' ? headWhens.find(w => !inRecharge(w)) : undefined);
      const triggerCondition = line('trigger') ?? inlineBody.parts.trigger ?? headWhen?.[0]?.trim();

      const glyphHead = stripTags(nameLineHtml.slice(0, (nameMatch.index ?? 0) + nameMatch[0].length));
      const attackType: MonsterPower['attackType'] | undefined =
        rt.range ? (/^melee/i.test(rt.range) ? 'melee' : /^ranged/i.test(rt.range) ? 'ranged'
          : /^close/i.test(rt.range) ? 'close' : 'area')
        : /⚔/.test(glyphHead) ? 'melee'
        : /[➶\u{1F3F9}]/u.test(glyphHead) ? 'ranged'
        : /ᗕ/.test(glyphHead) ? 'close'
        : /✻/.test(glyphHead) ? 'area' : undefined;
      // The ⚔ glyph implies a melee reach whether or not the power rolls to hit: the engine kit reads it (a melee
      // basic printed with no attack roll — the Accipitridae's Rake — is still swung as an opportunity attack, and a
      // "makes two claw attacks" power still takes its target within reach). The stat block leaves the implied
      // "Melee 1" off a power with no attack roll instead (Warrior's Surge printed "Melee 1; + vs" — 
      // LvXlRtegbuXlX2McmLmf).
      const range = rt.range ?? (attackType === 'melee' ? 'Melee 1' : undefined);
      const atkSrc = attackLine ?? body;
      const atk = atkSrc.match(/([+-]\d+)\s*vs\.?\s*(AC|Fortitude|Reflex|Will)/i) ?? undefined;
      // Old format: the attack-count clause before the attack ("Make two attacks; +6 vs AC; 1d10+3 damage per
      // attack") — and only that. Range and target text, an eye-ray table's row and prose conditions printed there
      // read as stray lines above the attack.
      let attackPreamble: string | undefined;
      if (atk && atk.index != null && !attackLine) {
        attackPreamble = body.slice(0, atk.index).split(/\s*;\s*/)
          .map(s => s.replace(/^[\s.,]+|[\s.,]+$/g, ''))
          .find(s => ATTACK_COUNT_CLAUSE.test(s));
      }

      // Old format: everything after the attack clause is damage + riders.
      const tail = atk && atk.index != null && !attackLine
        ? body.slice(atk.index + atk[0].length).replace(/^[;,.\s]+/, '')
        : body;
      let hitSrc = (line('hit') ? inlineHit.body : undefined) ?? (atk ? tail : undefined);
      const bloodiedAttack=atk&&hitSrc?/^\(\s*([+-]\d+)\s+while bloodied\s*\)\s*/i.exec(hitSrc):null;
      if(bloodiedAttack)hitSrc=hitSrc!.slice(bloodiedAttack[0].length);
      const hitDamagePacket = parseMonsterDamagePacket(hitSrc);
      // Only an initial damage clause is the primary hit packet. Searching ahead
      // could find ONGOING damage in a later save stage and discard everything
      // before it. Preserve such text whole for the shared effect grammar.
      // "1d10+3 damage per attack" — the qualifier belongs to the damage, not to the rider after it.
      const dmg = hitSrc?.match(/^(?:(?:the target|each target|it)\s+takes\s+)?(\d+d\d+(?:\s*[+-]\s*\d+)?|\d+)\s+((?:[a-z]+\s+)*?)damage\b(?:\s+per\s+(?:attack|hit|target))?/i) ?? undefined;

      // Attack powers: the text after the damage clause is the HIT rider
      // ("…, and the target is grabbed…"). It was previously dumped into
      // `effect`, which the resolution treats as UNCONDITIONAL — riders
      // would have landed on misses.
      let hitEffect: string | undefined;
      let effect: string | undefined;
      if (hitSrc) {
        hitEffect = (dmg && dmg.index != null
          ? hitSrc.slice(dmg.index + dmg[0].length).replace(/^[,;.\s]*(and\s+)?/i, '').trim()
          : hitSrc.trim()) || undefined;
      }
      if (effectLine) {
        // MM3 Effect lines repeat the range ("Close burst 5 (enemies in
        // the burst). Each target …") — that prefix is the AreaSpec, not
        // an effect, so it is stripped rather than shown as book text.
        const er = rangeAndTargets(effectLine);
        effect = (er.consumed ? effectLine.slice(er.consumed.length) : effectLine).replace(/^[\s.;,]+/, '').trim() || undefined;
      } else if (!atk) {
        const rest = (rt.consumed && body.startsWith(rt.consumed) ? body.slice(rt.consumed.length) : body)
          .replace(/^[\s.;,]+/, '')
          .replace(/^automatic hit\s*[;,.]?\s*/i, '')
          .replace(/^targets?\s+[a-z ]+\s*[;,.]\s*/i, '');
        effect = rest.slice(0, 800) || undefined;
      }
      // Retain staged saving-throw fields and aftereffects on their owning
      // line. These used to be parsed as labels and then silently discarded.
      const stageParts: string[] = [];
      for (const label of ['first failed saving throw','second failed saving throw','aftereffect']) {
        const value = line(label) ?? line(label.replace('saving throw','save')) ?? inlineBody.parts[label] ?? inlineHit.parts[label];
        if(value) stageParts.push(`${label}: ${value}`);
      }
      if(stageParts.length){
        const suffix=stageParts.join(' ');
        if(hitSrc) hitEffect=[hitEffect,suffix].filter(Boolean).join(' ');
        else effect=[effect,suffix].filter(Boolean).join(' ');
      }
      const missEffect = line('miss') ?? inlineBody.parts.miss ?? inlineHit.parts.miss;

      powers.push({
        id: `power-${sort}`,
        name,
        actionType,
        usage,
        ...(usage === 'recharge' && rechargeValue != null ? { rechargeValue } : {}),
        ...(usage === 'recharge' && rechargeCondition ? { rechargeCondition: rechargeCondition.slice(0, 120) } : {}),
        keywords,
        ...(attackType ? { attackType } : {}),
        ...(range ? { range } : {}),
        ...(rt.targets ? { targets: rt.targets } : {}),
        ...(rt.targetText ? { targetText: rt.targetText } : {}),
        ...(attackPreamble ? { attackPreamble } : {}),
        ...(requirement ? { requirement } : {}),
        ...(atk ? {
          attackBonus: parseInt(atk[1], 10),
          ...(bloodiedAttack?{bloodiedAttackBonus:Number(bloodiedAttack[1])}:{}),
          defense: (atk[2].toLowerCase() === 'ac' ? 'AC' : atk[2][0].toUpperCase() + atk[2].slice(1).toLowerCase()) as MonsterPower['defense'],
        } : {}),
        ...(attackLine ? { attackText: attackLine.slice(0, 400) } : atk && unlabeled ? { attackText: unlabeled.slice(0, 400) } : {}),
        ...(hitDamagePacket ? { hitDamagePacket } : {}),
        ...(dmg ? { hitDamage: dmg[0] } : {}),
        ...(hitEffect ? { hitEffect } : {}),
        ...(missEffect ? { missEffect: missEffect.slice(0, 400) } : {}),
        ...(effect ? { effect } : {}),
        ...(triggerCondition ? { triggerCondition: triggerCondition.slice(0, 300) } : {}),
        ...(triggerResponse ? { triggerResponse } : {}),
        ...(triggerAction ? { triggerAction } : {}),
        ...(sustainMatch ? { sustainAction: sustainMatch[1].toLowerCase() as MonsterActionType } : {}),
        isBasicAttack: /\(⚔\)/.test(glyphHead) || /\bbasic\b/i.test(headText),
        sortOrder: sort++,
      });
    }
  }
  return { powers, traits };
}

/** "Resist 10 acid, 5 fire" → typed rows (entries without a number are skipped). */
function parseResistList(raw: string): MonsterResistance[] {
  const out: MonsterResistance[] = [];
  // 0.8.351 (O-ITEMS): "15 variable (2/encounter)", "variable 10 (1/encounter)", "15 variable (1/ encounter, acid,
  // cold, fire, lightning, or poison only; see …)" — the variable resistance keeps its uses and its own type list (the
  // engine lifts it to the Variable Resistance power; readers/monster-traits-1105). Taken out before the list is split,
  // so its parenthesis does not break the split.
  // A resistance that GROWS ("Resist 5 variable. Each time a scathebeast resists damage, its resistance … increases") is
  // another rule: kept as its own row ("growing variable"), which the engine does not lift and no damage matches.
  if (/\bvariable\.\s*Each time\b/i.test(raw)) raw = raw.replace(/\b(\d+)\s+variable\.\s*Each time[\s\S]*$/i, (_all, n: string) => `${n} growing variable`);
  else raw = raw.replace(/(?:(\d+)\s+variable|variable\s+(\d+))\s*(?:\(([^)]*)\))?/i, (_all, a: string | undefined, b: string | undefined, paren: string | undefined) => {
    const uses = /(\d+)\s*\/\s*encounter/i.exec(paren ?? '')?.[1];
    const only = /((?:[a-z]+,\s*)+(?:or|and)\s+[a-z]+)\s+only\b/i.exec(paren ?? '')?.[1];
    const DAMAGE = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];
    const types = only ? only.split(/,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+/i).map(t => t.trim().toLowerCase()).filter(t => DAMAGE.includes(t)) : null;
    out.push({ type: 'variable', value: parseInt(a ?? b ?? '0', 10), ...(uses ? { uses: parseInt(uses, 10) } : {}), ...(types?.length ? { types } : {}) });
    return '';
  });
  for (const part of raw.split(/[,;]/)) {
    const m = part.trim().match(/(\d+)\s+([a-z][a-z ]*)/i);
    if (m) out.push({ type: m[2].trim().toLowerCase().replace(/\s+\(.*$/, ''), value: parseInt(m[1], 10) });
    // 0.8.351 (O-ITEMS — Ilyanma, Raavasta Liar: "Resist psychic 10, variable 10 (1/encounter)"): the word before the number.
    // 0.8.353 (T-STACK, the Bat Swarm): a swarm's "half damage against melee and ranged attacks" has no number — kept as
    // its own row (value 0, which no damage type matches) for the engine's swarm defences (shared swarmRules1106).
    else if (/^half damage\b/i.test(part.trim())) out.push({ type: part.trim().toLowerCase().replace(/\.$/, ''), value: 0 });
    else { const r = part.trim().match(/^([a-z]+)\s+(\d+)$/i); if (r && r[1].toLowerCase() !== 'variable') out.push({ type: r[1].toLowerCase(), value: parseInt(r[2], 10) }); }
  }
  return out;
}

/** Parse a compendium monster entry into the shared Monster shape. */
/** Printed conditional totals are not universal save bonuses. */
export function parseMonsterSavingThrows(raw:string,fallback=0):{base:number;scopes:Array<{value:number;against:string[]}>;notes:string[]} {
  const text=raw.trim().replace(/[;\s]+$/,'');
  if(!text)return {base:fallback,scopes:[],notes:[]};
  const scope=(words:string):string[]|null=>{
    const parts=words.toLowerCase().replace(/\beffects?\b/g,'').replace(/ongoing damage/g,'ongoing').split(/,\s*(?:and |or )?|\s+(?:and|or)\s+/).map(s=>s.trim()).filter(Boolean);
    const known=new Set(['charm','fear','poison','disease','sleep','illusion','ongoing','blinded','dazed','deafened','dominated','dying','grabbed','helpless','immobilized','petrified','prone','restrained','slowed','stunned','surprised','unconscious','weakened','acid','cold','fire','force','lightning','necrotic','psychic','radiant','thunder']);
    return parts.length&&parts.every(p=>known.has(p))?[...new Set(parts)]:null;
  };
  const only=/^([+-]?\d+) against (.+)$/i.exec(text);
  if(only){const against=scope(only[2]);return {base:0,scopes:against?[{value:Number(only[1]),against}]:[],notes:against?[]:[text]};}
  const alt=/^([+-]?\d+)\s*\(([+-]?\d+) against (.+)\)$/i.exec(text);
  if(alt){const against=scope(alt[3]);return {base:Number(alt[1]),scopes:against?[{value:Number(alt[2])-Number(alt[1]),against}]:[],notes:against?[]:[text]};}
  const base=/^([+-]?\d+)(?:$|[;\s])/.exec(text);
  return {base:base?Number(base[1]):0,scopes:[],notes:/^[+-]?\d+$/.test(text)?[]:[text]};
}

export function parseCompendiumMonster(entry: CompendiumEntry): Monster | null {
  const html = entry.description ?? '';
  const f = entry.fields ?? {};
  if (!html && !f.Name) return null;

  const num = (re: RegExp, fallback: number): number => {
    const m = html.match(re);
    return m ? parseInt(m[1].replace(/,/g, ''), 10) : fallback;
  };
  /** Header region: everything before the first power/trait paragraph. */
  const headCut = (() => {
    const i = html.search(/<p class=['"]?flavor alt['"]?>|<h2>/i);
    return i > 0 ? html.slice(0, i) : html.slice(0, 1500);
  })();

  // "Level 4 Solo Lurker" / "Level 3 Controller (Leader)" — the printed
  // role line, used when the entry's fields don't carry the facets.
  const levelLine = stripTags(html.match(/<span class=level>([\s\S]*?)<\/span>/i)?.[1] ?? html.match(/<span class=level>([^<]*)/i)?.[1] ?? '').toLowerCase();

  const level = (entry.level ?? undefined) || parseInt(f.Level ?? '', 10)
    || parseInt(levelLine.match(/level\s+(\d+)/)?.[1] ?? '1', 10) || 1;
  const hp = num(/<b>HP<\/b>\s*(\d+)/i, level * 8 + 24);

  // "Small natural humanoid (goblin)" type line
  const typeLine = stripTags((html.match(/<span class=['"]?type['"]?>([^<]*)</i)?.[1] ?? '')).toLowerCase();
  const size = (['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan']
    .find(s => typeLine.includes(s)) ?? (f.Size ?? 'medium').toLowerCase()) as MonsterSize;
  const origin = (['natural', 'aberrant', 'elemental', 'fey', 'immortal', 'shadow']
    .find(o => typeLine.includes(o)) ?? 'natural') as MonsterOrigin;
  const mtype = (['magical beast', 'animate', 'beast', 'humanoid']
    .find(t => typeLine.includes(t)) ?? 'humanoid') as MonsterType;

  const groupRoleRaw = (f.GroupRole || levelLine).toLowerCase();
  const groupRole = (groupRoleRaw.includes('elite') ? 'elite'
    : groupRoleRaw.includes('solo') ? 'solo'
    : groupRoleRaw.includes('minion') ? 'minion' : 'standard') as MonsterGroupRole;
  const roleRaw = (f.CombatRole ?? '').split(',')[0].trim().toLowerCase()
    || (['artillery', 'brute', 'controller', 'lurker', 'skirmisher', 'soldier'].find(r => levelLine.includes(r)) ?? '')
    || 'brute';
  const role = roleRaw as MonsterRole;

  const abilities = {
    str: num(/Str<\/b>\s*(\d+)/i, 14), con: num(/Con<\/b>\s*(\d+)/i, 14),
    dex: num(/Dex<\/b>\s*(\d+)/i, 14), int: num(/Int<\/b>\s*(\d+)/i, 10),
    wis: num(/Wis<\/b>\s*(\d+)/i, 12), cha: num(/Cha<\/b>\s*(\d+)/i, 10),
  };

  const speedLine = stripTags(html.match(/<b>Speed<\/b>\s*([^<]*)/i)?.[1] ?? '6');
  const { powers, traits } = parsePowers(html);

  // MM1 blocks print auras in the header paragraph ("<b>Aura of
  // Illusion</b> (Illusion) aura 5; …") rather than in a Traits section —
  // they arrive as traits so the kit compiler turns them into AuraDefs.
  for (const m of headCut.matchAll(/<b>([^<]{2,50}?)<\/b>([^<]*\baura\s+\d+[^<]*)/gi)) {
    const auraName = m[1].trim();
    if (traits.some(t => t.name.toLowerCase() === auraName.toLowerCase())) continue;
    traits.push({ id: `trait-${traits.length}`, name: auraName, description: stripTags(m[2]).replace(/^\s*\([^)]*\)\s*/, '').trim() });
  }

  // Statblock footer lines (previously defaulted)
  const alignment = stripTags(html.match(/<b>Alignment<\/b>\s*([^<]*)/i)?.[1] ?? '') || 'Unaligned';
  const languages = stripTags(html.match(/<b>Languages<\/b>\s*([^<]*)/i)?.[1] ?? '')
    .split(',').map(s => s.trim()).filter(s => s && s !== '-' && s !== '—');
  const skills: Record<string, number> = {};
  const skillsLine = stripTags(html.match(/<b>Skills<\/b>\s*([^<]*)/i)?.[1] ?? '');
  for (const part of skillsLine.split(',')) {
    const m = part.trim().match(/^([A-Za-z ]+?)\s*([+-]\d+)$/);
    if (m) skills[m[1].trim()] = parseInt(m[2], 10);
  }
  // XP wears two dialects: "<b>XP</b> 100" in MM3-era blocks, but the flat
  // pre-MM3 header puts it in a plain span — `<span class=xp> XP 25</span>`
  // — which left every such block (Kobold Minion) printing "XP 0".
  // Header-scoped bare fallback so power text can't match.
  const xp = num(/<b>XP<\/b>\s*([\d,]+)/i, 0)
    || num(/class=["']?xp["']?[^>]*>\s*XP\s+([\d,]+)/i, 0)
    || (() => { const m = html.slice(0, 600).match(/\bXP\s+([\d,]+)/i); return m ? parseInt(m[1].replace(/,/g, ''), 10) : 0; })();

  // Resist / Vulnerable / Immune + Regeneration ride the header table; the
  // engine reads them as passives (damage intake + turn-start regen).
  const resistances = parseResistList(stripTags(headCut.match(/<b>Resist<\/b>\s*([^<]*)/i)?.[1] ?? ''));
  const vulnerabilities = parseResistList(stripTags(headCut.match(/<b>Vulnerab\w*<\/b>\s*([^<]*)/i)?.[1] ?? ''));
  const immunities = stripTags(headCut.match(/<b>Immune<\/b>\s*([^<]*)/i)?.[1] ?? '')
    .split(/[,;]/).map(s => s.trim().toLowerCase()).filter(Boolean);
  const regenMatch = headCut.match(/<b>Regeneration<\/b>\s*(\d+)/i)
    ?? traits.map(t => `${t.name} ${t.description}`).join(' ').match(/\bRegeneration\s+(\d+)/i);

  const defenseScopes:NonNullable<Monster['defenseScopes']>=[],defenseNotes:string[]=[];
  for(const d of headCut.matchAll(/<b>(AC|Fortitude|Reflex|Will)<\/b>\s*(\d+)\s*\(([^)]*)\)/gi)){
    const alt=/^([+-]?\d+) (while bloodied|against opportunity attacks|against ranged attacks)$/i.exec(d[3].trim());
    if(!alt){defenseNotes.push(`${d[1]} ${d[2]} (${d[3]})`);continue;}
    const defense=({ac:'AC',fortitude:'Fortitude',reflex:'Reflex',will:'Will'} as const)[d[1].toLowerCase() as 'ac'|'fortitude'|'reflex'|'will'];
    defenseScopes.push({defense,value:/^[+-]/.test(alt[1])?Number(alt[1]):Number(alt[1])-Number(d[2]),when:/bloodied/i.test(alt[2])?'bloodied':/opportunity/i.test(alt[2])?'opportunity':'ranged'});
  }
  const saves=parseMonsterSavingThrows(stripTags(headCut.match(/<b>Saving Throws<\/b>\s*([^<]*)/i)?.[1]??''),groupRole==='solo'?5:groupRole==='elite'?2:0);
  return {
    id: `compendium:${entry.internalId ?? entry.id}`,
    entryUuid: entry.id,
    name: entry.name || f.Name || 'Unknown Monster',
    level,
    role,
    groupRole,
    origin,
    type: mtype,
    size,
    keywords: [...new Set((typeLine.match(/\(([^)]*)\)/)?.[1]??'').split(/[,;]/).map(k=>k.trim()).filter(Boolean))],
    abilities,
    hp,
    bloodiedValue: Math.floor(hp / 2),
    ac: num(/<b>AC<\/b>\s*(\d+)/i, 14 + level),
    fortitude: num(/<b>Fortitude<\/b>\s*(\d+)/i, 12 + level),
    reflex: num(/<b>Reflex<\/b>\s*(\d+)/i, 12 + level),
    will: num(/<b>Will<\/b>\s*(\d+)/i, 12 + level),
    speed: parseInt(speedLine, 10) || 6,
    // "7 (swamp walk), fly 7 (hover), swim 7" — the base speed's own note ("8 while charging", "swamp walk")
    // is kept as the first modifier ("Speed 6 (8 while charging)" printed "Speed 6"); each extra movement
    // mode keeps its own parenthetical ("fly 7 (hover)").
    speedModifiers: [
      ...(/^\s*\d+\s*\(([^)]*)\)/.exec(speedLine)?.[1]?.trim() ? [/^\s*\d+\s*\(([^)]*)\)/.exec(speedLine)![1].trim()] : []),
      ...speedLine.replace(/^\s*\d+\s*(?:\([^)]*\))?\s*,?\s*/, '').split(/,(?![^(]*\))/).map(s => s.trim()).filter(Boolean),
    ],
    initiative: num(/<b>Initiative<\/b>\s*([+-]?\d+)/i, Math.floor(level / 2)),
    actionPoints: num(/<b>Action Points<\/b>\s*(\d+)/i, groupRole === 'solo' ? 2 : groupRole === 'elite' ? 1 : 0),
    ...(defenseScopes.length?{defenseScopes}:{}),
    ...(defenseNotes.length?{defenseNotes}:{}),
    savingThrows: saves.base,
    ...(saves.scopes.length?{savingThrowScopes:saves.scopes}:{}),
    ...(saves.notes.length?{savingThrowNotes:saves.notes}:{}),
    ...(regenMatch ? { regeneration: parseInt(regenMatch[1], 10) } : {}),
    resistances,
    immunities,
    vulnerabilities,
    perception: num(/<b>Perception<\/b>\s*\+?(-?\d+)/i, 0)
      || (() => { const m = headCut.match(/Perception\s*\+?(-?\d+)/i); return m ? parseInt(m[1], 10) : Math.floor(level / 2); })(),
    senses: ['darkvision', 'low-light vision', 'blindsight', 'tremorsense', 'truesight']
      .filter(s => new RegExp(s, 'i').test(html.slice(0, 1200))),
    // 0.8.325: the special senses' ranges ("truesight 6"), which the engine reads against invisibility and obscurement.
    ...((): { senseRanges?: Partial<Record<'blindsight' | 'truesight' | 'tremorsense', number>> } => {
      const ranges: Partial<Record<'blindsight' | 'truesight' | 'tremorsense', number>> = {};
      for (const s of ['blindsight', 'tremorsense', 'truesight'] as const) {
        const m = new RegExp(`${s}\\s+(\\d+)`, 'i').exec(html.slice(0, 1200));
        if (m) ranges[s] = parseInt(m[1], 10);
      }
      return Object.keys(ranges).length ? { senseRanges: ranges } : {};
    })(),
    languages,
    skills,
    powers,
    traits,
    equipment: [],
    alignment,
    description: entry.name,
    xp,
    tags: [],
    createdBy: 'compendium',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  } as Monster;
}

const searchCache = new Map<string, Monster[]>();
// Optional-chained so the module imports headless (net-delve-gen runs the
// parser in Node, where import.meta.env doesn't exist).
// Cast, not a direct property read: the shared kit-compiler tests import
// this module under plain tsc/tsx, where ImportMeta has no `env` type.
const API_BASE = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';

/** Search the compendium for monsters and return them parsed. Level
 *  bounds ride to the server so filtered searches don't starve on the
 *  fetch cap ("no reason to show level 14 monsters for a level 3
 *  encounter"). */
export async function searchCompendiumMonsters(
  q: string, max = 10, opts?: { levelMin?: number | null; levelMax?: number | null },
): Promise<Monster[]> {
  const key = `${q.trim().toLowerCase()}|${opts?.levelMin ?? ''}|${opts?.levelMax ?? ''}`;
  const cached = searchCache.get(key);
  if (cached) return cached;

  const range = `${opts?.levelMin != null ? `&level_min=${opts.levelMin}` : ''}${opts?.levelMax != null ? `&level_max=${opts.levelMax}` : ''}`;
  const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=60${range}`);
  if (!res.ok) return [];
  const data = await res.json();
  const hits = ((data.items ?? []) as Array<Record<string, unknown>>)
    .map(i => (i.entry ?? i) as { id: string; internalId?: string; name: string; category?: string; level?: number })
    .filter(e => e.category === 'monster')
    .slice(0, max);

  const monsters: Monster[] = [];
  await Promise.all(hits.map(async (hit) => {
    try {
      const dres = await fetch(`${API_BASE}/api/entries/${hit.id}`);
      if (!dres.ok) return;
      const detail = await dres.json();
      const m = parseCompendiumMonster(detail.entry);
      if (m) monsters.push(m);
    } catch { /* skip unparseable */ }
  }));
  monsters.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  searchCache.set(key, monsters);
  return monsters;
}

/** The search's raw hits for a name at one level — ids, names, categories, no stat blocks fetched. For finding
 *  the entry an encounter row names (utils/rosterEntryIds.ts). */
export async function searchEntryHits(name: string, level: number): Promise<Array<{ id: string; name: string; category?: string; level?: number | null }>> {
  const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(name)}&limit=60&level_min=${level}&level_max=${level}`);
  if (!res.ok) return [];
  const data = await res.json();
  return ((data.items ?? []) as Array<Record<string, unknown>>)
    .map(i => (i.entry ?? i) as { id: string; name: string; category?: string; level?: number | null });
}

/** Load and parse ONE compendium monster by entry id (deep links like the
 *  compendium's "Add to Encounter" — no search round trip). */
export async function loadCompendiumMonster(entryId: string): Promise<Monster | null> {
  try {
    const res = await fetch(`${API_BASE}/api/entries/${encodeURIComponent(entryId)}`);
    if (!res.ok) return null;
    const detail = await res.json();
    return parseCompendiumMonster(detail.entry);
  } catch {
    return null;
  }
}
