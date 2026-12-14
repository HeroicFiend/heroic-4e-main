import assert from 'node:assert/strict';
import {initPool,closePool} from '../packages/server/src/db.ts';
import {search} from '../packages/server/src/services/search.ts';
import {facetCounts} from '../packages/server/src/services/entries.ts';
initPool('postgresql://postgres:postgres@localhost:5433/heroic4e');
try {
 const opts={q:'enemy',category:'power',mode:'typeahead',include:{powerUsage:['At-Will']},limit:20};
 const a=await search(opts),b=await search({...opts,offset:20});
 const facets=await facetCounts({...opts,searchMode:'typeahead',facets:['className','powerUsage']});
 assert.equal(a.total,facets.filteredTotal);
 assert(facets.categoryTotal>=a.total);
 assert(a.total>40);
 assert.equal(a.items.length,20);assert.equal(b.items.length,20);
 assert(!a.items.some(x=>b.items.some(y=>x.entry.id===y.entry.id)));
 const all=await facetCounts({category:'power',facets:['className']});
 assert(Object.keys(all.counts.className).length>150);
 console.log(JSON.stringify({matched:a.total,category:facets.categoryTotal,distinctClassFilters:Object.keys(all.counts.className).length,pages:'disjoint'},null,2));
}finally{await closePool();}
