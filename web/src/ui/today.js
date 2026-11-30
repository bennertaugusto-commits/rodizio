import { $, $$, el, esc, toast, dot, fmtDur, fmtD, fmtDLong, register, show, pct } from "./core.js";
import { D, areaName, areaColor, topicName } from "../data.js";
import { db, kv } from "../store.js";
import * as tg from "../tg.js";
import { todayPlan, lessonSeconds, settings, rotationOn, nextRotation, daysBetween, today, dueCards, answersMap, stats, incidence, pickQuestions } from "../study.js";
import { lessonRow, PLAN_LABEL } from "./lessons.js";
import { allMaps } from "./maps.js";
import { newCardDialog, aiCardsDialog } from "./cards.js";
import { hasAI } from "../ai.js";

/* ================= HOJE ================= */
register("today", async (v, { regen } = {}) => {
  const p = await todayPlan(regen);
  const s = settings();
  const items = [];
  for (const it of p.items) {
    const l = await db.get("lessons", it.id); if (!l) continue;
    l.planType = it.type;
    l.est = lessonSeconds(l, s.speed) * (it.type === "review" ? 0.25 : 1);
    l.done = it.type === "review" ? !l.nextReview || l.nextReview > today() : !!l.watchedAt;
    items.push(l);
  }
  const ans = await answersMap();
  const qDone = p.qids.filter((id) => { const a = ans.get(id); return a && a.tries.some((t) => new Date(t.t).toDateString() === new Date().toDateString()); }).length;
  const { due, fresh } = await dueCards();
  const cardsLeft = due.length + fresh.length;
  const lessonSec = items.reduce((a, i) => a + i.est, 0), lessonDone = items.filter((i) => i.done).reduce((a, i) => a + i.est, 0);
  const totSec = lessonSec + p.qids.length * 120 + Math.min(cardsLeft, 60) * 20;
  const doneSec = lessonDone + qDone * 120;
  const ratio = totSec ? Math.min(1, doneSec / totSec) : 0;
  const r = rotationOn(), n = nextRotation();
  const h = new Date().getHours(), greet = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  const me = kv.get("me");
  const C = 2 * Math.PI * 42;
  v.innerHTML = `<div class="view-head"><div><h1>${greet}${me?.name ? ", " + esc(me.name.split(" ")[0]) : ""}</h1><p>${fmtDLong(p.date)}</p></div><span class="spacer"></span>
      <button class="btn" id="regen" title="Recalcula o plano de hoje">↻ Refazer plano</button>${items.length && kv.get("tgSession") ? `<button class="btn primary" id="dl-today">⬇ Baixar aulas de hoje</button>` : ""}</div>
    <div class="hero">
      <div class="card rot-card">${r ? `<div class="muted small">RODÍZIO ATUAL</div><div class="big" style="color:${areaColor(r.area)}">${esc(r.name || areaName(r.area))}</div><div class="muted">${fmtD(r.start)} → ${fmtD(r.end)} · faltam ${daysBetween(p.date, r.end)} dias</div>
        ${p.block ? `<div class="today-topic"><span class="muted small">${p.block.topic === "revisao" ? "FASE" : "TEMA DO DIA"}</span><b>${esc(p.block.name)}</b><span class="muted small">${fmtD(p.block.start)}${p.block.days > 1 ? ` → ${fmtD(p.block.end)}` : ""} · trilha dos temas que mais caem</span></div>` : ""}`
      : `<div class="muted small">SEM RODÍZIO HOJE</div><div class="big">Estudo geral</div><div class="muted">Cadastre seus rodízios em Cronograma, ou estude o que quiser na aba Estudar.</div>`}
        ${n ? `<div class="muted small" style="margin-top:12px">Próximo: ${dot(n.area)} <b style="color:var(--text)">${esc(n.name || areaName(n.area))}</b> em ${daysBetween(p.date, n.start)} dias</div>` : ""}</div>
      <div class="card ring-wrap"><svg class="ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" fill="none" stroke="var(--surface-3)" stroke-width="9"/><circle cx="50" cy="50" r="42" fill="none" stroke="var(--accent)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - ratio)}" transform="rotate(-90 50 50)"/><text x="50" y="56" text-anchor="middle" fill="var(--text)" font-size="20" font-weight="700">${Math.round(ratio * 100)}%</text></svg>
        <div><div class="muted small">META DE HOJE</div><div style="font-size:20px;font-weight:650">${fmtDur(doneSec, "0 min")} de ${fmtDur(totSec, "0 min")}</div><div class="muted small">aulas, questões e flashcards</div></div></div>
    </div>
    <div class="tiles">
      <button class="tile" id="t-q" ${p.qids.length ? "" : "disabled"}><span class="ic">📝</span><b>Questões do dia</b><span class="muted small">${qDone} de ${p.qids.length} feitas${p.block && p.block.topic !== "revisao" ? ` · foco em ${esc(p.block.name)}` : r ? ` · foco em ${esc(areaName(r.area))}` : ""}</span></button>
      <button class="tile" id="t-c"><span class="ic">🧠</span><b>Flashcards</b><span class="muted small">${cardsLeft} para revisar hoje</span></button>
      <button class="tile" id="t-s"><span class="ic">🎯</span><b>Estudo livre</b><span class="muted small">Escolha qualquer tema</span></button>
    </div>
    <div id="plan"></div>`;
  $("#regen", v).onclick = () => show("today", { regen: true });
  $("#dl-today", v) && ($("#dl-today", v).onclick = async () => { const k = await tg.enqueue(items.filter((i) => i.status !== "done").map((i) => i.id)); toast(k ? `${k} aulas na fila de download` : "As aulas de hoje já estão no aparelho"); });
  $("#t-q", v).onclick = () => show("questions", { session: { qids: p.qids, title: "Questões do dia" }, back: "today", navAs: "today" });
  $("#t-c", v).onclick = () => show("cards", { review: { cards: [...due, ...fresh], title: "Flashcards do dia" }, back: "today", navAs: "today" });
  $("#t-s", v).onclick = () => show("study");
  const plan = $("#plan", v);
  if (!items.length) {
    plan.innerHTML = p.rest ? `<div class="empty"><div class="ic">☕</div><h2>Dia de descanso</h2><p>Hoje não é dia de estudo na sua rotina. Se quiser, revise flashcards.</p></div>`
      : !(await db.all("lessons")).length ? `<div class="empty small-empty"><p class="muted">${kv.get("tgSession") ? "Sincronize o Telegram para incluir aulas no plano." : "Conecte seu Telegram em Ajustes para incluir as videoaulas no plano. Questões e flashcards já funcionam."}</p></div>`
        : `<div class="empty small-empty"><p class="muted">Nenhuma aula pendente para hoje.</p></div>`;
    return;
  }
  for (const type of ["review", "focus", "catchup", "next", "other"]) {
    const g = items.filter((i) => i.planType === type); if (!g.length) continue;
    plan.append(el(`<div class="section-title">${PLAN_LABEL[type]} <span class="tag">${g.length}</span></div>`));
    const list = el(`<div class="plan-list"></div>`);
    g.forEach((l) => list.append(lessonRow(l, { plan: true })));
    plan.append(list);
  }
});

/* ================= ESTUDAR (livre, independente do internato) ================= */
register("study", async (v, { area, topic } = {}) => {
  if (topic) return topicHub(v, area, topic);
  const st = await stats();
  const lessons = await db.all("lessons");
  const inc = incidence();
  const qCount = {}; D.questions.forEach((q) => { qCount[q.topic] = (qCount[q.topic] || 0) + 1; });
  const lCount = {}; lessons.forEach((l) => { lCount[l.topic] = (lCount[l.topic] || 0) + 1; });
  const maps = await allMaps();
  const sel = area || D.areas[0].id;
  const a = D.areaById[sel];
  const maxInc = Math.max(...a.topics.map((t) => inc[t.id] || 0), 1);
  v.innerHTML = `<div class="view-head"><div><h1>Estudar</h1><p>Escolha qualquer tema, sem depender do rodízio. Cada tema reúne aulas, questões, flashcards e mapa mental.</p></div></div>
    <div class="chips" style="margin-bottom:18px">${D.areas.map((x) => `<span class="chip ${x.id === sel ? "active" : ""}" data-a="${x.id}">${dot(x.id)}${esc(x.name)}</span>`).join("")}</div>
    <div class="topic-grid">${a.topics.slice().sort((x, y) => (inc[y.id] || 0) - (inc[x.id] || 0)).map((t) => {
      const s = st.byTopic[t.id]; const acc = s ? pct(s.ok, s.done) : null;
      return `<button class="topic" data-t="${t.id}" style="--c:${a.color}">
        <div class="row"><b>${esc(t.name)}</b><span class="spacer"></span>${acc !== null ? `<span class="score ${acc >= 70 ? "good" : acc >= 50 ? "mid" : "bad"}">${acc}%</span>` : ""}</div>
        <div class="inc" title="Incidência no banco de provas"><span style="width:${((inc[t.id] || 0) / maxInc) * 100}%"></span></div>
        <div class="muted small">${qCount[t.id] || 0} questões · ${lCount[t.id] || 0} aulas${maps.some((m) => m.topic === t.id) ? " · mapa" : ""}</div></button>`;
    }).join("")}</div>
    <p class="muted small" style="margin-top:14px">A barra mostra a incidência do tema nas provas do banco (quanto maior, mais cai). A porcentagem é o seu acerto.</p>`;
  $$("[data-a]", v).forEach((c) => c.onclick = () => show("study", { area: c.dataset.a }));
  $$("[data-t]", v).forEach((b) => b.onclick = () => show("study", { area: sel, topic: b.dataset.t }));
});

async function topicHub(v, area, topic) {
  const st = await stats();
  const s = st.byTopic[topic];
  const lessons = (await db.all("lessons")).filter((l) => l.topic === topic).sort(tg.lessonOrder());
  const qs = D.questions.filter((q) => q.topic === topic);
  const r = await dueCards({ area, topic });
  const cards = [...r.due, ...r.fresh];
  const maps = (await allMaps()).filter((m) => m.topic === topic);
  v.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="btn ghost" id="h-back">← ${esc(areaName(area))}</button></div>
    <div class="view-head"><div><h1>${esc(topicName(topic))}</h1><p>${dot(area)} ${esc(areaName(area))} · ${qs.length} questões · ${s ? `seu acerto: ${pct(s.ok, s.done)}% em ${s.done}` : "nenhuma questão feita ainda"}</p></div></div>
    <div class="tiles">
      <button class="tile" id="h-q10"><span class="ic">📝</span><b>10 questões</b><span class="muted small">regiões escolhidas primeiro</span></button>
      <button class="tile" id="h-q30"><span class="ic">⏱</span><b>Mini simulado</b><span class="muted small">30 questões cronometradas</span></button>
      <button class="tile" id="h-c"><span class="ic">🧠</span><b>Flashcards</b><span class="muted small">${cards.length} do tema</span></button>
      <button class="tile" id="h-m"><span class="ic">🗺️</span><b>Mapa mental</b><span class="muted small">${maps.length ? `${maps.length} pronto(s)` : hasAI("map") ? "criar à mão ou com IA" : "criar à mão"}</span></button>
    </div>
    <div class="row wrap" style="margin:6px 0 4px"><button class="btn sm" id="h-newc">+ Flashcard</button>${hasAI("cards") ? `<button class="btn sm" id="h-aic">✨ Flashcards com IA</button>` : ""}</div>
    <div class="section-title">Aulas do tema <span class="tag">${lessons.length}</span></div><div class="plan-list" id="h-lessons"></div>`;
  $("#h-back", v).onclick = () => show("study", { area });
  const ql = (n) => pickQuestions({ topics: [topic] }, n).then((list) => list.map((q) => q.id));
  $("#h-q10", v).onclick = async () => show("questions", { session: { qids: await ql(10), title: topicName(topic) }, back: "study", backParams: { area, topic }, navAs: "study" });
  $("#h-q30", v).onclick = async () => { const ids = await ql(30); show("questions", { session: { qids: ids, title: `Simulado · ${topicName(topic)}`, mode: "exam", minutes: ids.length * 3 }, back: "study", backParams: { area, topic }, navAs: "study" }); };
  $("#h-c", v).onclick = () => {
    if (!cards.length) return toast("Ainda não há flashcards deste tema. Crie um ou gere com IA.");
    show("cards", { review: { cards, title: `Flashcards · ${topicName(topic)}` }, back: "study", backParams: { area, topic }, navAs: "study" });
  };
  $("#h-m", v).onclick = () => maps.length ? show("maps", { edit: maps[0].id, view: true, navAs: "study" }) : show("maps", { edit: null, area, topic, subject: topicName(topic), navAs: "study" });
  $("#h-newc", v).onclick = () => newCardDialog({ area, topic }, () => show("study", { area, topic }));
  $("#h-aic", v) && ($("#h-aic", v).onclick = () => aiCardsDialog({ area, topic }, () => show("study", { area, topic })));
  const box = $("#h-lessons", v);
  if (!lessons.length) box.innerHTML = `<p class="muted">Nenhuma aula do canal foi classificada neste tema.</p>`;
  lessons.forEach((l) => box.append(lessonRow(l)));
}
