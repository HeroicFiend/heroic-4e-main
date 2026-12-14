import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {arena,pc,monster,power,runner} from './harness.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {compileItem} from '../../src/combat/compileItemPower.js';
import {compileMonster,monsterPrePass} from '../../src/combat/compileMonster.js';
import {parseEffectText,expandCoordinatedMoveConditions} from '../../src/combat/effectText.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import type {PowerDef,EncounterSetup} from '../../src/combat/types.js';
const fixtures=JSON.parse(fs.readFileSync(new URL('./fixtures/common-effects-pass1.json',import.meta.url),'utf8'));
const ctx={level:25,abilities:{str:18,con:16,dex:14,int:12,wis:10,cha:8}};
function setupFor(def:PowerDef,count:'one'|'two'='one'){
 const strike=power({id:'strike',name:'Test attack',action:'standard',area:{kind:'closeBurst',size:3},targets:{count,filter:'creature'},attack:{bonus:100,vs:'ac',kind:'close'},hit:[{kind:'damage',damage:{flat:9,type:[]}}]});
 const counter=power({id:'counter',name:'Counterattack',attack:{bonus:100,vs:'ac',kind:'melee'},area:{kind:'melee',reach:2},hit:[{kind:'damage',damage:{flat:9,type:[]}}]});
 const setup:EncounterSetup={seed:42,battlefield:arena(20,20),combatants:[
  pc('hero',{level:25,controller:'player:u',initiativeBonus:30,maxHp:200,pos:{x:6,y:6,elev:0},powers:[def,strike]}),
  pc('ally',{initiativeBonus:20,maxHp:200,pos:{x:6,y:7,elev:0},powers:[{...strike,targets:{...strike.targets,count:'one'}}]}),
  monster('foe',{initiativeBonus:10,maxHp:200,pos:{x:7,y:6,elev:0},powers:[counter]}),
  monster('other',{initiativeBonus:0,maxHp:200,pos:{x:8,y:7,elev:0}}),
 ],options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true,deathSaves:true,recharge:true},knockOutPolicy:'kill',reactionWindowMs:0}};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {r,setup};
}
const has=(r:ReturnType<typeof runner>,id:string,kind:string)=>r.at(id).conditions.some(c=>c.kind===kind);
function replay(r:ReturnType<typeof runner>,setup:EncounterSetup){const result=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(result.state,r.state);assert.deepEqual(result.rejected,[]);assert.equal(result.rolls.used,result.rolls.recorded);}

for(const item of fixtures.items)test(`${item.name}: activation, hit, damage reduction, daily usage and replay`,()=>{
 const c=compileItem(item,ctx);assert.deepEqual(c.notAutomated,[]);assert.equal(c.powers.length,1);
 const def=c.powers[0].def;assert.equal(def.usage.kind,'itemDaily');assert.equal(def.action,'minor');
 const {r,setup}=setupFor(def);r.do({type:'UsePower',actorId:'hero',powerId:def.id});
 for(const id of ['hero','ally','foe','other'])assert.equal(has(r,id,'weakened'),false,'activation does not apply a hit condition');
 assert.equal(r.at('hero').actions.minor,0);assert.equal(r.at('hero').powers.find(p=>p.def.id===def.id)!.expended,true);
 r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['foe']});
 assert.equal(has(r,'foe','weakened'),true);assert.equal(has(r,'hero','weakened'),false);
 const applied=r.log.filter(e=>e.body.type==='ConditionApplied'&&e.body.kind==='weakened');assert.equal(applied.length,1,'one condition application per hit');
 assert.ok(r.log.findIndex(e=>e.body.type==='DamageApplied')<r.log.findIndex(e=>e.body.type==='ConditionApplied'&&e.body.kind==='weakened'),'condition follows resolved damage');
 r.endTurn();r.untilTurn('foe');r.d20(15);const hp=r.at('hero').hp;r.do({type:'Attack',actorId:'foe',powerId:'counter',targetIds:['hero']});
 assert.equal(r.at('hero').hp,hp-4,'weakened halves nine damage, rounded down');
 replay(r,setup);
});
const itemDef=compileItem(fixtures.items[0],ctx).powers[0].def;
test('timed hit grant: misses and another attacker do not apply it; every actual target does',()=>{
 const {r,setup}=setupFor(itemDef,'two');r.do({type:'UsePower',actorId:'hero',powerId:itemDef.id});
 r.d20(1,15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['foe','other']});
 assert.equal(has(r,'foe','weakened'),false);assert.equal(has(r,'other','weakened'),true);
 r.endTurn();r.d20(15);r.do({type:'Attack',actorId:'ally',powerId:'strike',targetIds:['foe']});
 assert.equal(has(r,'foe','weakened'),false);replay(r,setup);
});
test('grant expires at the end of the user next turn; save-ends condition has its own clock',()=>{
 const {r,setup}=setupFor(itemDef);r.do({type:'UsePower',actorId:'hero',powerId:itemDef.id});r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['foe']});
 r.d20(1);r.endTurn();r.untilTurn('hero');r.endTurn();
 assert.equal(has(r,'foe','weakened'),true,'ending grant does not end target condition');
 r.d20(1);r.untilTurn('hero');r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['other']});
 assert.equal(has(r,'other','weakened'),false,'expired grant cannot affect another target');
 replay(r,setup);
});
for(const [verb,kind] of [['pushed','push'],['pulled','pull'],['slid','slide']] as const)for(const condition of ['knocked prone','dazed (save ends)','weakened until the end of your next turn'])test(`${verb} then ${condition}: both effects keep the target`,()=>{
 const text=`The target is ${verb} 1 square and ${condition}.`;
 const pre=monsterPrePass(text,{actorName:'Source monster',keywords:[],siblings:[],who:'hit'});
 const parsed=parseEffectText(pre.rest,{actorName:'Source monster',who:'hit'});assert.deepEqual(parsed.notAutomated,[]);
 assert.equal(parsed.effects.length,2);assert.deepEqual(parsed.effects[0],{kind:'forcedMove',move:kind,squares:1,who:'target'});
 assert.equal('who' in parsed.effects[1]&&parsed.effects[1].who,'target');
 assert.equal(parsed.effects[1].kind,condition==='knocked prone'?'knockProne':'condition');
});
for(const spec of [{id:'sheepy_monster_monster44',power:'Gore',condition:'prone'},{id:'sheepy_monster_monster1098',power:'Slam',condition:'dazed'}])for(const hit of [false,true])test(`${spec.power}: real monster source through command execution (${hit?'hit':'miss'})`,()=>{
 const entry=fixtures.monsters.find((m:any)=>m.id===spec.id);const m=parseCompendiumMonster(entry.source)!;const c=compileMonster(m);const def=c.powers.find(p=>p.name===spec.power)!;assert.ok(def);assert.deepEqual(def.notAutomated??[],[]);
 const {setup}=setupFor(itemDef);setup.combatants[0].powers=[def];
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.d20(hit?15:1);r.do({type:'Attack',actorId:'hero',powerId:def.id,targetIds:['foe']});
 assert.equal(has(r,'foe',spec.condition),hit);assert.equal(has(r,'hero',spec.condition),false);
 if(hit)assert.notDeepEqual(r.at('foe').pos,{x:7,y:6,elev:0});else assert.deepEqual(r.at('foe').pos,{x:7,y:6,elev:0});
 replay(r,setup);
});
test('normalization leaves negation, choices and unknown restrictions untouched',()=>{
 for(const text of ['The target is not pushed 1 square and knocked prone.','The target is pushed 1 square or knocked prone.','You are slid 1 square and dazed (save ends).','The target is pushed 2 squares and knocked prone if the attack hits its Fortitude.','The target is pulled 3 squares and marked by the perceptor until the end of its next turn.'])assert.equal(expandCoordinatedMoveConditions(text),text);
 const p=parseEffectText('Until the end of your next turn, your attacks also weaken any targets they hit only in moonlight (save ends).',{who:'effect'});assert.ok(p.notAutomated.length);
});

test('a hit turned into a miss never applies the resolved-hit rider',()=>{
 const {setup}=setupFor(itemDef);const foe=setup.combatants.find(c=>c.id==='foe')!;
 assert.equal(foe.kind,'monster');if(foe.kind==='monster')foe.passives={triggers:[{when:'hit',who:'enemy',actionCost:'immediateInterrupt',label:'Deflect',interruptEffect:'turnHitToMiss',then:{}}]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:itemDef.id});r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['foe']});
 assert.equal(has(r,'foe','weakened'),false);assert.equal(r.at('foe').hp,200);replay(r,setup);
});
test('a successful save ends the condition; another hit during the grant reapplies it',()=>{
 const {r,setup}=setupFor(itemDef);r.do({type:'UsePower',actorId:'hero',powerId:itemDef.id});r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['foe']});
 r.endTurn();r.untilTurn('foe');r.d20(20);r.endTurn();assert.equal(has(r,'foe','weakened'),false);
 r.untilTurn('hero');r.d20(15);r.do({type:'Attack',actorId:'hero',powerId:'strike',targetIds:['foe']});assert.equal(has(r,'foe','weakened'),true);replay(r,setup);
});
