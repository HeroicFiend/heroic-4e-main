/** Parent-approved standing feature lifecycle contract; compiler classification is a separate lane. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {defenseWithTerms} from '../../src/combat/modifiers.js';
import {auraActive} from '../../src/combat/engine/effects.js';
import {arena,pc,monster,runner} from './harness.js';
import type {AuraDef,EncounterSetup} from '../../src/combat/types.js';
const source=JSON.parse(readFileSync(new URL('./fixtures/pass46-ally-aura.fixtures.json',import.meta.url),'utf8')).find((f:any)=>f.id==='ID_FMP_CLASS_FEATURE_1398');
assert.equal(source.text,'Any allies adjacent to you gain a +2 power bonus to all defenses.');
for(const standing of [false,true])test(`pass46 lifecycle: unconscious owner, standing=${standing}, startup and replay`,()=>{
 const aura:AuraDef & {occupancyKind?:'standing'}={id:'pass46-review-mode',label:source.name,radius:1,...(standing?{occupancyKind:'standing' as const}:{}),effects:{filter:'ally',whileInside:[{kind:'modifier',modifier:{source:source.name,applies:'defense',type:'power',value:2},duration:'encounter'}]}};
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'table',exploration:false,autoRolls:{initiative:false}},combatants:[
 pc('pass46-review-owner',{pos:{x:3,y:3,elev:0},auras:[aura],conditions:[{kind:'unconscious',duration:{kind:'permanent'}}],powers:[]}),
 pc('pass46-review-ally',{pos:{x:4,y:3,elev:0},initiativeBonus:30,powers:[]}),monster('pass46-review-enemy',{pos:{x:9,y:9,elev:0},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();const c=r.at('pass46-review-ally');
 assert.equal(defenseWithTerms(c,'ac',[]).value-c.defenses.ac,standing?2:0);
 r.state=JSON.parse(JSON.stringify(r.state));assert.deepEqual(replayEvents(setup,r.log,r.state.rngLog).state,r.state);
 const owner=structuredClone(r.at('pass46-review-owner'));
 owner.status.dead=true;assert.equal(auraActive(owner,aura),false,'dead boundary remains');
 owner.status.dead=false;owner.status.removed=true;assert.equal(auraActive(owner,aura),false,'removed boundary remains');
});

for(const standing of [false,true])test(`pass46 lifecycle: actual negative HP, dying and healing, standing=${standing}`,()=>{
 const aura:AuraDef={id:'pass46-review-dying',label:source.name,radius:1,...(standing?{occupancyKind:'standing' as const}:{}),effects:{filter:'ally',whileInside:[{kind:'modifier',modifier:{source:source.name,applies:'defense',type:'power',value:2},duration:'encounter'}]}};
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'table',exploration:false,autoRolls:{initiative:false}},combatants:[
 pc('pass46-review-owner',{maxHp:30,pos:{x:3,y:3,elev:0},auras:[aura],powers:[]}),
 pc('pass46-review-ally',{pos:{x:4,y:3,elev:0},initiativeBonus:30,powers:[]}),monster('pass46-review-enemy',{pos:{x:9,y:9,elev:0},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();
 const bonus=()=>{const c=r.at('pass46-review-ally');return defenseWithTerms(c,'ac',[]).value-c.defenses.ac;};
 assert.equal(bonus(),2);
 r.do({type:'ApplyEffect',actorId:'host',sourceId:'pass46-review-enemy',targetId:'pass46-review-owner',effect:{kind:'damage',damage:{flat:35,type:[]}}});
 assert.equal(r.at('pass46-review-owner').hp,-5);assert.equal(r.at('pass46-review-owner').status.dying,true);assert.equal(r.at('pass46-review-owner').status.dead,false);
 assert.ok(r.at('pass46-review-owner').conditions.some(c=>c.kind==='unconscious'));
 assert.equal(bonus(),standing?2:0,'true aura shuts down; approved literal standing feature remains');
 r.state=JSON.parse(JSON.stringify(r.state));
 r.do({type:'ApplyEffect',actorId:'host',sourceId:'pass46-review-ally',targetId:'pass46-review-owner',effect:{kind:'heal',amount:10}});
 assert.equal(r.at('pass46-review-owner').hp,10);assert.equal(r.at('pass46-review-owner').status.dying,false);assert.equal(r.at('pass46-review-owner').conditions.some(c=>c.kind==='unconscious'),false);
 if(standing)assert.equal(bonus(),2,'standing benefit survives recovery without duplication');
 const rep=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(rep.rejected,[]);assert.deepEqual(rep.state,r.state);
});
