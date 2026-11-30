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

// ---------- questões pelo ASSUNTO de uma aula (palavras-chave do título) ----------
const STOP = new Set(("aula aulas parte partes modulo mod video videos resumo resumao revisao revisoes questoes questao comentadas comentario " +
  "intensivo extensivo semana bloco capitulo cap prof professor professora dr dra pdf mp4 mkv final inicial introducao intro geral basico " +
  "avancado completo completa sobre para com sem dos das nos nas pelo pela entre como quando principais principal tudo nova novo mais " +
  "medicina residencia medica medico revalida enare enamed prova provas tema temas assunto clinica cirurgia pediatria ginecologia " +
  "obstetricia preventiva saude coletiva area ciclo turma live").split(" "));
let qIndex = null;
function buildIndex() {
  const docs = D.questions.map((q) => norm(q.stem + " " + Object.values(q.opts).join(" ")));
  const df = new Map();
  for (const d of docs) for (const w of new Set(d.match(/[a-z0-9-]{3,}/g) || [])) df.set(w, (df.get(w) || 0) + 1);
  qIndex = { docs, df, N: docs.length };
}
/** Palavras-chave do assunto: tira palavras genéricas, números e o nome da área/tema da aula. */
export function subjectTerms(lesson) {
  const generic = new Set([...norm(areaName(lesson.area) + " " + topicName(lesson.topic)).split(/\s+/)].filter(Boolean));
  const text = norm(`${lesson.title || ""} ${(lesson.caption || "").split("\n")[0]}`);
  const words = (text.match(/[a-z][a-z0-9-]{2,}/g) || []).filter((w) => w.length >= 4 && !STOP.has(w) && !generic.has(w));
  // siglas curtas importantes (AVC, IAM, DPOC, HIV, TEP, ITU, DRGE, LES...)
  const acr = ((lesson.title || "").match(/\b[A-Z]{2,5}\b/g) || []).map((a) => a.toLowerCase()).filter((a) => !STOP.has(a));
  return [...new Set([...words, ...acr])].slice(0, 8);
}
// siglas comuns nos títulos e como aparecem escritas por extenso nas provas (texto já sem acento)
const SYN = {
  avc: ["acidente vascular cerebral", "acidente vascular encefalico"], ave: ["acidente vascular encefalico", "acidente vascular cerebral", "avc"],
  iam: ["infarto agudo do miocardio", "infarto do miocardio"], sca: ["sindrome coronariana aguda"], icc: ["insuficiencia cardiaca"], ic: ["insuficiencia cardiaca"],
  tep: ["tromboembolismo pulmonar", "embolia pulmonar"], tvp: ["trombose venosa profunda"], tev: ["tromboembolismo venoso"],
  dpoc: ["doenca pulmonar obstrutiva cronica"], itu: ["infeccao urinaria", "infeccao do trato urinario"], drge: ["doenca do refluxo gastroesofagico", "refluxo gastroesofagico"],
  hda: ["hemorragia digestiva alta"], hdb: ["hemorragia digestiva baixa"], has: ["hipertensao arterial"], dm: ["diabetes"], dm2: ["diabetes tipo 2", "diabetes mellitus tipo 2"],
  les: ["lupus"], ar: ["artrite reumatoide"], ira: ["insuficiencia renal aguda", "lesao renal aguda"], lra: ["lesao renal aguda", "insuficiencia renal aguda"], drc: ["doenca renal cronica"],
  tce: ["traumatismo cranioencefalico", "trauma cranioencefalico"], pcr: ["parada cardiorrespiratoria"], rcp: ["reanimacao cardiopulmonar"], cad: ["cetoacidose diabetica"],
  hiv: ["virus da imunodeficiencia humana"], aids: ["sindrome da imunodeficiencia adquirida"], tb: ["tuberculose"], dip: ["doenca inflamatoria pelvica"],
  ist: ["infeccao sexualmente transmissivel", "infeccoes sexualmente transmissiveis", "dst"], dmg: ["diabetes gestacional", "diabetes mellitus gestacional"],
  dpp: ["descolamento prematuro de placenta"], rpm: ["rotura prematura de membranas", "ruptura prematura de membranas"], hpp: ["hemorragia pos-parto"],
  sop: ["ovarios policisticos", "ovario policistico"], sus: ["sistema unico de saude"], aps: ["atencao primaria"], esf: ["estrategia saude da familia"],
  rn: ["recem-nascido", "recem-nascidos"], dii: ["doenca inflamatoria intestinal"], hpb: ["hiperplasia prostatica"], ivas: ["infeccao de vias aereas superiores"],
};
const stemOf = (w) => (w.length >= 7 ? w.slice(0, w.length - 2) : w);  // endocardite ~ endocardites
/** Questões que tratam do assunto da aula, da mais para a menos relacionada (mesma área primeiro em caso de empate). */
export function questionsBySubject(lesson, { area } = {}) {
  const terms = subjectTerms(lesson);
  if (!terms.length) return [];
  if (!qIndex) buildIndex();
  const { docs, df, N } = qIndex;
  // siglas e palavras curtas precisam casar inteiras (TEP ≠ TEPT); palavras longas aceitam variações (endocardite/endocardites)
  const pattern = (t) => {
    if (SYN[t]) return new RegExp(`(?<![a-z0-9])(${[t, ...SYN[t]].join("|")})(?![a-z0-9])`);
    return t.length <= 4 ? new RegExp(`(?<![a-z0-9])${t}(?![a-z0-9])`) : new RegExp(`(?<![a-z0-9])${stemOf(t).replace(/-/g, "\\-")}`);
  };
  const idf = (re) => { let n = 0; for (const [w, c] of df) if (re.test(` ${w} `)) n += c; return n ? Math.log(N / n) : 0; };
  const weights = terms.map((t) => { const re = pattern(t); return { t, re, w: idf(re) }; }).filter((x) => x.w > 0.7);  // ignora termos muito comuns
  if (!weights.length) return [];
  const max = Math.max(...weights.map((x) => x.w));
  const strong = weights.filter((x) => x.w >= max * 0.6);  // termos específicos do assunto
  const total = weights.reduce((a, x) => a + x.w, 0);
  const main = [], related = [];
  D.questions.forEach((q, i) => {
    const d = docs[i];
    if (!strong.some((x) => x.re.test(d))) return;  // precisa citar pelo menos um termo específico
    const share = weights.reduce((a, x) => a + (x.re.test(d) ? x.w : 0), 0) / total;
    const score = share + (area && q.area === area ? 0.05 : 0);
    // assunto principal: cita todos os termos específicos ou a maior parte do "peso" do título
    (strong.every((x) => x.re.test(d)) || share >= 0.6 ? main : related).push({ q, score });
  });
  const sort = (arr) => arr.sort((a, b) => b.score - a.score).map((x) => x.q);
  return Object.assign([...sort(main), ...sort(related)], { primary: main.length });
}
