// Conteúdo embutido: taxonomia, banco de questões, flashcards e mapas mentais.
import { kv } from "./store.js";

export const D = { tax: null, areas: [], areaById: {}, topicById: {}, questions: [], qById: {}, cards: [], maps: [] };

export async function loadData() {
  const get = (f) => fetch(`data/${f}`).then((r) => { if (!r.ok) throw new Error(`Falha ao carregar ${f}`); return r.json(); });
  const [tax, qs, cards, maps] = await Promise.all([get("taxonomy.json"), get("questions.json"), get("flashcards.json"), get("mindmaps.json")]);
  D.tax = tax;
  D.areas = tax.areas;
  for (const a of tax.areas) {
    D.areaById[a.id] = a;
    for (const t of a.topics) D.topicById[t.id] = { ...t, area: a.id };
  }
  D.topicById.geral = { id: "geral", name: "Geral / outros temas", area: null, kw: [] };
  D.questions = qs;
  for (const q of qs) D.qById[q.id] = q;
  D.cards = cards.map((c, i) => ({ ...c, id: `b${i}`, builtin: true }));
  D.maps = maps.map((m, i) => ({ ...m, id: `bm${i}`, builtin: true }));
}

export const areaName = (id) => D.areaById[id]?.name || "Outros";
export const areaColor = (id) => D.areaById[id]?.color || "#94a3b8";
export const topicName = (id) => D.topicById[id]?.name || "Geral";
export const regionName = (id) => (id === "BR" ? "Nacional" : D.tax.regions.find((r) => r.id === id)?.name || id);

// ---------- classificação (mesma lógica do build) ----------
export function norm(t) {
  return " " + (t || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ") + " ";
}
function hit(text, k) {
  k = k.trim();
  if (k.length <= 4) return new RegExp(`(?<![a-z])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).test(text);
  return text.includes(k);
}
const PED_RE = /(crianca|lactente|recem-nascido|neonat|puericult|pediatr)/;
const GO_RE = /(gestante|gestacao|obstetr|ginecolog|puerper|gravidez)/;
const HASHTAGS = {
  pediatria: "pediatria", ped: "pediatria", neonatologia: "pediatria", go: "go", ginecologia: "go", obstetricia: "go", gineco: "go",
  cirurgia: "cirurgia", cir: "cirurgia", trauma: "cirurgia", preventiva: "preventiva", prev: "preventiva", saudecoletiva: "preventiva",
  clinica: "clinica", clinicamedica: "clinica", cm: "clinica",
};
function topicScores(text, areaId) {
  const out = {};
  for (const t of D.areaById[areaId].topics) out[t.id] = t.kw.reduce((s, k) => s + (hit(text, k) ? 1 + (k.length > 12) : 0), 0);
  return out;
}
/** Retorna {area, topic, conf}; area null quando não há pista nenhuma. */
export function classifyText(...texts) {
  const raw = texts.filter(Boolean).join(" ");
  const text = norm(raw);
  let area = null;
  for (const m of text.matchAll(/#(\w+)/g)) if (HASHTAGS[m[1]]) { area = HASHTAGS[m[1]]; break; }
  let conf = area ? 10 : 0;
  if (!area) {
    const totals = {};
    for (const a of D.areas) totals[a.id] = Object.values(topicScores(text, a.id)).reduce((x, y) => x + y, 0);
    // nomes das grandes áreas no título valem muito
    if (/clinica medica/.test(text)) totals.clinica += 6;
    if (/cirurgi/.test(text)) totals.cirurgia += 6;
    if (PED_RE.test(text)) totals.pediatria += 6;
    if (GO_RE.test(text)) totals.go += 6;
    if (/preventiva|saude coletiva|epidemiolog/.test(text)) totals.preventiva += 6;
    const best = Object.entries(totals).sort((a, b) => b[1] - a[1]);
    if (best[0][1] > 0 && best[0][1] !== best[1][1]) { area = best[0][0]; conf = best[0][1]; }
  }
  if (!area) return { area: null, topic: "geral", conf: 0 };
  const ts = topicScores(text, area);
  const top = Object.entries(ts).sort((a, b) => b[1] - a[1])[0];
  return { area, topic: top && top[1] > 0 ? top[0] : "geral", conf };
}

// ---------- seleção de questões com prioridade regional ----------
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Ordena: regiões escolhidas primeiro, depois provas nacionais, depois as outras regiões (aleatório dentro de cada grupo). */
export function regionPriority(list) {
  const regions = kv.get("regions", []);
  if (!regions.length) return shuffle(list);
  const rank = (q) => (regions.includes(q.region) ? 0 : q.region === "BR" ? 1 : 2);
  return shuffle(list).sort((a, b) => rank(a) - rank(b));
}
export function filterQuestions(f = {}) {
  const regions = kv.get("regions", []);
  return D.questions.filter((q) =>
    (!f.areas?.length || f.areas.includes(q.area)) &&
    (!f.topics?.length || f.topics.includes(q.topic)) &&
    (!f.sources?.length || f.sources.includes(q.src)) &&
    (!f.years?.length || f.years.includes(q.year)) &&
    (!f.onlyRegions || !regions.length || regions.includes(q.region)) &&
    (f.includeRplus !== false || !q.rplus) &&
    (!f.onlyExplained || q.exp));
}
export const sourceLabel = (q) => q.src === "Original" ? `Original Rodízio · ${q.inst}` : `${q.src} ${q.edition || q.year}${q.inst && q.src === "FUVEST/USP" ? " · SP" : ""}`;
