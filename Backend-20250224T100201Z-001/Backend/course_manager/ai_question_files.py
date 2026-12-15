import csv
import io
import zipfile
from xml.etree import ElementTree

import fitz
import xlrd
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException


MAX_SOURCE_FILE_SIZE = 10 * 1024 * 1024
MAX_SOURCE_TEXT_LENGTH = 50000


def _extract_file_text(uploaded_file, extension, content):
    if extension in {".txt", ".md", ".markdown"}:
        return content.decode("utf-8-sig")

    if extension == ".pdf":
        with fitz.open(stream=content, filetype="pdf") as document:
            if document.needs_pass:
                raise ValueError(f"{uploaded_file.name} is password-protected.")
            return "\n".join(page.get_text() for page in document)

    if extension == ".docx":
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            root = ElementTree.fromstring(archive.read("word/document.xml"))
        namespace = {"word": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        paragraphs = []
        for paragraph in root.findall(".//word:p", namespace):
            paragraphs.append("".join(
                node.text or "" for node in paragraph.findall(".//word:t", namespace)
            ))
        return "\n".join(paragraphs)

    if extension == ".csv":
        rows = csv.reader(io.StringIO(content.decode("utf-8-sig")))
        return "\n".join(", ".join(row) for row in rows)

    if extension == ".xlsx":
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        try:
            return "\n".join(
                "\t".join("" if value is None else str(value) for value in row)
                for sheet in workbook.worksheets
                for row in sheet.iter_rows(values_only=True)
            )
        finally:
            workbook.close()

    if extension == ".xls":
        workbook = xlrd.open_workbook(file_contents=content)
        return "\n".join(
            "\t".join("" if value is None else str(value) for value in sheet.row_values(row_index))
            for sheet in workbook.sheets()
            for row_index in range(sheet.nrows)
        )

    raise ValueError(
        f"{uploaded_file.name} is not a supported file. Use .txt, .md, .docx, .pdf, .xlsx, .xls, or .csv."
    )


def extract_source_material(uploaded_files):
    extracted_files = []
    supported_extensions = {".txt", ".md", ".markdown", ".docx", ".pdf", ".xlsx", ".xls", ".csv"}

    for uploaded_file in uploaded_files:
        extension = uploaded_file.name.rsplit(".", 1)[-1].lower()
        extension = f".{extension}" if "." in uploaded_file.name else ""
        if extension not in supported_extensions:
            raise ValueError(
                f"{uploaded_file.name} is not a supported file. Use .txt, .md, .docx, .pdf, .xlsx, .xls, or .csv."
            )
        if uploaded_file.size > MAX_SOURCE_FILE_SIZE:
            raise ValueError(f"{uploaded_file.name} is larger than the 10 MB per-file limit.")

        try:
            content = uploaded_file.read()
            text = _extract_file_text(uploaded_file, extension, content).strip()
        except ValueError:
            raise
        except (
            csv.Error,
            fitz.FileDataError,
            fitz.EmptyFileError,
            InvalidFileException,
            UnicodeDecodeError,
            xlrd.XLRDError,
            zipfile.BadZipFile,
            KeyError,
            ElementTree.ParseError,
        ) as error:
            raise ValueError(f"Could not read {uploaded_file.name}. Check that the file is valid and unencrypted.") from error

        if not text:
            raise ValueError(f"No readable text was found in {uploaded_file.name}.")
        extracted_files.append(f"File: {uploaded_file.name}\n{text}")

    source_material = "\n\n".join(extracted_files)
    if len(source_material) > MAX_SOURCE_TEXT_LENGTH:
        raise ValueError("Extracted text from uploaded files must be 50,000 characters or fewer.")
    return source_material
