import { $, $$, el, esc, toast, busy, dot, fmtD } from "./core.js";
import { kv, db } from "../store.js";
import { D, areaName, areaColor } from "../data.js";
import * as tg from "../tg.js";
import { today, addDays, DEFAULTS, settings } from "../study.js";

const STEPS = ["Boas-vindas", "Chave da API", "Entrar no Telegram", "Canal das aulas", "Internato", "Regiões de foco", "Rotina de estudo", "Primeira sincronização"];
const WEEK = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
let onDone = () => { };
let reconfig = false;
export const isDesktopShell = () => !!window.pywebview?.api?.open_api_helper;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;

export function startOnboarding(step, done, { reconfigChannel = false } = {}) {
  onDone = done; reconfig = reconfigChannel;
  $("#app").classList.add("hidden");
  $("#onboarding").classList.remove("hidden");
  go(step);
}
function finish() {
  $("#onboarding").classList.add("hidden");
  $("#app").classList.remove("hidden");
  onDone();
}
function go(step) {
  if (step < 0) return finish();
  $("#ob-steps").innerHTML = STEPS.map((s, i) => `<li class="${i < step ? "done" : i === step ? "current" : ""}">${s}</li>`).join("");
  const b = $("#ob-body");
  b.innerHTML = "";
  [welcome, apiKey, login, channel, internship, regions, routine, firstSync][step](b);
  $(".ob-main").scrollTop = 0;
}
const actions = (back, nextLabel = "Continuar →", extra = "") =>
  `<div class="ob-actions">${back !== null ? `<button class="btn ghost" data-back>← Voltar</button>` : ""}${extra}<span class="spacer"></span><button class="btn primary" data-next>${nextLabel}</button></div>`;

function welcome(b) {
  const ipadHint = isIOS() && !isStandalone();
  b.append(el(`<div>
    <h1>Seu estudo, no ritmo do internato.</h1>
    <p class="lead">O Rodízio junta as aulas do seu canal do Telegram, um banco de questões de provas reais com explicações, flashcards com revisão espaçada, simulados e mapas mentais. O cronograma acompanha o rodízio que você está fazendo, e na aba Estudar você escolhe livremente qualquer tema.</p>
    <div class="grid3">
      <div class="card"><h3>📚 Questões</h3><p class="muted small">${D.questions.length.toLocaleString("pt-BR")} questões de Revalida, ENARE, ENAMED e USP, mais questões originais no estilo das provas regionais.</p></div>
      <div class="card"><h3>🧠 Flashcards e mapas</h3><p class="muted small">Revisão espaçada, cartões criados a partir dos seus erros e mapas mentais prontos ou gerados por IA.</p></div>
      <div class="card"><h3>🏥 Internato</h3><p class="muted small">Informe seus rodízios e o plano do dia muda sozinho, com pré-estudo do próximo rodízio.</p></div>
    </div>
    ${ipadHint ? `<div class="notice" style="margin-top:18px">📱 <b>No iPad:</b> toque em <b>Compartilhar</b> (□↑) e depois em <b>Adicionar à Tela de Início</b> para usar o Rodízio como app, com tela cheia e dados guardados.</div>` : ""}
    <div class="ob-actions"><button class="btn ghost" data-skip>Usar sem Telegram por enquanto</button><span class="spacer"></span><button class="btn primary" data-next>Conectar meu Telegram →</button></div>
  </div>`));
  $("[data-next]", b).onclick = () => go(kv.get("api") ? 2 : 1);
  $("[data-skip]", b).onclick = () => go(4);
}

function apiKey(b) {
  const desktop = isDesktopShell();
  b.append(el(`<div>
    <h1>Chave de acesso ao Telegram</h1>
    <p class="lead">O Telegram exige que cada programa use uma chave própria e gratuita. Você cria a sua uma única vez; ela fica salva só neste aparelho.</p>
    <ol class="steps-howto">
      <li>Toque em <b>Abrir my.telegram.org</b>${desktop ? " (abre numa janela aqui dentro)" : " (abre numa nova aba)"}.</li>
      <li>Digite seu número com DDI (<b>+55…</b>) e o código que chegar <b>no app do Telegram</b>.</li>
      <li>Entre em <b>API development tools</b>, preencha App title <b>Rodizio</b>, Short name <b>rodizio</b> e clique em <b>Create application</b>.</li>
      <li>${desktop ? "O Rodízio detecta o <b>api_id</b> e o <b>api_hash</b> sozinho. Se não detectar, copie e cole abaixo." : "Copie o <b>api_id</b> e o <b>api_hash</b> e cole abaixo."}</li>
    </ol>
    <button class="btn" id="open-helper">↗ Abrir my.telegram.org</button>
    <div class="grid2" style="margin-top:20px">
      <label class="field">api_id<input type="text" id="api-id" inputmode="numeric" placeholder="ex: 1234567" value="${esc(kv.get("api")?.id || "")}"></label>
      <label class="field">api_hash<input type="text" id="api-hash" placeholder="32 caracteres" value="${esc(kv.get("api")?.hash || "")}"></label>
    </div>
    <div class="notice">Cada colega usa a própria chave. Não compartilhe a sua.</div>
    ${actions(0)}
  </div>`));
  $("#open-helper", b).onclick = () => desktop ? window.pywebview.api.open_api_helper() : window.open("https://my.telegram.org/apps", "_blank", "noopener");
  $("[data-back]", b).onclick = () => go(0);
  $("[data-next]", b).onclick = async () => {
    const id = $("#api-id").value.trim(), hash = $("#api-hash").value.trim();
    if (!/^\d+$/.test(id) || !/^[0-9a-f]{32}$/i.test(hash)) return toast("api_id deve ter só números e api_hash, 32 caracteres (0-9, a-f).", true);
    await kv.set("api", { id, hash });
    await tg.resetClient();
    go(2);
  };
}
// evento vindo do app de desktop quando a chave é detectada na janela do my.telegram.org
window.addEventListener("rodizio:api_found", (e) => {
  const i = $("#api-id"), h = $("#api-hash");
  if (i && h) { i.value = e.detail.id; h.value = e.detail.hash; toast("Chave da API detectada automaticamente ✓"); }
});

function login(b) {
  b.append(el(`<div>
    <h1>Entrar no Telegram</h1>
    <p class="lead">Use o número da conta onde está o canal das aulas. O login acontece direto entre este aparelho e o Telegram.</p>
    <div id="s-phone"><label class="field">Número de telefone<input type="tel" id="phone" placeholder="+55 11 91234-5678"></label><button class="btn primary" id="send">Enviar código</button></div>
    <div id="s-code" class="hidden"><label class="field">Código que chegou no app do Telegram<input type="text" id="code" inputmode="numeric" maxlength="8"></label>
      <div class="row"><button class="btn primary" id="verify">Entrar</button><button class="btn ghost" id="other">Usar outro número</button></div></div>
    <div id="s-pw" class="hidden"><label class="field">Sua conta tem verificação em duas etapas. Digite a senha:<input type="password" id="pw"></label><button class="btn primary" id="verify-pw">Entrar</button></div>
    <div class="ob-actions"><button class="btn ghost" data-back>← Trocar chave da API</button></div>
  </div>`));
  const showS = (id) => ["s-phone", "s-code", "s-pw"].forEach((x) => $("#" + x).classList.toggle("hidden", x !== id));
  $("[data-back]", b).onclick = () => go(1);
  const done = async () => { const m = await tg.me(); await kv.set("me", m); toast(`Conectado como ${m.name} ✓`); go(3); };
  $("#send", b).onclick = async (e) => { busy(e.target, true); try { await tg.sendCode($("#phone").value); showS("s-code"); $("#code").focus(); } catch (err) { toast(tg.friendly(err), true); } finally { busy(e.target, false); } };
  $("#other", b).onclick = () => showS("s-phone");
  $("#verify", b).onclick = async (e) => {
    busy(e.target, true);
    try { const r = await tg.signIn($("#code").value); if (r.needPassword) { showS("s-pw"); $("#pw").focus(); } else await done(); }
    catch (err) { toast(tg.friendly(err), true); } finally { busy(e.target, false); }
  };
  $("#verify-pw", b).onclick = async (e) => { busy(e.target, true); try { await tg.signInPassword($("#pw").value); await done(); } catch (err) { toast(tg.friendly(err), true); } finally { busy(e.target, false); } };
  $("#phone", b).addEventListener("keydown", (e) => { if (e.key === "Enter") $("#send").click(); });
  $("#code", b).addEventListener("keydown", (e) => { if (e.key === "Enter") $("#verify").click(); });
  $("#pw", b).addEventListener("keydown", (e) => { if (e.key === "Enter") $("#verify-pw").click(); });
}

function channel(b) {
  b.append(el(`<div>
    <h1>Onde estão as aulas?</h1>
    <p class="lead">Marque um ou mais canais e grupos com videoaulas. Podem ser canais com tudo misturado: o Rodízio separa cada aula por área e tema, e junta tudo no mesmo plano de estudos.</p>
    <input type="text" id="ch-search" placeholder="Buscar canal…" style="width:100%">
    <div class="ch-list" id="ch-list"><div class="row muted"><span class="spinner sm"></span> Carregando seus canais…</div></div>
    ${actions(reconfig ? null : 2, "Continuar →", reconfig ? `<button class="btn ghost" data-cancel>Cancelar</button>` : "")}
  </div>`));
  let chans = [];
  const before = tg.channels();
  const sel = new Map(before.map((c) => [c.id, c]));
  const next = $("[data-next]", b);
  const label = () => { next.disabled = !sel.size; next.textContent = sel.size > 1 ? `Usar ${sel.size} canais →` : sel.size ? "Usar este canal →" : "Escolha pelo menos um"; };
  const draw = () => {
    const q = $("#ch-search").value.toLowerCase();
    const list = $("#ch-list"); list.innerHTML = "";
    // os já escolhidos aparecem primeiro
    chans.filter((c) => c.title.toLowerCase().includes(q)).sort((x, y) => sel.has(y.id) - sel.has(x.id)).forEach((c) => {
      const on = sel.has(c.id);
      const it = el(`<div class="ch-item ${c.protected ? "locked" : ""} ${on ? "sel" : ""}"><span class="ch-check">${on ? "✓" : ""}</span><div class="avatar">${esc(c.title[0] || "?")}</div>
        <div style="flex:1;min-width:0"><div style="font-weight:600">${esc(c.title)}</div><div class="muted small">${c.kind}${c.members ? ` · ${c.members} membros` : ""}${c.protected ? " · 🔒 conteúdo protegido pelo dono" : ""}</div></div></div>`);
      it.onclick = () => {
        if (c.protected) return toast("Este canal tem o conteúdo protegido pelo dono (salvar e encaminhar desativados). O Rodízio respeita essa proteção e não baixa aulas dele.", true);
        on ? sel.delete(c.id) : sel.set(c.id, { id: c.id, title: c.title });
        label(); draw();
      };
      list.append(it);
    });
  };
  label();
  tg.listChannels().then((r) => { chans = r; draw(); }).catch((e) => { $("#ch-list").innerHTML = `<div class="notice warn">${esc(tg.friendly(e))}</div>`; });
  $("#ch-search", b).oninput = draw;
  $("[data-back]", b) && ($("[data-back]", b).onclick = () => go(2));
  $("[data-cancel]", b) && ($("[data-cancel]", b).onclick = finish);
  next.onclick = async () => {
    const removed = before.filter((c) => !sel.has(c.id));
    if (removed.length && !confirm(`Remover ${removed.map((c) => `“${c.title}”`).join(", ")}? As aulas desse(s) canal(is) e os vídeos baixados deles serão apagados deste aparelho.`)) return;
    for (const c of removed) await tg.removeChannel(c.id, true);
    // mantém a ordem dos que já existiam e acrescenta os novos no fim
    const keep = before.filter((c) => sel.has(c.id));
    const added = [...sel.values()].filter((c) => !before.some((x) => x.id === c.id));
    await tg.setChannels([...keep, ...added]);
    go(reconfig ? (added.length ? 7 : -1) : 4);
  };
}

export function rotationEditor(container, list) {
  const rows = el("<div></div>");
  container.append(el(`<div class="rot-row head muted small"><span>Nome (opcional)</span><span>Grande área</span><span>Início</span><span>Fim</span><span></span></div>`), rows);
  const add = (r) => {
    const row = el(`<div class="rot-row">
      <input type="text" class="r-name" placeholder="ex: Pediatria – HU" value="${esc(r.name || "")}">
      <select class="r-area">${D.areas.map((a) => `<option value="${a.id}" ${a.id === r.area ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>
      <input type="date" class="r-start" value="${r.start || ""}"><input type="date" class="r-end" value="${r.end || ""}">
      <button class="btn sm ghost" title="Remover">✕</button></div>`);
    $("button", row).onclick = () => row.remove();
    rows.append(row);
  };
  (list.length ? list : [{ area: "pediatria", start: today(), end: addDays(today(), 59) }]).forEach(add);
  const addBtn = el(`<button class="btn sm" style="margin-top:6px">+ Adicionar rodízio</button>`);
  addBtn.onclick = () => {
    const last = $$(".rot-row:not(.head)", rows).pop();
    const start = last && $(".r-end", last).value ? addDays($(".r-end", last).value, 1) : today();
    const used = $$(".r-area", rows).map((s) => s.value);
    add({ area: D.areas.find((a) => !used.includes(a.id))?.id || "clinica", start, end: addDays(start, 59) });
  };
  container.append(addBtn);
  return () => {
    const out = $$(".rot-row:not(.head)", rows).map((r) => ({ name: $(".r-name", r).value.trim(), area: $(".r-area", r).value, start: $(".r-start", r).value, end: $(".r-end", r).value }));
    for (const r of out) {
      if (!r.start || !r.end) { toast("Preencha início e fim de todos os rodízios.", true); return null; }
      if (r.start > r.end) { toast(`O rodízio de ${areaName(r.area)} termina antes de começar.`, true); return null; }
    }
    return out;
  };
}
function internship(b) {
  b.append(el(`<div>
    <h1>Seu internato</h1>
    <p class="lead">Cadastre os rodízios. Durante cada um, as aulas e questões do dia priorizam aquela área; nas 2 semanas antes de trocar, o plano adianta a próxima. Se ainda não sabe as datas, pode pular.</p>
    <div id="rot-ed"></div>
    ${actions(tg.hasChannels() ? 3 : 0, "Continuar →", `<button class="btn ghost" data-skip>Pular</button>`)}
  </div>`));
  const get = rotationEditor($("#rot-ed", b), kv.get("rotations", []));
  $("[data-back]", b).onclick = () => go(tg.hasChannels() ? 3 : 0);
  $("[data-skip]", b).onclick = () => go(5);
  $("[data-next]", b).onclick = async () => { const r = get(); if (!r) return; await kv.set("rotations", r); go(5); };
}

export function regionPicker(container) {
  const sel = new Set(kv.get("regions", []));
  container.append(el(`<div class="region-grid">${D.tax.regions.map((r) => `<button class="region ${sel.has(r.id) ? "on" : ""}" data-r="${r.id}"><b>${r.name}</b><span>${r.ufs.join(" · ")}</span></button>`).join("")}</div>`));
  $$(".region", container).forEach((btn) => btn.onclick = () => { btn.classList.toggle("on"); sel.has(btn.dataset.r) ? sel.delete(btn.dataset.r) : sel.add(btn.dataset.r); });
  return () => [...sel];
}
function regions(b) {
  b.append(el(`<div>
    <h1>Onde você quer fazer residência?</h1>
    <p class="lead">Escolha as regiões das provas que você vai prestar. Nas sessões de questões e nos simulados, o Rodízio coloca primeiro as questões dessas regiões, depois as provas nacionais (ENARE, Revalida, ENAMED) e por último as demais.</p>
    <div id="reg"></div>
    <p class="muted small" style="margin-top:12px">Provas regionais incluídas: FMUSP/FUVEST (SP) e questões originais no estilo de SUS-SP, PSU-MG, UNICAMP, UNIFESP, AMRIGS, HCPA, UFPR, SURCE, SES-PE, UFBA, SES-DF, SES-GO, SESPA e SES-AM.</p>
    ${actions(4)}
  </div>`));
  const get = regionPicker($("#reg", b));
  $("[data-back]", b).onclick = () => go(4);
  $("[data-next]", b).onclick = async () => { await kv.set("regions", get()); go(6); };
}

export function routineEditor(container, st) {
  container.append(el(`<div>
    <div class="grid2">
      <label class="field">Horas de estudo por dia<input type="number" id="st-hours" min="0.5" max="14" step="0.5" value="${st.hours}"></label>
      <label class="field">Velocidade das videoaulas<select id="st-speed">${[1, 1.25, 1.5, 1.75, 2].map((v) => `<option value="${v}" ${v == st.speed ? "selected" : ""}>${v}x</option>`).join("")}</select></label>
      <label class="field">Questões por dia<input type="number" id="st-q" min="0" max="200" step="5" value="${st.qPerDay}"></label>
      <label class="field">Flashcards por dia (máximo)<input type="number" id="st-c" min="0" max="500" step="10" value="${st.cardsPerDay}"></label>
    </div>
    <label class="field">Dias de estudo</label>
    <div class="chips" id="st-days">${WEEK.map((d, i) => `<span class="chip ${st.days.includes(i) ? "active" : ""}" data-d="${i}">${d}</span>`).join("")}</div>
    <label class="field" style="margin-top:18px">Tempo dedicado ao rodízio atual: <b id="st-focus-v" style="color:var(--text)">${Math.round(st.focus * 100)}%</b>
      <input type="range" id="st-focus" min="40" max="100" step="5" value="${Math.round(st.focus * 100)}"></label>
    <p class="muted small" style="margin-top:-6px">O restante vai para revisões, pré-estudo do próximo rodízio e as áreas mais atrasadas.</p>
  </div>`));
  $$("#st-days .chip", container).forEach((c) => c.onclick = () => c.classList.toggle("active"));
  $("#st-focus", container).oninput = (e) => $("#st-focus-v", container).textContent = e.target.value + "%";
  return () => {
    const st2 = {
      hours: parseFloat($("#st-hours", container).value) || DEFAULTS.hours, speed: parseFloat($("#st-speed", container).value),
      qPerDay: parseInt($("#st-q", container).value) || 0, cardsPerDay: parseInt($("#st-c", container).value) || 0,
      days: $$("#st-days .chip.active", container).map((c) => +c.dataset.d), focus: +$("#st-focus", container).value / 100,
    };
    if (!st2.days.length) { toast("Escolha pelo menos um dia de estudo.", true); return null; }
    return st2;
  };
}
function routine(b) {
  b.append(el(`<div><h1>Sua rotina</h1><p class="lead">Seja realista: no internato, 2 a 4 horas por dia já rendem muito.</p><div id="rt"></div>${actions(5, tg.hasChannels() ? "Continuar →" : "Começar a estudar →")}</div>`));
  const get = routineEditor($("#rt", b), settings());
  $("[data-back]", b).onclick = () => go(5);
  $("[data-next]", b).onclick = async () => {
    const st = get(); if (!st) return;
    await kv.set("study", { ...settings(), ...st });
    await kv.del(`plan:${today()}`);
    if (tg.hasChannels()) go(7); else { await kv.set("onboarded", true); finish(); }
  };
}

function firstSync(b) {
  b.append(el(`<div><h1>${tg.channels().length > 1 ? `Lendo ${tg.channels().length} canais` : `Lendo o canal ${esc(tg.channels()[0]?.title || "")}`}</h1>
    <p class="lead">O Rodízio lista as videoaulas e PDFs e separa por área e tema. Nada é baixado agora: você baixa só o que for estudar.</p>
    <div class="card" id="ob-sync"><div class="row"><span class="spinner sm"></span> Conectando…</div></div></div>`));
  const box = $("#ob-sync", b);
  const off = (ev, d) => {
    if (ev !== "sync" || !document.body.contains(box)) return;
    if (d.state === "running") box.innerHTML = `<div class="row"><span class="spinner sm"></span> ${d.channel ? `${esc(d.channel)} · ` : ""}${d.scanned} mensagens lidas · ${d.added} aulas</div>`;
    if (d.state === "error") box.innerHTML = `<div class="notice warn">${esc(d.error)}</div><div class="ob-actions"><span class="spacer"></span><button class="btn" id="retry">Tentar de novo</button></div>`, $("#retry").onclick = () => go(7);
    if (d.state === "done") summary();
  };
  tg.onTg(off);
  tg.sync();
  async function summary() {
    const ls = await db.all("lessons");
    const counts = {};
    ls.forEach((l) => counts[l.area] = (counts[l.area] || 0) + 1);
    const ids = [...D.areas.map((a) => a.id), "outros"];
    box.innerHTML = `<h2>${ls.length} aulas encontradas</h2>${ids.map((id) => `<div class="spec-row" style="grid-template-columns:240px 1fr 50px;padding:5px 0">
      <span class="row">${dot(id)} ${esc(areaName(id))}</span><div class="bar"><span style="width:${ls.length ? (counts[id] || 0) / ls.length * 100 : 0}%;background:${areaColor(id)}"></span></div><span class="muted">${counts[id] || 0}</span></div>`).join("")}
      ${counts.outros ? `<p class="muted small">As aulas em "Outros" não tinham pistas no título. Você pode mover cada uma para a área certa na Biblioteca.</p>` : ""}
      <div class="ob-actions"><span class="spacer"></span><button class="btn primary" id="enter">Abrir meu plano →</button></div>`;
    $("#enter").onclick = async () => { await kv.set("onboarded", true); finish(); };
  }
}
