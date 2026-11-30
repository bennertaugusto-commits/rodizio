// Regras de estudo: revisão espaçada (flashcards, aulas, questões), plano diário e estatísticas.
import { db, kv } from "./store.js";
import { D, filterQuestions, regionPriority, questionsBySubject } from "./data.js";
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

/** Questões para uma aula: primeiro as do assunto (inéditas e erros vencidos antes), depois completa com o tema. */
export async function questionsForLesson(lesson, n = 10) {
  const ans = await answersMap();
  const t = today();
  const all = questionsBySubject(lesson, { area: D.areaById[lesson.area] ? lesson.area : undefined });
  const rank = (q) => { const a = ans.get(q.id); return !a ? 0 : a.due && a.due <= t ? 1 : 2; };
  const order = (arr) => arr.map((q, i) => ({ q, i })).sort((a, b) => rank(a.q) - rank(b.q) || a.i - b.i).map((x) => x.q.id);
  // assunto principal primeiro (inéditas e erros vencidos antes); as só relacionadas entram para completar
  const mainIds = order(all.slice(0, all.primary)).slice(0, n);
  const relatedIds = order(all.slice(all.primary)).slice(0, n - mainIds.length);
  const subjIds = [...mainIds, ...relatedIds];
  const subj = all.slice(0, all.primary);
  let rest = [];
  if (subjIds.length < n) {
    const filter = { areas: D.areaById[lesson.area] ? [lesson.area] : undefined, topics: lesson.topic !== "geral" ? [lesson.topic] : undefined, includeRplus: false };
    rest = (await pickQuestions(filter, n * 2)).map((q) => q.id).filter((id) => !subjIds.includes(id)).slice(0, n - subjIds.length);
  }
  return { ids: [...subjIds, ...rest], subjectIds: mainIds, relatedIds, totalSubject: subj.length };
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

// ---------- trilha de temas por rodízio (o que mais cai nas provas) ----------
export const COVERAGE = 0.8;  // a trilha cobre os temas que somam ~80% das questões de prova da área
export const rotationId = (r) => `${r.area}:${r.start}`;
/** Incidência por tema nas provas reais de acesso direto (R1); questões das regiões escolhidas pesam o dobro. */
export function examIncidence(area) {
  const regions = kv.get("regions", []);
  const inc = {};
  for (const q of D.questions) {
    if (q.src === "Original" || q.rplus || q.topic === "geral" || (area && q.area !== area)) continue;
    inc[q.topic] = (inc[q.topic] || 0) + (regions.includes(q.region) ? 2 : 1);
  }
  return inc;
}
function studyDates(start, end, days) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (days.includes(weekday(d))) out.push(d);
  return out;
}
/** Temas da área por incidência, marcando quais entram na trilha (automático ou escolha do usuário). */
export function trackTopics(r) {
  const inc = examIncidence(r.area);
  const total = Object.values(inc).reduce((a, b) => a + b, 0) || 1;
  const ranked = D.areaById[r.area].topics.map((t) => ({ id: t.id, name: t.name, inc: inc[t.id] || 0, share: (inc[t.id] || 0) / total })).sort((a, b) => b.inc - a.inc);
  const custom = kv.get("trackTopics", {})[rotationId(r)];
  let acc = 0;
  for (const t of ranked) {
    t.auto = acc < COVERAGE * total || ranked.indexOf(t) < 3;
    acc += t.inc;
    t.on = custom ? custom.includes(t.id) : t.auto;
  }
  return ranked;
}
/** Divide os dias de estudo do rodízio entre os temas da trilha, proporcional à incidência, com revisão no fim. */
export function rotationTrack(r) {
  const s = settings();
  const topics = trackTopics(r);
  let chosen = topics.filter((t) => t.on);
  const dates = studyDates(r.start, r.end, s.days);
  const reviewDays = dates.length >= 6 ? Math.max(1, Math.round(dates.length * 0.1)) : 0;
  const avail = Math.max(0, dates.length - reviewDays);
  const dropped = chosen.length > avail ? chosen.slice(avail) : [];
  chosen = chosen.slice(0, Math.max(avail, 0));
  const sum = chosen.reduce((a, t) => a + Math.max(t.inc, 1), 0) || 1;
  const alloc = chosen.map((t) => Math.max(1, Math.floor((avail * Math.max(t.inc, 1)) / sum)));
  let diff = avail - alloc.reduce((a, b) => a + b, 0);
  for (let i = 0; diff > 0 && chosen.length; i = (i + 1) % chosen.length, diff--) alloc[i]++;
  for (let i = alloc.length - 1; diff < 0 && i >= 0; i--) while (diff < 0 && alloc[i] > 1) { alloc[i]--; diff++; }
  const blocks = [];
  let k = 0;
  chosen.forEach((t, i) => { const ds = dates.slice(k, k + alloc[i]); k += alloc[i]; if (ds.length) blocks.push({ topic: t.id, name: t.name, share: t.share, start: ds[0], end: ds[ds.length - 1], days: ds.length }); });
  if (reviewDays && k < dates.length) blocks.push({ topic: "revisao", name: "Revisão final e simulado da área", share: 0, start: dates[k], end: dates[dates.length - 1], days: dates.length - k });
  const coverage = chosen.reduce((a, t) => a + t.share, 0);
  return { blocks, topics, chosen: chosen.map((t) => t.id), dropped: dropped.map((t) => t.id), coverage, studyDays: dates.length };
}
/** Bloco da trilha para uma data (no dia de folga, o próximo bloco). */
export function blockOn(r, d = today()) {
  const { blocks } = rotationTrack(r);
  return blocks.find((b) => b.start <= d && b.end >= d) || blocks.find((b) => b.start > d) || blocks[blocks.length - 1] || null;
}
export async function setTrackTopics(r, ids) {
  const all = kv.get("trackTopics", {});
  if (ids === null) delete all[rotationId(r)]; else all[rotationId(r)] = ids;
  await kv.set("trackTopics", all);
  await kv.del(`plan:${today()}`);
}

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
  const fill = (pred, limit, type) => {
    const start = used;
    for (const l of lessons.filter((x) => pred(x) && !x.watchedAt && !taken.has(x.id))) {
      const cost = lessonSeconds(l, s.speed);
      if (used - start + cost > limit && used - start > 0) break;
      if (used + cost > lessonBudget * 1.15) break;
      add(l, type);
    }
  };
  // tema do dia pela trilha do rodízio
  let block = null, track = null;
  if (cur) { track = rotationTrack(cur); block = blockOn(cur, t); }
  if (!rest) {
    if (cur && block) {
      const focusBudget = lessonBudget * s.focus - used;
      if (block.topic !== "revisao") fill((x) => x.area === cur.area && x.topic === block.topic, focusBudget, "focus");
      // sobrou tempo do foco: recupera temas anteriores da trilha que ficaram para trás, depois adianta os próximos
      const order = track.blocks.filter((b) => b.topic !== "revisao");
      const idx = order.findIndex((b) => b.topic === block.topic);
      const before = order.slice(0, Math.max(idx, 0)).map((b) => b.topic), after = order.slice(idx + 1).map((b) => b.topic);
      if (lessonBudget * s.focus - used > 600) fill((x) => x.area === cur.area && before.includes(x.topic), lessonBudget * s.focus - used, "catchup");
      if (lessonBudget * s.focus - used > 600) fill((x) => x.area === cur.area && after.includes(x.topic), lessonBudget * s.focus - used, "focus");
    }
    if (lessonBudget - used > 600) {
      if (nxt && daysBetween(t, nxt.start) <= s.preStudyDays) {
        const first = rotationTrack(nxt).blocks.slice(0, 2).map((b) => b.topic);
        fill((x) => x.area === nxt.area && first.includes(x.topic), lessonBudget - used, "next");
      } else {
        // sem rodízio próximo: temas de maior incidência das outras áreas, começando pela área menos estudada
        const prog = {};
        for (const a of D.areas) { const ls = lessons.filter((x) => x.area === a.id); prog[a.id] = ls.length ? ls.filter((x) => x.watchedAt).length / ls.length : 2; }
        for (const a of D.areas.map((a) => a.id).filter((a) => !cur || a !== cur.area).sort((x, y) => prog[x] - prog[y])) {
          if (lessonBudget - used < 600) break;
          const inc = examIncidence(a);
          const top = Object.keys(inc).sort((x, y) => inc[y] - inc[x]).slice(0, 4);
          fill((x) => x.area === a && top.includes(x.topic), lessonBudget - used, "other");
        }
      }
    }
  }
  // questões do dia: o tema do dia primeiro, depois os temas já passados da trilha (fixação), depois todas as áreas
  let qids = [];
  if (!rest) {
    const focusArea = cur?.area || nxt?.area;
    const nFocus = focusArea ? Math.round(s.qPerDay * s.focus) : 0;
    let a = [];
    if (cur && block && block.topic !== "revisao") {
      a = await pickQuestions({ areas: [cur.area], topics: [block.topic], includeRplus: false }, Math.ceil(nFocus * 0.6));
      const past = track.blocks.filter((b) => b.end < t && b.topic !== "revisao").map((b) => b.topic);
      if (past.length) a.push(...await pickQuestions({ areas: [cur.area], topics: past, includeRplus: false }, nFocus - a.length));
    } else if (cur) a = await pickQuestions({ areas: [cur.area], topics: track.chosen, includeRplus: false }, nFocus);
    // fixação: questões do assunto das aulas assistidas nos últimos 3 dias (até 40% das questões de foco)
    const recent = lessons.filter((l) => l.watchedAt && daysBetween(l.watchedAt, t) <= 3).sort((x, y) => y.watchedAt.localeCompare(x.watchedAt));
    // vale com ou sem rodízio cadastrado
    const fixN = Math.ceil((nFocus || s.qPerDay) * 0.4);
    const fix = [];
    for (const l of recent) {
      if (fix.length >= fixN) break;
      const r = await questionsForLesson(l, Math.max(3, Math.ceil(fixN / Math.min(recent.length, 4))));
      for (const id of [...r.subjectIds, ...r.relatedIds]) if (!fix.some((q) => q.id === id)) fix.push(D.qById[id]);
    }
    a = [...fix.slice(0, fixN), ...a];
    const b = focusArea && a.length < nFocus ? await pickQuestions({ areas: [focusArea], includeRplus: false }, nFocus - a.length) : [];
    const c = await pickQuestions({ includeRplus: false }, s.qPerDay * 2);
    qids = [...new Set([...a, ...b, ...c].map((q) => q.id))].slice(0, s.qPerDay);
  }
  return { date: t, rest, items, qids, block: block && { topic: block.topic, name: block.name, start: block.start, end: block.end, days: block.days } };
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
