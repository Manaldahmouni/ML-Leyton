
from pathlib import Path
import pymupdf


def extract_pdf_text(file_path: str) -> list[dict]:
    """
    Extrait le texte d'un fichier PDF page par page.

    Chaque résultat contient :
    - file_name : nom du fichier
    - page_number : numéro de la page
    - text : texte extrait
    """

    path = Path(file_path)

    # Vérifier que le fichier existe
    if not path.exists():
        raise FileNotFoundError(
            f"Fichier introuvable : {path.name}"
        )

    # Vérifier le format du fichier
    if path.suffix.lower() != ".pdf":
        raise ValueError(
            f"Format non supporté : {path.suffix}"
        )

    extracted_pages = []

    try:
        with pymupdf.open(path) as document:

            # Vérifier si le PDF contient des pages
            if len(document) == 0:
                raise ValueError("Le document PDF est vide.")

            for page_number, page in enumerate(document, start=1):

                text = page.get_text("text").strip()

                if text:
                    extracted_pages.append({
                        "file_name": path.name,
                        "page_number": page_number,
                        "text": text
                    })

            # Vérifier si le PDF contient du texte exploitable
            if not extracted_pages:
                raise ValueError(
                    f"Aucun texte détecté dans le PDF : {path.name}"
                )
    except pymupdf.FileDataError as error:
        raise ValueError(
            f"Impossible de lire le fichier PDF : {path.name}"
        ) from error

    return extracted_pages
