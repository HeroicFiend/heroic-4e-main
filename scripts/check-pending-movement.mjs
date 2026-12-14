import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
const src=readFileSync('packages/client/src/pages/VttPage.vue','utf8');
const start=src.indexOf('      if (isProving.value) {',src.indexOf('const dragFrom ='));
const end=src.indexOf('      pushTokenUndo(',start);
assert(start>0&&end>start);
const js=transformSync(`function drop(){${src.slice(start,end)}}`,{loader:'ts'}).code;
for(const accepted of [false,true]){
 let resolve;
 const pending=new Promise(r=>resolve=r);
 const token={id:'hero',x:9,y:9,passWalls:false,name:'Hero'};
 const from={x:1,y:1};
 let observed;
 const scope={isProving:{value:true},token,dragFrom:from,provingDragPath:[from,{x:2,y:1}],provingDragCost:1,store:{tokens:[token],tokensOnActiveFloor:()=>[token]},engine:{rebuildTokens(){}},tokenViewAsDm:{value:false},fogSync:{recomputeLoS(){observed={x:token.x,y:token.y}}},toast:{warn(){}},provingCommitMove:async()=>{assert.deepEqual({x:token.x,y:token.y},from,'unapproved destination must be restored before send');await pending;if(accepted){token.x=2;token.y=1;}return accepted},aoeTargeting:{active:{value:false}},dragTokenId:'hero',dragStartWorld:from};
 const run=new Function(...Object.keys(scope),`${js}; drop(); return ()=>({dragTokenId, token});`)(...Object.values(scope));
 assert.equal(run().dragTokenId,null);
 assert.deepEqual({x:token.x,y:token.y},from,'fog watchers after suspension ends see the original square');
 resolve(); await new Promise(r=>setImmediate(r));
 assert.deepEqual(observed,accepted?{x:2,y:1}:from);
}
console.log('PASS pending, accepted and refused drag positions');
const doorStart=src.indexOf('function tryToggleDoor(');
const doorEnd=src.indexOf('\n/**',doorStart);
const doorCode=transformSync(src.slice(doorStart,doorEnd),{loader:'ts'}).code;
const calls=[];
const door={id:'door'};
new Function('engine','store','doorWorldPosition','lastDoorToggle','isProving','provingToggleDoor','toggleDoor',`${doorCode};tryToggleDoor(0,0,'door');`)(
 {getScale:()=>1},{cellSize:50,doors:[door],walls:[]},()=>({x:0,y:0}),null,{value:true},d=>calls.push(d.id),()=>assert.fail('bypassed engine'));
assert.deepEqual(calls,['door']);
console.log('PASS door clicks reach the authoritative command');
