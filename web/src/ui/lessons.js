import { $, $$, el, esc, toast, dot, areaTag, topicTag, fmtDur, fmtD, fmtDLong, fmtBytes, register, show, refresh, currentView, download, onLeave, modal } from "./core.js";
import { D, areaName, areaColor, topicName } from "../data.js";
import { db, kv } from "../store.js";
import * as tg from "../tg.js";
import { markWatched, markReviewed, lessonSeconds, settings, today, pickQuestions, questionsForLesson } from "../study.js";
import { subjectTerms } from "../data.js";

const PLAN_LABEL = { review: "Revisão", focus: "Tema do dia", catchup: "Recuperar temas anteriores da trilha", next: "Pré-estudo do próximo rodízio", other: "Temas que mais caem nas outras áreas" };
const dl = {};

tg.onTg((ev, d) => {
  if (ev !== "download") return;
  dl[d.id] = d;
  if (d.state === "error") toast("Falha no download: " + (d.error || ""), true);
  if (d.state === "blocked") toast("Aula protegida pelo dono do canal — download não permitido.", true);
  $$(`[data-dl="${CSS.escape(d.id)}"]`).forEach((b) => renderDl(b, { id: d.id, kind: b.dataset.kind, status: d.state, protected: d.state === "blocked" }));
  if (d.state === "done" && currentView() === "player" && playerId === d.id) show("player", { id: d.id, back: playerBack });
});

export function renderDl(b, l) {
  const st = dl[l.id] && dl[l.id].state !== "done" ? dl[l.id].state : l.status;
  b.disabled = false; b.onclick = null;
  if (l.protected || st === "blocked") { b.textContent = "🔒 Protegida"; b.disabled = true; return; }
  if (st === "done") { b.textContent = l.kind === "pdf" ? "📄 Abrir" : "▶ Assistir"; b.onclick = (e) => { e.stopPropagation(); show("player", { id: l.id, back: currentView() }); }; return; }
  if (st === "queued") { b.textContent = "Na fila…"; b.disabled = true; return; }
  if (st === "downloading") { const p = Math.round((dl[l.id]?.pct || tg.progress[l.id] || 0) * 100); b.innerHTML = `<span class="minibar"><span style="width:${p}%"></span></span> ${p}%`; b.disabled = true; return; }
  if (!kv.get("tgSession")) { b.textContent = "Conectar Telegram"; b.onclick = (e) => { e.stopPropagation(); show("settings"); }; return; }
  b.textContent = st === "error" ? "↻ Tentar de novo" : "⬇ Baixar";
  b.onclick = async (e) => { e.stopPropagation(); await tg.enqueue([l.id]); };
}

export function lessonRow(l, opts = {}) {
  const review = l.planType === "review";
  const done = opts.plan ? l.done : !!l.watchedAt;
  const row = el(`<div class="lesson ${done && opts.plan ? "done" : ""}">
    <span class="stripe" style="background:${areaColor(l.area)}"></span>
    <button class="check ${done ? "on" : ""}" title="${review ? "Marcar revisão como feita" : "Marcar como assistida"}">✓</button>
    <div class="info"><div class="title" title="${esc(l.title)}">${esc(l.title)}</div>
      <div class="meta">${opts.plan ? `<span class="tag">${PLAN_LABEL[l.planType]}</span>` : ""}${opts.select ? "" : areaTag(l.area)}${topicTag(l.topic)}
        <span>${l.kind === "pdf" ? "PDF" : "Vídeo"} · ${fmtDur(opts.plan ? l.est : l.duration)}</span>${l.src === "contexto" ? `<span title="Área deduzida pelas mensagens vizinhas do canal">· por contexto</span>` : ""}${l.status === "done" ? "<span>· no aparelho</span>" : ""}${tg.channels().length > 1 ? `<span>· ${esc(tg.channelTitle(l.chatId))}</span>` : ""}</div></div>
    ${opts.select ? `<select class="sel-area">${[...D.areas.map((a) => [a.id, a.name]), ["outros", "Outros"]].map(([id, n]) => `<option value="${id}" ${id === l.area ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>` : ""}
    <button class="btn sm dl" data-dl="${esc(l.id)}" data-kind="${l.kind}"></button></div>`);
  renderDl($("[data-dl]", row), l);
  $(".title", row).onclick = () => show("player", { id: l.id, back: currentView() });
  $(".check", row).onclick = async () => { if (review) { if (!l.done) await markReviewed(l.id); } else await markWatched(l.id, !done); refresh(); };
  if (opts.select) $(".sel-area", row).onchange = async (e) => {
    const x = await db.get("lessons", l.id); x.area = e.target.value; x.topic = "geral"; x.src = "manual"; await db.put("lessons", x);
    $(".stripe", row).style.background = areaColor(x.area); toast(`Movida para ${areaName(x.area)}`);
  };
  return row;
}

/* ---------- Biblioteca ---------- */
const lib = { area: null, search: "", status: "", channel: "" };
register("library", async (v) => {
  const all = (await db.all("lessons")).sort(tg.lessonOrder());
  const chans = tg.channels();
  if (lib.channel && (chans.length < 2 || !chans.some((c) => c.id === lib.channel))) lib.channel = "";
  if (!all.length) {
    v.innerHTML = `<div class="view-head"><div><h1>Aulas</h1></div></div><div class="empty"><div class="ic">📭</div><h2>Nenhuma aula ainda</h2><p>${tg.hasChannels() ? "Toque em “Sincronizar” para ler os canais." : "Conecte seu Telegram em Ajustes e escolha um ou mais canais de aulas."}</p></div>`;
    return;
  }
  const counts = {}; all.forEach((l) => counts[l.area] = (counts[l.area] || 0) + 1);
  const used = all.filter((l) => l.status === "done").reduce((s, l) => s + (l.bytes || 0), 0);
  v.innerHTML = `<div class="view-head"><div><h1>Aulas</h1><p>${all.length} aulas de ${chans.length > 1 ? `${chans.length} canais` : `“${esc(chans[0]?.title || "")}”`} · ${fmtBytes(used)} baixados neste aparelho</p></div><span class="spacer"></span>${used ? `<button class="btn" id="l-manage">🗑 Gerenciar baixadas</button>` : ""}${kv.get("tgSession") ? `<button class="btn" id="l-sync">↻ Sincronizar</button>` : ""}</div>
    <div class="chips" id="l-chips">${[[null, "Todas", all.length], ...[...D.areas.map((a) => a.id), "outros"].map((a) => [a, areaName(a), counts[a] || 0])].map(([k, n, c]) => `<span class="chip ${lib.area === k ? "active" : ""}" data-a="${k ?? ""}">${k ? dot(k) : ""}${esc(n)} <b>${c}</b></span>`).join("")}</div>
    <div class="toolbar"><input type="text" id="l-search" placeholder="Buscar por título…" value="${esc(lib.search)}">
      ${chans.length > 1 ? `<select id="l-ch"><option value="">Todos os canais</option>${chans.map((c) => `<option value="${esc(c.id)}" ${lib.channel === c.id ? "selected" : ""}>${esc(c.title)}</option>`).join("")}</select>` : ""}
      <select id="l-status"><option value="">Todas</option><option value="pending">Não assistidas</option><option value="watched">Assistidas</option><option value="done">Baixadas</option></select></div>
    <div id="l-list" class="plan-list"></div>`;
  $("#l-status", v).value = lib.status;
  $("#l-manage", v) && ($("#l-manage", v).onclick = () => manageDownloads(() => show("library")));
  $("#l-sync", v) && ($("#l-sync", v).onclick = () => { tg.sync(); toast("Sincronizando o canal…"); });
  $$("#l-chips .chip", v).forEach((c) => c.onclick = () => { lib.area = c.dataset.a || null; show("library"); });
  let t; $("#l-search", v).oninput = (e) => { clearTimeout(t); t = setTimeout(() => { lib.search = e.target.value; draw(); }, 200); };
  $("#l-status", v).onchange = (e) => { lib.status = e.target.value; draw(); };
  $("#l-ch", v) && ($("#l-ch", v).onchange = (e) => { lib.channel = e.target.value; draw(); });
  const draw = () => {
    const s = lib.search.toLowerCase();
    const list = all.filter((l) => (!lib.area || l.area === lib.area) && (!lib.channel || l.chatId === lib.channel) && (!s || (l.title + " " + l.caption).toLowerCase().includes(s)) &&
      (!lib.status || (lib.status === "pending" ? !l.watchedAt : lib.status === "watched" ? l.watchedAt : l.status === "done")));
    const box = $("#l-list", v); box.innerHTML = "";
    if (!list.length) { box.innerHTML = `<div class="empty"><p>Nenhuma aula encontrada.</p></div>`; return; }
    const frag = document.createDocumentFragment();
    list.slice(0, 800).forEach((l) => frag.append(lessonRow(l, { select: true })));
    box.append(frag);
  };
  draw();
});

/* ---------- Player ---------- */
let playerId = null, playerBack = "today", url = null, saveTimer = null;
register("player", async (v, { id, back }) => {
  playerId = id; playerBack = back || playerBack;
  const l = await db.get("lessons", id);
  if (!l) return show(playerBack);
  const blob = l.status === "done" ? await tg.lessonBlob(l) : null;
  if (l.status === "done" && !blob) { l.status = "remote"; await db.put("lessons", l); }
  if (url) URL.revokeObjectURL(url);
  url = blob ? URL.createObjectURL(blob) : null;
  const speed = parseFloat(localStorage.getItem("speed") || settings().speed);
  const reviewDue = l.nextReview && l.nextReview <= today();
  const media = url ? (l.kind === "pdf" ? `<div class="player-box pdf"><iframe src="${url}"></iframe></div>` : `<div class="player-box"><video src="${url}" controls autoplay playsinline></video></div>`)
    : `<div class="player-box"><div style="text-align:center;padding:30px"><p>${l.protected ? "Esta aula está protegida pelo dono do canal e não pode ser baixada." : "Esta aula ainda não está neste aparelho."}</p><button class="btn sm dl" data-dl="${esc(l.id)}" data-kind="${l.kind}"></button></div></div>`;
  v.innerHTML = `<div class="row" style="margin-bottom:14px"><button class="btn ghost" id="p-back">← Voltar</button></div>
    <div class="player-grid"><div>${media}<h1 style="margin-top:16px;font-size:21px">${esc(l.title)}</h1>
      ${l.caption && l.caption.trim() !== l.title ? `<p class="muted" style="white-space:pre-wrap;max-height:160px;overflow:auto">${esc(l.caption)}</p>` : ""}
      <label class="field" style="margin-top:12px">Minhas anotações<textarea id="p-note" rows="5" placeholder="Pontos importantes, dúvidas, pegadinhas…">${esc(l.note || "")}</textarea></label></div>
    <div class="card side-card">
      <label class="field">Grande área<select id="p-area">${[...D.areas.map((a) => [a.id, a.name]), ["outros", "Outros"]].map(([k, n]) => `<option value="${k}" ${k === l.area ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
      <label class="field">Tema<select id="p-topic"></select></label>
      ${l.kind === "video" ? `<div><div class="muted small" style="margin-bottom:6px">Velocidade</div><div class="speeds">${[1, 1.25, 1.5, 1.75, 2, 2.5].map((s) => `<button data-s="${s}" class="${s === speed ? "active" : ""}">${s}x</button>`).join("")}</div></div>` : ""}
      <div class="muted small">${l.kind === "pdf" ? "PDF" : "Vídeo · " + fmtDur(l.duration)}${l.size ? " · " + fmtBytes(l.size) : ""}</div>
      <button class="btn ${l.watchedAt ? "" : "primary"} full" id="p-watch">${l.watchedAt ? "✓ Assistida · desmarcar" : "Marcar como assistida"}</button>
      ${reviewDue ? `<button class="btn full" id="p-review">✓ Revisão feita</button>` : ""}
      ${l.nextReview ? `<div class="muted small">Próxima revisão: ${fmtD(l.nextReview)}</div>` : ""}
      <button class="btn full" id="p-q">📝 Questões desta aula</button><div class="muted small" id="p-q-info"></div>
      ${url ? `<button class="btn ghost sm" id="p-save">Salvar arquivo</button><button class="btn ghost danger sm" id="p-del">Apagar do aparelho</button>` : ""}
    </div></div>`;
  const b = $("[data-dl]", v); if (b) renderDl(b, l);
  const fillTopics = () => { const a = D.areaById[$("#p-area", v).value]; $("#p-topic", v).innerHTML = (a ? a.topics : []).map((t) => `<option value="${t.id}" ${t.id === l.topic ? "selected" : ""}>${esc(t.name)}</option>`).join("") + `<option value="geral" ${l.topic === "geral" ? "selected" : ""}>Geral</option>`; };
  fillTopics();
  const save = async (patch) => { const x = await db.get("lessons", id); Object.assign(x, patch); await db.put("lessons", x); Object.assign(l, patch); };
  $("#p-back", v).onclick = () => show(playerBack);
  $("#p-area", v).onchange = async (e) => { await save({ area: e.target.value, topic: "geral", src: "manual" }); fillTopics(); toast("Área atualizada"); };
  $("#p-topic", v).onchange = async (e) => { await save({ topic: e.target.value, src: "manual" }); toast("Tema atualizado"); };
  let nt; $("#p-note", v).oninput = (e) => { clearTimeout(nt); nt = setTimeout(() => save({ note: e.target.value }), 500); };
  $("#p-watch", v).onclick = async () => { await markWatched(id, !l.watchedAt); show("player", { id, back: playerBack }); };
  $("#p-review", v) && ($("#p-review", v).onclick = async () => { await markReviewed(id); toast("Revisão registrada ✓"); show("player", { id, back: playerBack }); });
  questionsForLesson(l, 10).then((r) => { const box = $("#p-q-info", v); if (box) box.textContent = r.totalSubject ? `${r.totalSubject} questões do banco tratam do assunto desta aula` : "Sem questões específicas do assunto; usa questões do tema"; });
  $("#p-q", v).onclick = async () => {
    const r = await questionsForLesson(l, 10);
    const terms = subjectTerms(l);
    const title = r.subjectIds.length || r.relatedIds.length ? `Questões · ${l.title}` : `Questões · ${topicName(l.topic) || areaName(l.area)}`;
    show("questions", { session: { qids: r.ids, title, subjectIds: r.subjectIds, relatedIds: r.relatedIds, subjectNote: r.subjectIds.length || r.relatedIds.length ? [r.subjectIds.length && `${r.subjectIds.length} do assunto da aula`, r.relatedIds.length && `${r.relatedIds.length} relacionada${r.relatedIds.length > 1 ? "s" : ""} ao assunto`, r.ids.length - r.subjectIds.length - r.relatedIds.length > 0 && `${r.ids.length - r.subjectIds.length - r.relatedIds.length} do tema ${topicName(l.topic)}`].filter(Boolean).join(" + ") : `Nenhuma questão do banco cita ${terms.length ? `“${terms.slice(0, 3).join(", ")}”` : "o assunto do título"}; questões do tema ${topicName(l.topic)}` }, back: "player", backParams: { id, back: playerBack }, navAs: "questions" });
  };
  $("#p-save", v) && ($("#p-save", v).onclick = () => download(blob, l.filename || `${l.title}.${l.kind === "pdf" ? "pdf" : "mp4"}`));
  $("#p-del", v) && ($("#p-del", v).onclick = async () => { if (confirm("Apagar o arquivo desta aula do aparelho? Você pode baixar de novo depois.")) { await tg.deleteLessonFile(id); show("player", { id, back: playerBack }); } });
  const vid = $("video", v);
  if (vid) {
    vid.onloadedmetadata = () => { vid.playbackRate = speed; if (l.position > 5 && l.position < vid.duration - 30) { vid.currentTime = l.position; toast("Continuando de onde você parou"); } };
    vid.onratechange = () => $$(".speeds button", v).forEach((x) => x.classList.toggle("active", +x.dataset.s === vid.playbackRate));
    $$(".speeds button", v).forEach((x) => x.onclick = () => { vid.playbackRate = +x.dataset.s; localStorage.setItem("speed", x.dataset.s); });
    vid.onended = async () => { if (!l.watchedAt) { await markWatched(id, true); toast("Aula concluída ✓ — revisão agendada para amanhã"); show("player", { id, back: playerBack }); } };
    vid.onerror = () => toast("Este aparelho não consegue tocar esse formato de vídeo. Use “Salvar arquivo” e abra num player externo.", true);
    clearInterval(saveTimer);
    saveTimer = setInterval(() => { if (!vid.paused) save({ position: vid.currentTime }); }, 10000);
  }
});
onLeave("player", () => {
  clearInterval(saveTimer);
  const vid = $("#main video");
  if (vid) { if (vid.currentTime > 5) db.get("lessons", playerId).then((x) => { if (x) { x.position = vid.currentTime; db.put("lessons", x); } }); vid.pause(); }
  if (url) { URL.revokeObjectURL(url); url = null; }
});

/* ---------- Gerenciar aulas baixadas (apagar por dia, com confirmação) ---------- */
const UNKNOWN = "sem-data";
export async function manageDownloads(after) {
  const done = (await db.all("lessons")).filter((l) => l.status === "done");
  if (!done.length) return toast("Nenhuma aula baixada neste aparelho.");
  const groups = {};
  for (const l of done) (groups[l.downloadedAt || UNKNOWN] ||= []).push(l);
  const days = Object.keys(groups).sort((a, b) => (a === UNKNOWN ? 1 : b === UNKNOWN ? -1 : b.localeCompare(a)));
  const size = (ls) => ls.reduce((s, l) => s + (l.bytes || l.size || 0), 0);
  const dayLabel = (d) => d === UNKNOWN ? "Data não registrada (baixadas antes desta versão)" : fmtDLong(d);
  const m = modal(`<h2>Aulas baixadas</h2>
    <p class="muted small">Agrupadas pelo dia em que foram baixadas. Marque os dias (ou aulas) que quer apagar deste aparelho. Seu progresso, anotações e marcações de assistida continuam; a aula pode ser baixada de novo depois.</p>
    <div class="row wrap" style="margin:8px 0 12px;gap:8px"><button class="btn sm" id="dm-all">Marcar tudo</button><button class="btn sm" id="dm-watched">Marcar só as já assistidas</button><button class="btn sm ghost" id="dm-none">Desmarcar</button></div>
    <div class="dm-list">${days.map((d) => `<details class="dm-day"><summary><label class="check" onclick="event.stopPropagation()"><input type="checkbox" data-day="${d}"> <b>${esc(dayLabel(d))}</b></label><span class="spacer"></span><span class="muted small">${groups[d].length} aula${groups[d].length > 1 ? "s" : ""} · ${fmtBytes(size(groups[d]))}</span></summary>
      ${groups[d].map((l) => `<label class="dm-lesson"><input type="checkbox" data-l="${esc(l.id)}" data-of="${d}"><span class="dot" style="background:${areaColor(l.area)}"></span><span class="dm-title">${esc(l.title)}</span><span class="muted small">${l.watchedAt ? "✓ assistida · " : ""}${fmtBytes(l.bytes || l.size || 0)}</span></label>`).join("")}</details>`).join("")}</div>
    <div class="row" style="margin-top:14px"><span class="muted small" id="dm-sum"></span><span class="spacer"></span><button class="btn danger" id="dm-go" disabled>Apagar</button></div>`, { wide: true });
  const root = m.root;
  const byId = new Map(done.map((l) => [l.id, l]));
  const lessonBoxes = () => $$("[data-l]", root);
  const update = () => {
    for (const d of days) {
      const boxes = lessonBoxes().filter((b) => b.dataset.of === d);
      const n = boxes.filter((b) => b.checked).length;
      const dayBox = $(`[data-day="${d}"]`, root);
      dayBox.checked = n === boxes.length; dayBox.indeterminate = n > 0 && n < boxes.length;
    }
    const sel = lessonBoxes().filter((b) => b.checked).map((b) => byId.get(b.dataset.l));
    $("#dm-sum", root).textContent = sel.length ? `${sel.length} aula${sel.length > 1 ? "s" : ""} selecionada${sel.length > 1 ? "s" : ""} · libera ${fmtBytes(size(sel))}` : "Nada selecionado";
    const go = $("#dm-go", root); go.disabled = !sel.length; go.textContent = sel.length ? `Apagar ${sel.length} aula${sel.length > 1 ? "s" : ""}` : "Apagar";
  };
  $$("[data-day]", root).forEach((b) => b.onchange = () => { lessonBoxes().filter((x) => x.dataset.of === b.dataset.day).forEach((x) => x.checked = b.checked); update(); });
  lessonBoxes().forEach((b) => b.onchange = update);
  $("#dm-all", root).onclick = () => { lessonBoxes().forEach((b) => b.checked = true); update(); };
  $("#dm-none", root).onclick = () => { lessonBoxes().forEach((b) => b.checked = false); update(); };
  $("#dm-watched", root).onclick = () => { lessonBoxes().forEach((b) => b.checked = !!byId.get(b.dataset.l).watchedAt); update(); };
  $("#dm-go", root).onclick = () => {
    const sel = lessonBoxes().filter((b) => b.checked).map((b) => byId.get(b.dataset.l));
    const selDays = [...new Set(sel.map((l) => l.downloadedAt || UNKNOWN))];
    // confirmação explícita antes de apagar
    const c = modal(`<h2>Apagar ${sel.length} aula${sel.length > 1 ? "s" : ""} baixada${sel.length > 1 ? "s" : ""}?</h2>
      <p>Serão apagados deste aparelho os arquivos de vídeo/PDF de:</p>
      <ul class="dm-confirm">${selDays.map((d) => `<li><b>${esc(dayLabel(d))}</b>: ${sel.filter((l) => (l.downloadedAt || UNKNOWN) === d).length} aula(s)</li>`).join("")}</ul>
      <div class="cost-box"><b>Espaço liberado:</b> ${fmtBytes(size(sel))}</div>
      <p class="muted small">Não dá para desfazer, mas as aulas continuam na lista e podem ser baixadas de novo do Telegram. Progresso, anotações e revisões não são afetados.</p>
      <div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn ghost" id="dc-no">Cancelar</button><button class="btn danger" id="dc-yes">Sim, apagar</button></div>`);
    $("#dc-no", c.root).onclick = () => c.close();
    $("#dc-yes", c.root).onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = "Apagando…";
      for (const l of sel) await tg.deleteLessonFile(l.id);
      c.close(); m.close();
      toast(`${sel.length} aula${sel.length > 1 ? "s" : ""} apagada${sel.length > 1 ? "s" : ""} · ${fmtBytes(size(sel))} liberados ✓`);
      after?.();
    };
  };
  update();
}

export { PLAN_LABEL };
