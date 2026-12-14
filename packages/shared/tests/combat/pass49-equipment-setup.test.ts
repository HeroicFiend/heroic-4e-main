import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createEncounter} from '../../src/combat/setup.js';
import {arena,pc,runner,longsword} from './harness.js';
// Parent's compatibility contract: existing serialized null is ambiguous; marker is authoritative.
for(const resolved of [false,true])test('pass49 resolved implement null marker='+resolved,()=>{
 const input=pc('hero',{weapon:longsword,implement:null,...(resolved?{implementResolved:true}:{})});
 const r=runner(createEncounter({seed:49,options:{mode:'delve'},battlefield:arena(),combatants:[input]}));
 assert.equal(r.at('hero').implement,null);assert.equal(r.at('hero').implementResolved,resolved?true:undefined);
});
