import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encounter,pc,monster,power,runner,longsword} from './harness.js';
for (const offhand of [false,true]) for (const mode of ['null','legacy','eligible'] as const) test('pass50 implement selection '+mode+' offHand='+offhand,()=>{
 const staff={...longsword,name:'Magic staff',enhancement:3,critDieExpr:'3d6'};
 const spell=power({id:'pass50-spell',name:'Resolved implement control',keywords:['implement'],area:{kind:'ranged',range:10},attack:{kind:'ranged',vs:'ref',bonus:30,implement:true},hit:[{kind:'damage',damage:{dice:'1d6',type:[]}}]});
 const r=runner(encounter({combatants:[pc('hero',{pos:{x:2,y:2,elev:0},initiativeBonus:30,weapon:staff,implement:mode==='eligible'?staff:null,...(mode==='legacy'?{}:{implementResolved:true}),offHand:{...staff,critDieExpr:'5d6'},powers:[spell]}),monster('foe',{pos:{x:6,y:2,elev:0},maxHp:500,hp:500,initiativeBonus:-20,defenses:{ac:10,fort:10,ref:10,will:10}})]}));
 assert.equal(r.at('hero').implementResolved,mode==='legacy'?undefined:true);
 // JSON saved/resumed state preserves the marker and explicit null.
 Object.assign(r.state,JSON.parse(JSON.stringify(r.state)));
 r.start();r.d20(20).die(6,1,1,1,1,1);r.do({type:'Attack',actorId:'hero',powerId:spell.id,targetIds:['foe'],...(offhand?{options:{weapon:'offHand' as const}}:{})});
 const critRoll=r.log.map(e=>e.body).find(e=>e.type==='RollMade'&&e.kind==='critDice');
 if(mode!=='null'){assert.ok(critRoll&&critRoll.type==='RollMade');assert.equal(critRoll.expr,mode==='legacy'&&offhand?'5d6':'3d6');}
 assert.equal(r.log.filter(e=>e.body.type==='RollMade'&&e.body.kind==='critDice').length,mode==='null'?0:1);
});
