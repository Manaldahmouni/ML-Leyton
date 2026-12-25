
import tempfile
import unittest
from pathlib import Path

import pymupdf

from src.ingestion.pdf_reader import extract_pdf_text


class TestPDFReader(unittest.TestCase):

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.directory = Path(self.temp_dir.name)

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_extract_pdf_text(self):
        pdf_path = self.directory / "document_test.pdf"

        with pymupdf.open() as document:
            page1 = document.new_page()
            page1.insert_text((50, 50), "Premiere page de test")

            page2 = document.new_page()
            page2.insert_text((50, 50), "Deuxieme page de test")

            document.save(pdf_path)

        result = extract_pdf_text(str(pdf_path))

        self.assertEqual(len(result), 2)
        self.assertEqual(result[0]["file_name"], "document_test.pdf")
        self.assertEqual(result[0]["page_number"], 1)
        self.assertIn("Premiere page", result[0]["text"])
        self.assertEqual(result[1]["page_number"], 2)

    def test_empty_pdf(self):
        pdf_path = self.directory / "vide.pdf"

        with pymupdf.open() as document:
            document.new_page()
            document.save(pdf_path)

        with self.assertRaises(ValueError):
            extract_pdf_text(str(pdf_path))

    def test_unsupported_format(self):
        file_path = self.directory / "document.txt"
        file_path.write_text("Test", encoding="utf-8")

        with self.assertRaises(ValueError):
            extract_pdf_text(str(file_path))


if __name__ == "__main__":
    unittest.main()
