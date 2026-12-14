import assert from 'node:assert/strict';
import test from 'node:test';
import {arena,pc,monster,mba,runner} from './harness.js';
import {createEncounter} from '../../src/combat/index.js';
import {replayEvents} from '../../src/combat/replay.js';
function scene(acts:'ownTurn'|'ownersTurn'='ownTurn'){
 const strike=mba(10,'1d8+2',{id:'strike'}),reaction=mba(10,'1d8+2',{id:'reaction',action:'immediateReaction'});
 const setup={seed:51,battlefield:arena(),options:{mode:'delve' as const,exploration:false,autoPlayerReactions:true},combatants:[pc('owner',{initiativeBonus:100,pos:{x:2,y:2,elev:0}}),monster('hired',{side:'party',controller:'host',ownerId:'owner',companion:{kind:acts==='ownTurn'?'character':'beast',acts},initiativeBonus:50,pos:{x:5,y:5,elev:0},powers:[strike,reaction]}),monster('foe',{initiativeBonus:0,pos:{x:6,y:5,elev:0},maxHp:500,powers:[]})]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();return {r,setup};
}
const attack={type:'Attack' as const,actorId:'hired',powerId:'strike',targetIds:['foe']};
function replay(s:ReturnType<typeof scene>){const rep=replayEvents(s.setup,JSON.parse(JSON.stringify(s.r.log)),s.r.state.rngLog);assert.deepEqual(rep.state,s.r.state);assert.deepEqual(rep.rejected,[]);assert.equal(rep.rolls.used,rep.rolls.recorded);}
test('hired ownTurn cannot borrow owner turn; own attack costs self once and replays',()=>{const s=scene(),{r}=s;assert.equal(r.check(attack).legal,false);r.untilTurn('hired');r.d20(10).die(8,2);r.do(attack);assert.equal(r.at('hired').actions.standard,0);assert.equal(r.at('owner').actions.standard,1);assert.equal(r.check(attack).legal,false);replay(s);});
test('normal ownersTurn attack still spends owner standard exactly once and replays',()=>{const s=scene('ownersTurn'),{r}=s;r.d20(10).die(8,2);r.do(attack);assert.equal(r.at('owner').actions.standard,0);assert.equal(r.check(attack).legal,false);replay(s);});
test('hired movement spends self move and leaves owner move; replay',()=>{const s=scene(),{r}=s;r.untilTurn('hired');r.do({type:'Move',actorId:'hired',mode:'shift',path:[{x:5,y:6}]});assert.equal(r.at('hired').actions.move,0);assert.equal(r.at('owner').actions.move,1);replay(s);});
test('hired immediate reaction spends own pool, cannot repeat, replay',()=>{const s=scene(),{r}=s;r.untilTurn('foe');r.d20(10).die(8,2);const cmd={...attack,powerId:'reaction'};r.do(cmd);assert.equal(r.at('hired').actions.immediateUsedRound,r.state.round);assert.equal(r.at('owner').actions.immediateUsedRound,null);assert.equal(r.check(cmd).legal,false);replay(s);});
test('hired OA spends own opportunity allowance, not owner immediate or opportunity; replay',()=>{const s=scene(),{r}=s;r.untilTurn('foe');r.d20(10).die(8,2);const ev=r.do({type:'Move',actorId:'foe',mode:'walk',path:[{x:7,y:5}]});assert.ok(ev.some(e=>e.body.type==='AttackResolved'&&e.body.attackerId==='hired'));assert.ok(r.at('hired').actions.oaUsedThisTurnAgainst.includes('foe'));assert.deepEqual(r.at('owner').actions.oaUsedThisTurnAgainst,[]);assert.equal(r.at('owner').actions.immediateUsedRound,null);replay(s);});
test('stray summon free-command marker cannot give hired extra actions',()=>{const {r}=scene();r.untilTurn('hired');r.d20(10).die(8,2);r.do(attack);r.at('hired').actions.freeUsedThisTurn.push('__freeCommand__');assert.equal(r.check(attack).legal,false);assert.equal(r.tryDo(attack).legality.legal,false);assert.equal(r.at('owner').actions.standard,1);});
