// Armazenamento local (IndexedDB) — funciona igual no iPad, Mac, Windows e Linux.
const DB_NAME = "rodizio";
const VERSION = 1;
const STORES = {
  kv: { keyPath: "k" },
  lessons: { keyPath: "id", indexes: { area: "area", msgId: "msgId" } },
  chunks: { keyPath: ["lessonId", "idx"], indexes: { lessonId: "lessonId" } },
  answers: { keyPath: "qid" },
  cards: { keyPath: "id" },        // estado de revisão espaçada dos flashcards
  ucards: { keyPath: "id" },       // flashcards criados pelo usuário
  maps: { keyPath: "id" },         // mapas mentais do usuário
  exams: { keyPath: "id" },        // simulados feitos
  ai: { keyPath: "k" },            // cache das respostas da IA
};

let dbp;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const [name, cfg] of Object.entries(STORES)) {
        if (db.objectStoreNames.contains(name)) continue;
        const s = db.createObjectStore(name, { keyPath: cfg.keyPath });
        for (const [iname, path] of Object.entries(cfg.indexes || {})) s.createIndex(iname, path);
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

async function tx(store, mode, fn) {
  const db = await open();
  const t = db.transaction(store, mode);
  const out = fn(t.objectStore(store));
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  return out instanceof IDBRequest ? out.result : out;
}

export const db = {
  get: (s, key) => tx(s, "readonly", (o) => o.get(key)),
  put: (s, val) => tx(s, "readwrite", (o) => o.put(val)),
  del: (s, key) => tx(s, "readwrite", (o) => o.delete(key)),
  all: (s) => tx(s, "readonly", (o) => o.getAll()),
  putMany: (s, vals) => tx(s, "readwrite", (o) => { for (const v of vals) o.put(v); }),
  clear: (s) => tx(s, "readwrite", (o) => o.clear()),
  byIndex: async (s, index, value) => { const d = await open(); return wrap(d.transaction(s).objectStore(s).index(index).getAll(value)); },
  countIndex: async (s, index, value) => { const d = await open(); return wrap(d.transaction(s).objectStore(s).index(index).count(value)); },
  delIndex: async (s, index, value) => {
    const d = await open();
    const t = d.transaction(s, "readwrite");
    const keys = await wrap(t.objectStore(s).index(index).getAllKeys(value));
    for (const k of keys) t.objectStore(s).delete(k);
    await new Promise((res) => { t.oncomplete = res; });
  },
};

// chave-valor com cache em memória
const kvCache = new Map();
export const kv = {
  async load() { for (const r of await db.all("kv")) kvCache.set(r.k, r.v); },
  get: (k, d) => (kvCache.has(k) ? kvCache.get(k) : d),
  async set(k, v) { kvCache.set(k, v); await db.put("kv", { k, v }); },
  async del(k) { kvCache.delete(k); await db.del("kv", k); },
  keys: () => [...kvCache.keys()],
};

export async function persistStorage() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch { }
  return false;
}
export async function storageEstimate() {
  try { return await navigator.storage.estimate(); } catch { return {}; }
}

// Backup: tudo menos os vídeos (que podem ser baixados de novo do Telegram)
export async function exportBackup() {
  const out = { app: "rodizio", version: 1, date: new Date().toISOString(), stores: {} };
  for (const s of ["kv", "lessons", "answers", "cards", "ucards", "maps", "exams", "ai"]) {
    let rows = await db.all(s);
    if (s === "kv") rows = rows.filter((r) => !["tgSession", "aiKey", "api"].includes(r.k));
    if (s === "lessons") rows = rows.map((l) => ({ ...l, status: l.status === "done" ? "remote" : l.status, bytes: 0 }));
    out.stores[s] = rows;
  }
  return new Blob([JSON.stringify(out)], { type: "application/json" });
}
export async function importBackup(file) {
  const data = JSON.parse(await file.text());
  if (data.app !== "rodizio") throw new Error("Arquivo não é um backup do Rodízio.");
  for (const [s, rows] of Object.entries(data.stores)) {
    if (!STORES[s]) continue;
    if (s === "lessons") {
      const local = new Map((await db.all("lessons")).map((l) => [l.id, l]));
      rows.forEach((r) => { const l = local.get(r.id); if (l?.status === "done") { r.status = "done"; r.bytes = l.bytes; } });
    }
    await db.putMany(s, rows);
  }
  await kv.load();
}
