import {parseEffectText} from '../../src/combat/effectText.js';
import fs from 'node:fs';
import {compileMonster} from '../../src/combat/compileMonster.js';
import {parseCompendiumMonster} from '../../../client/src/utils/compendiumMonster.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
function reachGrab(immune=false){
 const p=power({id:'tentacle',name:'Reach grab',action:'standard',area:{kind:'melee',reach:3},attack:{vs:'ac',bonus:20,kind:'melee'},hit:[{kind:'grab',who:'target'}]});
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[monster('foe',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,...(immune?{immune:['grabbed']}:{}),pos:{x:6,y:3,elev:0}})]};
 const r=runner(createEncounter(structuredClone(s)));r.start();r.d20(15);r.do({type:'UsePower',actorId:'foe',powerId:p.id,targetIds:['hero']});return {r,s};
}
test('reach-power grab applies at range3 despite creature default reach1, and replays',()=>{
 const {r,s}=reachGrab();assert.equal(r.at('hero').conditions.find(c=>c.kind==='grabbed')?.data?.grabRange,3);assert.deepEqual(r.at('foe').status.grabbing,['hero']);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
for(const [move,held] of [['pull',true],['push',false]] as const)test(`${move} grabber: hold inside range, release outside`,()=>{
 const {r,s}=reachGrab();r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'forcedMove',move,squares:1}});
 assert.equal(r.at('foe').pos.x,move==='pull'?4:2);assert.equal(r.at('hero').conditions.some(c=>c.kind==='grabbed'),held);assert.equal(r.at('foe').status.grabbing.includes('hero'),held);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
for(const condition of ['dazed','stunned'] as const)test(`${condition} grabber follows RC231 action prohibition`,()=>{
 const {r}=reachGrab();r.do({type:'ApplyEffect',actorId:'host',targetId:'foe',effect:{kind:'condition',condition,duration:'permanent'}});
 r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'forcedMove',move:'pull',squares:1}});
 assert.equal(r.at('hero').conditions.some(c=>c.kind==='grabbed'),condition==='dazed');
});
test('immunity to grabbed creates no phantom holding relationship',()=>{const {r}=reachGrab(true);assert.equal(r.at('hero').conditions.some(c=>c.kind==='grabbed'),false);assert.deepEqual(r.at('foe').status.grabbing,[]);});
const positions=[{x:2,y:2},{x:3,y:2},{x:4,y:2},{x:2,y:3},{x:4,y:3},{x:2,y:4}];
for(const n of [2,3,6])for(const success of [false,true])test(`escape ${n} grabbers with ${success?'successful':'failed'} check`,()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,skills:{Acrobatics:10},pos:{x:3,y:3,elev:0}}),...positions.slice(0,n).map((pos,i)=>monster(`g${i}`,{initiativeBonus:i,defenses:{ac:10,fort:10,ref:11+i,will:10},pos:{...pos,elev:0}}))]};
 const r=runner(createEncounter(structuredClone(s)));r.start();for(let i=0;i<n;i++)r.do({type:'ApplyEffect',actorId:'host',sourceId:`g${i}`,targetId:'hero',effect:{kind:'grab'}});
 assert.equal(r.at('hero').conditions.filter(c=>c.kind==='grabbed').length,n);const dc=10+n+Math.min(8,2*(n-1));r.d20(dc-10-(success?0:1));const events=r.do({type:'EscapeGrab',actorId:'hero',skill:'acrobatics'});const event=events.find(e=>e.body.type==='GrabEscaped')!.body;assert.equal(event.type,'GrabEscaped');if(event.type==='GrabEscaped'){assert.equal(event.dc,dc);assert.equal(event.success,success);}assert.equal(r.at('hero').conditions.filter(c=>c.kind==='grabbed').length,success?0:n);for(let i=0;i<n;i++)assert.equal(r.at(`g${i}`).status.grabbing.includes('hero'),!success);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});

test('canonical Astral Dreadnought Pincer Claw grabs at its printed reach',()=>{
 const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/astral-dreadnought.json',import.meta.url),'utf8'));const p=compileMonster(parseCompendiumMonster(fixture.source)!).powers.find(p=>p.name==='Pincer Claw')!;
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true}},combatants:[monster('foe',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),pc('hero',{initiativeBonus:10,maxHp:100,pos:{x:6,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.d20(15);r.do({type:'UsePower',actorId:'foe',powerId:p.id,targetIds:['hero']});assert.equal(r.at('hero').conditions.find(c=>c.kind==='grabbed')?.data?.grabRange,3);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});
test('escape uses printed Athletics DC and ends grab aftereffects',()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,skills:{Athletics:5},pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,pos:{x:4,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'ApplyEffect',actorId:'host',sourceId:'foe',targetId:'hero',effect:{kind:'grab',escapeVs:{acrobatics:22,athletics:17},until:{kind:'whileGrabbed',byId:'foe',aftereffect:[{kind:'condition',condition:'slowed',duration:'saveEnds',who:'target'}]}}});r.d20(12);const events=r.do({type:'EscapeGrab',actorId:'hero',skill:'athletics'});const e=events.find(e=>e.body.type==='GrabEscaped')!.body;if(e.type==='GrabEscaped')assert.equal(e.dc,17);assert.equal(r.at('hero').conditions.some(c=>c.kind==='grabbed'),false);assert.equal(r.at('hero').conditions.some(c=>c.kind==='slowed'),true);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});

for(const defer of [false,true])test(`successful escape offers a free optional shift (${defer?'decline':'take'})`,()=>{
 const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'table',exploration:false,autoPlayerReactions:false,autoRolls:{initiative:false,saves:true}},combatants:[pc('hero',{initiativeBonus:30,skills:{Acrobatics:10},pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,pos:{x:4,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();r.do({type:'ApplyEffect',actorId:'host',sourceId:'foe',targetId:'hero',effect:{kind:'grab'}});r.d20(15);r.do({type:'EscapeGrab',actorId:'hero',skill:'acrobatics'});const d=r.state.pendingDecisions.find(d=>d.kind==='moveDestination');assert.ok(d&&d.kind==='moveDestination');assert.equal(d.canDefer,true);const actions=structuredClone(r.at('hero').actions);const cell=d.candidates.find(c=>c.x===2&&c.y===3)!;assert.ok(cell);r.do({type:'ChooseMoveDestination',actorId:'hero',decisionId:d.id,...(defer?{defer:true}:{cell})});assert.equal(r.at('hero').pos.x,defer?3:2);assert.deepEqual(r.at('hero').actions,actions);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});

test('printed until-escape grab duration maps to the existing grab lifecycle',()=>{
 const c=parseEffectText('The target is grabbed (until escape).',{who:'hit'});assert.deepEqual(c.notAutomated,[]);assert.deepEqual(c.effects,[{kind:'grab',who:'target'}]);
});
test('additional unknown escape qualifications remain visible',()=>{
 const c=parseEffectText('The target is grabbed (until escape using a special ritual).',{who:'hit'});assert.ok(c.notAutomated.length);
});
