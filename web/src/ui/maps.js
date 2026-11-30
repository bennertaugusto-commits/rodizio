import { $, $$, el, esc, toast, busy, dot, register, show, download } from "./core.js";
import { D, areaName, areaColor, topicName } from "../data.js";
import { db } from "../store.js";
import { renderMindmap } from "../mindmap.js";
import { hasAI, generateMindmap, friendlyAI, usageLog, fmtCost } from "../ai.js";
import { confirmCost, costHint } from "./costs.js";

export async function allMaps() { return [...D.maps, ...(await db.all("maps")).sort((a, b) => b.updated - a.updated)]; }

register("maps", async (v, params = {}) => {
  if (params.edit !== undefined) return editor(v, params);
  const maps = await allMaps();
  const filter = params.area || "";
  const list = maps.filter((m) => !filter || m.area === filter);
  v.innerHTML = `<div class="view-head"><div><h1>Mapas mentais</h1><p>Resumos visuais por tema. Use os prontos, crie os seus ou peça para a IA montar um sobre qualquer assunto.</p></div><span class="spacer"></span>
      ${hasAI("map") ? `<button class="btn" id="mm-ai">✨ Criar com IA <small>${costHint("map")}</small></button>` : ""}<button class="btn primary" id="mm-new">+ Novo mapa</button></div>
    <div class="chips" style="margin-bottom:16px"><span class="chip ${!filter ? "active" : ""}" data-a="">Todos</span>${D.areas.map((a) => `<span class="chip ${filter === a.id ? "active" : ""}" data-a="${a.id}">${dot(a.id)}${esc(a.name)}</span>`).join("")}</div>
    <div class="map-grid">${list.map((m) => `<button class="map-card" data-id="${m.id}" style="--c:${areaColor(m.area)}"><b>${esc(m.title)}</b><span class="muted small">${esc(areaName(m.area))}${m.builtin ? " · pronto" : " · seu"}</span></button>`).join("") || `<p class="muted">Nenhum mapa nesta área ainda.</p>`}</div>`;
  $$("[data-a]", v).forEach((c) => c.onclick = () => show("maps", { area: c.dataset.a }));
  $$(".map-card", v).forEach((b) => b.onclick = () => show("maps", { edit: b.dataset.id, view: true, navAs: "maps" }));
  $("#mm-new", v).onclick = () => show("maps", { edit: null, navAs: "maps" });
  $("#mm-ai", v) && ($("#mm-ai", v).onclick = () => show("maps", { edit: null, ai: true, navAs: "maps" }));
});

async function editor(v, { edit, view, ai, area, topic, subject }) {
  const existing = edit ? (await allMaps()).find((m) => m.id === edit) : null;
  let m = existing ? { ...existing } : { id: `m${Date.now()}`, title: subject || (topic && topic !== "geral" ? topicName(topic) : "Novo mapa"), area: area || "clinica", topic: topic || "geral", outline: `${subject || (topic && topic !== "geral" ? topicName(topic) : "Tema central")}\n  Ramo 1\n    Detalhe\n  Ramo 2\n    Detalhe` };
  let editing = !view;
  const draw = () => {
    v.innerHTML = `<div class="row wrap" style="margin-bottom:14px"><button class="btn ghost" id="mm-back">← Mapas</button>
        ${editing ? `<input type="text" id="mm-title" value="${esc(m.title)}" style="flex:1;min-width:200px"><select id="mm-area">${D.areas.map((a) => `<option value="${a.id}" ${a.id === m.area ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>`
        : `<h1 style="margin:0;flex:1;font-size:21px;min-width:240px">${esc(m.title)}</h1>`}
        <span class="spacer"></span>
        ${editing ? `${hasAI("map") ? `<button class="btn" id="mm-gen">✨ Gerar com IA <small>${costHint("map")}</small></button>` : ""}<button class="btn primary" id="mm-save">Salvar</button>`
        : `<button class="btn" id="mm-zoomout">−</button><button class="btn" id="mm-zoomin">+</button><button class="btn" id="mm-svg">⬇ Baixar imagem</button><button class="btn primary" id="mm-edit">${m.builtin ? "Duplicar e editar" : "Editar"}</button>`}</div>
      ${editing ? `<div class="mm-edit"><div><div class="muted small" style="margin-bottom:6px">Escreva um item por linha. Recue com 2 espaços (ou Tab) para criar sub-itens.</div><textarea id="mm-text" spellcheck="false">${esc(m.outline)}</textarea></div><div class="mm-canvas" id="mm-prev"></div></div>`
        : `<div class="mm-canvas big" id="mm-prev"></div>`}`;
    const prev = $("#mm-prev", v);
    let zoom = 1;
    const render = () => { prev.innerHTML = renderMindmap(m.outline); const svg = $("svg", prev); if (svg && !editing) svg.style.width = `${svg.viewBox.baseVal.width * zoom}px`, svg.style.height = "auto"; };
    render();
    $("#mm-back", v).onclick = () => show("maps");
    if (editing) {
      const ta = $("#mm-text", v);
      ta.oninput = () => { m.outline = ta.value; render(); };
      ta.onkeydown = (e) => { if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText("  ", s, s, "end"); m.outline = ta.value; render(); } };
      $("#mm-save", v).onclick = async () => {
        m.title = $("#mm-title", v).value.trim() || "Mapa"; m.area = $("#mm-area", v).value; m.updated = Date.now(); delete m.builtin;
        await db.put("maps", m); toast("Mapa salvo ✓"); editing = false; draw();
      };
      $("#mm-gen", v) && ($("#mm-gen", v).onclick = async (e) => {
        const subj = prompt("Sobre qual assunto?", $("#mm-title", v).value);
        if (!subj) return;
        if (!(await confirmCost(`Criar um mapa mental sobre “${subj}”. O mapa fica salvo e pode ser editado à vontade sem novos custos.`, "map"))) return;
        busy(e.target, true, "Criando mapa…");
        try {
          const out = await generateMindmap(subj, $("#mm-area", v).value, (t) => { ta.value = t; m.outline = t; render(); });
          ta.value = out; m.outline = out; m.title = subj; $("#mm-title", v).value = subj; render();
          const last = usageLog().at(-1); if (last) toast(`Mapa criado · custo ${fmtCost(last.usd)}. Lembre de salvar.`);
        } catch (err) { toast(friendlyAI(err), true); } finally { busy(e.target, false); }
      });
      if (ai && $("#mm-gen", v)) { ai = false; setTimeout(() => $("#mm-gen", v).click(), 50); }
    } else {
      $("#mm-zoomin", v).onclick = () => { zoom *= 1.2; render(); };
      $("#mm-zoomout", v).onclick = () => { zoom /= 1.2; render(); };
      $("#mm-svg", v).onclick = () => download(new Blob([renderMindmap(m.outline).replace("<svg ", `<svg style="background:#0d1015" `)], { type: "image/svg+xml" }), `${m.title}.svg`);
      $("#mm-edit", v).onclick = () => { if (m.builtin) { m = { ...m, id: `m${Date.now()}`, title: m.title + " (minha versão)" }; delete m.builtin; } editing = true; draw(); };
    }
  };
  draw();
}
