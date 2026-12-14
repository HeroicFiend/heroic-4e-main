import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower,stageLinesFrom,type PcPowerInput} from '../../src/combat/compilePcPower.js';
const source=JSON.parse(readFileSync(new URL('./fixtures/pass47-psionic-sources.json',import.meta.url),'utf8')).sources.find((r:any)=>r.id==='ID_FMP_POWER_8228');
assert.equal(source.sourceHash,'b99d46e005845644fc984902242d1eeac9fbdc55d5c4fed55a4593fbc77052cf');
const s=source.source,f=s.fields;
const ctx={level:5,abilities:{str:10,con:10,dex:10,int:18,wis:10,cha:14},weaponDieExpr:'1d8'};
function card(change:Partial<PcPowerInput>={}) {return compilePcPower({id:s.id,name:s.name,usage:s.powerUsage,actionType:s.actionType,attackType:s.attackType,rangeLine:f['Attack Type'],keywords:s.keywords,className:s.className,target:f.Target,attackLine:f.Attack,hitLine:f.Hit,missLine:null,effectLine:null,specialLine:f.Special,computedAttackBonus:8,computedDamageExpression:'1d10+4',targetDefense:'Will',...stageLinesFrom(f),augmentLines:[1,2].map(cost=>({cost,fields:{Hit:f[`Hit (Augment ${cost})`]}})),...change},ctx);}
function dice(c:ReturnType<typeof card>,cost?:number){return (cost==null?c.def.hit:c.def.augments?.find(a=>a.cost===cost)?.hit)?.find(e=>e.kind==='damage');}
test('full source replacement is 2d10+Int, base and augment1 unchanged',()=>{const c=card();assert.equal(dice(c)?.damage.dice,'1d10+4');assert.equal(dice(c,1)?.damage.dice,'1d10+4');assert.equal(dice(c,2)?.damage.dice,'2d10+4');});
// Synthetic stamp controls test transport of already-computed modifiers, not gear legality.
for(const suffix of ['+7','-1','+0','+4+3-1'])test(`replacement preserves stamped flat modifier ${suffix}`,()=>{const c=card({computedDamageExpression:`1d10${suffix}`});assert.equal(dice(c,2)?.damage.dice,`2d10${suffix}`);assert.equal(dice(c)?.damage.dice,`1d10${suffix}`);});
test('no sheet expression uses existing source compiler',()=>{const c=card({computedDamageExpression:null});assert.equal(dice(c,2)?.damage.dice,'2d10');assert.equal(dice(c,2)?.damage.ability,'int');});
test('effect-only augmentation does not rewrite base damage',()=>{const c=card({augmentLines:[{cost:2,fields:{Effect:'You shift 1 square.'}}]});assert.equal(dice(c)?.damage.dice,'1d10+4');assert.equal(dice(c,2),undefined);});
test('explicit as-above additive rider retains base sheet expression',()=>{const c=card({computedDamageExpression:'1d10+7'});assert.equal(dice(c,1)?.damage.dice,'1d10+7');});
// 0.8.330: the base roll is read with the sheet's own terms, so a changed ability or an added die is rebased — the
// sheet's addition (here none: 1d10 + Int 4 = the stamp) rides on the tier's own roll.
test('changed ability rebases onto the tier roll',()=>{const c=card({augmentLines:[{cost:2,fields:{Hit:'2d10 + Wisdom modifier psychic damage.'}}]});assert.equal(dice(c,2)?.damage.dice,'2d10');assert.ok(!c.notAutomated.some(n=>/sheet damage/i.test(n)));});
test('changed ability keeps the sheet addition',()=>{const c=card({computedDamageExpression:'1d10+4+2',augmentLines:[{cost:2,fields:{Hit:'2d10 + Wisdom modifier psychic damage.'}}]});assert.equal(dice(c,2)?.damage.dice,'2d10+2');});
test('extra printed die rebases',()=>{const c=card({augmentLines:[{cost:2,fields:{Hit:'2d10 + 1d6 + Intelligence modifier psychic damage.'}}]});assert.equal(dice(c,2)?.damage.dice,'2d10+1d6+4');});
for(const change of [
 {computedDamageExpression:'2d10+4'},
 {computedDamageExpression:'1d10+1d6+4'},
 {augmentLines:[{cost:2,fields:{Hit:'2d10 + Intelligence modifier fire damage.'}}]},
 {augmentLines:[{cost:2,fields:{Hit:'2[W] + Intelligence modifier psychic damage.'}}]},
 {augmentLines:[{cost:2,fields:{Hit:'If the target is bloodied, it takes 2d10 + Intelligence modifier psychic damage.'}}]},
])test(`unproven replacement stamp reports uncertainty ${JSON.stringify(change)}`,()=>{const c=card(change);assert.ok(c.notAutomated.some(n=>/augment 2:.*sheet damage/i.test(n)));assert.equal(dice(c,2)?.damage.dice,change.computedDamageExpression??'1d10+4');assert.equal(c.def.augments?.find(a=>a.cost===2)?.text?.hit,change.augmentLines?.[0].fields.Hit??f['Hit (Augment 2)']);});
