// Is each .dnd4e still well-formed XML? A mutation that breaks the markup would fail to load for a
// reason that has nothing to do with the structure under test.
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';

for (const f of process.argv.slice(2)) {
  const errs = [];
  const p = new DOMParser({
    onError: (level, msg) => { if (level !== 'warning') errs.push(`${level}: ${String(msg).split('\n')[0]}`); },
  });
  try {
    const doc = p.parseFromString(readFileSync(f, 'utf8'), 'text/xml');
    const n = doc.getElementsByTagName('RulesElement').length;
    console.log(`${errs.length ? 'BAD ' : 'ok  '} ${f}  RulesElement=${n}  ${errs.slice(0, 3).join(' | ')}`);
  } catch (e) {
    console.log(`BAD  ${f}  throw: ${e.message.split('\n')[0]}`);
  }
}
