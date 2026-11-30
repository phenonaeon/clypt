// Tiny IndexedDB wrapper. Every call fails soft (returns null) when storage is blocked.
const DB = 'clypt', VER = 2;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => {
        const db = r.result;
        for (const s of ['projects', 'tricks', 'meta', 'layers']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((res) => {
    if (!db) return res(null);
    try {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      const r = fn(s);
      t.oncomplete = () => res(r && 'result' in r ? r.result : true);
      t.onerror = () => res(null);
      t.onabort = () => res(null);
    } catch { res(null); }
  }));
}

export const idb = {
  get: (store, key) => tx(store, 'readonly', s => s.get(key)),
  put: (store, key, val) => tx(store, 'readwrite', s => s.put(val, key)),
  del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
  all: (store) => open().then(db => new Promise((res) => {
    if (!db) return res([]);
    try {
      const out = [], t = db.transaction(store, 'readonly'), c = t.objectStore(store).openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out.push({ key: cur.key, value: cur.value }); cur.continue(); } };
      t.oncomplete = () => res(out);
      t.onerror = () => res([]);
    } catch { res([]); }
  })),
  available: () => open().then(db => !!db),
};
