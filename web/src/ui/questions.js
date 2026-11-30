import { $, $$, el, esc, toast, busy, md, dot, areaTag, topicTag, modal, register, show, pct, fmtDur, fmtD } from "./core.js";
import { D, areaName, areaColor, topicName, regionName, sourceLabel, filterQuestions } from "../data.js";
import { db, kv } from "../store.js";
import { answerQuestion, answersMap, pickQuestions, today, addActivity } from "../study.js";
import { hasAI, hasKey, explainQuestion, friendlyAI, usageLog, fmtCost } from "../ai.js";
import { confirmCost, costHint } from "./costs.js";

const SOURCES = ["Revalida", "ENARE", "ENAMED", "FUVEST/USP", "Original"];

/* ================= Sessão de questões ================= */
export async function runSession(root, qids, { title = "Questões", mode = "practice", minutes = 0, onExit, examId, subjectIds = [], relatedIds = [], subjectNote = "" } = {}) {
  const subjSet = new Set(subjectIds), relSet = new Set(relatedIds);
  if (!qids.length) { root.innerHTML = `<div class="empty"><div class="ic">🔎</div><h2>Nenhuma questão encontrada</h2><p>Mude os filtros e tente de novo.</p></div>`; return; }
  const exam = mode === "exam";
  const state = { i: 0, picks: {}, struck: {}, answered: {}, started: Date.now(), qStart: Date.now(), results: [] };
  const deadline = exam && minutes ? Date.now() + minutes * 60000 : null;
  let timer;
  root.innerHTML = `<div class="sess">
    <div class="sess-head"><button class="btn ghost" id="s-exit">← Sair</button><div><b>${esc(title)}</b><div class="muted small" id="s-sub"></div></div><span class="spacer"></span>
      ${exam ? `<div class="timer" id="s-timer"></div><button class="btn primary" id="s-finish">Finalizar simulado</button>` : ""}</div>
    ${subjectNote ? `<div class="notice small" style="margin-bottom:12px">📌 ${esc(subjectNote)}</div>` : ""}
    <div class="bar thin"><span id="s-bar"></span></div>
    ${exam ? `<div class="qgrid" id="s-grid"></div>` : ""}
    <div id="s-body"></div></div>`;
  const body = $("#s-body", root);
  $("#s-exit", root).onclick = () => { if (exam && !state.done && !confirm("Sair do simulado? As respostas marcadas serão perdidas.")) return; clearInterval(timer); onExit?.(); };
  if (exam) {
    $("#s-finish", root).onclick = () => { const left = qids.length - Object.keys(state.picks).length; if (!left || confirm(`Faltam ${left} questões sem resposta. Finalizar mesmo assim?`)) finishExam(); };
    if (deadline) { const tick = () => { const s = Math.max(0, Math.round((deadline - Date.now()) / 1000)); $("#s-timer", root).textContent = `⏱ ${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; $("#s-timer", root).classList.toggle("warn", s < 300); if (!s) { clearInterval(timer); toast("Tempo esgotado!"); finishExam(); } }; tick(); timer = setInterval(tick, 1000); }
  }
  const drawGrid = () => { if (!exam) return; $("#s-grid", root).innerHTML = qids.map((id, i) => { const r = state.results[i]; return `<button class="${i === state.i ? "cur" : ""} ${state.picks[id] ? "ans" : ""} ${r ? (r.ok ? "ok" : "bad") : ""}" data-i="${i}">${i + 1}</button>`; }).join(""); $$("#s-grid button", root).forEach((b) => b.onclick = () => { state.i = +b.dataset.i; draw(); }); };
  const answersCache = await answersMap();

  function draw() {
    const id = qids[state.i], q = D.qById[id];
    const done = !!state.answered[id];
    const okCount = Object.values(state.answered).filter((a) => a.ok).length, n = Object.keys(state.answered).length;
    $("#s-sub", root).textContent = exam && !state.done ? `Questão ${state.i + 1} de ${qids.length} · ${Object.keys(state.picks).length} respondidas` : `Questão ${state.i + 1} de ${qids.length} · ${okCount}/${n} acertos`;
    $("#s-bar", root).style.width = `${((exam ? Object.keys(state.picks).length : n) / qids.length) * 100}%`;
    drawGrid();
    const prev = answersCache.get(id);
    body.innerHTML = `<div class="qcard">
      <div class="qmeta">${subjSet.has(id) ? `<span class="tag okc">Assunto da aula</span>` : relSet.has(id) ? `<span class="tag">Relacionada ao assunto</span>` : ""}${areaTag(q.area)}${topicTag(q.topic)}<span class="tag ghost">${esc(sourceLabel(q))}</span><span class="tag ghost">${esc(regionName(q.region))}</span>
        ${prev ? `<span class="tag ${prev.lastOk ? "okc" : "badc"}">Você já fez: ${prev.lastOk ? "acertou" : "errou"}</span>` : ""}<span class="spacer"></span>
        <button class="icon-btn ${prev?.fav ? "on" : ""}" id="q-fav" title="Favoritar">★</button></div>
      <div class="qstem">${esc(q.stem).replace(/\n/g, "<br>")}</div>
      <div class="alts">${Object.entries(q.opts).map(([k, v]) => `<div class="alt ${state.picks[id] === k ? "picked" : ""} ${state.struck[id]?.has(k) ? "struck" : ""} ${done ? (k === q.ans ? "correct" : state.picks[id] === k ? "wrong" : "") : ""}" data-k="${k}">
        <span class="letter">${k}</span><span class="atext">${esc(v)}</span>${done ? "" : `<button class="strike" title="Riscar alternativa">✂</button>`}</div>`).join("")}</div>
      <div class="row wrap" id="q-actions" style="margin-top:16px">
        ${state.i > 0 ? `<button class="btn ghost" id="q-prev">← Anterior</button>` : ""}<span class="spacer"></span>
        ${!exam || state.done ? (done ? `<button class="btn" id="q-card">+ Flashcard</button><button class="btn primary" id="q-next">${state.i < qids.length - 1 ? "Próxima →" : "Ver resultado"}</button>` : `<button class="btn primary" id="q-answer" ${state.picks[id] ? "" : "disabled"}>Responder</button>`)
        : `<button class="btn primary" id="q-next">${state.i < qids.length - 1 ? "Próxima →" : "Revisar e finalizar"}</button>`}
      </div>
      <div id="q-exp"></div></div>`;
    $$(".alt", body).forEach((a) => {
      a.onclick = (e) => {
        if (done || e.target.classList.contains("strike")) return;
        state.picks[id] = a.dataset.k;
        if (exam) { drawGrid(); $("#s-sub", root).textContent = `Questão ${state.i + 1} de ${qids.length} · ${Object.keys(state.picks).length} respondidas`; }
        $$(".alt", body).forEach((x) => x.classList.toggle("picked", x === a));
        const ans = $("#q-answer", body); if (ans) ans.disabled = false;
      };
      const s = $(".strike", a);
      if (s) s.onclick = () => { (state.struck[id] ||= new Set()); state.struck[id].has(a.dataset.k) ? state.struck[id].delete(a.dataset.k) : state.struck[id].add(a.dataset.k); a.classList.toggle("struck"); };
    });
    $("#q-fav", body).onclick = async (e) => { const r = (await db.get("answers", id)) || { qid: id, tries: [], fav: false }; r.fav = !r.fav; await db.put("answers", r); e.target.classList.toggle("on", r.fav); };
    $("#q-prev", body) && ($("#q-prev", body).onclick = () => { state.i--; state.qStart = Date.now(); draw(); });
    $("#q-answer", body) && ($("#q-answer", body).onclick = async () => {
      const ok = await answerQuestion(id, state.picks[id], (Date.now() - state.qStart) / 1000);
      state.answered[id] = { ok, pick: state.picks[id] };
      draw();
    });
    $("#q-next", body) && ($("#q-next", body).onclick = () => {
      if (state.i < qids.length - 1) { state.i++; state.qStart = Date.now(); draw(); }
      else if (exam && !state.done) $("#s-finish", root).click();
      else summary();
    });
    $("#q-card", body) && ($("#q-card", body).onclick = () => cardFromQuestion(q));
    if (done) explanation($("#q-exp", body), q, state.picks[id]);
  }

  async function finishExam() {
    clearInterval(timer);
    state.done = true;
    for (const [i, id] of qids.entries()) {
      const pick = state.picks[id];
      const ok = pick ? await answerQuestion(id, pick, 0) : false;
      state.answered[id] = { ok, pick };
      state.results[i] = { ok };
    }
    const secs = (Date.now() - state.started) / 1000;
    await addActivity(Math.min(secs, qids.length * 300));
    const byArea = {};
    qids.forEach((id) => { const a = D.qById[id].area; byArea[a] ||= { n: 0, ok: 0 }; byArea[a].n++; if (state.answered[id].ok) byArea[a].ok++; });
    const ok = Object.values(state.answered).filter((a) => a.ok).length;
    await db.put("exams", { id: examId || `e${Date.now()}`, date: today(), title, qids, picks: state.picks, ok, n: qids.length, secs, byArea });
    if (root.querySelector("#s-finish")) $("#s-finish", root).remove();
    if (root.querySelector("#s-timer")) $("#s-timer", root).remove();
    summary(byArea, secs);
  }

  function summary(byArea, secs) {
    const ids = qids.filter((id) => state.answered[id]);
    const ok = ids.filter((id) => state.answered[id].ok).length;
    if (!byArea) { byArea = {}; ids.forEach((id) => { const a = D.qById[id].area; byArea[a] ||= { n: 0, ok: 0 }; byArea[a].n++; if (state.answered[id].ok) byArea[a].ok++; }); }
    const blank = ids.filter((id) => !state.answered[id].pick);
    const wrong = ids.filter((id) => !state.answered[id].ok && state.answered[id].pick);
    $("#s-sub", root).textContent = "Resultado";
    $("#s-bar", root).style.width = "100%";
    drawGrid();
    body.innerHTML = `<div class="card result">
      <div class="big-score" style="--p:${pct(ok, ids.length)}">${pct(ok, ids.length)}%</div>
      <div><h2>${ok} de ${ids.length} acertos</h2><p class="muted">${secs ? `Tempo: ${fmtDur(secs)} · ` : ""}${wrong.length ? `${wrong.length} erros foram para o caderno de erros e voltam para revisão em 3 dias.` : "Nenhum erro!"}${blank.length ? ` ${blank.length} em branco.` : ""}</p>
      ${Object.entries(byArea).map(([a, r]) => `<div class="spec-row"><span class="row">${dot(a)} ${esc(areaName(a))}</span><div class="bar"><span style="width:${pct(r.ok, r.n)}%;background:${areaColor(a)}"></span></div><span class="muted small">${r.ok}/${r.n} · ${pct(r.ok, r.n)}%</span></div>`).join("")}
      <div class="row wrap" style="margin-top:16px">${wrong.length ? `<button class="btn" id="r-wrong">Revisar os ${wrong.length} erros</button>` : ""}${exam ? `<button class="btn" id="r-review">Revisar prova com gabarito</button>` : ""}<span class="spacer"></span><button class="btn primary" id="r-exit">Concluir</button></div></div></div>`;
    $("#r-exit", body).onclick = () => onExit?.();
    $("#r-wrong", body) && ($("#r-wrong", body).onclick = () => { state.i = qids.indexOf(wrong[0]); draw(); });
    $("#r-review", body) && ($("#r-review", body).onclick = () => { state.i = 0; draw(); });
  }
  draw();
}

/* ================= Explicação ================= */
export async function explanation(box, q, pick) {
  const wrong = pick && pick !== q.ans;
  const head = `<div class="exp-head ${wrong ? "bad" : "good"}">${wrong ? `✗ Você marcou ${pick}. Resposta correta: <b>${q.ans}</b>` : `✓ Correto! Resposta: <b>${q.ans}</b>`}</div>`;
  if (q.exp) {
    box.innerHTML = `<div class="exp">${head}
      <h4>Por que ${q.ans} está correta</h4><p>${esc(q.exp.resumo)}</p>
      <h4>Análise das alternativas</h4>${Object.entries(q.exp.alts).map(([k, v]) => `<div class="exp-alt ${k === q.ans ? "correct" : k === pick ? "wrong" : ""}"><span class="letter">${k}</span><div>${esc(v)}</div></div>`).join("")}
      <div class="keybox"><b>🔑 Ponto-chave:</b> ${esc(q.exp.chave)}</div>
      <p class="muted small">Questão original do Rodízio (${esc(q.inst)}), escrita com base em diretrizes brasileiras.</p></div>`;
    return;
  }
  box.innerHTML = `<div class="exp">${head}<div id="ai-area"></div></div>`;
  const area = $("#ai-area", box);
  const cached = await db.get("ai", `exp:${q.id}`);
  const gen = async (btn) => {
    busy(btn, true, "Gerando explicação…");
    area.innerHTML = `<div class="ai-out"><span class="spinner sm"></span> Preparando a explicação…</div>`;
    try {
      await explainQuestion(q, pick, (t) => area.innerHTML = `<div class="ai-out">${md(t)}</div>`);
      const last = usageLog().at(-1);
      area.insertAdjacentHTML("beforeend", `<p class="muted small">Explicação gerada por IA (Claude). Confira condutas importantes nas diretrizes.${last?.kind === "exp" ? ` Custo desta explicação: ${fmtCost(last.usd)}.` : ""}</p>`);
    } catch (e) { area.innerHTML = `<div class="notice warn">${esc(friendlyAI(e))}</div>`; }
  };
  if (cached) { area.innerHTML = `<div class="ai-out">${md(cached.v)}</div><p class="muted small">Explicação gerada por IA (Claude), já salva neste aparelho — sem custo para ver de novo. Confira condutas importantes nas diretrizes.</p>`; return; }
  if (!hasAI("exp")) {
    area.innerHTML = hasKey()
      ? `<div class="notice">Esta é uma questão de prova real e o banco aberto traz só o gabarito oficial. As explicações por IA estão desligadas; ligue na aba <a href="#" id="go-ai">Gastos</a> (${costHint("exp")} por explicação).</div>`
      : `<div class="notice">Esta é uma questão de prova real e o banco aberto traz só o gabarito oficial. Para receber a explicação completa de cada alternativa (opcional, ${costHint("exp")} por explicação), cadastre sua chave da API do Claude em <a href="#" id="go-ai">Ajustes → Inteligência artificial</a>.</div>`;
    $("#go-ai", area).onclick = (e) => { e.preventDefault(); hasKey() ? show("costs") : show("settings", { section: "ai" }); };
    return;
  }
  if (wrong && kv.get("autoAI", false)) return gen(null);
  area.innerHTML = `<button class="btn" id="ai-btn">✨ Ver explicação completa (IA · ${costHint("exp")})</button>`;
  $("#ai-btn", area).onclick = async (e) => { if (await confirmCost("Gerar a explicação completa desta questão, com análise de cada alternativa. Ela fica salva no aparelho e não é cobrada de novo.", "exp")) gen(e.target); };
}

export async function cardFromQuestion(q) {
  const exp = q.exp ? q.exp.chave : "";
  const m = modal(`<h2>Novo flashcard</h2>
    <label class="field">Frente<textarea id="c-f" rows="3">${esc(q.stem.length > 260 ? q.stem.slice(0, 257) + "…" : q.stem)}</textarea></label>
    <label class="field">Verso<textarea id="c-b" rows="4">${esc(`${q.ans}) ${q.opts[q.ans]}${exp ? "\n\n" + exp : ""}`)}</textarea></label>
    <div class="row"><span class="spacer"></span><button class="btn primary" id="c-save">Salvar flashcard</button></div>`);
  $("#c-save", m.root).onclick = async () => {
    await db.put("ucards", { id: `u${Date.now()}`, area: q.area, topic: q.topic, f: $("#c-f", m.root).value.trim(), b: $("#c-b", m.root).value.trim(), src: q.id });
    toast("Flashcard criado ✓ — ele entra na sua revisão diária"); m.close();
  };
}

/* ================= Tela: Questões (banco, provas, simulados, caderno de erros) ================= */
const F = { areas: [], topics: [], sources: [], onlyRegions: false, mode: "mix", n: 20, includeRplus: false };
register("questions", async (v, params = {}) => {
  if (params.session) return runSession(v, params.session.qids, { ...params.session, onExit: () => show(params.back || "questions", params.backParams) });
  const tab = params.tab || "banco";
  v.innerHTML = `<div class="view-head"><div><h1>Questões</h1><p>${D.questions.length.toLocaleString("pt-BR")} questões · priorizando ${kv.get("regions", []).length ? kv.get("regions").map(regionName).join(", ") : "todas as regiões"}</p></div></div>
    <div class="tabs">${[["banco", "Banco de questões"], ["simulado", "Simulados"], ["provas", "Provas na íntegra"], ["erros", "Caderno de erros"], ["favoritas", "Favoritas"]].map(([k, l]) => `<button class="${k === tab ? "active" : ""}" data-t="${k}">${l}</button>`).join("")}</div><div id="qtab"></div>`;
  $$(".tabs button", v).forEach((b) => b.onclick = () => show("questions", { tab: b.dataset.t }));
  const box = $("#qtab", v);
  if (tab === "banco") return banco(box);
  if (tab === "simulado") return simulado(box);
  if (tab === "provas") return provas(box);
  if (tab === "erros" || tab === "favoritas") return caderno(box, tab);
});

async function banco(box) {
  const ans = await answersMap();
  const count = () => {
    let list = filterQuestions(F);
    if (F.mode === "new") list = list.filter((q) => !ans.has(q.id));
    if (F.mode === "wrong") list = list.filter((q) => ans.get(q.id)?.lastOk === false);
    return list.length;
  };
  const topicsOf = () => D.areas.filter((a) => !F.areas.length || F.areas.includes(a.id)).flatMap((a) => a.topics.map((t) => ({ ...t, area: a.id })));
  box.innerHTML = `<div class="card filters">
    <div class="flabel">Grandes áreas</div><div class="chips" id="f-areas">${D.areas.map((a) => `<span class="chip ${F.areas.includes(a.id) ? "active" : ""}" data-v="${a.id}">${dot(a.id)}${esc(a.name)}</span>`).join("")}</div>
    <div class="flabel">Temas</div><div class="chips" id="f-topics"></div>
    <div class="flabel">Provas</div><div class="chips" id="f-src">${SOURCES.map((s) => `<span class="chip ${F.sources.includes(s) ? "active" : ""}" data-v="${s}">${s === "Original" ? "Originais (com explicação)" : s}</span>`).join("")}</div>
    <div class="row wrap" style="margin-top:14px;gap:14px">
      <label class="check"><input type="checkbox" id="f-reg" ${F.onlyRegions ? "checked" : ""}> Só das minhas regiões</label>
      <label class="check"><input type="checkbox" id="f-rplus" ${F.includeRplus ? "checked" : ""}> Incluir provas de especialidade (R+)</label>
      <select id="f-mode"><option value="mix">Misturar (erros vencidos, inéditas e já feitas)</option><option value="new">Só inéditas</option><option value="wrong">Só as que errei</option></select>
      <select id="f-n">${[10, 20, 30, 50, 100].map((n) => `<option ${n === F.n ? "selected" : ""}>${n}</option>`).join("")}</select>
      <span class="spacer"></span><span class="muted" id="f-count"></span><button class="btn primary" id="f-go">Começar</button></div></div>`;
  $("#f-mode", box).value = F.mode;
  const upd = () => { $("#f-count", box).textContent = `${count().toLocaleString("pt-BR")} disponíveis`; };
  const drawTopics = () => {
    $("#f-topics", box).innerHTML = topicsOf().map((t) => `<span class="chip sm ${F.topics.includes(t.id) ? "active" : ""}" data-v="${t.id}">${esc(t.name)}</span>`).join("");
    $$("#f-topics .chip", box).forEach((c) => c.onclick = () => { toggle(F.topics, c.dataset.v); c.classList.toggle("active"); upd(); });
  };
  const toggle = (arr, v) => { const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v); };
  $$("#f-areas .chip", box).forEach((c) => c.onclick = () => { toggle(F.areas, c.dataset.v); c.classList.toggle("active"); F.topics = F.topics.filter((t) => topicsOf().some((x) => x.id === t)); drawTopics(); upd(); });
  $$("#f-src .chip", box).forEach((c) => c.onclick = () => { toggle(F.sources, c.dataset.v); c.classList.toggle("active"); upd(); });
  $("#f-reg", box).onchange = (e) => { F.onlyRegions = e.target.checked; upd(); };
  $("#f-rplus", box).onchange = (e) => { F.includeRplus = e.target.checked; upd(); };
  $("#f-mode", box).onchange = (e) => { F.mode = e.target.value; upd(); };
  $("#f-n", box).onchange = (e) => { F.n = +e.target.value; };
  $("#f-go", box).onclick = async () => {
    const qs = await pickQuestions(F, F.n, { mode: F.mode });
    show("questions", { session: { qids: qs.map((q) => q.id), title: "Sessão de questões" }, navAs: "questions" });
  };
  drawTopics(); upd();
}

async function simulado(box) {
  const hist = (await db.all("exams")).sort((a, b) => b.id.localeCompare(a.id));
  box.innerHTML = `<div class="grid2">
    <div class="card"><h2>Novo simulado</h2>
      <p class="muted small">Distribuição igual entre as 5 grandes áreas (como ENARE e a maioria das provas de acesso direto), priorizando as suas regiões, com cronômetro e gabarito só no final.</p>
      <div class="grid2"><label class="field">Número de questões<select id="sm-n">${[30, 50, 60, 100, 120].map((n) => `<option ${n === 60 ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label class="field">Tempo<select id="sm-t"><option value="3">3 min por questão</option><option value="2">2 min por questão</option><option value="0">Sem limite</option></select></label></div>
      <label class="field">Quais questões<select id="sm-mode"><option value="new">Priorizar inéditas</option><option value="mix">Qualquer uma</option></select></label>
      <button class="btn primary" id="sm-go">Iniciar simulado</button></div>
    <div class="card"><h2>Histórico</h2>${hist.length ? hist.slice(0, 12).map((e) => `<div class="hist"><div><b>${esc(e.title)}</b><div class="muted small">${fmtD(e.date)} · ${fmtDur(e.secs)}</div></div><span class="score ${pct(e.ok, e.n) >= 70 ? "good" : pct(e.ok, e.n) >= 50 ? "mid" : "bad"}">${pct(e.ok, e.n)}%</span></div>`).join("") : `<p class="muted">Nenhum simulado feito ainda.</p>`}</div></div>`;
  $("#sm-go", box).onclick = async () => {
    const n = +$("#sm-n", box).value, per = Math.round(n / D.areas.length), mode = $("#sm-mode", box).value;
    let ids = [];
    for (const a of D.areas) ids.push(...(await pickQuestions({ areas: [a.id], includeRplus: false }, per, { mode: mode === "new" ? "new" : "mix" })).map((q) => q.id));
    if (ids.length < n) ids.push(...(await pickQuestions({ includeRplus: false }, n - ids.length)).map((q) => q.id).filter((id) => !ids.includes(id)));
    ids = ids.slice(0, n).sort(() => Math.random() - 0.5);
    show("questions", { session: { qids: ids, title: `Simulado ${n} questões`, mode: "exam", minutes: +$("#sm-t", box).value * n }, back: "questions", backParams: { tab: "simulado" }, navAs: "questions" });
  };
}

async function provas(box) {
  const eds = {};
  for (const q of D.questions) {
    if (q.src === "Original") continue;
    const key = `${q.src} ${q.edition || q.year}`;
    (eds[key] ||= { key, src: q.src, year: q.year, ids: [] }).ids.push(q.id);
  }
  const list = Object.values(eds).filter((e) => e.ids.length >= 20).sort((a, b) => b.year - a.year || a.src.localeCompare(b.src));
  box.innerHTML = `<p class="muted">Provas reais completas, na ordem original (sem as questões com imagem). Feitas como simulado, com cronômetro.</p>
    <div class="exam-grid">${list.map((e) => `<button class="exam-card" data-k="${esc(e.key)}"><b>${esc(e.key)}</b><span class="muted small">${e.ids.length} questões · ${regionName(D.qById[e.ids[0]].region)}</span></button>`).join("")}</div>`;
  $$(".exam-card", box).forEach((b) => b.onclick = () => {
    const e = eds[b.dataset.k];
    show("questions", { session: { qids: e.ids, title: e.key, mode: "exam", minutes: Math.round(e.ids.length * 3) }, back: "questions", backParams: { tab: "provas" }, navAs: "questions" });
  });
}

async function caderno(box, tab) {
  const all = await db.all("answers");
  const ids = all.filter((a) => tab === "erros" ? a.lastOk === false : a.fav).map((a) => a.qid).filter((id) => D.qById[id]);
  if (!ids.length) { box.innerHTML = `<div class="empty"><div class="ic">${tab === "erros" ? "🎯" : "★"}</div><p>${tab === "erros" ? "Nenhum erro pendente. As questões que você errar aparecem aqui." : "Marque questões com ★ para encontrá-las aqui."}</p></div>`; return; }
  const byArea = {};
  ids.forEach((id) => { const a = D.qById[id].area; (byArea[a] ||= []).push(id); });
  box.innerHTML = `<div class="row wrap" style="margin-bottom:14px"><span class="muted">${ids.length} questões</span><span class="spacer"></span><button class="btn primary" id="c-all">Refazer todas</button></div>
    ${Object.entries(byArea).map(([a, list]) => `<div class="section-title">${dot(a)} ${esc(areaName(a))} <span class="tag">${list.length}</span><button class="btn sm ghost" data-a="${a}">Refazer</button></div>
      <div class="plan-list">${list.slice(0, 50).map((id) => { const q = D.qById[id]; return `<div class="lesson click" data-q="${id}"><span class="stripe" style="background:${areaColor(q.area)}"></span><div class="info"><div class="title">${esc(q.stem.slice(0, 140))}…</div><div class="meta">${topicTag(q.topic)}<span>${esc(sourceLabel(q))}</span></div></div></div>`; }).join("")}</div>`).join("")}`;
  const start = (list, title) => show("questions", { session: { qids: list, title }, back: "questions", backParams: { tab }, navAs: "questions" });
  $("#c-all", box).onclick = () => start(ids, tab === "erros" ? "Caderno de erros" : "Favoritas");
  $$("[data-a]", box).forEach((b) => b.onclick = () => start(byArea[b.dataset.a], `Erros de ${areaName(b.dataset.a)}`));
  $$("[data-q]", box).forEach((r) => r.onclick = () => start([r.dataset.q], "Questão"));
}
