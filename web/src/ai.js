// IA (Claude) com a chave do próprio usuário: explicações de questões, mapas mentais e flashcards.
import Anthropic from "@anthropic-ai/sdk";
import { kv, db } from "./store.js";
import { areaName, topicName } from "./data.js";

const MODEL = "claude-opus-5-5";

// ---------- custos ----------
// Preço por milhão de tokens (US$), tabela pública da Anthropic. Se a API redirecionar para outro modelo
// (fallback), o gasto é calculado pelo modelo que de fato respondeu.
const PRICES = {
  "claude-opus-5-5": [4, 20], "claude-opus-5": [5, 25], "claude-opus-4-8": [5, 25], "claude-opus-4-7": [5, 25],
  "claude-sonnet-5-5": [2, 10], "claude-sonnet-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5], "claude-fable-5-2": [8, 40],
};
export const KINDS = { exp: "Explicações de questões", map: "Mapas mentais", cards: "Flashcards", test: "Testes da chave" };
// Tokens típicos por uso (entrada, saída incluindo o raciocínio do modelo), usados até haver histórico próprio.
const TYPICAL = { exp: [1100, 3000], map: [450, 1800], cards: [350, 1600], test: [40, 200] };

const priceOf = (model) => PRICES[model] || PRICES[MODEL];
export const costOf = (model, inTok, outTok) => { const [pi, po] = priceOf(model); return (inTok * pi + outTok * po) / 1e6; };
export const usageLog = () => kv.get("aiUsage", []);
const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
export const monthSpend = (m = monthKey()) => usageLog().filter((u) => u.month === m).reduce((s, u) => s + u.usd, 0);
export const budget = () => Number(kv.get("aiBudget", 0)) || 0;  // limite mensal em US$ (0 = sem limite)
export const fx = () => Number(kv.get("fx", 5.5)) || 5.5;          // câmbio usado só para exibir em reais

/** Custo estimado de um uso: média dos seus últimos usos daquele tipo (se houver 3+) ou valor típico. */
export function estimate(kind, scale = 1) {
  const mine = usageLog().filter((u) => u.kind === kind).slice(-20);
  if (mine.length >= 3) return (mine.reduce((s, u) => s + u.usd / (u.scale || 1), 0) / mine.length) * scale;
  const [i, o] = TYPICAL[kind];
  return costOf(MODEL, i, o * scale);
}
export const fmtUSD = (v) => `US$ ${v < 0.01 ? v.toFixed(4) : v.toFixed(2)}`.replace(".", ",");
export const fmtBRL = (v) => `R$ ${(v * fx()).toFixed(2)}`.replace(".", ",");
export const fmtCost = (v) => `${fmtUSD(v)} (≈ ${fmtBRL(v)})`;

async function logUsage(kind, msg, scale) {
  const u = msg.usage || {};
  const inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1;
  const usd = costOf(msg.model, inTok, u.output_tokens || 0);
  const log = usageLog();
  log.push({ t: Date.now(), month: monthKey(), kind, model: msg.model, in: Math.round(inTok), out: u.output_tokens || 0, usd, scale });
  await kv.set("aiUsage", log.slice(-2000));
  window.dispatchEvent(new Event("rodizio:ai-usage"));
}

// ---------- quais recursos de IA estão ligados ----------
const FEAT_DEFAULT = { exp: true, map: false, cards: false };  // mapas e flashcards por IA começam desligados
export const features = () => ({ ...FEAT_DEFAULT, ...kv.get("aiFeat", {}) });
export const hasKey = () => !!kv.get("aiKey");
export const hasAI = (kind = "exp") => hasKey() && !!features()[kind];

function client() {
  const key = kv.get("aiKey");
  if (!key) throw new Error("Cadastre sua chave da API do Claude em Ajustes → Inteligência artificial.");
  // A chave fica só neste aparelho e as chamadas vão direto do app para a API da Anthropic.
  return new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
}

async function run({ kind, scale = 1, system, prompt, maxTokens = 16000, effort = "medium", onText }) {
  const lim = budget();
  if (lim && monthSpend() + estimate(kind, scale) > lim)
    throw new Error(`Este uso passaria do seu limite mensal de IA (${fmtUSD(lim)}; já gasto: ${fmtUSD(monthSpend())}). Ajuste o limite na aba Gastos.`);
  const stream = client().beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort },
    system,
    messages: [{ role: "user", content: prompt }],
  });
  if (onText) stream.on("text", (_, snapshot) => onText(snapshot));
  const msg = await stream.finalMessage();
  await logUsage(kind, msg, scale);  // registra mesmo se a resposta for recusada: a API cobra o que foi gerado
  if (msg.stop_reason === "refusal") throw new Error("A IA não respondeu a este pedido. Tente reformular.");
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

export function friendlyAI(e) {
  const s = e?.status;
  if (s === 401) return "Chave da API inválida. Confira em Ajustes → Inteligência artificial.";
  if (s === 403) return "Sua chave não tem permissão para este modelo.";
  if (s === 429) return "Limite de uso da API atingido. Aguarde um pouco e tente de novo.";
  if (s === 400 && /credit/i.test(e?.message || "")) return "Sua conta da API está sem créditos. Adicione créditos em console.anthropic.com.";
  if (s >= 500) return "A API está instável no momento. Tente novamente em instantes.";
  if (e?.name === "APIConnectionError" || /fetch|network/i.test(e?.message || "")) return "Sem conexão com a API. Verifique a internet.";
  return e?.message || String(e);
}

const PRECEPTOR = `Você é preceptor de um cursinho brasileiro de preparação para residência médica (R1) e Revalida.
Escreva em português do Brasil, com rigor técnico, baseado nas diretrizes brasileiras vigentes (Ministério da Saúde, PCDTs, sociedades brasileiras como SBP, FEBRASGO, SBC, SBD, SBPT) e, quando pertinente, nas internacionais.
Seja didático como um professor de cursinho: destaque palavras-chave do enunciado, pegadinhas e o raciocínio que leva à resposta.
Se o gabarito oficial informado lhe parecer desatualizado ou discutível à luz das diretrizes atuais, diga isso claramente e explique por quê, sem esconder o gabarito oficial.`;

export async function explainQuestion(q, chosen, onText) {
  const cacheKey = `exp:${q.id}`;
  const cached = await db.get("ai", cacheKey);
  if (cached) { onText?.(cached.v); return cached.v; }
  const alts = Object.entries(q.opts).map(([k, v]) => `${k}) ${v}`).join("\n");
  const prompt = `Questão (${q.src} ${q.year || ""}; área: ${areaName(q.area)} – ${topicName(q.topic)}):

${q.stem}

${alts}

Gabarito oficial: ${q.ans}
${chosen && chosen !== q.ans ? `O aluno marcou ${chosen} (errou).` : ""}

Escreva a explicação completa, em markdown simples, com estas seções:
## Resposta: ${q.ans}
Explique em detalhe por que a alternativa ${q.ans} está correta: o raciocínio clínico passo a passo, os dados do enunciado que levam à resposta e a fisiopatologia/diretriz por trás.
## Análise das alternativas
Uma linha de título por letra (**A)**, **B)**…) e, para cada alternativa errada, por que está errada e em que situação ela seria a resposta certa.${chosen && chosen !== q.ans ? ` Dê atenção especial à alternativa ${chosen}, que o aluno marcou: explique o erro de raciocínio provável.` : ""}
## Ponto-chave para a prova
3 a 5 tópicos curtos para memorizar (critérios, doses, números de corte, pegadinhas).
## Referências
As diretrizes ou fontes em que a explicação se baseia (sem inventar links).`;
  const text = await run({ kind: "exp", system: PRECEPTOR, prompt, onText });
  await db.put("ai", { k: cacheKey, v: text });
  return text;
}

export async function generateMindmap(subject, area, onText) {
  const prompt = `Crie um mapa mental de revisão para residência médica sobre: "${subject}"${area ? ` (área: ${areaName(area)})` : ""}.
Formato OBRIGATÓRIO: só o esboço, sem nenhum texto antes ou depois, sem markdown, sem marcadores, um item por linha, hierarquia indicada por 2 espaços de recuo por nível.
A primeira linha (sem recuo) é o tema central. Use de 4 a 7 ramos principais (por exemplo: definição/epidemiologia, quadro clínico, diagnóstico, classificação, tratamento, complicações, pegadinhas de prova), até 4 níveis de profundidade, itens curtos (máximo 10 palavras), com critérios, doses e números de corte que caem em prova.`;
  const text = await run({ kind: "map", system: PRECEPTOR, prompt, effort: "medium", onText });
  return text.replace(/```[a-z]*\n?/g, "").replace(/^\s*[-*•]\s*/gm, (m) => m.replace(/[-*•]\s*/, "")).trimEnd();
}

export async function generateCards(subject, area, n = 12) {
  const prompt = `Crie ${n} flashcards de alta yield para provas de residência médica sobre: "${subject}"${area ? ` (área: ${areaName(area)})` : ""}.
Formato OBRIGATÓRIO, sem nenhum outro texto: um cartão por linha, assim:
P: pergunta objetiva || R: resposta curta e precisa (critérios, doses, condutas, números de corte)`;
  const text = await run({ kind: "cards", scale: n / 12, system: PRECEPTOR, prompt, effort: "medium" });
  return text.split("\n").map((ln) => ln.match(/^\s*P:\s*(.+?)\s*\|\|\s*R:\s*(.+)$/)).filter(Boolean).map((m) => ({ f: m[1].trim(), b: m[2].trim() }));
}

export async function testKey() {
  const t = await run({ kind: "test", system: "Responda apenas com a palavra OK.", prompt: "Teste de conexão.", maxTokens: 2000, effort: "low" });
  return t.trim().length > 0;
}
