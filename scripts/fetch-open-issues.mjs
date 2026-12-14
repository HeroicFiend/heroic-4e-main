// Fetch open tracker issues (public-read Firestore REST) + latest comments; compact triage dump.
import { requireProjectId } from './lib/site-settings.mjs';
import { writeFileSync } from 'fs';
const key = process.argv[2];
if (!key) { console.error('need api key'); process.exit(1); }
const base = `https://firestore.googleapis.com/v1/projects/${requireProjectId('fetch-open-issues')}/databases/(default)/documents`;

function val(v) {
  if (v === undefined || v === null) return null;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return v.doubleValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.nullValue !== undefined) return null;
  if (v.arrayValue) return (v.arrayValue.values || []).map(val);
  if (v.mapValue) return flat(v.mapValue.fields);
  return v;
}
function flat(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = val(v);
  return out;
}

let docs = [], pageToken = '';
do {
  const url = `${base}/issues?key=${key}&pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}`;
  const r = await (await fetch(url)).json();
  if (r.error) { console.error('ERR', JSON.stringify(r.error)); process.exit(1); }
  docs.push(...(r.documents || []));
  pageToken = r.nextPageToken || '';
} while (pageToken);

const issues = docs.map(d => ({ id: d.name.split('/').pop(), ...flat(d.fields) }));
const closedish = new Set(['resolved', 'closed', 'wontfix', 'wont-fix', 'duplicate', 'declined']);
const open = issues.filter(i => !closedish.has(String(i.status || '').toLowerCase()));
open.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

console.log(`TOTAL ${issues.length} | OPEN ${open.length}`);
console.log('FIELD KEYS SAMPLE:', Object.keys(open[0] || {}).join(','));

for (const i of open) {
  // pull latest comments (small subcollection)
  let comments = [];
  try {
    const r = await (await fetch(`${base}/issues/${i.id}/comments?key=${key}&pageSize=50`)).json();
    comments = (r.documents || []).map(d => flat(d.fields))
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  } catch {}
  i._comments = comments;
  console.log('=====');
  console.log(`ID=${i.id} [${i.type || i.category || '?'}] "${i.title || '(no title)'}"`);
  console.log(`  status=${i.status} votes=${i.votes ?? i.voteCount ?? 0} by=${i.authorName || i.reporterName || '?'} at=${String(i.createdAt).slice(0, 10)} ver=${i.appVersion || i.version || '?'} page=${i.page || i.route || i.url || ''}`);
  const desc = String(i.description || i.body || '').replace(/\s+/g, ' ').slice(0, 700);
  console.log(`  DESC: ${desc}`);
  for (const c of comments.slice(-3)) {
    console.log(`  CMT(${c.authorName}${c.isAdmin ? '/admin' : ''} ${String(c.createdAt).slice(0, 10)}): ${String(c.text || '').replace(/\s+/g, ' ').slice(0, 300)}`);
  }
}
writeFileSync(process.argv[3] || 'open-issues.json', JSON.stringify(open, null, 1));
console.log('WROTE JSON');
