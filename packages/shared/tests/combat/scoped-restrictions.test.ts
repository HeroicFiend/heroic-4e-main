import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseEffectText} from '../../src/combat/effectText.js';
import {canTakeOpportunityAction} from '../../src/combat/conditions.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {Effect,EncounterSetup} from '../../src/combat/types.js';
for(const [text,against,kinds] of [
 ['The target cannot attack you until the end of your next turn.','source',undefined],
 ['The target cannot make melee attacks until the end of your next turn.',undefined,['melee']],
 ['The target cannot make ranged attacks until the end of your next turn.',undefined,['ranged']],
 ['The target cannot attack until the end of your next turn.',undefined,undefined],
] as Array<[string,string|undefined,string[]|undefined]>)test(`restriction retains its scope: ${text}`,()=>{
 const c=parseEffectText(text,{who:'hit'});assert.deepEqual(c.notAutomated,[]);const e=c.effects[0];assert.ok(e?.kind==='restrict');assert.equal(e.against,against);assert.deepEqual(e.attackKinds,kinds);
});
for(const text of ['The target cannot attack you unless you attack it (save ends).','The target cannot attack a bloodied enemy until the end of your next turn.'])test(`unknown attack restriction is not made global: ${text}`,()=>{const c=parseEffectText(text,{who:'hit'});assert.equal(c.effects.some(e=>e.kind==='restrict'&&e.forbids.includes('attacks')),false);assert.ok(c.notAutomated.length);});
function setup(effect:Effect){
 const melee=power({id:'melee',name:'Melee',area:{kind:'melee',reach:2},attack:{kind:'melee',vs:'ac',bonus:20},hit:[{kind:'damage',damage:{flat:5,type:[]}}]});const ranged=power({...melee,id:'ranged',name:'Ranged',area:{kind:'ranged',range:10},attack:{kind:'ranged',vs:'ac',bonus:20}});
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,pos:{x:3,y:3,elev:0},maxHp:100}),pc('ally',{initiativeBonus:10,pos:{x:3,y:5,elev:0},maxHp:100}),monster('foe',{initiativeBonus:20,pos:{x:5,y:4,elev:0},powers:[melee,ranged]})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect});r.endTurn();return {s,r};
}
test('cannot attack the source still allows another target',()=>{
 const effect=parseEffectText('The target cannot attack you until the end of your next turn.',{who:'hit'}).effects[0];const {s,r}=setup(effect);assert.equal(r.check({type:'UsePower',actorId:'foe',powerId:'melee',targetIds:['hero']}).legal,false);assert.equal(r.check({type:'UsePower',actorId:'foe',powerId:'melee',targetIds:['ally']}).legal,true);r.d20(10);r.do({type:'UsePower',actorId:'foe',powerId:'melee',targetIds:['ally']});assert.equal(r.at('ally').hp,95);assert.equal(r.at('hero').hp,100);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
for(const blocked of ['melee','ranged'])test(`only ${blocked} attacks are forbidden`,()=>{
 const effect=parseEffectText(`The target cannot make ${blocked} attacks until the end of your next turn.`,{who:'hit'}).effects[0];const {s,r}=setup(effect);for(const kind of ['melee','ranged'])assert.equal(r.check({type:'UsePower',actorId:'foe',powerId:kind,targetIds:['ally']}).legal,kind!==blocked);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
test('source-specific restriction expires at its actual clock',()=>{
 const {r}=setup({kind:'restrict',forbids:['attacks'],against:'source',duration:'eont',who:'target'});r.endTurn();r.endTurn();r.endTurn();assert.equal(r.at('foe').conditions.some(c=>c.kind==='restricted'),false);assert.equal(r.check({type:'UsePower',actorId:'foe',powerId:'melee',targetIds:['hero']}).legal,true);
});

for(const text of ['The target cannot make opportunity attacks against your allies until the end of your next turn.','The target cannot make opportunity attacks against you unless you attack it (save ends).'])test(`unknown opportunity qualifier stays manual: ${text}`,()=>{const c=parseEffectText(text,{who:'hit'});assert.equal(c.effects.some(e=>e.kind==='condition'&&e.condition==='noOpportunityActions'),false);assert.ok(c.notAutomated.length);});
for(const noun of ['attacks','actions'])test(`opportunity ${noun} restriction retains owner and action scope`,()=>{
 const parsed=parseEffectText(`The target cannot make opportunity ${noun} against you until the end of your next turn.`,{who:'hit'});assert.deepEqual(parsed.notAutomated,[]);const {s,r}=setup(parsed.effects[0]);const foe=r.at('foe');assert.equal(canTakeOpportunityAction(foe,'hero',true),false);assert.equal(canTakeOpportunityAction(foe,'ally',true),true);assert.equal(canTakeOpportunityAction(foe,'hero',false),noun==='attacks');assert.equal(canTakeOpportunityAction(foe,undefined,false),true);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
test('two independent opportunity blockers retain both protected creatures',()=>{const effect=parseEffectText('The target cannot make opportunity attacks against you until the end of your next turn.',{who:'hit'}).effects[0];const {s,r}=setup(effect);r.do({type:'ApplyEffect',actorId:'host',sourceId:'ally',targetId:'foe',effect});assert.equal(r.at('foe').conditions.filter(c=>c.kind==='noOpportunityActions').length,2);assert.equal(canTakeOpportunityAction(r.at('foe'),'hero'),false);assert.equal(canTakeOpportunityAction(r.at('foe'),'ally'),false);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);});
for(const protectedMover of [true,false])test(`movement provocation honors opportunity scope: protected=${protectedMover}`,()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,pos:{x:3,y:3,elev:0},maxHp:100}),pc('ally',{initiativeBonus:10,pos:{x:8,y:8,elev:0}}),monster('foe',{initiativeBonus:20,pos:{x:4,y:3,elev:0},powers:[power({id:'bite',name:'Bite',basic:'melee',attack:{kind:'melee',vs:'ac',bonus:20},hit:[{kind:'damage',damage:{flat:5,type:[]}}]})]})]};const r=runner(createEncounter(structuredClone(s)));r.start();const effect=parseEffectText('The target cannot make opportunity attacks against you until the end of your next turn.',{who:'hit'}).effects[0];r.do({type:'ApplyEffect',actorId:'host',sourceId:protectedMover?'hero':'ally',targetId:'foe',effect});r.d20(10);const events=r.do({type:'Move',actorId:'hero',mode:'walk',path:[{x:2,y:3}]});assert.equal(events.some(e=>e.body.type==='OAProvoked'),!protectedMover);assert.deepEqual(replayEvents(s,r.log,r.state.rngLog).state,r.state);
});
