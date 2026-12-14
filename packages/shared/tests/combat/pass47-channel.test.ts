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
function scene(withProvider=true,withChannel=true){
 const a=compile(FORTUNE),b=compile(TURN),item=source('ID_FMP_MAGIC_ITEM_2010');
 const c=compileItem({id:item.id,name:item.name,fields:item.fields,level:item.level,enhancement:2,category:item.category},ctx);
 const itemPower=c.powers.find(p=>p.def.effect.some(e=>e.kind==='extraUse'))!.def;assert.ok(itemPower);
 const f=source('ID_FMP_CLASS_FEATURE_324');
 const provider=compileFeature({id:f.id,name:f.name,kind:'classFeature',text:f.description},ctx);
 const unrelated=power({id:'pass47-other',name:'Independent encounter utility',action:'minor',usage:{kind:'encounter'},area:{kind:'personal'}});
 const setup:EncounterSetup={seed:47,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false},autoPlayerReactions:true},combatants:[
 pc('hero',{initiativeBonus:30,level:9,abilities:ctx.abilities,className:'cleric',powers:[...(withChannel?[a.def,b.def]:[]),itemPower,unrelated],
 ...(withProvider?{features:provider.features,modifiers:provider.modifiers,triggers:provider.triggers,auras:provider.auras}: {})}),
 monster('undead',{initiativeBonus:0,pos:{x:3,y:2,elev:0},maxHp:100,creatureType:['undead'],powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {a,b,itemPower,provider,unrelated,setup,r};
}
function replay(s:ReturnType<typeof scene>){
 const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog),commands=s.r.log.map(e=>e.body).filter(e=>e.type==='CommandExecuted'||e.type==='CommandRejected');
 assert.deepEqual(rep.rejected,commands.flatMap((e,index)=>e.type==='CommandRejected'?[{index,command:e.command,reasons:e.reasons}]:[]));
 assert.deepEqual(rep.state,s.r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);
}
const use=(s:ReturnType<typeof scene>,id:string)=>s.r.do({type:'UsePower',actorId:'hero',powerId:id});
const turn=(s:ReturnType<typeof scene>)=>{s.r.endTurn();s.r.untilTurn('hero');};
for(const id of [FORTUNE,TURN,'ID_FMP_POWER_8199','ID_FMP_POWER_3612'])test(`canonical keyword binds shared pool without renaming ${id}`,()=>{
 const c=compile(id);assert.equal(c.def.name,source(id).name);assert.deepEqual(c.def.usage,{kind:'encounter',uses:1,pool:'channel divinity'});
});
for(const provider of [false,true])test(`different canonical power is rejected after first use, provider=${provider}, replay`,()=>{
 const s=scene(provider);assert.equal(s.provider.overrideKey,'channelDivinity');use(s,s.a.def.id);turn(s);
 const result=s.r.tryDo({type:'UsePower',actorId:'hero',powerId:s.b.def.id,targetIds:['undead']});replay(s);
 assert.equal(result.legality.legal,false);assert.match(result.legality.reasons.join(' '),/pool|use|expended/i);
 assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],0);
});
test('shared budget does not consume an unrelated encounter power',()=>{
 const s=scene();use(s,s.a.def.id);use(s,s.unrelated.id);replay(s);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.unrelated.id)?.expended,true);
});
test('short rest preserves daily item expenditure after its extra use is granted',()=>{
 const s=scene();use(s,s.a.def.id);use(s,s.itemPower.id);
 s.r.do({type:'EndEncounter',actorId:'host',outcome:'manual'});s.r.do({type:'ShortRest',actorId:'host'});replay(s);
 assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],1);
 assert.equal(s.r.at('hero').powers.find(p=>p.def.id===s.itemPower.id)?.expended,true);
});
test('Crusader source power grants exactly one extra shared use and replays',()=>{
 const s=scene();use(s,s.a.def.id);use(s,s.itemPower.id);
 assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],1);
 turn(s);s.r.d20(1);s.r.die(10,4);s.r.do({type:'UsePower',actorId:'hero',powerId:s.b.def.id,targetIds:['undead']});
 assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],0);turn(s);
 const rejected=s.r.tryDo({type:'UsePower',actorId:'hero',powerId:s.a.def.id});replay(s);assert.equal(rejected.legality.legal,false);
});
test('extra use cannot fabricate a missing Channel Divinity pool',()=>{
 const s=scene(false,false);const events=use(s,s.itemPower.id);replay(s);
 assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],undefined);
 assert.ok(events.some(e=>e.body.type==='NotAutomated'));
});
test('legacy prefixed names still bind without keyword',()=>assert.equal((compile(FORTUNE,{name:'Channel Divinity: legacy source',keywords:['Divine']}).def.usage as any).pool,'channel divinity'));
test('a mentioning name without keyword or prefix is not a grant',()=>assert.equal((compile(FORTUNE,{name:'Remember Channel Divinity',keywords:['Divine']}).def.usage as any).pool,undefined));
test('keyword substring is not the Channel Divinity keyword',()=>assert.equal((compile(FORTUNE,{keywords:['Not Channel Divinity']}).def.usage as any).pool,undefined));
test('daily non-encounter usage is not silently rewritten by keyword',()=>assert.equal(compile(FORTUNE,{usage:'Daily'}).def.usage.kind,'daily'));

test('explicit folded encounter-use budget survives pool binding',()=>{
 const c=compile(FORTUNE,{specialLine:'You can use this power twice per encounter.'});
 assert.deepEqual(c.def.usage,{kind:'encounter',uses:2,pool:'channel divinity'});
});

test('short rest refills a fully depleted canonical shared pool',()=>{
 const s=scene();use(s,s.a.def.id);assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],0);
 s.r.do({type:'EndEncounter',actorId:'host',outcome:'manual'});s.r.do({type:'ShortRest',actorId:'host'});replay(s);
 assert.equal(s.r.at('hero').usage.pools?.['channel divinity'],1);
});
