/** Promoted source boundary: successful coup overrides ordinary critical rule.
 * Glossary325's specific successful-coup rule overrides glossary158's ordinary critical threshold.
 * Synthetic attack/helpless enemy are explicit diagnostic controls, not a saved builder claim.
 */
import fs from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {arena,pc,monster,power,runner} from './harness.js';
import {createEncounter} from '../../src/combat/setup.js';
import {replayEvents} from '../../src/combat/replay.js';
const row=JSON.parse(fs.readFileSync(new URL('./fixtures/pass47-gear-coup.json',import.meta.url),'utf8'));
assert.equal(row.sourceHash,'4e45b2197c77bed67888fba031c8f8b4bbc6963db0a7184681e782f7b53c8e22');
assert.ok(row.source.description.includes('If the attack hits, it automatically scores a critical hit against the target.'));
for(const [natural,coup,expected,damage] of [[20,true,'crit',12],[20,false,'hit',5],[1,true,'autoMiss',0]] as const)test(`pass47 coup=${coup} natural${natural} below defense -> ${expected}`,()=>{
 const strike=power({id:'review-coup',name:'Coup diagnostic',keywords:['weapon'],area:{kind:'melee',reach:1,weapon:true},targets:{count:'one',filter:'enemy'},attack:{vs:'ac',kind:'melee',bonus:0,weapon:true},hit:[{kind:'damage',damage:{dice:'1d8+4',type:[]}}]});
 const setup={seed:47,options:{mode:'delve' as const,exploration:false},battlefield:arena(),combatants:[pc('hero',{pos:{x:2,y:2,elev:0},initiativeBonus:30,powers:[strike]}),monster('foe',{pos:{x:3,y:2,elev:0},initiativeBonus:-10,maxHp:100,defenses:{ac:100,fort:100,ref:100,will:100},powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();
 r.do({type:'ApplyEffect',actorId:'host',targetId:'foe',effect:{kind:'condition',condition:'helpless',duration:'encounter'}});
 r.d20(natural).die(8,1);r.do({type:'Attack',actorId:'hero',powerId:strike.id,targetIds:['foe'],options:{coupDeGrace:coup}});
 const resolved=r.log.map(e=>e.body).find(e=>e.type==='AttackResolved');assert.ok(resolved?.type==='AttackResolved');
 assert.equal(resolved.natural,natural);assert.ok(resolved.total<resolved.defenseValue);
 // Replay is independent reproducibility evidence, even when the following source oracle fails.
 const rep=replayEvents(setup,JSON.parse(JSON.stringify(r.log)),r.state.rngLog);assert.deepEqual(rep.state,r.state);assert.equal(rep.rolls.used,rep.rolls.recorded);
 assert.equal(resolved.outcome,expected,'glossary325 applies only to successful declared coups');
 assert.equal(r.at('foe').hp,100-damage);assert.equal(r.log.filter(e=>e.body.type==='CoupDeGrace').length,expected==='crit'?1:0);
});
