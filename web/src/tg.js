// Telegram (GramJS) rodando direto no aparelho: login, leitura do canal e download em partes.
import { TelegramClient, Api } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { computeCheck } from "telegram/Password.js";
import bigInt from "big-integer";
import { kv, db } from "./store.js";
import { classifyText } from "./data.js";

const CHUNK = 512 * 1024;
const CONTEXT_WINDOW = 40;
let client = null;
let phoneCodeHash = null, phone = null;
const listeners = new Set();
export const onTg = (fn) => listeners.add(fn);
const emit = (ev, d) => listeners.forEach((fn) => { try { fn(ev, d); } catch (e) { console.error(e); } });

export const friendly = (e) => {
  const m = e?.errorMessage || e?.message || String(e);
  const map = {
    PHONE_NUMBER_INVALID: "Número de telefone inválido. Use +55 DDD número.",
    PHONE_CODE_INVALID: "Código incorreto. Confira o código que chegou no app do Telegram.",
    PHONE_CODE_EXPIRED: "O código expirou. Peça um novo.",
    PASSWORD_HASH_INVALID: "Senha da verificação em duas etapas incorreta.",
    API_ID_INVALID: "api_id / api_hash inválidos. Confira os dados em my.telegram.org.",
    API_ID_PUBLISHED_FLOOD: "Esta chave de API foi bloqueada pelo Telegram. Crie outra em my.telegram.org.",
    AUTH_KEY_UNREGISTERED: "Sua sessão do Telegram expirou. Entre novamente.",
    CHANNEL_PRIVATE: "Você não tem mais acesso a este canal.",
  };
  if (/FLOOD_WAIT/.test(m)) return `O Telegram pediu para aguardar ${e.seconds || "alguns"} segundos antes de tentar de novo.`;
  return map[m] || m;
};

async function ensure() {
  const api = kv.get("api");
  if (!api) throw new Error("Configure a chave da API do Telegram primeiro.");
  if (!client) {
    client = new TelegramClient(new StringSession(kv.get("tgSession", "")), Number(api.id), api.hash, {
      connectionRetries: 5, useWSS: true, deviceModel: "Rodízio", appVersion: "2.0", systemVersion: navigator.platform || "web",
    });
    client.setLogLevel("error");
  }
  if (!client.connected) await client.connect();
  return client;
}
const saveSession = () => kv.set("tgSession", client.session.save());

export async function resetClient() {
  if (client) { try { await client.disconnect(); } catch { } }
  client = null;
}

export async function isAuthorized() {
  if (!kv.get("api") || !kv.get("tgSession")) return false;
  try { return await (await ensure()).checkAuthorization(); } catch { return false; }
}
export async function me() {
  const u = await (await ensure()).getMe();
  return { name: [u.firstName, u.lastName].filter(Boolean).join(" "), username: u.username };
}
export async function sendCode(p) {
  phone = "+" + p.replace(/\D/g, "");
  const c = await ensure();
  const api = kv.get("api");
  const r = await c.sendCode({ apiId: Number(api.id), apiHash: api.hash }, phone);
  phoneCodeHash = r.phoneCodeHash;
}
export async function signIn(code) {
  const c = await ensure();
  try {
    await c.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash, phoneCode: code.replace(/\D/g, "") }));
  } catch (e) {
    if (e.errorMessage === "SESSION_PASSWORD_NEEDED") return { needPassword: true };
    throw e;
  }
  await saveSession();
  return { ok: true };
}
export async function signInPassword(pw) {
  const c = await ensure();
  const info = await c.invoke(new Api.account.GetPassword());
  await c.invoke(new Api.auth.CheckPassword({ password: await computeCheck(info, pw) }));
  await saveSession();
  return { ok: true };
}
export async function logout() {
  try { await (await ensure()).invoke(new Api.auth.LogOut()); } catch { }
  await kv.del("tgSession");
  await resetClient();
}

export async function listChannels() {
  const c = await ensure();
  const out = [];
  for (const d of await c.getDialogs({ limit: 400 })) {
    if (!d.isChannel && !d.isGroup) continue;
    out.push({
      id: d.id.toString(), title: d.title || d.name || "Sem nome", kind: d.isChannel && !d.isGroup ? "canal" : "grupo",
      protected: !!d.entity?.noforwards, members: d.entity?.participantsCount || null,
    });
  }
  return out;
}

// ---------- canais (vários ao mesmo tempo) ----------
const NEW_CTX = () => ({ area: null, topic: "geral", msg: 0 });
/** Lista de canais escolhidos. Converte o formato antigo (um canal só) na primeira leitura. */
export function channels() {
  let list = kv.get("channels");
  if (!list) {
    const old = kv.get("channel");
    list = old ? [{ id: old.id, title: old.title, lastMsgId: kv.get("lastMsgId", 0), lastContext: kv.get("lastContext", NEW_CTX()), lastSync: kv.get("lastSync", 0) }] : [];
    kv.set("channels", list);
  }
  return list;
}
export const hasChannels = () => channels().length > 0;
const changed = () => window.dispatchEvent(new Event("rodizio:channels"));
async function saveChannel(id, patch) {
  const list = channels().map((c) => (c.id === id ? { ...c, ...patch } : c));
  await kv.set("channels", list);
}
/** Define quais canais usar: mantém o progresso de leitura dos que já estavam e começa do zero os novos. */
export async function setChannels(selected) {
  const cur = new Map(channels().map((c) => [c.id, c]));
  await kv.set("channels", selected.map((s) => cur.get(s.id) ? { ...cur.get(s.id), title: s.title } : { id: s.id, title: s.title, lastMsgId: 0, lastContext: NEW_CTX(), lastSync: 0 }));
  changed();
}
/** Remove um canal; se pedido, apaga também as aulas dele (e os vídeos baixados). */
export async function removeChannel(id, deleteLessons) {
  await kv.set("channels", channels().filter((c) => c.id !== id));
  if (deleteLessons) for (const l of await db.all("lessons")) if (l.chatId === id) { await db.delIndex("chunks", "lessonId", l.id); await db.del("lessons", l.id); }
  changed();
}
export const channelTitle = (id) => channels().find((c) => c.id === id)?.title || "canal removido";
/** Ordem das aulas: canal (na ordem em que foram adicionados) e depois a ordem de postagem no canal. */
export function lessonOrder() {
  const idx = new Map(channels().map((c, i) => [c.id, i]));
  return (a, b) => (idx.get(a.chatId) ?? 99) - (idx.get(b.chatId) ?? 99) || a.msgId - b.msgId;
}
export const lastSync = () => Math.max(0, ...channels().map((c) => c.lastSync || 0));

// ---------- indexação ----------
let syncing = false;
export const isSyncing = () => syncing;
/** Lê as mensagens novas de todos os canais (ou só de `only`), um de cada vez. */
export async function sync(only) {
  if (syncing) return;
  syncing = true;
  const list = channels().filter((ch) => !only || ch.id === only);
  let scanned = 0, added = 0;
  const errors = [], protectedCh = [];
  try {
    const c = await ensure();
    for (const [i, ch] of list.entries()) {
      const label = list.length > 1 ? `${ch.title} (${i + 1}/${list.length})` : ch.title;
      try {
        const entity = await c.getEntity(bigInt(ch.id));
        const chatProtected = !!entity.noforwards;
        if (chatProtected) protectedCh.push(ch.title);
        let lastId = ch.lastMsgId || 0;
        let ctx = ch.lastContext || NEW_CTX();
        let batch = [];
        emit("sync", { state: "running", scanned, added, channel: label });
        for await (const m of c.iterMessages(entity, { reverse: true, minId: lastId, limit: undefined })) {
          scanned++;
          const text = m.message || "";
          const f = m.file;
          let kind = null;
          if (f) {
            const mime = (f.mimeType || "").toLowerCase();
            if (m.video || mime.startsWith("video/")) kind = "video";
            else if (mime === "application/pdf") kind = "pdf";
          }
          if (!kind) {
            const r = classifyText(text);
            if (r.area && r.conf >= 2) ctx = { area: r.area, topic: r.topic, msg: m.id };
          } else {
            const name = f.name || "";
            let r = classifyText(text, name), source = "auto";
            if (r.area) { if (r.conf >= 2) ctx = { area: r.area, topic: r.topic, msg: m.id }; }
            else if (ctx.area && m.id - ctx.msg <= CONTEXT_WINDOW) { r = { area: ctx.area, topic: ctx.topic }; source = "contexto"; }
            else r = { area: "outros", topic: "geral" };
            let title = (text.split("\n").map((s) => s.trim()).find(Boolean) || "");
            if (!title) title = name.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_/g, " ").trim();
            const dur = (m.document?.attributes || []).find((a) => a.className === "DocumentAttributeVideo")?.duration || 0;
            batch.push({
              id: `${ch.id}:${m.id}`, chatId: ch.id, msgId: m.id, title: (title || `Aula #${m.id}`).slice(0, 160), caption: text, filename: name,
              mime: f.mimeType, size: Number(f.size || 0), duration: Math.round(dur), date: new Date(m.date * 1000).toISOString(), kind,
              area: r.area, topic: r.topic, src: source, protected: chatProtected || !!m.noforwards, status: "remote", bytes: 0,
              position: 0, watchedAt: null, reviewStage: 0, nextReview: null, note: "",
            });
            added++;
          }
          lastId = Math.max(lastId, m.id);
          if (scanned % 200 === 0) {
            await db.putMany("lessons", batch); batch = [];
            await saveChannel(ch.id, { lastMsgId: lastId, lastContext: ctx });
            emit("sync", { state: "running", scanned, added, channel: label });
          }
        }
        await db.putMany("lessons", batch);
        await saveChannel(ch.id, { lastMsgId: lastId, lastContext: ctx, lastSync: Date.now() });
      } catch (e) {
        errors.push(`${ch.title}: ${friendly(e)}`);
      }
    }
    if (errors.length && errors.length === list.length) emit("sync", { state: "error", error: errors.join(" · ") });
    else emit("sync", { state: "done", scanned, added, channels: list.length, errors, protected: protectedCh });
  } catch (e) {
    emit("sync", { state: "error", error: friendly(e) });
  } finally { syncing = false; }
}

// ---------- downloads (partes de 512 KB no IndexedDB, retomáveis) ----------
const queue = [];
let workers = 0;
export const progress = {};
export async function enqueue(ids) {
  let n = 0;
  for (const id of ids) {
    const l = await db.get("lessons", id);
    if (!l || ["done", "queued", "downloading"].includes(l.status)) continue;
    if (l.protected) { emit("download", { id, state: "blocked" }); continue; }
    l.status = "queued"; await db.put("lessons", l);
    queue.push(id); n++;
    emit("download", { id, state: "queued" });
  }
  while (workers < 2 && queue.length) worker();
  return n;
}
async function worker() {
  workers++;
  try {
    while (queue.length) {
      const id = queue.shift();
      try { await download(id); } catch (e) {
        const l = await db.get("lessons", id);
        if (l) { l.status = "error"; await db.put("lessons", l); }
        emit("download", { id, state: "error", error: friendly(e) });
      } finally { delete progress[id]; }
    }
  } finally { workers--; }
}
async function download(id) {
  let l = await db.get("lessons", id);
  const c = await ensure();
  const entity = await c.getEntity(bigInt(l.chatId));
  const [msg] = await c.getMessages(entity, { ids: [l.msgId] });
  if (!msg || !msg.document) throw new Error("Mensagem não encontrada no canal (pode ter sido apagada).");
  if (entity.noforwards || msg.noforwards) {
    l.protected = true; l.status = "remote"; await db.put("lessons", l);
    emit("download", { id, state: "blocked" }); return;
  }
  const doc = msg.document;
  const total = Number(doc.size);
  const have = await db.countIndex("chunks", "lessonId", id);  // retoma de onde parou
  let idx = have, got = have * CHUNK;
  l.status = "downloading"; await db.put("lessons", l);
  const loc = new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: "" });
  let last = 0;
  for await (const buf of c.iterDownload({ file: loc, requestSize: CHUNK, offset: bigInt(got), fileSize: bigInt(total), dcId: doc.dcId })) {
    await db.put("chunks", { lessonId: id, idx: idx++, blob: new Blob([buf]) });
    got += buf.length;
    const now = Date.now();
    if (now - last > 400) { last = now; progress[id] = got / total; emit("download", { id, state: "downloading", pct: got / total }); }
  }
  l = await db.get("lessons", id);
  const d = new Date();
  l.status = "done"; l.bytes = got;
  l.downloadedAt = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await db.put("lessons", l);
  emit("download", { id, state: "done" });
}
/** Monta o arquivo a partir das partes (o navegador mantém os blobs em disco, sem carregar tudo na memória). */
export async function lessonBlob(l) {
  const parts = (await db.byIndex("chunks", "lessonId", l.id)).sort((a, b) => a.idx - b.idx).map((c) => c.blob);
  return parts.length ? new Blob(parts, { type: l.mime || (l.kind === "pdf" ? "application/pdf" : "video/mp4") }) : null;
}
export async function deleteLessonFile(id) {
  await db.delIndex("chunks", "lessonId", id);
  const l = await db.get("lessons", id);
  if (l) { l.status = "remote"; l.bytes = 0; await db.put("lessons", l); }
}
export async function resetStuck() {
  for (const l of await db.all("lessons")) if (["queued", "downloading"].includes(l.status)) { l.status = "remote"; await db.put("lessons", l); }
}
