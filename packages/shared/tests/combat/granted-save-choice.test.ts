import fs from 'node:fs';
import {compilePcPower} from '../../src/combat/compilePcPower.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup,PcSetup} from '../../src/combat/types.js';
function setupCase(ally=false,automatic=false){
 const setup:EncounterSetup={seed:42,battlefield:arena(20,20),options:{mode:'table',exploration:false,autoRolls:{initiative:false,saves:true},autoPlayerReactions:automatic},combatants:[pc('hero',{controller:'player:u',initiativeBonus:30,pos:{x:3,y:3,elev:0},powers:[power({id:'aid',name:'Granted save',action:'minor',usage:{kind:'encounter'},area:ally?{kind:'ranged',range:5}:{kind:'personal'},targets:{count:'one',filter:'creature'},effect:[{kind:'save',bonus:2,who:ally?'target':'self',against:'any'},{kind:'heal',tempHp:7,who:'self'}]})]}),pc('ally',{controller:'player:v',initiativeBonus:20,pos:{x:4,y:3,elev:0}}),monster('foe',{initiativeBonus:0,pos:{x:15,y:15,elev:0}})]};
 const target=ally?'ally':'hero';(setup.combatants[ally?1:0] as PcSetup).conditions=[{kind:'slowed',duration:{kind:'saveEnds'}},{kind:'weakened',duration:{kind:'saveEnds'}}];
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'aid',targetIds:[target]});return {r,setup,target};
}
function choice(r:ReturnType<typeof runner>){const d=r.state.pendingDecisions.find(d=>d.kind==='savePrompt');assert.ok(d&&d.kind==='savePrompt');return d;}
function replay(r:ReturnType<typeof runner>,setup:EncounterSetup){const x=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(x.rejected,[]);assert.deepEqual(x.state,r.state);}
for(const ally of [false,true])test(`granted save chooses the second effect and resumes once; ally=${ally}`,()=>{
 const {r,setup,target}=setupCase(ally);const d=choice(r);assert.equal(d.forId,target);assert.equal(d.candidates?.length,2);assert.equal(r.at('hero').tempHp,0);assert.ok(r.state.suspended);assert.equal(r.at('hero').powers[0].expended,true);
 const effectId=r.at(target).conditions.find(c=>c.kind==='weakened')!.id;r.d20(8);r.do({type:'RollSave',actorId:target,effectId,decisionId:d.id});assert.deepEqual(r.at(target).conditions.map(c=>c.kind),['slowed']);assert.equal(r.at('hero').tempHp,7);assert.equal(r.state.suspended,null);assert.equal(r.state.pendingDecisions.length,0);assert.equal(r.log.filter(e=>e.body.type==='PowerUsed').length,1);replay(r,setup);
});
test('a failed granted save retains the chosen effect and resumes',()=>{
 const {r,setup}=setupCase();const d=choice(r);r.d20(1);r.do({type:'RollSave',actorId:'hero',effectId:d.candidates![1].effectId,decisionId:d.id});assert.equal(r.at('hero').conditions.length,2);assert.equal(r.at('hero').tempHp,7);replay(r,setup);
});
test('default resolution performs one granted save with its printed bonus',()=>{
 const {r,setup}=setupCase();const d=choice(r);r.d20(8);r.do({type:'ResolveDecision',actorId:'hero',decisionId:d.id,choice:'default'});assert.equal(r.at('hero').conditions.length,1);assert.equal(r.at('hero').tempHp,7);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);replay(r,setup);
});
test('pending save survives JSON restoration',()=>{
 const {r,setup}=setupCase();const d=choice(r);const restored=runner(JSON.parse(JSON.stringify(r.state)));const cmd={type:'RollSave' as const,actorId:'hero',effectId:d.candidates![1].effectId,decisionId:d.id};r.d20(8);restored.d20(8);r.do(cmd);restored.do(cmd);assert.deepEqual(restored.state,r.state);replay(r,setup);
});
test('another actor cannot resolve the recipient saving choice',()=>{
 const {r}=setupCase(true);const d=choice(r);assert.equal(r.check({type:'RollSave',actorId:'hero',effectId:d.effectId,decisionId:d.id}).legal,false);
});
test('an unoffered effect is rejected without resolving the prompt',()=>{
 const {r}=setupCase();const d=choice(r);assert.equal(r.check({type:'RollSave',actorId:'hero',effectId:'not-offered',decisionId:d.id}).legal,false);assert.equal(r.state.pendingDecisions.length,1);
});
test('a pending granted choice cannot be bypassed with a save-all command',()=>{
 const {r}=setupCase();assert.equal(r.check({type:'RollSave',actorId:'hero'}).legal,false);
});
test('automatic runs retain one automatic saving throw without a player window',()=>{
 const {r}=setupCase(false,true);assert.equal(r.state.pendingDecisions.length,0);assert.equal(r.at('hero').tempHp,7);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);
});

test('a shared group is one labeled choice and one save',()=>{
 const {setup}=setupCase();(setup.combatants[0] as PcSetup).conditions=[];
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'ApplyEffect',actorId:'host',targetId:'hero',effect:{kind:'saveGroup',conditions:['slowed','weakened']}});r.do({type:'ApplyEffect',actorId:'host',targetId:'hero',effect:{kind:'condition',condition:'immobilized',duration:'saveEnds'}});r.do({type:'UsePower',actorId:'hero',powerId:'aid'});
 const d=choice(r);assert.equal(d.candidates!.length,2);assert.match(d.candidates![0].label,/slowed/i);assert.match(d.candidates![0].label,/weakened/i);r.d20(8);r.do({type:'RollSave',actorId:'hero',effectId:d.candidates![0].effectId,decisionId:d.id});assert.deepEqual(r.at('hero').conditions.map(c=>c.kind),['immobilized']);assert.equal(r.log.filter(e=>e.body.type==='SaveRolled').length,1);replay(r,setup);
});
test('failure of a granted saving throw never advances an end-turn failure stage',()=>{
 const {setup}=setupCase();(setup.combatants[0] as PcSetup).conditions![0].duration={kind:'saveEnds',onFailedSave:[{kind:'condition',condition:'immobilized',duration:'saveEnds'}]};const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'aid'});const d=choice(r);r.d20(1);r.do({type:'RollSave',actorId:'hero',effectId:d.candidates![0].effectId,decisionId:d.id});assert.deepEqual(r.at('hero').conditions.map(c=>c.kind),['slowed','weakened']);replay(r,setup);
});

test('a chosen move preserves source keywords for following conditions',()=>{
 const {setup}=setupCase(true);const hero=setup.combatants[0] as PcSetup,ally=setup.combatants[1] as PcSetup;ally.conditions=[];ally.immune=['fear'];
 hero.powers=[power({id:'aid',name:'Fear movement',keywords:['fear'],action:'minor',area:{kind:'ranged',range:5},targets:{count:'one',filter:'creature'},effect:[{kind:'shift',who:'self',squares:1},{kind:'condition',condition:'slowed',duration:'saveEnds',who:'target'}]})];
 const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:'aid',targetIds:['ally']});const d=r.state.pendingDecisions.find(x=>x.kind==='moveDestination');assert.ok(d&&d.kind==='moveDestination');r.do({type:'ChooseMoveDestination',actorId:'hero',decisionId:d.id,cell:d.candidates[0]});assert.equal(r.at('ally').conditions.length,0);replay(r,setup);
});

test('Shake It Off compiles its Charisma bonus and offers the ally a saving choice',()=>{
 const entry=JSON.parse(fs.readFileSync(new URL('./fixtures/granted-save-choice.json',import.meta.url),'utf8'));const f=entry.source.fields;
 const c=compilePcPower({id:entry.id,name:entry.source.name,level:2,usage:f['Power Usage'],actionType:f['Action Type'],attackType:f['Attack Type'],rangeLine:f['Attack Type'],keywords:['Martial'],className:'Warlord',target:f.Target,effectLine:f.Effect,attackLine:null,hitLine:null,missLine:null,computedAttackBonus:null,computedDamageExpression:null,targetDefense:null},{level:2,abilities:{str:18,con:14,dex:12,int:10,wis:10,cha:18}});assert.deepEqual(c.notAutomated,[]);
 const {setup}=setupCase(true);setup.combatants[0].powers=[c.def];const r=runner(createEncounter(structuredClone(setup)));r.start();r.do({type:'UsePower',actorId:'hero',powerId:c.def.id,targetIds:['ally']});const d=choice(r);assert.equal(d.bonus,4);r.d20(6);r.do({type:'RollSave',actorId:'ally',effectId:d.candidates![1].effectId,decisionId:d.id});assert.deepEqual(r.at('ally').conditions.map(c=>c.kind),['slowed']);replay(r,setup);
});
