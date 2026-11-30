import { $, $$, el, esc, toast, busy, dot, topicTag, modal, register, show } from "./core.js";
import { D, areaName, areaColor, topicName } from "../data.js";
import { db } from "../store.js";
import { dueCards, rateCard, allCards, today } from "../study.js";
import { hasAI, hasKey, generateCards, friendlyAI, estimate, fmtCost, usageLog } from "../ai.js";
import { confirmCost } from "./costs.js";

/* Sessão de revisão: frente → virar → Errei / Difícil / Bom / Fácil */
export async function reviewSession(root, cards, { title = "Flashcards", onExit } = {}) {
  if (!cards.length) { root.innerHTML = `<div class="empty"><div class="ic">✅</div><h2>Nada para revisar agora</h2><p>Os cartões voltam conforme a revisão espaçada.</p><button class="btn" id="x">Voltar</button></div>`; $("#x", root).onclick = () => onExit?.(); return; }
  let i = 0, flipped = false;
  const stats = [0, 0, 0, 0];
  root.innerHTML = `<div class="sess"><div class="sess-head"><button class="btn ghost" id="c-exit">← Sair</button><div><b>${esc(title)}</b><div class="muted small" id="c-sub"></div></div></div>
    <div class="bar thin"><span id="c-bar"></span></div><div id="c-body"></div></div>`;
  $("#c-exit", root).onclick = () => onExit?.();
  const body = $("#c-body", root);
  const draw = () => {
    if (i >= cards.length) {
      body.innerHTML = `<div class="card result"><div><h2>Revisão concluída 🎉</h2><p class="muted">${cards.length} cartões · ${stats[0]} errei · ${stats[1]} difícil · ${stats[2]} bom · ${stats[3]} fácil</p><button class="btn primary" id="c-done">Concluir</button></div></div>`;
      $("#c-done", body).onclick = () => onExit?.(); return;
    }
    const c = cards[i];
    $("#c-sub", root).textContent = `${i + 1} de ${cards.length}`;
    $("#c-bar", root).style.width = `${(i / cards.length) * 100}%`;
    body.innerHTML = `<div class="flash ${flipped ? "flipped" : ""}" style="--c:${areaColor(c.area)}">
      <div class="qmeta">${dot(c.area)} ${esc(areaName(c.area))} ${topicTag(c.topic)}${c.builtin ? "" : `<span class="tag ghost">seu cartão</span>`}</div>
      <div class="flash-front">${esc(c.f)}</div>
      ${flipped ? `<div class="flash-back">${esc(c.b).replace(/\n/g, "<br>")}</div>` : ""}</div>
      <div class="rate">${flipped ? ["Errei", "Difícil", "Bom", "Fácil"].map((l, k) => `<button class="btn r${k}" data-r="${k}">${l}<small>${["de novo", "", "", ""][k]}</small></button>`).join("") : `<button class="btn primary big" id="flip">Mostrar resposta <small>(espaço)</small></button>`}</div>`;
    $("#flip", body) && ($("#flip", body).onclick = () => { flipped = true; draw(); });
    $$("[data-r]", body).forEach((b) => b.onclick = () => rate(+b.dataset.r));
  };
  const rate = async (r) => {
    await rateCard(cards[i].id, r);
    stats[r]++;
    if (r === 0) cards.push(cards[i]); // errou: volta no fim da sessão
    i++; flipped = false; draw();
  };
  const key = (e) => {
    if (!document.body.contains(body)) return document.removeEventListener("keydown", key);
    if (e.target.matches("input,textarea")) return;
    if (e.code === "Space") { e.preventDefault(); if (!flipped) { flipped = true; draw(); } }
    else if (flipped && ["1", "2", "3", "4"].includes(e.key)) rate(+e.key - 1);
  };
  document.addEventListener("keydown", key);
  draw();
}

export function newCardDialog({ area, topic } = {}, after) {
  const m = modal(`<h2>Novo flashcard</h2>
    <div class="grid2"><label class="field">Área<select id="n-a">${D.areas.map((a) => `<option value="${a.id}" ${a.id === area ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
    <label class="field">Tema<select id="n-t"></select></label></div>
    <label class="field">Frente (pergunta)<textarea id="n-f" rows="3"></textarea></label>
    <label class="field">Verso (resposta)<textarea id="n-b" rows="4"></textarea></label>
    <div class="row"><span class="spacer"></span><button class="btn primary" id="n-save">Salvar</button></div>`);
  const fillTopics = () => { const a = D.areaById[$("#n-a", m.root).value]; $("#n-t", m.root).innerHTML = a.topics.map((t) => `<option value="${t.id}" ${t.id === topic ? "selected" : ""}>${esc(t.name)}</option>`).join("") + `<option value="geral">Geral</option>`; };
  $("#n-a", m.root).onchange = fillTopics; fillTopics();
  $("#n-save", m.root).onclick = async () => {
    const f = $("#n-f", m.root).value.trim(), b = $("#n-b", m.root).value.trim();
    if (!f || !b) return toast("Preencha frente e verso.", true);
    await db.put("ucards", { id: `u${Date.now()}`, area: $("#n-a", m.root).value, topic: $("#n-t", m.root).value, f, b });
    toast("Flashcard salvo ✓"); m.close(); after?.();
  };
}

export async function aiCardsDialog({ area, topic } = {}, after) {
  if (!hasKey()) return toast("Criar flashcards com IA é opcional e precisa da sua chave do Claude (Ajustes → Inteligência artificial).", true);
  if (!hasAI("cards")) return toast("A criação de flashcards por IA está desligada. Ligue na aba Gastos.", true);
  const m = modal(`<h2>Gerar flashcards com IA</h2>
    <label class="field">Assunto<input type="text" id="g-s" value="${esc(topic && topic !== "geral" ? topicName(topic) : "")}" placeholder="ex: Pré-eclâmpsia, Hanseníase, Bronquiolite"></label>
    <div class="grid2"><label class="field">Área<select id="g-a">${D.areas.map((a) => `<option value="${a.id}" ${a.id === area ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
    <label class="field">Quantidade<select id="g-n"><option>8</option><option selected>12</option><option>20</option></select></label></div>
    <div class="cost-box"><span class="muted small">CUSTO ESTIMADO</span> <b id="g-cost"></b></div>
    <div id="g-out"></div><div class="row"><span class="spacer"></span><button class="btn primary" id="g-go">Gerar</button></div>`, { wide: true });
  const upd = () => { $("#g-cost", m.root).textContent = fmtCost(estimate("cards", +$("#g-n", m.root).value / 12)); };
  $("#g-n", m.root).onchange = upd; upd();
  $("#g-go", m.root).onclick = async (e) => {
    const s = $("#g-s", m.root).value.trim(); if (!s) return toast("Diga o assunto.", true);
    const n = +$("#g-n", m.root).value;
    if (!(await confirmCost(`Gerar ${n} flashcards sobre “${s}”.`, "cards", n / 12))) return;
    busy(e.target, true, "Gerando…");
    try {
      const cards = await generateCards(s, $("#g-a", m.root).value, +$("#g-n", m.root).value);
      if (!cards.length) throw new Error("A IA não devolveu cartões no formato esperado. Tente de novo.");
      const last = usageLog().at(-1);
      $("#g-cost", m.root).textContent = last ? `${fmtCost(last.usd)} (custo real)` : "";
      $("#g-out", m.root).innerHTML = `<p class="muted small">Revise e desmarque os que não quiser.</p>${cards.map((c, i) => `<label class="gen-card"><input type="checkbox" checked data-i="${i}"><div><b>${esc(c.f)}</b><div class="muted">${esc(c.b)}</div></div></label>`).join("")}`;
      e.target.textContent = "Salvar selecionados"; e.target.disabled = false;
      e.target.onclick = async () => {
        const a = $("#g-a", m.root).value, tp = topic || "geral";
        const keep = $$("#g-out input:checked", m.root).map((x) => cards[+x.dataset.i]);
        await db.putMany("ucards", keep.map((c, i) => ({ id: `u${Date.now()}_${i}`, area: a, topic: tp, f: c.f, b: c.b, src: "ia" })));
        toast(`${keep.length} flashcards salvos ✓`); m.close(); after?.();
      };
    } catch (err) { busy(e.target, false); toast(friendlyAI(err), true); }
  };
}

register("cards", async (v, params = {}) => {
  if (params.review) return reviewSession(v, params.review.cards, { title: params.review.title, onExit: () => show(params.back || "cards", params.backParams) });
  const { due, fresh, states } = await dueCards();
  const all = await allCards();
  const t = today();
  const byArea = {};
  for (const c of all) { const s = states.get(c.id); const a = (byArea[c.area] ||= { total: 0, due: 0, seen: 0 }); a.total++; if (s) { a.seen++; if (s.due <= t) a.due++; } }
  const users = all.filter((c) => !c.builtin);
  v.innerHTML = `<div class="view-head"><div><h1>Flashcards</h1><p>Revisão espaçada (SM-2): cada cartão volta no momento certo para você não esquecer.</p></div><span class="spacer"></span>
      ${hasAI("cards") ? `<button class="btn" id="fc-ai">✨ Gerar com IA</button>` : ""}<button class="btn" id="fc-new">+ Novo cartão</button></div>
    <div class="hero-cta card"><div><div class="stat">${due.length + fresh.length}</div><div class="muted">para hoje · ${due.length} revisões + ${fresh.length} novos</div></div><span class="spacer"></span><button class="btn primary big" id="fc-go" ${due.length + fresh.length ? "" : "disabled"}>Revisar agora</button></div>
    <div class="section-title">Por grande área</div>
    <div class="deck-grid">${D.areas.map((a) => { const s = byArea[a.id] || { total: 0, due: 0, seen: 0 }; return `<button class="deck" data-a="${a.id}" style="--c:${a.color}"><b>${esc(a.name)}</b><span class="muted small">${s.total} cartões · ${s.seen} estudados</span><span class="due">${s.due} para revisar</span></button>`; }).join("")}</div>
    <div class="section-title">Seus cartões <span class="tag">${users.length}</span></div>
    <div class="plan-list" id="fc-user">${users.length ? users.slice(-60).reverse().map((c) => `<div class="lesson"><span class="stripe" style="background:${areaColor(c.area)}"></span><div class="info"><div class="title">${esc(c.f)}</div><div class="meta">${esc(c.b.slice(0, 120))}</div></div><button class="btn sm ghost danger" data-del="${c.id}">Excluir</button></div>`).join("") : `<p class="muted">Crie cartões aqui, a partir de questões que errou, ou gere com IA.</p>`}</div>`;
  $("#fc-go", v).onclick = () => show("cards", { review: { cards: [...due, ...fresh].sort(() => Math.random() - 0.5), title: "Revisão do dia" } });
  $("#fc-new", v).onclick = () => newCardDialog({}, () => show("cards"));
  $("#fc-ai", v) && ($("#fc-ai", v).onclick = () => aiCardsDialog({}, () => show("cards")));
  $$(".deck", v).forEach((b) => b.onclick = async () => {
    const r = await dueCards({ area: b.dataset.a });
    const list = [...r.due, ...r.fresh];
    show("cards", { review: { cards: list.length ? list : all.filter((c) => c.area === b.dataset.a).sort(() => Math.random() - 0.5), title: `Flashcards · ${areaName(b.dataset.a)}` } });
  });
  $$("[data-del]", v).forEach((b) => b.onclick = async () => { if (confirm("Excluir este cartão?")) { await db.del("ucards", b.dataset.del); await db.del("cards", b.dataset.del); show("cards"); } });
});
