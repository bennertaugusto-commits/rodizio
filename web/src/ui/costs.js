// Gastos com IA: confirmação com custo estimado antes de cada uso e a aba "Gastos".
import { $, $$, esc, toast, modal, register, show, fmtD } from "./core.js";
import { kv } from "../store.js";
import { KINDS, estimate, fmtCost, fmtUSD, fmtBRL, usageLog, monthSpend, budget, fx, features, hasKey } from "../ai.js";

/** Pede confirmação mostrando o custo estimado. Resolve true se o usuário aceitar. */
export function confirmCost(what, kind, scale = 1) {
  const skip = kv.get("aiNoAsk", {});
  if (skip[kind]) return Promise.resolve(true);
  const est = estimate(kind, scale), spent = monthSpend(), lim = budget();
  return new Promise((resolve) => {
    let ok = false;
    const m = modal(`<h2>Usar IA?</h2>
      <p>${esc(what)}</p>
      <div class="cost-box"><div class="muted small">CUSTO ESTIMADO</div><div class="cost-big">${fmtCost(est)}</div>
        <div class="muted small">Cobrado na sua conta da Anthropic. Este mês: ${fmtUSD(spent)}${lim ? ` de ${fmtUSD(lim)} do seu limite` : ""}.</div></div>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="cc-skip"> Não perguntar de novo para ${esc(KINDS[kind].toLowerCase())}</label>
      <div class="row" style="margin-top:16px"><span class="spacer"></span><button class="btn ghost" id="cc-no">Cancelar</button><button class="btn primary" id="cc-yes">Gerar</button></div>`,
      { onClose: () => resolve(ok) });
    $("#cc-no", m.root).onclick = () => m.close();
    $("#cc-yes", m.root).onclick = async () => {
      if ($("#cc-skip", m.root).checked) await kv.set("aiNoAsk", { ...skip, [kind]: true });
      ok = true; m.close();
    };
  });
}

/** Texto curto para botões: "≈ US$ 0,06". */
export const costHint = (kind, scale = 1) => `≈ ${fmtUSD(estimate(kind, scale))}`;

/** Interruptores dos recursos de IA (usado na aba Gastos e em Ajustes). */
export function featureToggles(container) {
  const f = features();
  const rows = [
    ["exp", "Explicações completas das questões de provas reais", "Gerada quando você pede (ou automaticamente ao errar, se ligar abaixo) e guardada no aparelho: a mesma questão não é cobrada duas vezes."],
    ["map", "Criar mapas mentais com IA", "Os 13 mapas prontos e o editor manual continuam grátis."],
    ["cards", "Criar flashcards com IA", "Os 130 cartões prontos, os criados à mão e os criados a partir de questões continuam grátis."],
  ];
  container.innerHTML = rows.map(([k, title, desc]) => `<label class="feat"><input type="checkbox" data-f="${k}" ${f[k] ? "checked" : ""}>
    <div><b>${title}</b><div class="muted small">${desc}</div></div><span class="tag">${fmtCost(estimate(k, k === "cards" ? 1 : 1))} / uso</span></label>`).join("")
    + `<label class="feat"><input type="checkbox" id="f-auto" ${kv.get("autoAI", false) ? "checked" : ""}><div><b>Gerar a explicação automaticamente quando eu errar</b><div class="muted small">Sem perguntar a cada erro. Cada explicação nova custa ${fmtCost(estimate("exp"))}.</div></div></label>`;
  $$("[data-f]", container).forEach((c) => c.onchange = async () => { await kv.set("aiFeat", { ...features(), [c.dataset.f]: c.checked }); toast(c.checked ? "Recurso de IA ligado" : "Recurso de IA desligado"); });
  $("#f-auto", container).onchange = async (e) => { await kv.set("autoAI", e.target.checked); };
}

/* ================= Aba GASTOS ================= */
register("costs", async (v) => {
  const log = usageLog();
  const now = new Date();
  const todayStr = now.toDateString();
  const total = log.reduce((s, u) => s + u.usd, 0);
  const month = monthSpend();
  const today = log.filter((u) => new Date(u.t).toDateString() === todayStr).reduce((s, u) => s + u.usd, 0);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const projection = (month / now.getDate()) * daysInMonth;
  const lim = budget();
  const byKind = {};
  for (const u of log) { const k = (byKind[u.kind] ||= { n: 0, usd: 0 }); k.n++; k.usd += u.usd; }
  const months = {};
  for (const u of log) months[u.month] = (months[u.month] || 0) + u.usd;
  const mList = Object.entries(months).sort().slice(-6);
  const mMax = Math.max(...mList.map(([, x]) => x), 0.0001);
  v.innerHTML = `<div class="view-head"><div><h1>Gastos com IA</h1><p>Estimativa calculada no aparelho a partir dos tokens que a API informa em cada uso, com os preços públicos da Anthropic. O valor oficial está em console.anthropic.com → Billing.</p></div></div>
    ${!hasKey() ? `<div class="notice" style="margin-bottom:16px">Nenhuma chave da API do Claude cadastrada: nada de IA é usado nem cobrado. Para usar, cadastre a chave em <a href="#" id="go-set">Ajustes</a>.</div>` : ""}
    <div class="grid4">
      <div class="card"><div class="muted small">ESTE MÊS</div><div class="stat">${fmtUSD(month)}</div><div class="muted small">≈ ${fmtBRL(month)}</div></div>
      <div class="card"><div class="muted small">PROJEÇÃO DO MÊS</div><div class="stat">${fmtUSD(projection)}</div><div class="muted small">no ritmo atual · ≈ ${fmtBRL(projection)}</div></div>
      <div class="card"><div class="muted small">HOJE</div><div class="stat">${fmtUSD(today)}</div><div class="muted small">≈ ${fmtBRL(today)}</div></div>
      <div class="card"><div class="muted small">TOTAL</div><div class="stat">${fmtUSD(total)}</div><div class="muted small">${log.length} usos de IA</div></div></div>
    ${lim ? `<div class="card" style="margin-top:16px"><div class="row"><b>Limite mensal</b><span class="spacer"></span><span class="muted">${fmtUSD(month)} de ${fmtUSD(lim)}</span></div><div class="bar" style="margin-top:10px"><span style="width:${Math.min(100, (month / lim) * 100)}%;background:${month / lim > 0.9 ? "var(--danger)" : month / lim > 0.7 ? "var(--warn)" : "var(--accent)"}"></span></div></div>` : ""}
    <div class="grid2" style="margin-top:16px">
      <div class="card"><h2>Por tipo de uso</h2>
        <table class="ctable"><thead><tr><th>Recurso</th><th>Usos</th><th>Total</th><th>Custo médio</th></tr></thead><tbody>
        ${Object.entries(KINDS).map(([k, name]) => { const s = byKind[k] || { n: 0, usd: 0 }; return `<tr><td>${name}</td><td>${s.n}</td><td>${fmtUSD(s.usd)}</td><td>${s.n ? fmtUSD(s.usd / s.n) : `<span class="muted">${fmtUSD(estimate(k))} (est.)</span>`}</td></tr>`; }).join("")}
        </tbody></table></div>
      <div class="card"><h2>Últimos meses</h2>${mList.length ? `<div class="exam-bars">${mList.map(([m, x]) => `<div title="${m}: ${fmtUSD(x)}"><small>${fmtUSD(x).replace("US$ ", "$")}</small><span style="height:${(x / mMax) * 100}%"></span><small>${m.slice(5)}/${m.slice(2, 4)}</small></div>`).join("")}</div>` : `<p class="muted">Nenhum uso ainda.</p>`}</div></div>
    <div class="card" style="margin-top:16px"><h2>Recursos de IA</h2><p class="muted small" style="margin-top:-6px">Ligue só o que quiser usar. Antes de cada uso o app mostra o custo estimado e pede confirmação.</p><div id="feats"></div></div>
    <div class="grid2" style="margin-top:16px">
      <div class="card"><h2>Limite e câmbio</h2>
        <label class="field">Limite mensal em US$ (0 = sem limite)<input type="number" id="c-lim" min="0" step="0.5" value="${lim}"></label>
        <label class="field">Câmbio usado para mostrar em reais (R$ por US$)<input type="number" id="c-fx" min="1" step="0.01" value="${fx()}"></label>
        <p class="muted small">Ao atingir o limite, o app bloqueia novos usos de IA até o mês seguinte ou até você aumentar o limite. O câmbio é só para exibição; ajuste pelo valor do dia.</p>
        <div class="row"><button class="btn ghost sm" id="c-reask">Voltar a pedir confirmação em todos os usos</button><span class="spacer"></span><button class="btn primary" id="c-save">Salvar</button></div></div>
      <div class="card"><h2>Histórico</h2><div class="hist-list">${log.slice(-30).reverse().map((u) => `<div class="hist"><div><b>${esc(KINDS[u.kind] || u.kind)}</b><div class="muted small">${fmtD(new Date(u.t).toISOString().slice(0, 10))} ${new Date(u.t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ${u.in + u.out} tokens · ${esc(u.model)}</div></div><span>${fmtUSD(u.usd)}</span></div>`).join("") || `<p class="muted">Nenhum uso de IA registrado.</p>`}</div>
        ${log.length ? `<button class="btn ghost danger sm" id="c-clear" style="margin-top:10px">Limpar histórico de gastos</button>` : ""}</div></div>`;
  $("#go-set", v) && ($("#go-set", v).onclick = (e) => { e.preventDefault(); show("settings", { section: "ai" }); });
  featureToggles($("#feats", v));
  $("#c-save", v).onclick = async () => {
    await kv.set("aiBudget", Math.max(0, parseFloat($("#c-lim", v).value) || 0));
    await kv.set("fx", Math.max(1, parseFloat($("#c-fx", v).value) || 5.5));
    toast("Configuração de gastos salva ✓"); show("costs");
  };
  $("#c-reask", v).onclick = async () => { await kv.set("aiNoAsk", {}); toast("O app vai pedir confirmação antes de cada uso."); };
  $("#c-clear", v) && ($("#c-clear", v).onclick = async () => { if (confirm("Apagar o histórico de gastos deste aparelho? (Não afeta a cobrança real na Anthropic.)")) { await kv.set("aiUsage", []); show("costs"); } });
});
