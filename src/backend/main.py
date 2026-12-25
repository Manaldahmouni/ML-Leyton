
from fastapi import FastAPI, UploadFile, File, HTTPException
from pathlib import Path
from tempfile import TemporaryDirectory

from src.ingestion.pdf_reader import extract_pdf_text

app = FastAPI(
    title="Leyton CognitX API",
    description="API de génération de rapports techniques justificatifs",
    version="1.0.0"
)


@app.get("/")
def accueil():
    return {
        "message": "Bienvenue dans Leyton CognitX API",
        "status": "API operationnelle"
    }


@app.get("/dossiers")
def obtenir_dossiers():
    return {
        "dossiers": [],
        "message": "Liste des dossiers"
    }

@app.post("/dossiers")
async def ajouter_dossier(fichier: UploadFile = File(...)):
    if not isinstance(fichier.filename, str) or not fichier.filename.strip():
        raise HTTPException(
            status_code=400,
            detail="Aucun fichier fourni."
        )

    nom_fichier = Path(fichier.filename.strip()).name
    if nom_fichier in {"", ".", ".."}:
        raise HTTPException(
            status_code=400,
            detail="Nom de fichier invalide."
        )

    if Path(nom_fichier).suffix.lower() != ".pdf":
        raise HTTPException(
            status_code=400,
            detail="Format non supporté. Veuillez envoyer un PDF."
        )

    contenu = await fichier.read()

    if not contenu:
        raise HTTPException(
            status_code=400,
            detail="Le fichier envoyé est vide."
        )

    erreur_extraction = None
    with TemporaryDirectory() as dossier_temporaire:
        chemin_pdf = Path(dossier_temporaire) / nom_fichier
        chemin_pdf.write_bytes(contenu)

        try:
            pages = extract_pdf_text(str(chemin_pdf))
        except Exception as erreur:
            erreur_extraction = str(erreur)

    if erreur_extraction is not None:
        raise HTTPException(
            status_code=400,
            detail=f"PDF illisible ou invalide : {erreur_extraction}"
        )

    return {
        "file_name": nom_fichier,
        "total_pages": len(pages),
        "pages": pages,
        "status": "extraction_reussie"
    }



@app.post("/analyse")
def analyser_dossier():
    return {
        "message": "Analyse du dossier en cours",
        "status": "simulation"
    }


@app.post("/recherche")
def rechercher_publications():
    return {
        "publications": [],
        "message": "Recherche bibliographique simulee"
    }


@app.get("/classement")
def obtenir_classement():
    return {
        "classement": [],
        "message": "Classement simule"
    }


@app.post("/validation")
def valider_publication():
    return {
        "message": "Validation simulee",
        "status": "en attente"
    }


@app.post("/rapport")
def generer_rapport():
    return {
        "message": "Generation du rapport simulee",
        "status": "brouillon a valider"
    }
