/**
 * An in-memory stand-in for the slice of the admin Firestore SDK that functions/discordTableJobs.js and
 * packages/server/src/services/discordCampaign.ts use (0.8.363, lane F): doc().get/set/update/delete, collection()
 * queries with where (==, <, <=) and limit, batch(), getAll() and runTransaction().
 *
 * Transactions are optimistic like the real thing: every document a transaction reads is versioned, and a commit that
 * finds one changed since it was read runs the transaction again (up to 10 times). So two handlers interleaving at
 * their awaits — two log lines arriving together — race exactly as two function instances would.
 * `set(…, { merge: true })` merges nested maps the way Firestore does; arrays and Dates are values.
 */
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && Object.getPrototypeOf(v) === Object.prototype;
const clone = (v) => (v instanceof Date ? new Date(v.getTime()) : Array.isArray(v) ? v.map(clone) : isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
function deepMerge(base, patch) {
  const out = isPlain(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) out[k] = isPlain(v) && isPlain(out[k]) ? deepMerge(out[k], v) : clone(v);
  return out;
}
const cmpVal = (v) => (v instanceof Date ? v.getTime() : v && typeof v.toMillis === 'function' ? v.toMillis() : v);

export function createFakeFirestore() {
  const docs = new Map(); // path → { data, version }
  let clock = 0;
  const writes = [];

  const snapOf = (path) => {
    const e = docs.get(path);
    const id = path.split('/').pop();
    return { exists: !!e, id, ref: ref(path), data: () => (e ? clone(e.data) : undefined), get: (f) => (e ? clone(e.data[f]) : undefined) };
  };
  const apply = (op) => {
    writes.push({ type: op.type, path: op.path });
    if (op.type === 'delete') { docs.delete(op.path); return; }
    const cur = docs.get(op.path);
    if (op.type === 'update' && !cur) throw Object.assign(new Error(`NOT_FOUND: ${op.path}`), { code: 5 });
    const data = op.type === 'set' && !op.merge ? clone(op.data) : deepMerge(cur?.data ?? {}, op.data);
    docs.set(op.path, { data, version: ++clock });
  };

  function ref(path) {
    return {
      id: path.split('/').pop(), path,
      get: async () => snapOf(path),
      set: async (data, opts = {}) => apply({ type: 'set', path, data, merge: !!opts.merge }),
      update: async (data) => apply({ type: 'update', path, data }),
      delete: async () => apply({ type: 'delete', path }),
      collection: (c) => collection(`${path}/${c}`),
    };
  }

  function collection(cpath, filters = [], max = Infinity) {
    const depth = cpath.split('/').length + 1;
    const q = {
      doc: (id) => ref(`${cpath}/${id}`),
      add: async (data) => { const id = `auto${++clock}`; apply({ type: 'set', path: `${cpath}/${id}`, data }); return ref(`${cpath}/${id}`); },
      where: (field, op, value) => collection(cpath, [...filters, [field, op, value]], max),
      limit: (n) => collection(cpath, filters, n),
      get: async () => {
        const out = [];
        for (const [p, e] of docs) {
          if (!p.startsWith(`${cpath}/`) || p.split('/').length !== depth) continue;
          const ok = filters.every(([f, op, v]) => {
            const x = cmpVal(e.data[f]);
            const y = cmpVal(v);
            if (op === '==') return x === y;
            if (x == null) return false; // range filters skip missing and null, as Firestore does
            if (op === '<') return x < y;
            if (op === '<=') return x <= y;
            throw new Error(`fake firestore: op ${op}`);
          });
          if (ok) out.push(snapOf(p));
          if (out.length >= max) break;
        }
        return { docs: out, empty: out.length === 0, size: out.length, forEach: (fn) => out.forEach(fn) };
      },
    };
    return q;
  }

  async function runTransaction(fn) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const seen = new Map();
      const ops = [];
      let wrote = false;
      const tx = {
        get: async (r) => {
          if (wrote) throw new Error('fake firestore: read after write in a transaction');
          if (typeof r.get === 'function' && !r.path) return r.get(); // a query
          const s = snapOf(r.path);
          seen.set(r.path, docs.get(r.path)?.version ?? 0);
          return s;
        },
        set: (r, data, opts = {}) => { wrote = true; ops.push({ type: 'set', path: r.path, data: clone(data), merge: !!opts.merge }); return tx; },
        update: (r, data) => { wrote = true; ops.push({ type: 'update', path: r.path, data: clone(data) }); return tx; },
        delete: (r) => { wrote = true; ops.push({ type: 'delete', path: r.path }); return tx; },
      };
      const result = await fn(tx);
      const stale = [...seen].some(([p, v]) => (docs.get(p)?.version ?? 0) !== v);
      if (stale) continue;
      ops.forEach(apply);
      return result;
    }
    throw new Error('fake firestore: transaction contention');
  }

  return {
    doc: ref,
    collection: (p) => collection(p),
    runTransaction,
    getAll: async (...refs) => refs.map((r) => snapOf(r.path)),
    batch() {
      const ops = [];
      const b = {
        set: (r, data, opts = {}) => { ops.push({ type: 'set', path: r.path, data, merge: !!opts.merge }); return b; },
        update: (r, data) => { ops.push({ type: 'update', path: r.path, data }); return b; },
        delete: (r) => { ops.push({ type: 'delete', path: r.path }); return b; },
        commit: async () => { ops.forEach(apply); },
      };
      return b;
    },
    // test helpers
    seed: (path, data) => apply({ type: 'set', path, data }),
    read: (path) => (docs.has(path) ? clone(docs.get(path).data) : null),
    has: (path) => docs.has(path),
    paths: () => [...docs.keys()],
    writes,
  };
}
