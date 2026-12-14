import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arena,pc,monster,power,runner} from './harness.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {parseEffectText} from '../../src/combat/effectText.js';
import type {EncounterSetup} from '../../src/combat/types.js';

// Armor of Sacrifice's daily healing sentence; its separate cost and at-will
// transfer power are deliberately not certified by these clause-level tests.
const source='One ally within 5 squares of you regains hit points as though he or she had spent a healing surge.';
for(const [text,count] of [[source,1],['The target regains hit points as though it had spent two healing surges.',2],['The target regains hit points as if it had spent a healing surge.',1]] as const){
 for(const remaining of [0,3])test(`${text} with ${remaining} surges: recipient value, no spending, replay`,()=>{
  const parsed=parseEffectText(text,{who:'effect'});
  assert.deepEqual(parsed.notAutomated,[]);
  const heal=parsed.effects.find(e=>e.kind==='heal');assert.ok(heal);assert.equal(heal.noSurgeSpent,true);
  const def=power({name:'Healing clause',action:'minor',area:{kind:'ranged',range:5},targets:{count:'one',filter:'ally'},effect:parsed.effects});
  const setup:EncounterSetup={options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false,saves:true,deathSaves:true,recharge:true},knockOutPolicy:'kill',reactionWindowMs:0},seed:42,battlefield:arena(),combatants:[pc('hero',{initiativeBonus:30,maxHp:100,hp:40,surgeValue:25,powers:[def],pos:{x:3,y:3,elev:0}}),pc('ally',{initiativeBonus:20,maxHp:80,hp:10,surgeValue:17,surges:remaining,pos:{x:4,y:3,elev:0}}),monster('foe',{initiativeBonus:-10,pos:{x:8,y:8,elev:0}})]};
  const r=runner(createEncounter(structuredClone(setup)));r.start();
  r.do({type:'UsePower',actorId:'hero',powerId:def.id,targetIds:['ally']});
  assert.equal(r.at('ally').hp,10+17*count);assert.equal(r.at('ally').surges,remaining);assert.equal(r.at('hero').hp,40);
  const replay=replayEvents(setup,r.log,r.state.rngLog);assert.deepEqual(replay.rejected,[]);assert.deepEqual(replay.state,r.state);
 });
}
test('unknown healing amount remains visible',()=>{
 const parsed=parseEffectText('The target regains hit points as though it had spent a healing surge, plus additional hit points equal to the level of the expended power.',{who:'effect'});
 assert.ok(parsed.notAutomated.some(n=>n.includes('expended power')));
});

for(const text of [
 'For each healing surge lost in this manner, one target regains hit points as though he or she had spent a healing surge.',
 'The next ally who hits and damages the target before the end of the encounter regains hit points as though he or she had spent three healing surges.'
])test(`defer conditional healing: ${text}`,()=>{
 const parsed=parseEffectText(text,{who:'effect'});
 assert.ok(parsed.notAutomated.length);assert.equal(parsed.effects.some(e=>e.kind==='heal'),false);
});
