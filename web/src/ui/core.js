// Utilidades de interface compartilhadas por todas as telas.
import { areaColor, areaName, topicName } from "../data.js";

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };

export function toast(msg, err = false) {
  const t = el(`<div class="toast ${err ? "err" : ""}">${esc(msg)}</div>`);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), err ? 7000 : 3600);
}
/** Executa uma ação assíncrona mostrando erro amigável. */
export async function guard(fn, friendly = (e) => e?.message || String(e)) {
  try { return await fn(); } catch (e) { console.error(e); toast(friendly(e), true); throw e; }
}
export function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spinner sm"></span> ${label || ""}`; }
  else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

export const pd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const fmtD = (s) => pd(s).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
export const fmtDLong = (s) => { const t = pd(s).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }); return t[0].toUpperCase() + t.slice(1); };
export function fmtDur(sec, zero = "—") {
  sec = Math.round(sec || 0);
  if (!sec) return zero;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h}h${m ? " " + String(m).padStart(2, "0") + "min" : ""}` : `${m} min`;
}
export const fmtNum = (n, d = 1) => Number(n).toLocaleString("pt-BR", { maximumFractionDigits: d });
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const fmtBytes = (b) => b > 1e9 ? `${fmtNum(b / 1e9)} GB` : b > 1e6 ? `${fmtNum(b / 1e6, 0)} MB` : `${fmtNum(b / 1e3, 0)} KB`;

export const dot = (area) => `<span class="dot" style="background:${areaColor(area)}"></span>`;
export const areaTag = (area) => `<span class="tag">${dot(area)}${esc(areaName(area))}</span>`;
export const topicTag = (topic) => `<span class="tag ghost">${esc(topicName(topic))}</span>`;

/** Markdown mínimo e seguro (títulos, negrito, itálico, listas, parágrafos). */
export function md(text) {
  const lines = esc(text || "").split("\n");
  let out = "", list = false;
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<i>$2</i>");
  for (const raw of lines) {
    const l = raw.trimEnd();
    const li = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (li) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inline(li[1])}</li>`; continue; }
    if (list) { out += "</ul>"; list = false; }
    const h = l.match(/^(#{1,4})\s+(.*)/);
    if (h) out += `<h${Math.min(h[1].length + 2, 5)}>${inline(h[2])}</h${Math.min(h[1].length + 2, 5)}>`;
    else if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  if (list) out += "</ul>";
  return out;
}

/** Diálogo modal simples. Retorna o elemento e uma função para fechar. */
export function modal(html, { wide = false, onClose } = {}) {
  const m = el(`<div class="modal-bg"><div class="modal ${wide ? "wide" : ""}"><button class="modal-x" title="Fechar">✕</button>${html}</div></div>`);
  const close = () => { m.remove(); onClose?.(); };
  $(".modal-x", m).onclick = close;
  m.addEventListener("mousedown", (e) => { if (e.target === m) close(); });
  document.body.append(m);
  return { root: $(".modal", m), close };
}

export function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------- roteador ----------
const views = {};
let current = null, currentParams = {};
export const register = (name, render) => { views[name] = render; };
export const currentView = () => current;
export async function show(name, params = {}) {
  if (current && views[current]?.leave) views[current].leave();
  current = name; currentParams = params;
  $$(".nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === (params.navAs || name)));
  const main = $("#main");
  main.scrollTop = 0;
  main.innerHTML = `<div class="view" id="view-${name}"></div>`;
  try { await views[name](main.firstElementChild, params); } catch (e) { console.error(e); main.firstElementChild.innerHTML = `<div class="empty"><div class="ic">⚠️</div><p>${esc(e.message || e)}</p></div>`; }
}
export const refresh = () => current && show(current, currentParams);
views.leave = null;
export function onLeave(name, fn) { views[name].leave = fn; }
