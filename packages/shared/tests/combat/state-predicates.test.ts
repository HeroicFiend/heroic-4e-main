import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseEffectText,predicateFrom} from '../../src/combat/effectText.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
import {arena,pc,monster,power,runner} from './harness.js';
import type {EncounterSetup} from '../../src/combat/types.js';
for(const text of ['the target is bloodied or prone','the target is dazed or stunned','you are bloodied or in beast form','the target is bloodied and dazed or prone'])test(`complete disjunction: ${text}`,()=>assert.equal(predicateFrom(text)?.kind,'or'));
for(const text of ['the target is bloodied or bears a secret sigil','the target is bloodied under the full moon','the target is restrained by this power','the target was restrained by this power','the target is prone unless holding a relic'])test(`unknown state qualification stays deferred: ${text}`,()=>{
 assert.equal(predicateFrom(text),null);const c=parseEffectText(`If ${text}, the target takes 5 fire damage.`,{who:'effect'});assert.equal(c.effects.length,0);assert.ok(c.notAutomated.length);
});
for(const [phrase,kind] of [["the target isn't bloodied",'target.isBloodied'],['the target is not prone','target.has'],["you aren't bloodied",'self.bloodied']] as const)test(`negated state: ${phrase}`,()=>{const p=predicateFrom(phrase);assert.equal(p?.kind,'not');if(p?.kind==='not')assert.equal(p.p.kind,kind);});
for(const [size,expected] of [['tiny',['tiny']],['small',['tiny','small']],['medium',['tiny','small','medium']],['large',['tiny','small','medium','large']]] as const)test(`${size} or smaller keeps exact upper bound`,()=>assert.deepEqual(predicateFrom(`the target is ${size} or smaller`),{kind:'target.size',any:expected}));
for(const [hp,prone,expected] of [[100,false,0],[40,false,5],[100,true,5],[40,true,5]] as const)test(`OR runtime hp${hp} prone${prone}`,()=>{
 const p=power({id:'or',name:'State OR',action:'minor',area:{kind:'ranged',range:10},effect:parseEffectText('If the target is bloodied or prone, the target takes 5 fire damage.',{who:'effect'}).effects});const s:EncounterSetup={seed:42,battlefield:arena(),options:{mode:'delve',exploration:false,autoPlayerReactions:true,autoRolls:{initiative:false}},combatants:[pc('hero',{initiativeBonus:30,powers:[p],pos:{x:3,y:3,elev:0}}),monster('foe',{initiativeBonus:10,maxHp:100,hp,pos:{x:6,y:3,elev:0}})]};const r=runner(createEncounter(structuredClone(s)));r.start();if(prone)r.do({type:'ApplyEffect',actorId:'host',sourceId:'hero',targetId:'foe',effect:{kind:'condition',condition:'prone',duration:'encounter'}});r.do({type:'UsePower',actorId:'hero',powerId:p.id,targetIds:['foe']});assert.equal(r.at('foe').hp,hp-expected);const replay=replayEvents(s,r.log,r.state.rngLog);assert.deepEqual(replay.state,r.state);
});

for(const stat of ['attack rolls','all defenses','damage rolls'])test(`unknown trailing state cannot grant unconditional ${stat}`,()=>{
 const c=parseEffectText(`You gain a +2 power bonus to ${stat} while you are bloodied under the full moon until the end of your next turn.`,{who:'effect'});assert.deepEqual(c.effects,[]);assert.ok(c.notAutomated.length);
});
