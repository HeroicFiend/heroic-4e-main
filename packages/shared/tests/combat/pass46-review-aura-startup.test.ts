/** Independent startup regression; printed Bolstering Sigil, hand-built runtime binding. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {defenseWithTerms} from '../../src/combat/modifiers.js';
import {arena,pc,monster,runner} from './harness.js';
import type {AuraDef,EncounterSetup} from '../../src/combat/types.js';
const source=JSON.parse(readFileSync(new URL('./fixtures/pass46-ally-aura.fixtures.json',import.meta.url),'utf8')).find((f:any)=>f.id==='ID_FMP_CLASS_FEATURE_1398');
assert.equal(source.sourceHash,'90ecd38d1e57d7876f0724d72de803cdd134501e2eb9b04feaab75e8ad9beac3');
assert.equal(source.text,'Any allies adjacent to you gain a +2 power bonus to all defenses.');
const aura:AuraDef={id:'pass46-review-sigil',label:source.name,radius:1,effects:{filter:'ally',whileInside:[{kind:'modifier',modifier:{source:source.name,applies:'defense',type:'power',value:2},duration:'encounter'}]}};
for(const mode of ['combat','exploration','alerted exploration'] as const)test(`pass46 independent aura startup: ${mode}, recipients and JSON/replay`,()=>{
 const setup:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:mode!=='combat',autoRolls:{initiative:false}},combatants:[
 pc('pass46-review-owner',{initiativeBonus:20,pos:{x:3,y:3,elev:0},auras:[aura],powers:[]}),
 pc('pass46-review-ally',{initiativeBonus:30,pos:{x:4,y:3,elev:0},powers:[]}),
 pc('pass46-review-outside',{pos:{x:5,y:3,elev:0},powers:[]}),
 monster('pass46-review-enemy',{pos:{x:3,y:4,elev:0},alerted:mode!=='exploration',powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();
 const check=()=>{for(const id of ['pass46-review-owner','pass46-review-ally','pass46-review-outside','pass46-review-enemy']){
  const c=r.at(id);for(const d of ['ac','fort','ref','will'] as const)assert.equal(defenseWithTerms(c,d,[]).value-c.defenses[d],id==='pass46-review-ally'?2:0,`${id} ${d}`);
 }};
 check();const before=r.at('pass46-review-ally').conditions.length;
 r.state=JSON.parse(JSON.stringify(r.state));
 if(mode==='exploration'){
  assert.equal(r.state.phase,'exploration');
  r.do({type:'Alert',actorId:'host',combatantIds:['pass46-review-enemy'],reason:'manual'});
 }
 check();assert.equal(r.state.phase,'combat');assert.equal(r.at('pass46-review-ally').conditions.length,before,'combat initialization must not duplicate occupancy');
 const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.rejected,[]);assert.deepEqual(replay.state,r.state);
});
