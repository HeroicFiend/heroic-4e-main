// Pass47: source Crusader temporary use expires at rest; synthetic budgets test runtime invariants.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compilePcPower,type PcPowerInput} from '../../src/combat/compilePcPower.js';
import {compileFeature} from '../../src/combat/compileFeature.js';
import {compileItem} from '../../src/combat/compileItemPower.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,runner,power} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
const rows=readFileSync(new URL('./fixtures/pass47-channel.jsonl',import.meta.url),'utf8').trim().split('\n').map(l=>JSON.parse(l));
const source=(id:string)=>rows.find(r=>r.id===id).source;
const ctx={level:9,abilities:{str:14,con:14,dex:12,int:10,wis:18,cha:14},weaponDieExpr:'1d8',className:'cleric'};
const FORTUNE='ID_FMP_POWER_1589',TURN='ID_FMP_POWER_146';
function compile(id:string,change:Partial<PcPowerInput>={}){
 const s=source(id),f=s.fields;
 return compilePcPower({id:s.id,name:s.name,usage:s.powerUsage,actionType:s.actionType,attackType:f['Attack Type'],rangeLine:f['Attack Type'],keywords:s.keywords,
 className:s.className,level:s.level,target:f.Target??null,attackLine:f.Attack??null,hitLine:f.Hit??null,missLine:f.Miss??null,effectLine:f.Effect??null,
 specialLine:f.Special??null,computedAttackBonus:f.Attack?6:null,computedDamageExpression:null,targetDefense:null,...change},ctx);
}
function scene(budgets:number[]=[1,1]){
 const withProvider=true,withChannel=true;
 const a=compile(FORTUNE),b=compile(TURN),item=source('ID_FMP_MAGIC_ITEM_2010');
 const c=compileItem({id:item.id,name:item.name,fields:item.fields,level:item.level,enhancement:2,category:item.category},ctx);
 const itemPower=c.powers.find(p=>p.def.effect.some(e=>e.kind==='extraUse'))!.def;assert.ok(itemPower);
 const f=source('ID_FMP_CLASS_FEATURE_324');
 const provider=compileFeature({id:f.id,name:f.name,kind:'classFeature',text:f.description},ctx);
 a.def.usage={kind:'encounter',pool:'channel divinity',uses:budgets[0]};b.def.usage={kind:'encounter',pool:'channel divinity',uses:budgets[1]};
 const daily=power({id:'rest-daily',name:'Daily control',action:'minor',area:{kind:'personal'},usage:{kind:'daily',uses:2}});
 const multi=power({id:'rest-multi',name:'Multi-use encounter control',action:'minor',area:{kind:'personal'},usage:{kind:'encounter',uses:2}});
 const unrelated=power({id:'pass47-other',name:'Independent encounter utility',action:'minor',usage:{kind:'encounter'},area:{kind:'personal'}});
 const setup:EncounterSetup={seed:47,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
 pc('hero',{initiativeBonus:30,level:9,abilities:ctx.abilities,className:'cleric',powerPoints:4,powers:[...(withChannel?[a.def,b.def]:[]),itemPower,unrelated,daily,multi],
 ...(withProvider?{features:provider.features,modifiers:provider.modifiers,triggers:provider.triggers,auras:provider.auras}: {})}),
 monster('undead',{initiativeBonus:0,pos:{x:3,y:2,elev:0},maxHp:100,creatureType:['undead'],powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {a,b,itemPower,provider,unrelated,setup,r,daily,multi};
}
function replay(s:ReturnType<typeof scene>){
 const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog),commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(rep.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));
 assert.deepEqual(rep.state,s.r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);
}
const use=(s:ReturnType<typeof scene>,id:string)=>s.r.do({type:'UsePower',actorId:'hero',powerId:id});
const turn=(s:ReturnType<typeof scene>)=>{s.r.endTurn();s.r.untilTurn('hero');};
const pool=(s:ReturnType<typeof scene>)=>s.r.at('hero').usage.pools?.['channel divinity'];
function rest(s:ReturnType<typeof scene>){s.r.do({type:'EndEncounter',actorId:'host',outcome:'manual'});return s.r.do({type:'ShortRest',actorId:'host'});}
for(const spent of [false,true])test(`source normal/depleted encounter budget restores to one, spent=${spent}, replay`,()=>{
 const s=scene();if(spent)use(s,s.a.def.id);assert.equal(pool(s),spent?0:1);rest(s);assert.equal(pool(s),1);replay(s);
});
test('source unused Crusader surplus expires; daily item stays spent through repeated rest and replay',()=>{
 const s=scene();use(s,s.itemPower.id);assert.equal(pool(s),2);rest(s);assert.equal(pool(s),1);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.itemPower.id)?.expended,true);
 const again=s.r.do({type:'ShortRest',actorId:'host'});assert.equal(pool(s),1);assert.equal(again.filter(e=>e.body.type==='PowerRecharged').length,0);replay(s);
});
test('spending one extra use before rest cannot increase normal budget',()=>{
 const s=scene();use(s,s.itemPower.id);use(s,s.a.def.id);assert.equal(pool(s),1);rest(s);assert.equal(pool(s),1);replay(s);
});
// Larger budgets are declared runtime inputs, not a claim of implementing a permanent feat provider.
for(const budgets of [[1,3],[3,1]])for(const depleted of [false,true])test(`declared max budget ${budgets} survives surplus/depletion, depleted=${depleted}`,()=>{
 const s=scene(budgets);assert.equal(pool(s),3);
 if(depleted)s.r.do({type:'ApplyEffect',actorId:'host',targetId:'hero',effect:{kind:'poolChange',pool:'channel divinity',change:-3,who:'self'}});
 else use(s,s.itemPower.id);
 assert.equal(pool(s),depleted?0:4);rest(s);assert.equal(pool(s),3);assert.equal(s.r.at('hero').usage.poolMax?.['channel divinity'],3);s.r.do({type:'ShortRest',actorId:'host'});assert.equal(pool(s),3);replay(s);
});
test('independent per-power encounter uses refill; daily uses/item remain spent; PP refills to own maximum',()=>{
 const s=scene();use(s,s.daily.id);use(s,s.multi.id);turn(s);use(s,s.unrelated.id);use(s,s.itemPower.id);
 const at=(id:string)=>s.r.at('hero').powers.find(p=>p.def.id===id)!;
 assert.equal(at(s.daily.id).usesLeft,1);assert.equal(at(s.multi.id).usesLeft,1);assert.equal(at(s.unrelated.id).expended,true);
 s.r.do({type:'ApplyEffect',actorId:'host',targetId:'hero',effect:{kind:'poolChange',pool:'pp',change:-2,who:'self'}});assert.equal(s.r.at('hero').usage.pools?.pp,2);
 rest(s);assert.equal(pool(s),1);assert.equal(at(s.daily.id).usesLeft,1);assert.equal(at(s.itemPower.id).expended,true);assert.equal(at(s.multi.id).usesLeft,2);assert.equal(at(s.unrelated.id).expended,false);assert.equal(s.r.at('hero').usage.pools?.pp,4);replay(s);
});
