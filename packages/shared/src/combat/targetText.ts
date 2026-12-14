/** Target restrictions compile into the same predicates used by combat modifiers. */
import type {Predicate,ConditionKind,CreatureSize} from './types.js';
import {parseTargetCreatureTypes} from '../rules/targetLine.js';
const conditions=new Set(['blinded','dazed','deafened','dominated','dying','grabbed','helpless','immobilized','petrified','prone','restrained','slowed','stunned','surprised','unconscious','weakened']);
const sizes:CreatureSize[]=['tiny','small','medium','large','huge','gargantuan'];
export function targetPredicateFrom(text:string|null|undefined, actorName?:string):Predicate|undefined {
  const raw=(text??'').trim();if(!raw)return undefined;
  const types=parseTargetCreatureTypes(raw);if(types)return {kind:'target.creatureType',any:types};
  let s=raw.toLowerCase().replace(/[.]$/,'').replace(/\s+in (?:the )?(?:burst|blast|area)$/,'');
  // A statblock's definite self-reference must resolve to this actor, never another grabber.
  s=s.replace(/\b(grabbed|marked) by (?:the )?([a-z][a-z '-]*)$/, (whole, verb:string, name:string)=>{
    const actor=(actorName??'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    const ref=name.replace(/[^a-z0-9]+/g,' ').trim();
    return actor && (` ${actor} `).includes(` ${ref} `) ? `${verb} by you` : whole;
  });
  // The bloodied requirement sometimes follows an explicit self/ally choice.
  if(/^(?:you or one ally|one ally)(?: in (?:the )?burst)?[; (]+(?:the )?target must be bloodied\)?$/.test(s))return {kind:'target.isBloodied'};
  // 0.8.311 (YDShWMPLB8Q161CzDMs1 — Iron Resurgence): "You or one ally; must be bloodied and have at
  // least two healing surges remaining" — the bloodied test AND a surge count; the line used to fall through to
  // the manual leaf and the card refused every target.
  {const m=/^(?:you or one ally|one ally|you or an ally)(?: in (?:the )?burst)?[; (]+(?:the target |who |that )?must be bloodied(?: and (?:must )?have at least (one|two|three|\d+) healing surges? remaining)?\)?$/.exec(s);
    if(m){const n=m[1]?({one:1,two:2,three:3} as Record<string,number>)[m[1]]??Number(m[1]):0;return n>0?{kind:'and',all:[{kind:'target.isBloodied'},{kind:'target.surgesAtLeast',count:n}]}:{kind:'target.isBloodied'};}}
  s=s.replace(/^(?:one or two|one|two|three|each|every|all|any|a|an)\s+/,'');
  const parts:Predicate[]=[];
  if(/^bloodied\s+(?!or\b)/.test(s)){parts.push({kind:'target.isBloodied'});s=s.replace(/^bloodied\s+/,'');}
  // 0.8.351 (O-FLIGHT): "One nonflying creature" (Restless Dead), "one flying creature" — up in the air or not
  // (`target.flying`); the word used to be dropped and the card aimed at fliers too.
  if(/^(?:non-?flying|flying)\s+(?:creatures?|enem(?:y|ies)|all(?:y|ies))\b/.test(s)){
    const flying:Predicate={kind:'target.flying'};
    parts.push(/^non/.test(s)?{kind:'not',p:flying}:flying);s=s.replace(/^(?:non-?flying|flying)\s+/,'');
  }
  const state=/^([a-z]+(?:(?:,? or |, )[a-z]+)*)\s+(?:creatures?|enemies|enemy|allies|ally)$/.exec(s);
  if(state){const words=state[1].split(/,? or |, /);if(words.every(w=>conditions.has(w)||w==='nonprone'||w==='bloodied')){const ps=words.map(w=>w==='bloodied'?{kind:'target.isBloodied' as const}:w==='nonprone'?{kind:'not' as const,p:{kind:'target.has' as const,condition:'prone' as const}}:{kind:'target.has' as const,condition:w as ConditionKind});parts.push(ps.length===1?ps[0]:{kind:'or',any:ps});s='creature';}}
  const sizePrefix=/^(tiny|small|medium|large|huge|gargantuan) or smaller ((?:creatures?|enemies|enemy)(?: .*)?)$/.exec(s);
  if(sizePrefix){parts.push({kind:'target.size',any:sizes.slice(0,sizes.indexOf(sizePrefix[1] as CreatureSize)+1)});s=sizePrefix[2];}
  s=s.replace(/^creature of (tiny|small|medium|large|huge|gargantuan) size or smaller$/, 'creature of size $1 or smaller');
  const size=/^(?:of size )?(tiny|small|medium|large|huge|gargantuan) or smaller creature$|^creature of (?:size )?(tiny|small|medium|large|huge|gargantuan) or smaller$/.exec(s);
  if(size){parts.push({kind:'target.size',any:sizes.slice(0,sizes.indexOf((size[1]??size[2]) as CreatureSize)+1)});s='creature';}
  if(/^creature of your size or smaller$/.test(s)){parts.push({kind:'target.sizeRelative',is:'sameOrSmaller'});s='creature';}
  if(/^creature that is no more than one size category larger than you$/.test(s)){parts.push({kind:'target.sizeRelative',is:'atMostOneLarger'});s='creature';}
  const owned=/^(?:creatures?|enemies|enemy) (marked by you|not marked by you|you have marked|(?:not )?grabbed by (?:you|it)|designated as your quarry|cursed by you)$/.exec(s);
  if(owned){let p:Predicate=owned[1].includes('marked')?{kind:'target.markedByMe'}:owned[1].includes('grabbed by')?{kind:'target.grabbedByMe'}:{kind:'target.designated',which:owned[1].includes('quarry')?'quarry':'curse'};if(owned[1].startsWith('not '))p={kind:'not',p};parts.push(p);s='creature';}
  const origin=/^creatures? with the (aberrant|elemental|fey|immortal|natural|shadow) origin$/.exec(s);
  if(origin){parts.push({kind:'target.creatureType',any:[origin[1]]});s='creature';}
  // 0.8.318 (round 3, Fetch): "One creature adjacent to your beast companion" — beside the companion, not the attacker.
  const nearCompanion=/^(creatures?|enemies|enemy|allies|ally) adjacent to your (beast companion|beast|spirit companion|familiar|companion)$/.exec(s);
  if(nearCompanion){parts.push({kind:'target.adjacentToCompanion'});s=nearCompanion[1];}
  if(parts.length&&/^(?:creatures?|enemies|enemy|allies|ally)$/.test(s))return parts.length===1?parts[0]:{kind:'and',all:parts};
  // A recognized mechanical family with unconsumed qualifiers must not turn into "any creature".
  if(/\b(?:bloodied|undead|demon|devil|dragon|construct|humanoid|beast|animate|aberrant|elemental|fey|immortal|natural|shadow|marked|grabbed|quarry|cursed|smaller|larger|prone|immobilized|nonprone|flying|nonflying)\b/.test(raw.toLowerCase()))return {kind:'manual',label:`Target restriction: ${raw}`};
  return undefined;
}
