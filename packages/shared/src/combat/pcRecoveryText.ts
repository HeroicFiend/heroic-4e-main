/** Closed PC recovery arithmetic; the shared rider parser still owns other prose. */
import type {AbilityKey,Effect} from './types.js';
import {parseEffectText,type EffectTextCtx} from './effectText.js';
import { SPLIT_AFTER_DOT_BANG } from '../rules/lookbehindFree.js';
const ability:Record<string,AbilityKey>={strength:'str',constitution:'con',dexterity:'dex',intelligence:'int',wisdom:'wis',charisma:'cha'};

export function pcRecoverySentence(text:string):Effect|null {
 const m=/^(you|the target) (?:then )?(?:gain|gains|regain|regains) (temporary )?hit points equal to ([1-9]\d*d[1-9]\d*) \+ (?:your )?(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma) modifier[.!]?$/i.exec(text.trim().replace(/^and\s+/i,''));
 if(!m)return null;
 return {kind:'heal',who:m[1].toLowerCase()==='you'?'self':'target',dice:m[3].toLowerCase(),ability:ability[m[4].toLowerCase()],...(m[2]?{asTempHp:true}:{})};
}

/** Keep the complete formula as one packet before generic clause splitting can
 *  mistake the leading dice count for flat healing. Unknown qualifiers go through
 *  unchanged. Do not extract a sentence from conditional/random/timed prose. */
export function parsePcRecoveryText(text:string,ctx:EffectTextCtx):ReturnType<typeof parseEffectText> {
 if(/\b(?:if|when|whenever|until|unless|either)\b|\broll\b[\s\S]*\bdetermine\b/i.test(text))return parseEffectText(text,ctx);
 const sentences=text.split(SPLIT_AFTER_DOT_BANG).filter(s=>s.trim());
 if(!sentences.some(s=>pcRecoverySentence(s)))return parseEffectText(text,ctx);
 const effects:Effect[]=[],notAutomated:string[]=[];let pending:string[]=[];
 const flush=()=>{if(!pending.length)return;const r=parseEffectText(pending.join(' '),ctx);effects.push(...r.effects);notAutomated.push(...r.notAutomated);pending=[];};
 for(const sentence of sentences){const recovery=pcRecoverySentence(sentence);if(recovery){flush();effects.push(recovery);}else pending.push(sentence);}
 flush();return {effects,notAutomated};
}
