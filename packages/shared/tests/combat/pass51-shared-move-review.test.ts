import assert from 'node:assert/strict';
import test from 'node:test';
import {arena,pc,monster,runner,pathTo,mba} from './harness.js';
import {createEncounter} from '../../src/combat/index.js';
import {replayEvents} from '../../src/combat/replay.js';
test('two sequential OA resumes preserve original path index and exact remaining budget',()=>{
 const foe=(id:string,y:number)=>monster(id,{controller:'host',initiativeBonus:-50,pos:{x:4,y,elev:0},maxHp:500,powers:[mba(1,'1d4')]});
 const setup={seed:51,battlefield:arena(20,20),options:{mode:'delve' as const,exploration:false,autoPlayerReactions:false},combatants:[pc('owner',{initiativeBonus:100,pos:{x:3,y:3,elev:0},speed:6}),monster('beast',{side:'party',controller:'host',ownerId:'owner',companion:{kind:'beast',acts:'ownersTurn',sharedMovement:'ranger-beast'},pos:{x:5,y:3,elev:0},speed:6,powers:[]}),foe('first',4),foe('second',7)]};
 const r=runner(createEncounter(structuredClone(setup)));r.start();
 r.do({type:'Move',actorId:'owner',mode:'walk',path:pathTo({x:3,y:3},{x:3,y:9})});
 // CORRECTED (pass69 GAP-1, PHB p.290 "Opportunity Attacks — Moving"): the trigger is leaving a square ADJACENT
 // to an enemy, wherever the step lands. 'first' at (4,4) threatens the owner's start square (3,3), so the very
 // first step provokes (stepIndex 0) instead of the old stepIndex 2, and 'second' at (4,7) first threatens (3,6).
 // The subject of this test — that two sequential resumes keep the original path index and the exact remaining
 // budget — is unchanged and still asserted in full below.
 assert.deepEqual(r.at('owner').pos,{x:3,y:3,elev:0});
 let d=r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack')!;assert.ok(d);assert.equal(d.forId,'first');assert.equal((r.state.suspended as any).stepIndex,0);
 r.do({type:'DeclineOA',actorId:d.forId,decisionId:d.id});
 assert.deepEqual(r.at('owner').pos,{x:3,y:6,elev:0});d=r.state.pendingDecisions.find(d=>d.kind==='opportunityAttack')!;assert.ok(d);assert.equal(d.forId,'second');assert.equal((r.state.suspended as any).stepIndex,3);
 r.do({type:'DeclineOA',actorId:d.forId,decisionId:d.id});
 assert.deepEqual(r.at('owner').pos,{x:3,y:9,elev:0});assert.equal(r.at('owner').history.squaresMovedThisTurn,6);assert.equal(r.at('owner').actions.moveInProgress?.remaining,0);assert.equal(r.at('owner').actions.move,0);assert.equal(r.at('owner').actions.standard,1);assert.equal(r.at('owner').actions.sharedMoves?.length,1);assert.equal(r.state.pendingDecisions.length,0);assert.equal(r.state.suspended,null);
 const rep=replayEvents(setup,JSON.parse(JSON.stringify(r.log)),r.state.rngLog);assert.deepEqual(rep.state,r.state);assert.deepEqual(rep.rejected,[]);assert.equal(rep.rolls.used,rep.rolls.recorded);
});
