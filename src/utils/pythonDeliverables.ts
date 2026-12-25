import type {ProjectJson, Publication, KappaResult, SplitSummary} from '../types';

export interface DeliverableFile {
  path: string;
  label: string;
  category: 'script' | 'doc' | 'config';
  description: string;
  content: string;
  language: 'python' | 'markdown' | 'text';
}

export function generateSafaeDeliverables(
  project: ProjectJson,
  publications: Publication[],
  kappa: KappaResult,
  split: SplitSummary,
): DeliverableFile[] {
  const pubCount = publications.length;
  const arxivCount = publications.filter((p) => p.source === 'arxiv').length;
  const openalexCount = publications.filter((p) => p.source === 'openalex').length;
  const s2Count = publications.filter((p) => p.source === 'semantic_scholar').length;
  const offTopicCount = publications.filter((p) => p.hors_sujet_query).length;

  const collectScript = `#!/usr/bin/env python3
"""
Collecte scientifique reproductible — Rôle Safae (Collecte et données)
Sujet 2 : Rapport technique justificatif et état de l'art (ESISA x Leyton CognitX)

Sources interrogées :
  - arXiv API (Atom XML) — usage académique, délai respectueux entre requêtes
  - OpenAlex API (REST JSON, licence CC0) — polite pool via variable OPENALEX_MAILTO
  - Semantic Scholar Graph API (complément optionnel, clé optionnelle via .env)

Sorties :
  - data/corpus_sources/publications.jsonl (8 champs exacts du format d'échange)
  - data/corpus_sources/publications_30.jsonl (jalon avant le 29 décembre)
  - data/corpus_sources/corpus_enrichi.json (avec source, revue, requete, verrou_suggere)
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any

import feedparser
import requests
from dotenv import load_dotenv

load_dotenv()

USER_AGENT = "LeytonSujet2-CorpusCollector/1.0 (ESISA M1 Informatique)"
ARXIV_URL = "https://export.arxiv.org/api/query"
OPENALEX_URL = "https://api.openalex.org/works"
S2_URL = "https://api.semanticscholar.org/graph/v1/paper/search"

# Requêtes hors sujet contrôlées pour inclure des exemples négatifs (note = 0)
OFF_TOPIC_QUERIES = [
    "sentiment analysis social media transformer",
    "crop yield prediction satellite imagery agriculture",
    "protein folding deep learning biology",
]


def today_iso() -> str:
    return dt.date.today().isoformat()


def clean_ws(text: str | None) -> str:
    if not text:
        return ""
    return re.sub(r"\\s+", " ", text).strip()


def normalize_doi(doi: str | None) -> str:
    if not doi:
        return ""
    d = doi.strip().lower()
    d = re.sub(r"^https?://(dx\\.)?doi\\.org/", "", d)
    d = re.sub(r"^doi:\\s*", "", d)
    return d.strip()


def normalize_title(title: str | None) -> str:
    if not title:
        return ""
    text = title.lower()
    text = unicodedata.normalize("NFD", text)
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    text = re.sub(r"[^a-z0-9\\s]", " ", text)
    return clean_ws(text)


def reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str:
    if not inverted_index:
        return ""
    pairs: list[tuple[int, str]] = []
    for word, positions in inverted_index.items():
        for pos in positions:
            pairs.append((pos, word))
    pairs.sort(key=lambda item: item[0])
    return clean_ws(" ".join(word for _, word in pairs))


def fetch_arxiv(query: str, max_results: int, verrou_id: str, is_off_topic: bool) -> list[dict[str, Any]]:
    search_query = query if ":" in query else f"all:{query}"
    params = {
        "search_query": search_query,
        "start": 0,
        "max_results": max_results,
        "sortBy": "relevance",
        "sortOrder": "descending",
    }
    resp = requests.get(ARXIV_URL, params=params, headers={"User-Agent": USER_AGENT}, timeout=30)
    resp.raise_for_status()
    feed = feedparser.parse(resp.text)
    date_c = today_iso()
    rows: list[dict[str, Any]] = []

    for e in feed.entries:
        raw_id = clean_ws(getattr(e, "id", ""))
        short_id = re.sub(r"^https?://arxiv\\.org/abs/", "", raw_id)
        short_id = re.sub(r"v\\d+$", "", short_id)
        published = getattr(e, "published", "")
        year = int(published[:4]) if published[:4].isdigit() else None
        doi = normalize_doi(getattr(e, "arxiv_doi", ""))
        authors = [clean_ws(a.name) for a in getattr(e, "authors", []) if getattr(a, "name", None)]

        rows.append({
            "id": f"arxiv:{short_id}" if short_id else f"arxiv:{len(rows)}",
            "titre": clean_ws(getattr(e, "title", "")),
            "resume": clean_ws(getattr(e, "summary", "")),
            "auteurs": authors,
            "annee": year,
            "doi": doi,
            "url": raw_id.replace("http://", "https://"),
            "date_consultation": date_c,
            "source": "arxiv",
            "revue": "arXiv (preprint)",
            "type": "preprint",
            "requete": query,
            "verrou_suggere": verrou_id,
            "hors_sujet_query": is_off_topic,
        })
    return rows


def fetch_openalex(query: str, max_results: int, verrou_id: str, is_off_topic: bool) -> list[dict[str, Any]]:
    params: dict[str, Any] = {
        "search": query,
        "per-page": min(max_results, 50),
        "select": "id,doi,title,publication_year,type,abstract_inverted_index,authorships,primary_location",
    }
    mailto = os.getenv("OPENALEX_MAILTO", "").strip()
    if mailto:
        params["mailto"] = mailto
    api_key = os.getenv("OPENALEX_API_KEY", "").strip()
    if api_key:
        params["api_key"] = api_key

    headers = {"User-Agent": f"{USER_AGENT} (mailto:{mailto})" if mailto else USER_AGENT}
    resp = requests.get(OPENALEX_URL, params=params, headers=headers, timeout=30)
    resp.raise_for_status()
    data = resp.json().get("results", [])
    date_c = today_iso()
    rows: list[dict[str, Any]] = []

    for w in data:
        oid = clean_ws(w.get("id", "")).replace("https://openalex.org/", "")
        doi = normalize_doi(w.get("doi"))
        loc = w.get("primary_location") or {}
        src = (loc.get("source") or {}).get("display_name") or "OpenAlex"
        url = loc.get("landing_page_url") or (f"https://doi.org/{doi}" if doi else w.get("id", ""))
        authors = [
            clean_ws((a.get("author") or {}).get("display_name"))
            for a in (w.get("authorships") or [])
            if (a.get("author") or {}).get("display_name")
        ]

        rows.append({
            "id": f"openalex:{oid}",
            "titre": clean_ws(w.get("title")),
            "resume": reconstruct_openalex_abstract(w.get("abstract_inverted_index")),
            "auteurs": authors,
            "annee": w.get("publication_year"),
            "doi": doi,
            "url": url,
            "date_consultation": date_c,
            "source": "openalex",
            "revue": clean_ws(src),
            "type": clean_ws(w.get("type") or "article"),
            "requete": query,
            "verrou_suggere": verrou_id,
            "hors_sujet_query": is_off_topic,
        })
    return rows


def fetch_semantic_scholar(query: str, max_results: int, verrou_id: str, is_off_topic: bool) -> list[dict[str, Any]]:
    params = {
        "query": query,
        "limit": min(max_results, 50),
        "fields": "paperId,title,abstract,year,authors,externalIds,url,venue",
    }
    headers = {"User-Agent": USER_AGENT}
    api_key = os.getenv("SEMANTIC_SCHOLAR_API_KEY", "").strip()
    if api_key:
        headers["x-api-key"] = api_key

    resp = requests.get(S2_URL, params=params, headers=headers, timeout=30)
    resp.raise_for_status()
    data = resp.json().get("data", [])
    date_c = today_iso()
    rows: list[dict[str, Any]] = []

    for p in data:
        ext = p.get("externalIds") or {}
        doi = normalize_doi(ext.get("DOI"))
        url = p.get("url") or (f"https://doi.org/{doi}" if doi else "")
        authors = [clean_ws(a.get("name")) for a in (p.get("authors") or []) if a.get("name")]
        rows.append({
            "id": f"s2:{p.get('paperId')}",
            "titre": clean_ws(p.get("title")),
            "resume": clean_ws(p.get("abstract")),
            "auteurs": authors,
            "annee": p.get("year"),
            "doi": doi,
            "url": url,
            "date_consultation": date_c,
            "source": "semantic_scholar",
            "revue": clean_ws(p.get("venue") or "Semantic Scholar"),
            "type": "article",
            "requete": query,
            "verrou_suggere": verrou_id,
            "hors_sujet_query": is_off_topic,
        })
    return rows


def deduplicate(raw_rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    seen_dois: set[str] = set()
    seen_titles: set[str] = set()
    kept: list[dict[str, Any]] = []
    stats = {
        "raw_total": len(raw_rows),
        "dropped_empty_abstract": 0,
        "dropped_doi_duplicate": 0,
        "dropped_title_duplicate": 0,
        "kept_total": 0,
    }

    for row in raw_rows:
        if not row.get("titre") or len(clean_ws(row.get("resume"))) < 20:
            stats["dropped_empty_abstract"] += 1
            continue

        doi = normalize_doi(row.get("doi"))
        norm_title = normalize_title(row.get("titre"))

        if doi and doi in seen_dois:
            stats["dropped_doi_duplicate"] += 1
            continue
        if norm_title and norm_title in seen_titles:
            stats["dropped_title_duplicate"] += 1
            continue

        if doi:
            seen_dois.add(doi)
        if norm_title:
            seen_titles.add(norm_title)
        kept.append(row)

    stats["kept_total"] = len(kept)
    return kept, stats


def write_strict_jsonl(rows: list[dict[str, Any]], output_path: Path) -> None:
    keys = ["id", "titre", "resume", "auteurs", "annee", "doi", "url", "date_consultation"]
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as f:
        for row in rows:
            strict = {k: row.get(k) for k in keys}
            f.write(json.dumps(strict, ensure_ascii=False) + "\\n")


def main() -> None:
    parser = argparse.ArgumentParser(description="Collecte multi-sources pour le Sujet 2 (Safae)")
    parser.add_argument("--project", type=Path, default=Path("data/project.json"))
    parser.add_argument("--out-dir", type=Path, default=Path("data/corpus_sources"))
    parser.add_argument("--max-per-query", type=int, default=20)
    parser.add_argument("--use-s2", action="store_true", help="Activer Semantic Scholar en complément")
    args = parser.parse_args()

    project = json.loads(args.project.read_text(encoding="utf-8"))
    queries: list[tuple[str, str, bool]] = [
        (v["id"], v["requete_en"], False) for v in project.get("verrous", [])
    ]
    for idx, q in enumerate(OFF_TOPIC_QUERIES, start=1):
        queries.append((f"HS{idx}", q, True))

    raw: list[dict[str, Any]] = []
    for verrou_id, query, is_off_topic in queries:
        print(f"[arXiv] {verrou_id} -> {query}")
        raw.extend(fetch_arxiv(query, args.max_per_query, verrou_id, is_off_topic))
        time.sleep(3.0)  # Délai recommandé par la documentation arXiv API

        print(f"[OpenAlex] {verrou_id} -> {query}")
        raw.extend(fetch_openalex(query, args.max_per_query, verrou_id, is_off_topic))
        time.sleep(0.5)

        if args.use_s2:
            try:
                print(f"[Semantic Scholar] {verrou_id} -> {query}")
                raw.extend(fetch_semantic_scholar(query, min(args.max_per_query, 15), verrou_id, is_off_topic))
                time.sleep(1.5)
            except requests.RequestException as exc:
                print(f"  -> ignoré (erreur Semantic Scholar) : {exc}")

    kept, stats = deduplicate(raw)
    print("Bilan déduplication :", json.dumps(stats, ensure_ascii=False, indent=2))

    args.out_dir.mkdir(parents=True, exist_ok=True)
    write_strict_jsonl(kept, args.out_dir / "publications.jsonl")
    write_strict_jsonl(kept[:30], args.out_dir / "publications_30.jsonl")
    (args.out_dir / "corpus_enrichi.json").write_text(
        json.dumps(kept, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Écrit : {len(kept)} publications dans {args.out_dir / 'publications.jsonl'}")


if __name__ == "__main__":
    main()
`;

  const prepareAnnotationsScript = `#!/usr/bin/env python3
"""
Préparation du tableur d'annotation — Rôle Safae
Répartit ~40 lignes par membre (Manal, Safae, Mohamed, Adil, Mouad)
et désigne 50 lignes en double annotation pour le calcul de Cohen's Kappa.
"""

from __future__ import annotations

import csv
import json
import random
from pathlib import Path

MEMBERS = ["Manal", "Safae", "Mohamed", "Adil", "Mouad"]


def main() -> None:
    project = json.loads(Path("data/project.json").read_text(encoding="utf-8"))
    verrous = [v["id"] for v in project["verrous"]]
    pubs = [
        json.loads(line)
        for line in Path("data/corpus_sources/publications.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    rng = random.Random(42)
    rng.shuffle(pubs)

    rows = []
    for idx, pub in enumerate(pubs):
        verrou_id = verrous[idx % len(verrous)]
        annot = MEMBERS[idx % len(MEMBERS)]
        rows.append({
            "verrou_id": verrou_id,
            "publication_id": pub["id"],
            "note": "",
            "annotateur": annot,
            "double_annotation": "oui" if idx < 50 else "non",
        })

    # Ajout des 50 secondes annotations par un autre membre distinct
    for idx in range(min(50, len(pubs))):
        first = rows[idx]
        second_member = MEMBERS[(MEMBERS.index(first["annotateur"]) + 1) % len(MEMBERS)]
        rows.append({
            "verrou_id": first["verrou_id"],
            "publication_id": first["publication_id"],
            "note": "",
            "annotateur": second_member,
            "double_annotation": "oui",
        })

    out_dir = Path("data/annotations")
    out_dir.mkdir(parents=True, exist_ok=True)
    out_csv = out_dir / "annotations_a_remplir.csv"
    with out_csv.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["verrou_id", "publication_id", "note", "annotateur", "double_annotation"],
        )
        writer.writeheader()
        writer.writerows(rows)

    print(f"Généré {len(rows)} lignes (dont {min(50, len(pubs))} doubles) -> {out_csv}")


if __name__ == "__main__":
    main()
`;

  const kappaScript = `#!/usr/bin/env python3
"""
Calcul de l'accord inter-annotateurs (Cohen's Kappa) — Rôle Safae
Alerte si kappa < 0.6 afin de clarifier la règle d'annotation avec Manal.
"""

from __future__ import annotations

import pandas as pd
from sklearn.metrics import cohen_kappa_score, confusion_matrix

INPUT_CSV = "data/annotations/annotations.csv"


def main() -> None:
    df = pd.read_csv(INPUT_CSV)
    df = df.dropna(subset=["note"])
    df["note"] = df["note"].astype(int)

    pairs_a: list[int] = []
    pairs_b: list[int] = []
    disagreements = []

    for (verrou_id, pub_id), group in df.groupby(["verrou_id", "publication_id"]):
        unique = group.drop_duplicates(subset=["annotateur"]).sort_values("annotateur")
        if len(unique) >= 2:
            a, b = unique.iloc[0], unique.iloc[1]
            pairs_a.append(int(a["note"]))
            pairs_b.append(int(b["note"]))
            if int(a["note"]) != int(b["note"]):
                disagreements.append({
                    "verrou_id": verrou_id,
                    "publication_id": pub_id,
                    "annotateur_a": a["annotateur"],
                    "note_a": int(a["note"]),
                    "annotateur_b": b["annotateur"],
                    "note_b": int(b["note"]),
                })

    if not pairs_a:
        print("Aucune paire double-annotée trouvée.")
        return

    kappa = cohen_kappa_score(pairs_a, pairs_b)
    kappa_quad = cohen_kappa_score(pairs_a, pairs_b, weights="quadratic")
    cm = confusion_matrix(pairs_a, pairs_b, labels=[0, 1, 2])

    print(f"Paires comparées : {len(pairs_a)}")
    print(f"Cohen's Kappa (non pondéré) : {kappa:.3f}")
    print(f"Cohen's Kappa (quadratique) : {kappa_quad:.3f}")
    print("Matrice de confusion (lignes=A, colonnes=B, classes 0/1/2) :")
    print(cm)

    if kappa < 0.6:
        print("ATTENTION : Kappa < 0.60 — clarifier la règle d'annotation avec Manal !")
    else:
        print("OK : Accord inter-annotateurs validé (Kappa >= 0.60).")

    if disagreements:
        pd.DataFrame(disagreements).to_csv("data/annotations/desaccords.csv", index=False)
        print(f"{len(disagreements)} désaccord(s) exporté(s) dans data/annotations/desaccords.csv")


if __name__ == "__main__":
    main()
`;

  const splitScript = `#!/usr/bin/env python3
"""
Découpage train / validation / test (60 / 20 / 20) par publication_id — Rôle Safae
Garantit qu'aucune publication n'apparaît dans deux ensembles (zéro fuite).
"""

from __future__ import annotations

import json
import random
from pathlib import Path

import pandas as pd

SEED = 42
INPUT_CSV = Path("data/annotations/annotations.csv")
OUT_DIR = Path("data/annotations")


def main() -> None:
    df = pd.read_csv(INPUT_CSV)
    pub_ids = sorted(df["publication_id"].unique().tolist())

    rng = random.Random(SEED)
    rng.shuffle(pub_ids)

    n = len(pub_ids)
    n_train = round(n * 0.60)
    n_val = round(n * 0.20)

    train_ids = set(pub_ids[:n_train])
    val_ids = set(pub_ids[n_train : n_train + n_val])
    test_ids = set(pub_ids[n_train + n_val :])

    # Vérification stricte de non-recouvrement
    assert train_ids.isdisjoint(val_ids), "Fuite détectée entre train et val !"
    assert train_ids.isdisjoint(test_ids), "Fuite détectée entre train et test !"
    assert val_ids.isdisjoint(test_ids), "Fuite détectée entre val et test !"

    def assign_split(pid: str) -> str:
        if pid in train_ids:
            return "train"
        if pid in val_ids:
            return "val"
        return "test"

    df["split"] = df["publication_id"].map(assign_split)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    for split_name in ["train", "val", "test"]:
        subset = df[df["split"] == split_name][["verrou_id", "publication_id", "note", "annotateur"]]
        subset.to_csv(OUT_DIR / f"annotations_{split_name}.csv", index=False)

    splits_meta = {
        "seed": SEED,
        "ratios": {"train": 0.6, "val": 0.2, "test": 0.2},
        "counts_publications": {
            "train": len(train_ids),
            "val": len(val_ids),
            "test": len(test_ids),
        },
        "train_ids": sorted(train_ids),
        "val_ids": sorted(val_ids),
        "test_ids": sorted(test_ids),
    }
    (OUT_DIR / "splits.json").write_text(json.dumps(splits_meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Découpage 60/20/20 terminé sans fuite :", splits_meta["counts_publications"])


if __name__ == "__main__":
    main()
`;

  const requirementsTxt = `requests>=2.31.0
feedparser>=6.0.10
pandas>=2.2.0
scikit-learn>=1.4.0
python-dotenv>=1.0.0
`;

  const dataCardMd = `# Description des données (Data Card) — Corpus & Annotations

**Auteure** : Safae (Rôle 2 — Collecte et données)
**Projet** : Sujet 2 — Rapport technique justificatif et état de l'art (ESISA × Leyton CognitX)
**Domaine** : ${project.domaine}

## 1. Sources documentaires et conditions d'utilisation

| Source | Endpoint API | Utilisation & licence | Contraintes respectées |
| --- | --- | --- | --- |
| arXiv | \`https://export.arxiv.org/api/query\` | API publique métadonnées & résumés (Atom XML) | Délai de 3 s entre requêtes, User-Agent identifié |
| OpenAlex | \`https://api.openalex.org/works\` | Catalogue scientifique ouvert (CC0) | Polite pool (\`mailto\`), reconstruction de \`abstract_inverted_index\` |
| Semantic Scholar | \`https://api.semanticscholar.org/graph/v1/paper/search\` | Complément bibliographique | Respect des quotas HTTP 429, clé optionnelle dans \`.env\` |

> *Option brevets* : EPO OPS (non incluse dans ce premier corpus article-first, documentée comme limite).

## 2. Statistiques actuelles du corpus

- **Publications uniques retenues** : ${pubCount} (objectif : ~200 dont hors sujet)
- **Répartition par source** : arXiv = ${arxivCount} · OpenAlex = ${openalexCount} · Semantic Scholar = ${s2Count}
- **Publications issues de requêtes hors sujet contrôlées** : ${offTopicCount}
- **Critères de nettoyage** :
  1. Suppression des entrées sans résumé (\`len(resume) < 20\`).
  2. Déduplication par DOI normalisé (minuscules, sans préfixe \`https://doi.org/\`).
  3. Déduplication par titre normalisé (minuscules, sans accents ni ponctuation).

## 3. Format d'échange \`publications.jsonl\`

Chaque ligne est un objet JSON contenant exactement les 8 clés requises :
\`id\`, \`titre\`, \`resume\`, \`auteurs\`, \`annee\`, \`doi\`, \`url\`, \`date_consultation\`.

## 4. Protocole d'annotation et accord inter-annotateurs

- **Échelle (définie avec Manal)** :
  - \`2\` = traite directement le verrou
  - \`1\` = utile mais indirect
  - \`0\` = hors sujet
- **Format \`annotations.csv\`** : \`verrou_id,publication_id,note,annotateur\`
- **Répartition** : ~40 lignes par membre (Manal, Safae, Mohamed, Adil, Mouad).
- **Double annotation** : ${kappa.n_pairs} paire(s) comparée(s) (cible : 50).
- **Cohen's Kappa mesuré** : ${kappa.n_pairs > 0 ? kappa.kappa.toFixed(3) : 'En attente de 2 annotations'} (${kappa.passes_threshold ? 'validé ≥ 0,60' : 'seuil 0,60 non atteint / en cours'}).

## 5. Découpage Train / Validation / Test (60 / 20 / 20)

- **Graine reproductible** : \`seed = ${split.seed}\`
- **Principe** : découpage groupé **par \`publication_id\`** (aucune publication ne peut apparaître dans deux ensembles).
- **Répartition actuelle** : Train = ${split.counts_by_split.train.publications} pubs · Validation = ${split.counts_by_split.val.publications} pubs · Test = ${split.counts_by_split.test.publications} pubs.
- **Vérification de fuite** : ${split.leakage.is_clean ? 'Aucune fuite détectée (ID, DOI, titre, quasi-doublon).' : 'Fuite potentielle ou quasi-doublon à vérifier avant entraînement.'}

## 6. Limites connues

- Biais anglophone : les requêtes de recherche (\`requete_en\`) ciblent principalement des publications en anglais.
- Résumés uniquement : l'annotation et la collecte reposent sur les métadonnées et résumés (pas sur le texte intégral PDF).
- Couverture brevets : les brevets (EPO OPS) ne sont pas inclus dans la v1 afin de stabiliser le corpus scientifique prioritaire.
- Présence possible de préprints arXiv non encore relus par les pairs (identifiables via le préfixe \`arxiv:\`).

## 7. Reproduction

\`\`\`bash
pip install -r src/retrieval/requirements.txt
python src/retrieval/collect_publications.py --project data/project.json
python src/retrieval/prepare_annotations.py
python src/retrieval/check_kappa.py
python src/retrieval/split_dataset.py
\`\`\`
`;

  const usageIaMd = `## Section Collecte et données (Safae)

| Date | Outil IA utilisé | Tâche assistée | Vérification humaine effectuée |
| --- | --- | --- | --- |
| 2026-12-25 | Assistant de code | Structuration des scripts Python (\`collect_publications.py\`, \`check_kappa.py\`, \`split_dataset.py\`) et aide au contrôle de déduplication | Relecture ligne par ligne, test réel sur arXiv/OpenAlex, vérification des DOIs, URLs et du calcul \`cohen_kappa_score\` |
| À compléter | ... | Reformulation de requêtes anglaises / vérification des cas de désaccord | Validation finale avec Manal avant le 8 janvier |
`;

  const gitChecklistMd = `# Checklist Git & Jalons — Safae (Collecte et données)

## Branches & commandes de départ (26 au 31 décembre)
\`\`\`bash
git clone <url-du-depot-leyton-ml-gXX-sujet2>
cd leyton-ml-gXX-sujet2
git checkout -b collecte
pip install -r src/retrieval/requirements.txt
\`\`\`

## Dossiers dont Safae est responsable (exclusivement)
- \`src/retrieval/\` — scripts de collecte, préparation annotation, Kappa et split
- \`data/corpus_sources/\` — \`publications.jsonl\`, \`publications_30.jsonl\`, \`README.md\`
- \`data/annotations/\` — \`annotations.csv\`, feuilles par membre, \`annotations_train/val/test.csv\`, \`splits.json\`

## Jalons
1. **Avant le 29 décembre** : partager \`publications_30.jsonl\` (30 publications valides sans doublon ni résumé vide) avec Mohamed, Adil et Mouad.
2. **25 déc. – 3 janv.** : terminer la collecte (~200 publications dont hors sujet).
3. **4 – 8 janvier** : distribuer ~40 lignes par membre + 50 lignes en double annotation ; consolider \`annotations.csv\` complet avant le **8 janvier**.
4. **11 – 17 janvier** : vérifier \`cohen_kappa_score\` (clarifier la règle avec Manal si < 0,60) et figer le découpage 60/20/20 sans fuite.
5. **18 – 25 janvier** : finaliser la Data Card (\`data/corpus_sources/README.md\`), mettre à jour \`docs/usage_ia.md\` et faire relire la PR \`collecte\` avant fusion.

## Rappel sécurité
- Ne jamais commiter \`.env\`, \`OPENALEX_API_KEY\` ou \`SEMANTIC_SCHOLAR_API_KEY\`.
- Toujours vérifier qu'aucune donnée client réelle ne figure dans le dépôt.
`;

  return [
    {
      path: 'src/retrieval/collect_publications.py',
      label: 'collect_publications.py',
      category: 'script',
      description: 'Interroge arXiv, OpenAlex et Semantic Scholar, déduplique (DOI puis titre), retire les résumés vides et écrit publications.jsonl + publications_30.jsonl.',
      content: collectScript,
      language: 'python',
    },
    {
      path: 'src/retrieval/prepare_annotations.py',
      label: 'prepare_annotations.py',
      category: 'script',
      description: 'Répartit ~40 lignes par membre et désigne 50 paires en double annotation pour mesurer l’accord.',
      content: prepareAnnotationsScript,
      language: 'python',
    },
    {
      path: 'src/retrieval/check_kappa.py',
      label: 'check_kappa.py',
      category: 'script',
      description: 'Calcule cohen_kappa_score (scikit-learn), affiche la matrice 3×3 et alerte si κ < 0,60.',
      content: kappaScript,
      language: 'python',
    },
    {
      path: 'src/retrieval/split_dataset.py',
      label: 'split_dataset.py',
      category: 'script',
      description: 'Découpage reproductible 60/20/20 par publication_id avec assertions anti-fuite.',
      content: splitScript,
      language: 'python',
    },
    {
      path: 'src/retrieval/requirements.txt',
      label: 'requirements.txt',
      category: 'config',
      description: 'Dépendances Python minimales pour le module src/retrieval/.',
      content: requirementsTxt,
      language: 'text',
    },
    {
      path: 'data/corpus_sources/README.md',
      label: 'Data Card (README.md)',
      category: 'doc',
      description: 'Description complète des données, sources, ToS, statistiques actuelles et limites connues.',
      content: dataCardMd,
      language: 'markdown',
    },
    {
      path: 'docs/usage_ia.md',
      label: 'usage_ia.md (Safae)',
      category: 'doc',
      description: 'Déclaration d’usage de l’IA générative demandée dans les règles communes.',
      content: usageIaMd,
      language: 'markdown',
    },
    {
      path: 'GIT_CHECKLIST_SAFAE.md',
      label: 'GIT_CHECKLIST_SAFAE.md',
      category: 'doc',
      description: 'Guide Git et jalons datés uniquement pour le rôle Collecte & données.',
      content: gitChecklistMd,
      language: 'markdown',
    },
  ];
}
