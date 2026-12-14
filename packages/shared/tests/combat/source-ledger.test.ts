import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSourceLedger, ledgerJson, type LedgerSource} from '../../src/combat/sourceLedger.js';
import {compilePowerWithLedger} from '../../src/combat/compilePowerWithLedger.js';

const source = (): LedgerSource => ({id:'test-power',revision:'bundle-v1',record:{category:'power',fields:{
  'Action Type':'Move Action','Power Usage':'At-Will','Attack Type':'Personal','Effect':'You teleport 1 square.',
  ' Hit':'The target falls prone.','Hit (Augment 2)':'The target is stunned (save ends).',
  ' Wild Magic':'You can choose another target.','Requirement':'You must be mounted.',
  'Special/Other~rule':0,
}},apiFields:{'Movement Technique':'ID_FMP_POWER_123'},rawRules:[{tag:'grant',attributes:{name:'ID_FMP_FEAT_123'}},{tag:'select',attributes:{count:1}}],relationships:[{relation:'grants',targetId:'ID_FMP_POWER_123'}]});

test('ledger preserves all stage/augment keys, raw grants, links, false and zero',()=>{
 const s=source();s.record.enabled=false;
 const l=buildSourceLedger(s);
 for(const path of ['/record/fields/ Hit','/record/fields/Hit (Augment 2)','/record/fields/ Wild Magic','/record/fields/Requirement','/record/fields/Special~1Other~0rule','/apiFields/Movement Technique','/rawRules/0/attributes/name','/rawRules/1/attributes/count','/relationships/0/targetId','/record/enabled'])assert.ok(l.unresolved.includes(path),path);
 assert.equal(l.units.find(u=>u.path.endsWith('Special~1Other~0rule'))!.value,0);
 assert.equal(l.units.find(u=>u.path==='/record/enabled')!.value,false);
 assert.equal(l.fullyAccounted,false);assert.equal(l.runtimeVerified,false);
});

test('receipts require matching revision, path and exact value; no duplicate proof',()=>{
 const s=source(),r={revision:s.revision,path:'/record/fields/Effect',value:'You teleport 1 square.',disposition:'consumed' as const,handler:'test adapter',output:['def.effect']};
 assert.equal(buildSourceLedger(s,[r]).units.find(u=>u.path===r.path)!.disposition,'consumed');
 for(const changed of [{...r,revision:'old'},{...r,path:'/missing'},{...r,value:'You teleport 2 squares.'},{...r,output:[]}])assert.throws(()=>buildSourceLedger(s,[changed]));
 assert.throws(()=>buildSourceLedger(s,[r,r]));
});

test('metadata whitelist cannot hide unknown fields or raw-rule labels',()=>{
 const l=buildSourceLedger({id:'x',revision:'1',record:{name:'Description',fields:{Display:'Display',' Display':'mechanics',Flavor:'story',Unknown:'nothing obvious'}},rawRules:{name:'select power'}});
 assert.equal(l.units.find(u=>u.path==='/record/name')!.disposition,'nonmechanical');
 assert.ok(l.unresolved.includes('/record/fields/ Display'));
 assert.ok(l.unresolved.includes('/record/fields/Unknown'));
 assert.ok(l.unresolved.includes('/rawRules/name'));
});

test('same compiler emits definitions; ignored source riders still block accounting',()=>{
 const s=source();
 const r=compilePowerWithLedger({id:s.id,name:'Example',usage:'At-Will',actionType:'Move Action',attackType:'Personal',rangeLine:'Personal',keywords:[],className:null,target:null,attackLine:null,hitLine:null,missLine:null,effectLine:'You teleport 1 square.',computedAttackBonus:null,computedDamageExpression:null,targetDefense:null},{level:1,abilities:{str:10,con:10,dex:10,int:10,wis:10,cha:10}},s);
 assert.deepEqual(r.notAutomated,[]);assert.equal(r.def.effect[0].kind,'teleport');
 assert.equal(r.sourceLedger.units.find(u=>u.path==='/record/fields/Effect')!.disposition,'consumed');
 assert.ok(r.sourceLedger.unresolved.includes('/record/fields/ Wild Magic'));
 assert.ok(r.sourceLedger.unresolved.includes('/apiFields/Movement Technique'));
 assert.equal(r.sourceLedger.fullyAccounted,false);
});

test('empty containers retained and object key order does not alter revision input',()=>{
 const l=buildSourceLedger({id:'x',revision:'1',record:{a:[],b:{},c:null,d:''}});
 assert.equal(l.units.length,4);assert.ok(l.units.every(u=>u.disposition==='empty'));
 assert.equal(ledgerJson({b:[false,0],a:{y:1,x:2}}),ledgerJson({a:{x:2,y:1},b:[false,0]}));
 assert.throws(()=>ledgerJson(undefined));
});
