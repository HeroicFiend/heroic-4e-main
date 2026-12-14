/** Local glossary 344 (RC308 aura), 543 (RC313 LoE); pinned Indomitable Courage. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {evaluateModifiers} from '../../src/combat/modifiers.js';
import {buildTerrain,hasLineOfEffect} from '../../src/combat/geometry.js';
import {arena,pc,monster,runner} from './harness.js';
import type {AuraDef,EncounterSetup} from '../../src/combat/types.js';
const source=JSON.parse(readFileSync(new URL('./fixtures/pass46-ally-aura.fixtures.json',import.meta.url),'utf8')).find((f:any)=>f.id==='ID_FMP_CLASS_FEATURE_1790');
assert.equal(source.sourceHash,'2e55e042597624796e73f021296dbaeb038b5220f0b2b4530c92f471fb976805');
assert.equal(source.text,'You are immune to fear effects. In addition, you and any allies within 5 squares of you gain a +1 bonus to saving throws.');
// Independent hand-built binding isolates geometry from the compiler; fear immunity is outside these assertions.
const aura:AuraDef={id:'pass46-review-courage',label:source.name,radius:5,effects:{filter:'allyOrSelf',whileInside:[{kind:'modifier',modifier:{source:source.name,applies:'save',type:'untyped',value:1},duration:'encounter'}]}};
function scenario(blocked=true){
 const setup:EncounterSetup={seed:42,battlefield:arena(14,14,{blocked:['5,3']}),options:{mode:'table',exploration:false,autoRolls:{initiative:false}},combatants:[
 pc('pass46-review-owner',{pos:{x:3,y:3,elev:0},auras:[aura],powers:[]}),
 pc('pass46-review-ally',{pos:blocked?{x:7,y:3,elev:0}:{x:3,y:5,elev:0},speed:12,initiativeBonus:30,powers:[]}),
 monster('pass46-review-enemy',{pos:{x:11,y:11,elev:0},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {r,setup};
}
function bonus(s:ReturnType<typeof scenario>,id='pass46-review-ally'){
 return evaluateModifiers('save',{state:s.r.state,terrain:buildTerrain(s.r.state.battlefield,s.r.state.zones),attacker:s.r.at(id),target:null,power:null,attackKind:null,weapon:null,charging:false,isOpportunityAttack:false,ca:false,flanking:false,effectKeywords:['slowed']},undefined).total;
}
function loe(s:ReturnType<typeof scenario>){return hasLineOfEffect(buildTerrain(s.r.state.battlefield,s.r.state.zones),s.r.at('pass46-review-owner').pos,s.r.at('pass46-review-ally').pos,1);}
function replay(s:ReturnType<typeof scenario>){const rep=replayEvents(s.setup,s.r.log,s.r.state.rngLog);assert.deepEqual(rep.rejected,[]);assert.deepEqual(rep.state,s.r.state);}
test('pass46 aura LoE: initial solid wall excludes ally, includes owner',()=>{
 const s=scenario();assert.equal(loe(s),false);assert.equal(bonus(s),0);assert.equal(bonus(s,'pass46-review-owner'),1);replay(s);
});
test('pass46 aura LoE: moving clear grants, moving behind wall expires, JSON replay',()=>{
 const s=scenario();
 s.r.do({type:'Move',actorId:'pass46-review-ally',mode:'walk',path:[{x:7,y:4},{x:7,y:5},{x:6,y:5},{x:5,y:5},{x:4,y:5},{x:3,y:5}]});
 assert.equal(loe(s),true);assert.equal(bonus(s),1);
 s.r.endTurn();s.r.untilTurn('pass46-review-ally');s.r.state=JSON.parse(JSON.stringify(s.r.state));
 s.r.do({type:'Move',actorId:'pass46-review-ally',mode:'walk',path:[{x:4,y:5},{x:5,y:5},{x:6,y:5},{x:7,y:5},{x:7,y:4},{x:7,y:3}]});
 assert.equal(loe(s),false);assert.equal(bonus(s),0);replay(s);
});
test('pass46 aura LoE: removing owner immediately expires ally benefit',()=>{
 const s=scenario(false);assert.equal(bonus(s),1);
 s.r.do({type:'RemoveCombatant',actorId:'host',combatantId:'pass46-review-owner'});
 assert.equal(bonus(s),0);replay(s);
});
