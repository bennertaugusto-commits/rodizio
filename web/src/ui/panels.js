// Cronograma, Desempenho e Ajustes.
import { $, $$, el, esc, toast, busy, dot, fmtDur, fmtD, fmtBytes, fmtNum, register, show, pct, modal, download } from "./core.js";
import { D, areaName, areaColor, topicName, regionName } from "../data.js";
import { db, kv, exportBackup, importBackup, storageEstimate } from "../store.js";
import * as tg from "../tg.js";
import { settings, rotations, today, daysBetween, addDays, lessonSeconds, stats, incidence, rotationTrack, setTrackTopics, rotationId, COVERAGE } from "../study.js";
import { rotationEditor, regionPicker, routineEditor, startOnboarding, isIOS, isStandalone } from "./onboarding.js";
import { testKey, friendlyAI, monthSpend, fmtCost } from "../ai.js";
import { featureToggles, costHint } from "./costs.js";

/* ================= CRONOGRAMA ================= */
register("schedule", async (v) => {
  const rots = rotations();
  const s = settings();
  const lessons = await db.all("lessons");
  const t = today();
  let timeline = "";
  if (rots.length) {
    const a = rots[0].start, z = rots.reduce((m, r) => r.end > m ? r.end : m, rots[0].end), span = daysBetween(a, z) + 1;
    let cur = a;
    for (const r of rots) {
      if (r.start > cur) timeline += `<div class="seg" style="flex:${daysBetween(cur, r.start)};background:var(--surface-2)"></div>`;
      timeline += `<div class="seg" style="flex:${daysBetween(r.start, r.end) + 1};background:${areaColor(r.area)};opacity:${r.end < t ? 0.45 : 1}" title="${fmtD(r.start)}–${fmtD(r.end)}">${esc(r.name || areaName(r.area))}</div>`;
      cur = addDays(r.end, 1) > cur ? addDays(r.end, 1) : cur;
    }
    const off = daysBetween(a, t);
    if (off >= 0 && off < span) timeline += `<div class="today-mark" style="left:${(off / span) * 100}%"></div>`;
  }
  v.innerHTML = `<div class="view-head"><div><h1>Cronograma do internato</h1><p>O foco do plano diário acompanha o rodízio em que você está.</p></div><span class="spacer"></span>
      ${kv.get("tgSession") ? `<button class="btn" id="dl-next">⬇ Adiantar próximo rodízio</button><button class="btn primary" id="dl-cur">⬇ Baixar rodízio atual</button>` : ""}</div>
    ${rots.length ? `<div class="timeline">${timeline}</div><div class="row muted small" style="justify-content:space-between;margin-bottom:22px"><span>${fmtD(rots[0].start)}</span><span>${fmtD(rots[rots.length - 1].end)}</span></div>` : ""}
    <div class="card" style="margin-bottom:18px"><h2>Trilha de cada rodízio</h2>
      <p class="muted small" style="margin-top:-6px">Em cada rodízio o plano diário segue só os temas que mais caem nas provas (somando cerca de ${Math.round(COVERAGE * 100)}% das questões de acesso direto da área, com peso maior para as regiões que você escolheu). Os dias são divididos de acordo com a incidência de cada tema, com revisão e simulado no fim. Os outros temas continuam disponíveis na aba Estudar e em Aulas para estudar por conta.</p>
      <div id="tracks"></div></div>
    <div class="card" style="margin-bottom:18px"><h2>Dá tempo de ver as aulas da trilha?</h2><div id="covers"></div></div>
    <div class="card"><h2>Editar rodízios</h2><div id="rot-ed"></div><div class="row" style="margin-top:14px"><span class="spacer"></span><button class="btn primary" id="save-rot">Salvar rodízios</button></div></div>`;
  const covers = $("#covers", v);
  if (!rots.length) covers.innerHTML = `<p class="muted">Cadastre seus rodízios abaixo.</p>`;
  for (const r of rots) {
    const start = r.start > t ? r.start : t;
    let days = 0; for (let d = start; d <= r.end; d = addDays(d, 1)) { const wd = (new Date(d + "T12:00").getDay() + 6) % 7; if (s.days.includes(wd)) days++; }
    const avail = days * s.hours * 3600 * s.focus * 0.6; // ~60% do tempo vai para aulas; o resto para questões e flashcards
    const trackSet = new Set(rotationTrack(r).chosen);
    const pend = lessons.filter((l) => l.area === r.area && trackSet.has(l.topic) && !l.watchedAt);
    const need = pend.reduce((a, l) => a + lessonSeconds(l, s.speed), 0);
    const cov = need ? Math.min(1, avail / need) : 1;
    const qs = D.questions.filter((q) => q.area === r.area).length;
    const status = r.end < t ? "past" : r.start <= t ? "current" : "future";
    let advice = status === "past" ? "Rodízio encerrado" : !lessons.length ? `${qs} questões da área disponíveis` : !pend.length ? "Todas as aulas desta área já foram vistas 🎉" : cov >= 1 ? `Dá para ver as ${pend.length} aulas com folga` : `O tempo cobre ~${Math.round(cov * 100)}% das aulas. Aumente a velocidade ou as horas, ou comece a adiantar antes.`;
    covers.append(el(`<div class="cover"><div><div class="row" style="font-weight:600">${dot(r.area)} ${esc(r.name || areaName(r.area))}</div><div class="muted small">${fmtD(r.start)} → ${fmtD(r.end)}${status === "current" ? ` · <b style="color:var(--accent)">agora</b>` : ""}</div></div>
      <div><div class="bar"><span style="width:${cov * 100}%;background:${areaColor(r.area)}"></span></div><div class="muted small" style="margin-top:6px">${pend.length} aulas pendentes · ${fmtNum(need / 3600)}h de aula · ${fmtNum(avail / 3600)}h disponíveis para aulas</div></div>
      <div class="small">${advice}</div></div>`));
  }
  drawTracks($("#tracks", v), rots, lessons);
  const get = rotationEditor($("#rot-ed", v), rots);
  $("#save-rot", v).onclick = async () => { const r = get(); if (!r) return; await kv.set("rotations", r); await kv.del(`plan:${today()}`); toast("Rodízios salvos ✓"); show("schedule"); window.dispatchEvent(new Event("rodizio:rotations")); };
  const dlArea = async (r) => { if (!r) return toast("Nenhum rodízio encontrado.", true); const ids = lessons.filter((l) => l.area === r.area && !l.watchedAt && l.status !== "done").sort(tg.lessonOrder()).map((l) => l.id); const k = await tg.enqueue(ids); toast(`${k} aulas de ${areaName(r.area)} na fila`); };
  $("#dl-cur", v) && ($("#dl-cur", v).onclick = () => dlArea(rots.find((r) => r.start <= t && r.end >= t)));
  $("#dl-next", v) && ($("#dl-next", v).onclick = () => dlArea(rots.find((r) => r.start > t)));
});

function drawTracks(box, rots, lessons) {
  const t = today();
  if (!rots.length) { box.innerHTML = `<p class="muted">Cadastre seus rodízios abaixo para gerar as trilhas.</p>`; return; }
  const qCount = {}; for (const q of D.questions) qCount[q.topic] = (qCount[q.topic] || 0) + 1;
  const lCount = {}; for (const l of lessons) if (!l.watchedAt) lCount[l.topic] = (lCount[l.topic] || 0) + 1;
  box.innerHTML = rots.map((r, ri) => {
    const tr = rotationTrack(r);
    const status = r.end < t ? "past" : r.start <= t ? "current" : "future";
    const extra = tr.topics.filter((x) => !tr.chosen.includes(x.id));
    return `<details class="track" ${status === "current" || (status === "future" && !rots.some((x) => x.start <= t && x.end >= t) && ri === rots.findIndex((x) => x.end >= t)) ? "open" : ""}>
      <summary><span class="row">${dot(r.area)} <b>${esc(r.name || areaName(r.area))}</b> <span class="muted small">${fmtD(r.start)} → ${fmtD(r.end)}</span>${status === "current" ? ` <span class="tag okc">agora</span>` : ""}</span>
        <span class="spacer"></span><span class="muted small">${tr.chosen.length} temas · cobrem ${Math.round(tr.coverage * 100)}% do que cai · ${tr.studyDays} dias de estudo</span></summary>
      <div class="track-body">
        ${tr.dropped.length ? `<div class="notice warn small">O rodízio tem poucos dias de estudo para todos os temas escolhidos; ficaram de fora: ${tr.dropped.map((id) => esc(D.topicById[id].name)).join(", ")}.</div>` : ""}
        <div class="blocks">${tr.blocks.map((b) => {
          const now = b.start <= t && b.end >= t;
          return `<div class="block ${now ? "now" : b.end < t ? "done" : ""}" style="--c:${areaColor(r.area)}">
            <div class="b-dates">${fmtD(b.start)}${b.days > 1 ? ` – ${fmtD(b.end)}` : ""}<span>${b.days} dia${b.days > 1 ? "s" : ""}</span></div>
            <div class="b-main"><b>${esc(b.name)}</b>${b.topic !== "revisao" ? `<div class="muted small">${Math.round(b.share * 100)}% das questões da área · ${qCount[b.topic] || 0} questões · ${lCount[b.topic] || 0} aulas pendentes</div>` : `<div class="muted small">Questões misturadas dos temas da trilha e simulado da área</div>`}</div>
            ${b.topic !== "revisao" ? `<button class="btn sm ghost" data-study="${r.area}|${b.topic}">Estudar →</button>` : ""}</div>`;
        }).join("")}</div>
        ${extra.length ? `<div class="flabel">Fora da trilha (estude por conta na aba Estudar)</div><div class="chips">${extra.map((x) => `<span class="chip sm" data-study="${r.area}|${x.id}">${esc(x.name)} <b>${Math.round(x.share * 100)}%</b></span>`).join("")}</div>` : ""}
        <div class="row" style="margin-top:12px"><span class="spacer"></span><button class="btn sm" data-edit="${ri}">Escolher temas da trilha</button></div>
      </div></details>`;
  }).join("");
  $$("[data-study]", box).forEach((b) => b.onclick = () => { const [area, topic] = b.dataset.study.split("|"); show("study", { area, topic }); });
  $$("[data-edit]", box).forEach((b) => b.onclick = () => editTrack(rots[+b.dataset.edit]));
}

function editTrack(r) {
  const topics = rotationTrack(r).topics;
  const m = modal(`<h2>Temas da trilha · ${esc(r.name || areaName(r.area))}</h2>
    <p class="muted small">Ordenados pelo quanto caem nas provas. Os marcados entram no plano diário deste rodízio; os outros ficam para estudo livre.</p>
    <div class="topic-pick">${topics.map((x) => `<label class="feat"><input type="checkbox" data-t="${x.id}" ${x.on ? "checked" : ""}><div><b>${esc(x.name)}</b><div class="muted small">${Math.round(x.share * 100)}% das questões da área${x.auto ? " · sugerido" : ""}</div></div></label>`).join("")}</div>
    <div class="row" style="margin-top:14px"><button class="btn ghost sm" id="tt-auto">Voltar à sugestão automática</button><span class="spacer"></span><button class="btn primary" id="tt-save">Salvar trilha</button></div>`, { wide: true });
  $("#tt-auto", m.root).onclick = async () => { await setTrackTopics(r, null); toast("Trilha automática restaurada"); m.close(); show("schedule"); };
  $("#tt-save", m.root).onclick = async () => {
    const ids = $$("[data-t]", m.root).filter((c) => c.checked).map((c) => c.dataset.t);
    if (!ids.length) return toast("Escolha pelo menos um tema.", true);
    // mantém a ordem por incidência
    await setTrackTopics(r, topics.filter((x) => ids.includes(x.id)).map((x) => x.id));
    toast("Trilha salva — o plano de hoje foi recalculado ✓"); m.close(); show("schedule");
  };
}

/* ================= DESEMPENHO ================= */
register("progress", async (v) => {
  const st = await stats();
  const inc = incidence();
  const lessons = await db.all("lessons");
  const maxS = Math.max(1, ...st.last28.map((x) => x.seconds));
  const hours = st.last28.reduce((a, x) => a + x.seconds, 0) / 3600;
  // pontos fracos: temas com muita incidência e acerto baixo (ou nunca estudados)
  const weak = Object.values(D.topicById).filter((t) => t.area && inc[t.id]).map((t) => {
    const s = st.byTopic[t.id]; const acc = s ? s.ok / s.done : null;
    return { ...t, inc: inc[t.id], acc, done: s?.done || 0, score: inc[t.id] * (acc === null ? 0.8 : 1 - acc) };
  }).sort((a, b) => b.score - a.score).slice(0, 10);
  const exams = (await db.all("exams")).sort((a, b) => a.id.localeCompare(b.id)).slice(-12);
  v.innerHTML = `<div class="view-head"><div><h1>Desempenho</h1><p>Constância vence intensidade.</p></div></div>
    <div class="grid4">
      <div class="card"><div class="muted small">SEQUÊNCIA</div><div class="stat">${st.streak} ${st.streak === 1 ? "dia" : "dias"}</div></div>
      <div class="card"><div class="muted small">QUESTÕES FEITAS</div><div class="stat">${st.total}</div><div class="muted small">${pct(st.ok, st.total)}% de acerto</div></div>
      <div class="card"><div class="muted small">AULAS ASSISTIDAS</div><div class="stat">${lessons.filter((l) => l.watchedAt).length}<span class="muted" style="font-size:15px"> / ${lessons.length}</span></div></div>
      <div class="card"><div class="muted small">ÚLTIMOS 28 DIAS</div><div class="stat">${fmtNum(hours)}h</div><div class="muted small">de estudo registrado</div></div></div>
    <div class="grid2" style="grid-template-columns:1.4fr 1fr;margin-top:16px">
      <div class="card"><h2>Acerto por grande área</h2>${D.areas.map((a) => { const s = st.byArea[a.id]; const p = s ? pct(s.ok, s.done) : 0; return `<div class="spec-row"><span class="row">${dot(a.id)} ${esc(a.name)}</span><div class="bar"><span style="width:${p}%;background:${a.color}"></span></div><span class="muted small" style="text-align:right">${s ? `${p}% · ${s.done}` : "—"}</span></div>`; }).join("")}</div>
      <div class="card"><h2>Últimas 4 semanas</h2><div class="heat">${st.last28.map((x) => `<div title="${fmtD(x.day)}: ${fmtDur(x.seconds, "0")}" style="${x.seconds ? `background:var(--accent);opacity:${0.25 + 0.75 * x.seconds / maxS}` : ""}"></div>`).join("")}</div><p class="muted small">Cada quadrado é um dia; mais forte = mais tempo.</p></div></div>
    <div class="card" style="margin-top:16px"><h2>Prioridades: temas que mais caem × seu desempenho</h2><p class="muted small" style="margin-top:-6px">Incidência calculada a partir das ${D.questions.filter((q) => q.src !== "Original").length.toLocaleString("pt-BR")} questões de provas reais do banco.</p>
      <div class="weak">${weak.map((t) => `<button class="weak-row" data-a="${t.area}" data-t="${t.id}"><span class="row">${dot(t.area)} <b>${esc(t.name)}</b></span><span class="muted small">${t.inc} questões nas provas</span><span class="score ${t.acc === null ? "" : t.acc >= 0.7 ? "good" : t.acc >= 0.5 ? "mid" : "bad"}">${t.acc === null ? "não estudado" : Math.round(t.acc * 100) + "%"}</span><span class="btn sm">Estudar →</span></button>`).join("")}</div></div>
    ${exams.length ? `<div class="card" style="margin-top:16px"><h2>Evolução nos simulados</h2><div class="exam-bars">${exams.map((e) => `<div title="${esc(e.title)} · ${fmtD(e.date)}"><span style="height:${pct(e.ok, e.n)}%"></span><small>${pct(e.ok, e.n)}%</small></div>`).join("")}</div></div>` : ""}
    <div class="row" style="margin-top:16px"><button class="btn" id="go-err">Abrir caderno de erros (${st.wrong.length})</button></div>`;
  $$(".weak-row", v).forEach((b) => b.onclick = () => show("study", { area: b.dataset.a, topic: b.dataset.t }));
  $("#go-err", v).onclick = () => show("questions", { tab: "erros" });
});

/* ================= AJUSTES ================= */
register("settings", async (v, { section } = {}) => {
  const est = await storageEstimate();
  const me = kv.get("me"), chans = tg.channels();
  const perCh = {}; for (const l of await db.all("lessons")) { const x = (perCh[l.chatId] ||= { n: 0, done: 0 }); x.n++; if (l.status === "done") x.done++; }
  const connected = !!kv.get("tgSession");
  v.innerHTML = `<div class="view-head"><div><h1>Ajustes</h1></div></div>
    <div class="grid2">
      <div class="card"><h2>Telegram</h2>
        ${connected ? `<p><span class="muted">Conta:</span> ${esc(me?.name || "—")} ${me?.username ? `<span class="muted">@${esc(me.username)}</span>` : ""}</p><div class="flabel" style="margin-top:14px">Canais das aulas (${chans.length})</div>
          <div class="ch-manage">${chans.map((c) => `<div class="ch-row"><div class="avatar">${esc(c.title[0] || "?")}</div><div style="flex:1;min-width:0"><b>${esc(c.title)}</b>
            <div class="muted small">${perCh[c.id]?.n || 0} aulas${perCh[c.id]?.done ? ` · ${perCh[c.id].done} baixadas` : ""} · ${c.lastSync ? "lido em " + new Date(c.lastSync).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "ainda não lido"}</div></div>
            <button class="btn sm ghost" data-sync="${esc(c.id)}" title="Ler mensagens novas deste canal">↻</button><button class="btn sm ghost danger" data-remove="${esc(c.id)}">Remover</button></div>`).join("") || `<p class="muted small">Nenhum canal escolhido.</p>`}</div>
          <div class="row wrap" style="margin-top:12px"><button class="btn" id="tg-ch">+ Adicionar ou trocar canais</button><button class="btn danger" id="tg-out">Sair da conta</button></div>`
        : `<p class="muted">Conecte sua conta para trazer as videoaulas do seu canal para dentro do app.</p><button class="btn primary" id="tg-in">Conectar Telegram</button>`}</div>
      <div class="card" id="sec-ai"><h2>Inteligência artificial</h2>
        <p class="muted small">Opcional. Com uma chave da API do Claude (Anthropic), o app pode gerar explicações completas das questões de provas reais, mapas mentais e flashcards. Cada uso é cobrado na sua conta da Anthropic; o app mostra o custo estimado antes e registra tudo na aba <a href="#" id="go-costs">Gastos</a> (este mês: ${fmtCost(monthSpend())}). A chave fica só neste aparelho. Crie em <b>console.anthropic.com → API Keys</b>.</p>
        <label class="field">Chave da API<input type="password" id="ai-key" placeholder="sk-ant-…" value="${esc(kv.get("aiKey", ""))}"></label>
        <div id="ai-feats"></div>
        <div class="row" style="margin-top:12px"><button class="btn" id="ai-test">Testar chave <small>${costHint("test")}</small></button><span class="spacer"></span><button class="btn primary" id="ai-save">Salvar</button></div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>Regiões de foco</h2><p class="muted small">Questões dessas regiões vêm primeiro, depois as provas nacionais e por último as demais.</p><div id="reg"></div>
      <div class="row" style="margin-top:12px"><span class="spacer"></span><button class="btn primary" id="reg-save">Salvar regiões</button></div></div>
    <div class="card" style="margin-top:16px"><h2>Rotina de estudo</h2><div id="rt"></div><div class="row"><span class="spacer"></span><button class="btn primary" id="rt-save">Salvar rotina</button></div></div>
    <div class="grid2" style="margin-top:16px">
      <div class="card"><h2>Dados e aparelhos</h2>
        <p class="muted small">Espaço usado: ${est.usage ? fmtBytes(est.usage) : "—"}${est.quota ? ` de ${fmtBytes(est.quota)} disponíveis` : ""}.</p>
        <p class="muted small">Para continuar no iPad o que você estudou no computador (ou vice-versa), exporte o backup num aparelho e importe no outro. Os vídeos não vão no backup: baixe de novo pelo Telegram.</p>
        <div class="row wrap"><button class="btn" id="bk-exp">⬇ Exportar backup</button><label class="btn">⬆ Importar backup<input type="file" id="bk-imp" accept=".json" hidden></label><button class="btn danger" id="del-videos">Apagar vídeos baixados</button></div></div>
      <div class="card"><h2>Instalar em outros aparelhos</h2>
        ${isIOS() && !isStandalone() ? `<div class="notice">📱 Toque em <b>Compartilhar</b> (□↑) → <b>Adicionar à Tela de Início</b>.</div>` : ""}
        <p class="muted small">iPad e iPhone: abra o endereço do Rodízio no Safari e toque em Compartilhar → Adicionar à Tela de Início. Windows, Mac e Linux: use o programa de instalação de cada sistema, ou instale pelo Chrome/Edge (ícone de instalar na barra de endereço).</p></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>Créditos e licenças das questões</h2><p class="muted small">
      Questões de provas reais vêm de bases abertas: <b>HealthQA-BR</b> (Revalida e ENARE; CC BY 4.0; Larxel/healthqa-br, Hugging Face), <b>DrBodeBench</b> (Revalida e FUVEST; Apache 2.0; recogna-nlp/drbodebench, Hugging Face) e <b>medbench-brasil</b> (Revalida e ENAMED; Apache 2.0; Precisa-Saude/medbench-brasil, GitHub). As provas originais são do INEP, Ebserh e FUVEST/FMUSP. O Rodízio removeu as questões com imagem e as anuladas e reclassificou os temas automaticamente; gabaritos conforme as bases. As questões marcadas como “Original Rodízio” foram escritas para este app, no estilo das provas regionais, e não são questões oficiais dessas instituições.</p></div>`;
  if (section === "ai") setTimeout(() => $("#sec-ai", v).scrollIntoView({ behavior: "smooth" }), 50);
  const back = () => { document.querySelector("#onboarding").classList.add("hidden"); show("settings"); };
  $("#tg-in", v) && ($("#tg-in", v).onclick = () => startOnboarding(kv.get("api") ? 2 : 1, back));
  $("#tg-ch", v) && ($("#tg-ch", v).onclick = () => startOnboarding(3, back, { reconfigChannel: true }));
  $$("[data-sync]", v).forEach((b) => b.onclick = () => { if (tg.isSyncing()) return toast("Já há uma sincronização em andamento."); tg.sync(b.dataset.sync); toast(`Lendo ${tg.channelTitle(b.dataset.sync)}…`); });
  $$("[data-remove]", v).forEach((b) => b.onclick = async () => {
    const c = chans.find((x) => x.id === b.dataset.remove);
    if (!confirm(`Remover o canal “${c.title}”? As ${perCh[c.id]?.n || 0} aulas dele e os vídeos baixados serão apagados deste aparelho (o canal no Telegram não é afetado).`)) return;
    await tg.removeChannel(c.id, true); toast("Canal removido"); show("settings");
  });
  $("#tg-out", v) && ($("#tg-out", v).onclick = async () => { if (confirm("Sair da conta do Telegram neste aparelho? Seu progresso continua salvo.")) { await tg.logout(); toast("Você saiu do Telegram."); show("settings"); } });
  featureToggles($("#ai-feats", v));
  $("#go-costs", v).onclick = (e) => { e.preventDefault(); show("costs"); };
  $("#ai-save", v).onclick = async () => { await kv.set("aiKey", $("#ai-key", v).value.trim()); toast("Chave salva ✓"); };
  $("#ai-test", v).onclick = async (e) => { await kv.set("aiKey", $("#ai-key", v).value.trim()); busy(e.target, true, "Testando…"); try { await testKey(); toast("Chave funcionando ✓"); } catch (err) { toast(friendlyAI(err), true); } finally { busy(e.target, false); } };
  const getReg = regionPicker($("#reg", v));
  $("#reg-save", v).onclick = async () => { await kv.set("regions", getReg()); await kv.del(`plan:${today()}`); toast("Regiões salvas ✓"); };
  const getRt = routineEditor($("#rt", v), settings());
  $("#rt-save", v).onclick = async () => { const st = getRt(); if (!st) return; await kv.set("study", { ...settings(), ...st }); await kv.del(`plan:${today()}`); toast("Rotina salva — plano de hoje recalculado ✓"); };
  $("#bk-exp", v).onclick = async () => download(await exportBackup(), `rodizio-backup-${today()}.json`);
  $("#bk-imp", v).onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { await importBackup(f); toast("Backup importado ✓"); show("settings"); } catch (err) { toast(err.message, true); } };
  $("#del-videos", v).onclick = async () => {
    const ls = (await db.all("lessons")).filter((l) => l.status === "done");
    if (!ls.length) return toast("Nenhum vídeo baixado.");
    if (!confirm(`Apagar ${ls.length} aulas baixadas deste aparelho? Você pode baixá-las de novo depois.`)) return;
    for (const l of ls) await tg.deleteLessonFile(l.id);
    toast("Vídeos apagados ✓"); show("settings");
  };
});
