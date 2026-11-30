"""Junta os bancos abertos + questões originais em web/public/data/questions.json.

Uso: python tools/build_questions.py
Requer: pyarrow (só no momento do build).
"""
import collections
import glob
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "datasets" / "raw"
OUT = ROOT / "web" / "public" / "data"
TAX = json.loads((OUT / "taxonomy.json").read_text(encoding="utf-8"))

IMG_RE = re.compile(r"\b(imagem|imagens|figura|fotografia|foto\b|ilustra|gr[aá]fico (abaixo|a seguir)|radiografia (abaixo|a seguir)|tabela (abaixo|a seguir)|eletrocardiograma (abaixo|a seguir)|ecg (abaixo|a seguir)|tomografia (abaixo|a seguir)|observe)", re.I)

GROUP_AREA = {
    "Clínica Médica": "clinica", "Cardiologia": "clinica", "Hematologia e Hemoterapia": "clinica", "Neurologia": "clinica",
    "Nefrologia": "clinica", "Psiquiatria": "clinica", "Infectologia": "clinica", "Gastroenterologia": "clinica",
    "Endocrinologia e Metabologia": "clinica", "Oncologia": "clinica", "Pneumologia": "clinica", "Medicina Intensiva": "clinica",
    "Medicina de Emergência": "clinica", "Alergia e Imunologia": "clinica", "Dermatologia": "clinica", "Reumatologia": "clinica",
    "Endoscopia Digestiva": "clinica",
    "Cirurgia Geral": "cirurgia", "Cirurgia Plástica": "cirurgia", "Cirurgia Torácica": "cirurgia", "Ortopedia e Traumatologia": "cirurgia",
    "Oftalmologia": "cirurgia", "Otorrinolaringologia": "cirurgia", "Cirurgia Vascular e Angiologia": "cirurgia",
    "Cirurgia do Aparelho Digestivo": "cirurgia", "Neurocirurgia": "cirurgia", "Cirurgia de Cabeça e Pescoço": "cirurgia",
    "Anestesiologia": "cirurgia",
    "Pediatria": "pediatria", "Medicina do Adolescente": "pediatria",
    "Ginecologia e Obstetrícia": "go",
    "Medicina de Família, Preventiva e Saúde Coletiva": "preventiva", "Saúde coletiva": "preventiva",
}
# grupos de acesso direto (R1) no ENARE; os demais são provas de especialidade com pré-requisito (R+)
R1_GROUPS = {"Clínica Médica", "Cirurgia Geral", "Pediatria", "Ginecologia e Obstetrícia",
             "Medicina de Família, Preventiva e Saúde Coletiva", "Saúde coletiva"}
SKIP_GROUPS = {"Homeopatia", "Foniatria", "Patologia", "Radiologia e Diagnóstico por Imagem", "Medicina Física e Reabilitação"}
MEDBENCH_AREA = {"clinica-medica": "clinica", "cirurgia": "cirurgia", "pediatria": "pediatria",
                 "ginecologia-obstetricia": "go", "medicina-familia-comunidade": "preventiva", "saude-publica": "preventiva"}


def norm(t):
    t = unicodedata.normalize("NFKD", t or "")
    t = "".join(c for c in t if not unicodedata.combining(c)).lower()
    return " " + re.sub(r"\s+", " ", t) + " "


def kw_hit(text, kw):
    k = kw.strip()
    if len(k) <= 4:
        return re.search(r"(?<![a-z])" + re.escape(k) + r"(?![a-z])", text) is not None
    return k in text


PED_RE = re.compile(r"(crianca|lactente|recem-nascido|recem nascido|neonato|pre-escolar|escolar de|menino de|menina de|(?<!\d)\d{1,2} (meses|dias) de (idade|vida)|(com|de|tem) ([1-9]|1[0-2]) anos\b(?! de (evolucao|historia|duracao|tratamento|uso|seguimento))|adolescente)")
GO_RE = re.compile(r"(gestante|primigesta|secundigesta|tercigesta|multigesta|semanas de gestacao|semanas de idade gestacional|puerpera|gravida|(?<![a-z])g\d ?p\d)")


def topic_scores(text, area_id):
    a = next(x for x in TAX["areas"] if x["id"] == area_id)
    return {tp["id"]: sum(1 + (len(k) > 12) for k in tp["kw"] if kw_hit(text, k)) for tp in a["topics"]}


def classify(text, area=None):
    """Retorna (area, topic): pontua cada grande área pelas palavras-chave + marcadores de paciente."""
    text = norm(text)
    if not area:
        totals = {a["id"]: sum(topic_scores(text, a["id"]).values()) for a in TAX["areas"]}
        if GO_RE.search(text):
            totals["go"] += 6
        elif PED_RE.search(text):
            totals["pediatria"] += 5
        area = max(totals, key=totals.get) if max(totals.values()) > 0 else "clinica"
    ts = topic_scores(text, area)
    best = max(ts, key=ts.get)
    return area, (best if ts[best] > 0 else "geral")


def clean(s):
    return re.sub(r"[ \t]+", " ", (s or "").strip())


def load_healthqa():
    import pyarrow.parquet as pq
    rows = pq.read_table(RAW / "healthqa-br.parquet").to_pylist()
    out = []
    for r in rows:
        if r["source"] == "Enare Multiprofissional" or r["group"] in SKIP_GROUPS:
            continue
        q = r["question"]
        m = re.search(r"\n\s*'A':", q)
        if not m:
            continue
        stem, rest = q[:m.start()], q[m.start():]
        opts = {k: v for k, v in re.findall(r"'([A-E])':\s*'(.*?)'\s*(?=\n\s*'[A-E]':|$)", rest, re.S)}
        if len(opts) < 4 or r["answer"] not in opts:
            continue
        is_rev = r["source"] == "Revalida"
        out.append({
            "src": "Revalida" if is_rev else "ENARE", "year": r["year"],
            "inst": "INEP" if is_rev else "Ebserh", "region": "BR", "uf": None,
            "stem": clean(stem), "opts": {k: clean(v) for k, v in opts.items()}, "ans": r["answer"],
            "area_hint": GROUP_AREA.get(r["group"]), "rplus": (not is_rev) and r["group"] not in R1_GROUPS,
            "group": r["group"], "lic": "healthqa",
        })
    return out


def load_drbode():
    rows = json.loads((RAW / "drbodebench.json").read_text(encoding="utf-8"))
    out = []
    for r in rows:
        if r.get("contains_img"):
            continue
        opts = {k: clean(v) for k, v in (r.get("alternativas") or {}).items() if v}
        if len(opts) < 4 or r.get("resposta") not in opts:
            continue
        fuvest = r["origem"] == "FUVEST"
        out.append({
            "src": "FUVEST/USP" if fuvest else "Revalida", "year": r["prova"],
            "inst": "FMUSP (FUVEST)" if fuvest else "INEP", "region": "SE" if fuvest else "BR", "uf": "SP" if fuvest else None,
            "stem": clean(r["enunciado"]), "opts": opts, "ans": r["resposta"], "area_hint": None, "rplus": False,
            "lic": "drbode",
        })
    return out


def load_medbench():
    out = []
    for f in sorted(glob.glob(str(RAW / "medbench" / "*.json"))):
        ed = json.loads(Path(f).read_text(encoding="utf-8"))
        exam = "ENAMED" if "enamed" in ed["id"] else "Revalida"
        label = ed["id"].split("-", 1)[1]
        for q in ed["questions"]:
            if q.get("annulled") or q.get("hasImage") or q.get("hasTable"):
                continue
            specs = q.get("specialty") or []
            out.append({
                "src": exam, "year": ed["year"], "edition": label, "inst": "INEP", "region": "BR", "uf": None,
                "stem": clean(q["stem"]), "opts": {k: clean(v) for k, v in q["options"].items()}, "ans": q["correct"],
                "area_hint": MEDBENCH_AREA.get(specs[0]) if specs else None, "rplus": False, "lic": "medbench",
            })
    return out


def load_originals():
    out = []
    for f in sorted(glob.glob(str(ROOT / "content" / "questions" / "*.json"))):
        for q in json.loads(Path(f).read_text(encoding="utf-8")):
            q = dict(q)
            q.setdefault("src", "Original")
            q["lic"] = "original"
            q["rplus"] = False
            out.append(q)
    return out


def main():
    seen, final = set(), []
    stats = collections.Counter()
    # originais primeiro (têm explicação), depois medbench (metadados melhores), depois os demais
    for loader in (load_originals, load_medbench, load_healthqa, load_drbode):
        for q in loader():
            text = q["stem"] + " " + " ".join(q["opts"].values())
            if q.get("lic") != "original" and IMG_RE.search(q["stem"]):
                stats["img_skipped"] += 1
                continue
            key = re.sub(r"[^a-z0-9]", "", norm(q["stem"]))[:160]
            if key in seen:
                stats["dup"] += 1
                continue
            seen.add(key)
            if "area" not in q or "topic" not in q:
                area, topic = classify(text, q.get("area_hint"))
                q["area"], q["topic"] = area, topic
            q.pop("area_hint", None)
            q.pop("group", None)
            q["id"] = f"q{len(final) + 1:05d}"
            final.append(q)
            stats[q["lic"]] += 1
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "questions.json").write_text(json.dumps(final, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(dict(stats), "total", len(final))
    print(collections.Counter(q["area"] for q in final))
    print("geral:", sum(q["topic"] == "geral" for q in final))


if __name__ == "__main__":
    sys.exit(main())
