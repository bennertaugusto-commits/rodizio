// Mapa mental: esboço com recuo (2 espaços por nível) → SVG em árvore horizontal.
const PALETTE = ["#2dd4bf", "#60a5fa", "#f472b6", "#fbbf24", "#a78bfa", "#fb7185", "#34d399", "#f97316"];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function parseOutline(text) {
  const lines = text.split("\n").filter((l) => l.trim());
  if (!lines.length) return null;
  const indentOf = (l) => { const m = l.match(/^[ \t]*/)[0]; return m.replace(/\t/g, "  ").length; };
  const root = { text: lines[0].trim(), children: [], depth: 0 };
  const stack = [{ node: root, indent: -1 }];
  const base = indentOf(lines[0]);
  for (const l of lines.slice(1)) {
    const ind = indentOf(l) - base;
    const node = { text: l.trim().replace(/^[-*•]\s*/, ""), children: [] };
    while (stack.length > 1 && stack[stack.length - 1].indent >= ind) stack.pop();
    const parent = stack[stack.length - 1].node;
    node.depth = parent.depth + 1;
    parent.children.push(node);
    stack.push({ node, indent: ind });
  }
  return root;
}

function wrap(text, max) {
  const words = text.split(/\s+/), lines = [];
  let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) lines.push(cur);
  return lines;
}

export function renderMindmap(text) {
  const root = parseOutline(text);
  if (!root) return "";
  const CH = 7.2, LINE = 17, PADY = 10, GAPX = 46, GAPY = 10;
  const colW = [];
  (function measure(n) {
    const max = n.depth === 0 ? 22 : n.depth === 1 ? 26 : 34;
    n.lines = wrap(n.text, max);
    n.w = Math.max(...n.lines.map((l) => l.length)) * CH + (n.depth <= 1 ? 28 : 14);
    n.h = n.lines.length * LINE + (n.depth <= 1 ? 14 : 6);
    colW[n.depth] = Math.max(colW[n.depth] || 0, n.w);
    n.children.forEach(measure);
  })(root);
  const colX = [0];
  for (let i = 1; i < colW.length; i++) colX[i] = colX[i - 1] + colW[i - 1] + GAPX;
  let y = PADY;
  (function place(n) {
    if (!n.children.length) { n.y = y; y += n.h + GAPY; }
    else { n.children.forEach(place); const f = n.children[0], l = n.children[n.children.length - 1]; n.y = Math.max((f.y + f.h / 2 + l.y + l.h / 2) / 2 - n.h / 2, f.y - n.h); }
    n.x = colX[n.depth];
  })(root);
  root.children.forEach((c, i) => (function paint(n) { n.color = PALETTE[i % PALETTE.length]; n.children.forEach(paint); })(c));
  root.color = "#e8edf3";
  const W = colX[colX.length - 1] + colW[colW.length - 1] + 20, H = y + PADY;
  let links = "", nodes = "";
  (function draw(n) {
    for (const c of n.children) {
      const x1 = n.x + n.w, y1 = n.y + n.h / 2, x2 = c.x, y2 = c.y + c.h / 2, mx = (x1 + x2) / 2;
      links += `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${c.color}" stroke-opacity=".55" stroke-width="${c.depth === 1 ? 2.4 : 1.4}"/>`;
      draw(c);
    }
    const strong = n.depth <= 1;
    const fill = n.depth === 0 ? "#e8edf3" : n.depth === 1 ? n.color : "transparent";
    const txt = n.depth <= 1 ? "#0d1015" : "#dfe6ee";
    nodes += `<g><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="${strong ? 10 : 6}" fill="${fill}" ${n.depth > 1 ? `stroke="${n.color}" stroke-opacity=".35"` : ""}/>`;
    n.lines.forEach((ln, i) => {
      nodes += `<text x="${n.x + (strong ? 14 : 7)}" y="${n.y + (strong ? 7 : 3) + (i + 1) * LINE - 4}" fill="${txt}" font-size="${n.depth === 0 ? 14 : 12.5}" font-weight="${strong ? 650 : 450}" font-family="Segoe UI, system-ui, sans-serif">${esc(ln)}</text>`;
    });
    nodes += `</g>`;
  })(root);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${links}${nodes}</svg>`;
}
