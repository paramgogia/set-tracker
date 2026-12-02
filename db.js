export const STORES = ['parts', 'exercises', 'images', 'sessions', 'weights'];
const open = new Promise((ok, fail) => {
  const r = indexedDB.open('set-tracker', 1);
  r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s, { keyPath: 'id' }));
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
// ops: [store, 'put' | 'delete', value]. Everything commits or nothing does.
export async function write(ops) {
  const db = await open;
  return new Promise((ok, fail) => {
    const tx = db.transaction(STORES, 'readwrite', { durability: 'strict' });
    tx.oncomplete = () => ok();
    tx.onabort = tx.onerror = () => fail(tx.error);
    ops.forEach(([s, op, v]) => tx.objectStore(s)[op](v));
  });
}
export async function readAll() {
  const db = await open;
  return new Promise((ok, fail) => {
    const tx = db.transaction(STORES), out = {};
    STORES.forEach(s => { tx.objectStore(s).getAll().onsuccess = e => { out[s] = e.target.result; }; });
    tx.oncomplete = () => ok(out);
    tx.onerror = () => fail(tx.error);
  });
}
