import json
import urllib.request
from pathlib import Path
from extraction import extraire_dossier

MODELE = "llama3.2"
CHAMPS = ["titre", "domaine", "objectif", "verrous", "mots_cles"]


def construire_prompt(pages):
    texte = "\n\n".join(f"[{p['fichier']} p.{p['page']}]\n{p['texte']}" for p in pages)
    return ("À partir des seuls documents ci-dessous, réponds en JSON avec les champs "
            "titre, domaine, objectif, verrous (liste d'objets id, texte_fr, requete_en "
            "en anglais) et mots_cles (liste). N'invente rien.\n\n" + texte)


def verifier(projet):
    manquants = [c for c in CHAMPS if not projet.get(c)]
    if manquants:
        raise ValueError(f"Champs manquants : {manquants}")
    for v in projet["verrous"]:
        if not all(v.get(c) for c in ("id", "texte_fr", "requete_en")):
            raise ValueError(f"Verrou incomplet : {v}")
    return projet


def analyser(pages):
    corps = {"model": MODELE, "prompt": construire_prompt(pages), "format": "json",
             "stream": False, "options": {"num_ctx": 8192, "temperature": 0}}
    requete = urllib.request.Request("http://localhost:11434/api/generate",
                                     json.dumps(corps).encode(),
                                     {"Content-Type": "application/json"})
    with urllib.request.urlopen(requete, timeout=600) as reponse:
        return verifier(json.loads(json.load(reponse)["response"]))


if __name__ == "__main__":
    sortie = Path("data/processed/project.json")
    projet = analyser(extraire_dossier())
    sortie.parent.mkdir(parents=True, exist_ok=True)
    sortie.write_text(json.dumps(projet, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Créé :", sortie, "(à relire et corriger)")
