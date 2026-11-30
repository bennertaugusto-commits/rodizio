// Rodízio — ponto de entrada (roda igual no iPad, no navegador e dentro do app de desktop).
import { kv, persistStorage } from "./store.js";
import { D, loadData, areaName, areaColor, questionsBySubject, subjectTerms } from "./data.js";
import * as tg from "./tg.js";
import { rotationOn, daysBetween, today, addActivity } from "./study.js";
import { $, $$, esc, toast, show, refresh, currentView } from "./ui/core.js";
import { startOnboarding } from "./ui/onboarding.js";
import "./ui/today.js";
import "./ui/questions.js";
import "./ui/cards.js";
import "./ui/maps.js";
import "./ui/lessons.js";
import "./ui/panels.js";
import "./ui/costs.js";

// ponte com o app de desktop (pywebview): eventos vindos do Python
window.onBackend = (ev, d) => { if (ev === "api_found") window.dispatchEvent(new CustomEvent("rodizio:api_found", { detail: d })); };

function sidebar() {
  const r = rotationOn();
  const pill = $("#rot-pill");
  if (r) {
    const total = daysBetween(r.start, r.end) + 1, gone = daysBetween(r.start, today()) + 1;
    pill.innerHTML = `<div class="lbl">Rodízio atual</div><div class="row" style="margin:4px 0 8px;font-weight:600"><span class="dot" style="background:${areaColor(r.area)}"></span> ${esc(r.name || areaName(r.area))}</div>
      <div class="bar"><span style="width:${(gone / total) * 100}%;background:${areaColor(r.area)}"></span></div><div class="muted small" style="margin-top:6px">Dia ${gone} de ${total}</div>`;
  } else pill.innerHTML = `<div class="lbl">Rodízio atual</div><div class="muted small" style="margin-top:4px">Nenhum hoje</div>`;
  const ls = tg.lastSync();
  $("#sync-btn").classList.toggle("hidden", !tg.hasChannels() || !kv.get("tgSession"));
  $("#sync-btn").textContent = tg.channels().length > 1 ? `↻ Sincronizar ${tg.channels().length} canais` : "↻ Sincronizar Telegram";
  if (ls && !tg.isSyncing()) $("#sync-status").textContent = "Atualizado " + new Date(ls).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// ---------- Pomodoro ----------
let pomo = null;
function pomodoro() {
  const box = $("#pomo");
  const draw = () => {
    if (!pomo) { box.innerHTML = `<button class="btn ghost full sm" id="pomo-go">⏱ Pomodoro 25 min</button>`; $("#pomo-go").onclick = start; return; }
    const s = Math.max(0, Math.round((pomo.end - Date.now()) / 1000));
    box.innerHTML = `<div class="pomo ${pomo.brk ? "brk" : ""}"><span>${pomo.brk ? "Pausa" : "Foco"} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}</span><button class="btn sm ghost" id="pomo-x">✕</button></div>`;
    $("#pomo-x").onclick = () => { clearInterval(pomo.t); pomo = null; draw(); };
    if (!s) {
      clearInterval(pomo.t);
      if (!pomo.brk) { addActivity(25 * 60); notify("Pomodoro concluído! Faça uma pausa de 5 minutos."); pomo = { end: Date.now() + 5 * 60000, brk: true }; pomo.t = setInterval(draw, 1000); }
      else { notify("Pausa encerrada. Bora para o próximo bloco!"); pomo = null; }
      draw();
    }
  };
  const start = () => { pomo = { end: Date.now() + 25 * 60000, brk: false }; pomo.t = setInterval(draw, 1000); draw(); try { Notification.requestPermission?.(); } catch { } };
  draw();
}
function notify(msg) { toast(msg); try { if (Notification.permission === "granted") new Notification("Rodízio", { body: msg }); } catch { } }

function enterApp() {
  $("#onboarding").classList.add("hidden");
  $("#app").classList.remove("hidden");
  sidebar();
  show("today");
}

tg.onTg((ev, d) => {
  if (ev !== "sync" || !$("#onboarding").classList.contains("hidden")) return;
  const st = $("#sync-status");
  if (d.state === "running") st.innerHTML = `<span class="spinner sm"></span> ${d.channel ? esc(d.channel) + " · " : ""}${d.scanned} mensagens · ${d.added} aulas novas`;
  if (d.state === "done") { st.textContent = `Atualizado agora · ${d.added} aulas novas`; toast(d.added ? `${d.added} aulas novas encontradas${d.channels > 1 ? ` em ${d.channels} canais` : ""}` : d.channels > 1 ? "Canais sincronizados — nada novo" : "Canal sincronizado — nada novo"); (d.errors || []).forEach((x) => toast("Não foi possível ler " + x, true)); if (d.protected?.length) toast(`Conteúdo protegido pelo dono (sem download): ${d.protected.join(", ")}`, true); if (["today", "library", "study"].includes(currentView())) refresh(); }
  if (d.state === "error") { st.textContent = "Erro na sincronização"; toast("Erro ao sincronizar: " + d.error, true); }
});

async function boot() {
  try {
    await kv.load();
    await loadData();
  } catch (e) {
    $("#loading").innerHTML = `<div class="empty"><div class="ic">⚠️</div><p>Não foi possível carregar o app: ${esc(e.message)}</p></div>`;
    return;
  }
  await tg.resetStuck();
  persistStorage();
  $$(".nav button").forEach((b) => b.onclick = () => show(b.dataset.view));
  $("#sync-btn").onclick = () => tg.sync();
  window.addEventListener("rodizio:rotations", sidebar);
  window.addEventListener("rodizio:channels", sidebar);
  pomodoro();
  $("#loading").classList.add("hidden");
  if (kv.get("onboarded")) {
    enterApp();
    // sincroniza em segundo plano se já passou 6 h
    if (kv.get("tgSession") && tg.hasChannels() && Date.now() - tg.lastSync() > 6 * 3600e3) tg.isAuthorized().then((ok) => ok && tg.sync());
  } else startOnboarding(0, enterApp);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => { });
}
if (__DEV__) window.__dev = { D, questionsBySubject, subjectTerms };
boot();
