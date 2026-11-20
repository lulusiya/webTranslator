/**
 * 译文缓存（IndexedDB，跑在 service worker 里）。
 * 作用：同一段文字 + 同一服务商 + 同一语言组合 + 同一提示词，只花一次钱。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  const U = TN.util || (TN.util = {});
  if (TN.cache) return;

  const DB_NAME = 'tn-cache';
  const DB_VERSION = 1;
  const STORE = 'translations';
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let result;
      try {
        result = fn(store);
      } catch (e) {
        reject(e);
        return;
      }
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /** 缓存键：服务商 + 模型 + 语言 + 提示词指纹 + 原文 */
  function keyOf({ providerSig, from, to, text }) {
    return [providerSig, from, to, U.hash(text)].join('|');
  }

  async function getMany(keys) {
    if (!keys.length) return new Map();
    const db = await openDB();
    const t = db.transaction(STORE, 'readonly');
    const store = t.objectStore(STORE);
    const out = new Map();
    await Promise.all(
      keys.map(async (k) => {
        const v = await reqToPromise(store.get(k));
        if (v && typeof v.text === 'string') out.set(k, v.text);
      })
    );
    return out;
  }

  async function putMany(entries) {
    if (!entries.length) return;
    const db = await openDB();
    const t = db.transaction(STORE, 'readwrite');
    const store = t.objectStore(STORE);
    const now = Date.now();
    for (const [k, text] of entries) store.put({ text, ts: now }, k);
    return new Promise((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  async function clear() {
    await tx('readwrite', (s) => s.clear());
  }

  async function stats() {
    const db = await openDB();
    const t = db.transaction(STORE, 'readonly');
    const store = t.objectStore(STORE);
    const count = await reqToPromise(store.count());
    return { count };
  }

  /** 清理过期条目 */
  async function prune(ttlDays) {
    if (!ttlDays || ttlDays <= 0) return 0;
    const cutoff = Date.now() - ttlDays * 86400000;
    const db = await openDB();
    const t = db.transaction(STORE, 'readwrite');
    const store = t.objectStore(STORE);
    let removed = 0;
    await new Promise((resolve, reject) => {
      const cur = store.openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return resolve();
        if (!c.value || !c.value.ts || c.value.ts < cutoff) {
          c.delete();
          removed++;
        }
        c.continue();
      };
      cur.onerror = () => reject(cur.error);
    });
    return removed;
  }

  TN.cache = { keyOf, getMany, putMany, clear, stats, prune };
})();
