// Regras de estudo: revisão espaçada (flashcards, aulas, questões), plano diário e estatísticas.
import { db, kv } from "./store.js";
import { D, filterQuestions, regionPriority } from "./data.js";
import { lessonOrder } from "./tg.js";

export const today = () => iso(new Date());
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (s, n) => { const [y, m, d] = s.split("-").map(Number); const x = new Date(y, m - 1, d + n); return iso(x); };
export const daysBetween = (a, b) => { const p = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 864e5); };

export const DEFAULTS = { hours: 3, days: [0, 1, 2, 3, 4, 5], focus: 0.7, speed: 1.5, qPerDay: 20, cardsPerDay: 40, preStudyDays: 14 };
export const settings = () => ({ ...DEFAULTS, ...kv.get("study", {}) });
const weekday = (s) => { const [y, m, d] = s.split("-").map(Number); return (new Date(y, m - 1, d).getDay() + 6) % 7; }; // 0 = segunda

// ---------- atividade (minutos estudados) ----------
export async function addActivity(seconds) {
  const act = kv.get("act", {});
  act[today()] = (act[today()] || 0) + Math.round(seconds);
  await kv.set("act", act);
}

// ---------- SM-2 para flashcards ----------
/** rating: 0 errei, 1 difícil, 2 bom, 3 fácil */
export async function rateCard(id, rating) {
  const s = (await db.get("cards", id)) || { id, ease: 2.5, ivl: 0, reps: 0, lapses: 0, due: today() };
  if (rating === 0) { s.reps = 0; s.lapses++; s.ivl = 0; s.ease = Math.max(1.3, s.ease - 0.2); }
  else {
    const q = [0, 3, 4, 5][rating];
    s.ease = Math.max(1.3, s.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
    s.reps++;
    s.ivl = s.reps === 1 ? (rating === 3 ? 3 : 1) : s.reps === 2 ? (rating === 1 ? 3 : 6) : Math.round(s.ivl * s.ease * (rating === 1 ? 0.8 : rating === 3 ? 1.3 : 1));
  }
  s.due = addDays(today(), s.ivl);
  s.last = today();
  await db.put("cards", s);
  await addActivity(20);
  return s;
}
export async function allCards() {
  return [...D.cards, ...(await db.all("ucards"))];
}
/** Cartões para revisar hoje: vencidos + novos (limitados por dia). */
export async function dueCards({ area, topic, limitNew } = {}) {
  const states = new Map((await db.all("cards")).map((s) => [s.id, s]));
  const t = today();
  const cards = (await allCards()).filter((c) => (!area || c.area === area) && (!topic || c.topic === topic));
  const due = cards.filter((c) => states.get(c.id) && states.get(c.id).due <= t);
  const fresh = cards.filter((c) => !states.get(c.id));
  const newToday = Object.values(Object.fromEntries(states)).filter((s) => s.reps <= 1 && s.last === t && s.lapses === 0).length;
  const room = Math.max(0, (limitNew ?? Math.round(settings().cardsPerDay / 2)) - newToday);
  return { due, fresh: fresh.slice(0, area || topic ? fresh.length : room), states };
}

// ---------- questões ----------
export async function answerQuestion(qid, choice, seconds) {
  const q = D.qById[qid];
  const r = (await db.get("answers", qid)) || { qid, tries: [], fav: false };
  const ok = choice === q.ans;
  r.tries.push({ t: Date.now(), c: choice, ok });
  r.lastOk = ok;
  // questão errada volta para revisão em 3, depois 10, depois 30 dias
  if (!ok) { r.due = addDays(today(), 3); r.stage = 1; }
  else if (r.stage) { r.stage++; r.due = r.stage > 3 ? null : addDays(today(), [0, 3, 10, 30][r.stage]); }
  await db.put("answers", r);
  await addActivity(Math.min(seconds || 90, 600));
  return ok;
}
export async function answersMap() { return new Map((await db.all("answers")).map((a) => [a.qid, a])); }

/** Sorteia questões para uma sessão, priorizando regiões escolhidas, questões não feitas e erros vencidos. */
export async function pickQuestions(filter, n, { mode = "mix" } = {}) {
  const ans = await answersMap();
  const t = today();
  let pool = filterQuestions(filter);
  if (mode === "wrong") pool = pool.filter((q) => ans.get(q.id) && ans.get(q.id).lastOk === false);
  else if (mode === "new") pool = pool.filter((q) => !ans.has(q.id));
  else if (mode === "due") pool = pool.filter((q) => ans.get(q.id)?.due && ans.get(q.id).due <= t);
  const due = regionPriority(pool.filter((q) => ans.get(q.id)?.due && ans.get(q.id).due <= t));
  const fresh = regionPriority(pool.filter((q) => !ans.has(q.id)));
  const rest = regionPriority(pool.filter((q) => ans.has(q.id) && !(ans.get(q.id).due && ans.get(q.id).due <= t)));
  const out = [...due.slice(0, Math.ceil(n / 3)), ...fresh, ...due.slice(Math.ceil(n / 3)), ...rest];
  return [...new Set(out)].slice(0, n);
}

// ---------- aulas ----------
export function lessonSeconds(l, speed = settings().speed) {
  if (l.kind === "pdf") return 20 * 60;
  return (l.duration || 45 * 60) / Math.max(speed, 0.5);
}
export async function markWatched(id, watched = true) {
  const l = await db.get("lessons", id);
  if (!l) return;
  if (watched && !l.watchedAt) {
    l.watchedAt = today(); l.reviewStage = 1; l.nextReview = addDays(today(), 1);
    await addActivity(lessonSeconds(l));
  } else if (!watched) { l.watchedAt = null; l.reviewStage = 0; l.nextReview = null; }
  await db.put("lessons", l);
}
export async function markReviewed(id) {
  const l = await db.get("lessons", id);
  const st = l.reviewStage || 1;
  l.reviewStage = st + 1;
  l.nextReview = st === 1 ? addDays(today(), 7) : st === 2 ? addDays(today(), 30) : null;
  await db.put("lessons", l);
  await addActivity(600);
}

// ---------- internato ----------
export const rotations = () => (kv.get("rotations", [])).slice().sort((a, b) => a.start.localeCompare(b.start));
export const rotationOn = (d = today()) => rotations().find((r) => r.start <= d && r.end >= d) || null;
export const nextRotation = (d = today()) => rotations().find((r) => r.start > d) || null;

// ---------- plano do dia ----------
export async function buildPlan() {
  const s = settings();
  const t = today();
  const budget = s.hours * 3600;
  const lessons = (await db.all("lessons")).sort(lessonOrder());
  const items = [];
  let used = 0;
  const taken = new Set();
  const add = (l, type) => { items.push({ id: l.id, type }); taken.add(l.id); used += lessonSeconds(l, s.speed) * (type === "review" ? 0.25 : 1); };
  // tempo reservado para questões e flashcards (≈ 2 min por questão, 20 s por cartão)
  const qTime = s.qPerDay * 120, cTime = Math.min(s.cardsPerDay, 60) * 20;
  const lessonBudget = Math.max(budget - qTime - cTime, budget * 0.35);

  for (const l of lessons.filter((x) => x.nextReview && x.nextReview <= t)) { if (used >= lessonBudget * 0.3) break; add(l, "review"); }
  const rest = !s.days.includes(weekday(t));
  const cur = rotationOn(t), nxt = nextRotation(t);
  const fill = (area, limit, type) => {
    const start = used;
    for (const l of lessons.filter((x) => x.area === area && !x.watchedAt && !taken.has(x.id))) {
      const cost = lessonSeconds(l, s.speed);
      if (used - start + cost > limit && used - start > 0) break;
      if (used + cost > lessonBudget * 1.15) break;
      add(l, type);
    }
  };
  if (!rest) {
    if (cur) fill(cur.area, lessonBudget * s.focus - used, "focus");
    if (lessonBudget - used > 600) {
      if (nxt && daysBetween(t, nxt.start) <= s.preStudyDays) fill(nxt.area, lessonBudget - used, "next");
      else {
        const prog = {};
        for (const a of D.areas) { const ls = lessons.filter((x) => x.area === a.id); prog[a.id] = ls.length ? ls.filter((x) => x.watchedAt).length / ls.length : 2; }
        for (const a of D.areas.map((a) => a.id).filter((a) => !cur || a !== cur.area).sort((x, y) => prog[x] - prog[y])) {
          if (lessonBudget - used < 600) break;
          fill(a, lessonBudget - used, "other");
        }
      }
    }
  }
  // questões do dia: foco no rodízio atual, temas das aulas vistas recentemente, regiões escolhidas
  const focusArea = cur?.area || nxt?.area;
  const recentTopics = [...new Set(lessons.filter((l) => l.watchedAt && daysBetween(l.watchedAt, t) <= 7).map((l) => l.topic).filter((x) => x !== "geral"))];
  let qids = [];
  if (!rest) {
    const nFocus = focusArea ? Math.round(s.qPerDay * s.focus) : 0;
    const a = focusArea ? await pickQuestions({ areas: [focusArea], topics: recentTopics.length ? recentTopics : undefined, includeRplus: false }, nFocus) : [];
    const b = focusArea && a.length < nFocus ? await pickQuestions({ areas: [focusArea], includeRplus: false }, nFocus - a.length) : [];
    const c = await pickQuestions({ includeRplus: false }, s.qPerDay * 2);
    qids = [...new Set([...a, ...b, ...c].map((q) => q.id))].slice(0, s.qPerDay);
  }
  return { date: t, rest, items, qids };
}
export async function todayPlan(regen = false) {
  const key = `plan:${today()}`;
  let p = regen ? null : kv.get(key);
  if (!p) {
    p = await buildPlan();
    await kv.set(key, p);
    for (const k of kv.keys()) if (k.startsWith("plan:") && k !== key) await kv.del(k);
  }
  return p;
}

// ---------- estatísticas ----------
export async function stats() {
  const ans = await db.all("answers");
  const byArea = {}, byTopic = {};
  for (const a of ans) {
    const q = D.qById[a.qid]; if (!q) continue;
    const last = a.tries[a.tries.length - 1];
    for (const [map, key] of [[byArea, q.area], [byTopic, q.topic]]) {
      map[key] ||= { done: 0, ok: 0 };
      map[key].done++; if (last.ok) map[key].ok++;
    }
  }
  const act = kv.get("act", {});
  let streak = 0, d = today();
  if (!act[d]) d = addDays(d, -1);
  while (act[d]) { streak++; d = addDays(d, -1); }
  const last28 = Array.from({ length: 28 }, (_, i) => { const day = addDays(today(), i - 27); return { day, seconds: act[day] || 0 }; });
  const total = ans.length, ok = ans.filter((a) => a.tries[a.tries.length - 1].ok).length;
  return { byArea, byTopic, streak, last28, total, ok, wrong: ans.filter((a) => a.lastOk === false).map((a) => a.qid) };
}
/** Incidência dos temas no banco (proxy dos "temas mais cobrados"). */
export function incidence(sources) {
  const inc = {};
  for (const q of D.questions) {
    if (q.src === "Original" || (sources && !sources.includes(q.src))) continue;
    inc[q.topic] = (inc[q.topic] || 0) + 1;
  }
  return inc;
}
