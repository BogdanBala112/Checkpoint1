"""
Ingestion pipeline: load → chunk → embed → index

Three document types are handled with format-specific strategies:
  Markdown (.md)   — product-docs : header-aware splitting  (800 tok, 100 overlap)
  PDF      (.pdf)  — runbooks     : page-aware splitting    (1000 tok, 150 overlap)
  HTML     (.html) — tickets      : body-extraction + small chunks (500 tok, 50 overlap)

Each chunk is embedded via LM Studio (text-embedding-bge-large-en-v1.5, 1024-dim)
and upserted into Pinecone with rich metadata for filtered retrieval.

A BM25 sparse index is also built and persisted locally for hybrid search.

Run:
    python -m src.ingest --corpus .
    python -m src.ingest --corpus . --force   # re-index everything
"""

import hashlib
import json
import os
import pickle
from pathlib import Path
from typing import Generator

import fitz  # PyMuPDF — fallback PDF parser
import pdfplumber
import tiktoken
from bs4 import BeautifulSoup
from dotenv import load_dotenv
from langchain.schema import Document
from langchain.text_splitter import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter
from langchain_openai import OpenAIEmbeddings
from pinecone import Pinecone, ServerlessSpec
from rank_bm25 import BM25Okapi
from rich.console import Console
from rich.progress import BarColumn, Progress, SpinnerColumn, TaskProgressColumn, TextColumn
from tenacity import retry, stop_after_attempt, wait_exponential

load_dotenv()
console = Console()

# ── Config ────────────────────────────────────────────────────────────────────

LM_STUDIO_BASE_URL   = os.getenv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234")
EMBEDDING_MODEL      = os.getenv("LM_STUDIO_EMBEDDING_MODEL", "text-embedding-bge-large-en-v1.5")
EMBEDDING_DIMENSIONS = int(os.getenv("EMBEDDING_DIMENSIONS", "1024"))
CORPUS_DIR           = Path(os.getenv("CORPUS_DIR", "."))

PINECONE_API_KEY    = os.getenv("PINECONE_API_KEY")
PINECONE_INDEX_NAME = os.getenv("PINECONE_INDEX_NAME", "support-rag")
PINECONE_CLOUD      = os.getenv("PINECONE_CLOUD", "aws")
PINECONE_REGION     = os.getenv("PINECONE_REGION", "us-east-1")

MANIFEST_PATH   = Path("evals/.ingest_manifest.json")
BM25_INDEX_PATH = Path("evals/bm25_index.pkl")

EMBED_BATCH_SIZE  = 32   # LM Studio is local — smaller batches prevent OOM on large models
UPSERT_BATCH_SIZE = 100  # Pinecone recommended upsert batch size

# ── Tokenizer + Splitters ─────────────────────────────────────────────────────
# We measure chunk size in tokens (not characters) so limits are model-aware.
# cl100k_base is the tokenizer for most modern models including BGE variants.

TOKENIZER = tiktoken.get_encoding("cl100k_base")


def _token_len(text: str) -> int:
    return len(TOKENIZER.encode(text))


# Two-phase for Markdown: headers first, then size cap.
# Single-phase for PDF/HTML: direct size-based splitting.
SPLITTERS: dict[str, RecursiveCharacterTextSplitter] = {
    "md": RecursiveCharacterTextSplitter(
        chunk_size=800,
        chunk_overlap=100,
        length_function=_token_len,
        separators=["\n\n", "\n", " ", ""],
    ),
    "pdf": RecursiveCharacterTextSplitter(
        chunk_size=1000,
        chunk_overlap=150,
        length_function=_token_len,
        separators=["\n\n", "\n", " ", ""],
    ),
    "html": RecursiveCharacterTextSplitter(
        chunk_size=500,
        chunk_overlap=50,
        length_function=_token_len,
        separators=["\n\n", "\n", " ", ""],
    ),
}

# Splits on markdown headers before applying size cap.
# strip_headers=False keeps the header in the chunk text so context isn't lost.
MARKDOWN_HEADER_SPLITTER = MarkdownHeaderTextSplitter(
    headers_to_split_on=[("#", "h1"), ("##", "h2"), ("###", "h3")],
    strip_headers=False,
)

# ── Loaders ───────────────────────────────────────────────────────────────────


def load_markdown(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def load_pdf(path: Path) -> str:
    """
    Three-stage PDF loading strategy:

    1. pdfplumber  — preferred for text-native PDFs; handles tables cleanly.
    2. PyMuPDF     — fallback for PDFs pdfplumber can't parse well.
    3. OCR         — last resort for scanned PDFs (image-only, no text layer).
                     Converts each page to an image, then runs Tesseract OCR.
                     Requires: tesseract binary + poppler (brew install tesseract poppler)
    """
    # Stage 1: pdfplumber
    try:
        with pdfplumber.open(path) as pdf:
            pages = [p.extract_text() or "" for p in pdf.pages]
        text = "\n\n".join(p for p in pages if p.strip())
        if len(text) > 100:
            return text
    except Exception:
        pass

    # Stage 2: PyMuPDF
    try:
        doc = fitz.open(str(path))
        text = "\n\n".join(page.get_text() for page in doc)
        doc.close()
        if len(text.strip()) > 100:
            return text
    except Exception:
        pass

    # Stage 3: OCR — scanned PDFs with no text layer
    try:
        import pytesseract
        from pdf2image import convert_from_path

        console.print(f"[dim]OCR fallback: {path.name}[/dim]")
        images = convert_from_path(str(path), dpi=300)
        ocr_pages = [pytesseract.image_to_string(img) for img in images]
        return "\n\n".join(p for p in ocr_pages if p.strip())
    except Exception as e:
        console.print(f"[yellow]OCR failed for {path.name}: {e}[/yellow]")
        return ""


def load_html(path: Path) -> str:
    """
    Strip all boilerplate (nav, scripts, styles) and return plain text.
    Support tickets are structured HTML — we only need the body content.
    """
    soup = BeautifulSoup(path.read_text(encoding="utf-8"), "lxml")
    for tag in soup(["script", "style", "nav", "header", "footer"]):
        tag.decompose()
    return soup.get_text(separator="\n", strip=True)


LOADERS = {"md": load_markdown, "pdf": load_pdf, "html": load_html}

# ── Metadata ──────────────────────────────────────────────────────────────────


def _infer_doc_type(path: Path) -> str:
    parts = path.parts
    if "product-docs" in parts:
        return "product-doc"
    if "runbooks" in parts:
        return "runbook"
    if "tickets" in parts:
        return "ticket"
    return "other"


def _infer_category(path: Path) -> str:
    """Return the immediate subdirectory under the doc-type root (e.g. 'workflows', 'billing')."""
    parts = path.parts
    for marker in ("product-docs", "runbooks", "tickets"):
        if marker in parts:
            idx = parts.index(marker)
            if idx + 1 < len(parts) - 1:
                return parts[idx + 1]
            return marker
    return "unknown"

# ── Chunking ──────────────────────────────────────────────────────────────────


def chunk_document(text: str, path: Path, ext: str) -> list[Document]:
    """
    Split a document into chunks and attach rich metadata to every chunk.

    Markdown gets two-phase splitting:
      1. MarkdownHeaderTextSplitter respects semantic section boundaries.
      2. RecursiveCharacterTextSplitter enforces the token size cap.

    This prevents a chunk from spanning two unrelated sections (e.g.
    'Rate Limits' bleeding into 'Authentication').
    """
    base_meta = {
        "source": str(path.relative_to(CORPUS_DIR)),
        "doc_type": _infer_doc_type(path),
        "category": _infer_category(path),
        "filename": path.name,
        "extension": ext,
    }

    if ext == "md":
        header_chunks = MARKDOWN_HEADER_SPLITTER.split_text(text)
        docs: list[Document] = []
        for hchunk in header_chunks:
            # Merge header metadata (h1/h2/h3 values) into base metadata
            meta = {**base_meta, **hchunk.metadata}
            sub_docs = SPLITTERS["md"].create_documents(
                [hchunk.page_content], metadatas=[meta]
            )
            docs.extend(sub_docs)
    else:
        docs = SPLITTERS[ext].create_documents([text], metadatas=[base_meta])

    for i, doc in enumerate(docs):
        doc.metadata["chunk_index"] = i
        doc.metadata["token_count"] = _token_len(doc.page_content)

    return docs

# ── File discovery ────────────────────────────────────────────────────────────


SUPPORTED_DIRS = {"product-docs", "runbooks", "tickets"}
SUPPORTED_EXTS = {"md", "pdf", "html"}


def discover_files(corpus_dir: Path) -> Generator[Path, None, None]:
    for top_dir in SUPPORTED_DIRS:
        target = corpus_dir / top_dir
        if not target.exists():
            continue
        for path in sorted(target.rglob("*")):
            if path.is_file() and path.suffix.lstrip(".") in SUPPORTED_EXTS:
                yield path

# ── Manifest (idempotency) ────────────────────────────────────────────────────
# We hash each file's content. On re-runs, files whose hash hasn't changed
# are skipped — no duplicate vectors, no wasted embedding calls.


def _file_hash(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_manifest() -> dict:
    if MANIFEST_PATH.exists():
        return json.loads(MANIFEST_PATH.read_text())
    return {}


def save_manifest(manifest: dict) -> None:
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2))

# ── Chunk IDs ─────────────────────────────────────────────────────────────────
# Deterministic IDs mean upsert is idempotent: same chunk always maps to
# the same Pinecone vector ID, so re-running never duplicates records.


def _chunk_id(source: str, chunk_index: int) -> str:
    raw = f"{source}::{chunk_index}"
    return hashlib.sha256(raw.encode()).hexdigest()[:48]

# ── Embedding ─────────────────────────────────────────────────────────────────


def build_embedder() -> OpenAIEmbeddings:
    """
    LM Studio exposes an OpenAI-compatible API at localhost:1234.
    We use langchain-openai's OpenAIEmbeddings pointed at that base URL.
    The api_key value is irrelevant — LM Studio doesn't authenticate —
    but the client requires a non-empty string.
    """
    return OpenAIEmbeddings(
        model=EMBEDDING_MODEL,
        base_url=f"{LM_STUDIO_BASE_URL}/v1",
        api_key="lm-studio",
        check_embedding_ctx_length=False,
    )


@retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=2, max=10))
def _embed_batch(embedder: OpenAIEmbeddings, texts: list[str]) -> list[list[float]]:
    """Embed a single batch with automatic retry on transient failures."""
    return embedder.embed_documents(texts)


def embed_chunks(
    chunks: list[Document],
    embedder: OpenAIEmbeddings,
) -> list[tuple[Document, list[float]]]:
    results: list[tuple[Document, list[float]]] = []
    batches = [chunks[i : i + EMBED_BATCH_SIZE] for i in range(0, len(chunks), EMBED_BATCH_SIZE)]
    for batch in batches:
        texts = [doc.page_content for doc in batch]
        vectors = _embed_batch(embedder, texts)
        results.extend(zip(batch, vectors))
    return results

# ── Pinecone ──────────────────────────────────────────────────────────────────


def build_pinecone_index():
    pc = Pinecone(api_key=PINECONE_API_KEY)
    existing = [idx.name for idx in pc.list_indexes()]
    if PINECONE_INDEX_NAME not in existing:
        console.print(f"[yellow]Creating Pinecone index '{PINECONE_INDEX_NAME}'...[/yellow]")
        pc.create_index(
            name=PINECONE_INDEX_NAME,
            dimension=EMBEDDING_DIMENSIONS,
            metric="cosine",
            spec=ServerlessSpec(cloud=PINECONE_CLOUD, region=PINECONE_REGION),
        )
        console.print(f"[green]Index '{PINECONE_INDEX_NAME}' created ({EMBEDDING_DIMENSIONS}-dim)[/green]")
    return pc.Index(PINECONE_INDEX_NAME)


def upsert_to_pinecone(
    index,
    embedded_chunks: list[tuple[Document, list[float]]],
) -> None:
    records = []
    for doc, vector in embedded_chunks:
        chunk_id = _chunk_id(doc.metadata["source"], doc.metadata["chunk_index"])
        records.append({
            "id": chunk_id,
            "values": vector,
            "metadata": {
                **doc.metadata,
                # Store text in metadata so retrieval doesn't need to hit disk.
                # Pinecone metadata values must be str/int/float/bool/list[str].
                "text": doc.page_content,
            },
        })

    for i in range(0, len(records), UPSERT_BATCH_SIZE):
        index.upsert(vectors=records[i : i + UPSERT_BATCH_SIZE])

# ── BM25 sparse index ─────────────────────────────────────────────────────────
# BM25 (Best Match 25) is a keyword-based ranking function.
# It scores documents by term frequency + inverse document frequency,
# with length normalization. It excels at exact-match queries (product names,
# error codes, ticket IDs) where semantic embeddings often fall short.


def build_and_save_bm25(all_chunks: list[Document]) -> None:
    tokenized = [doc.page_content.lower().split() for doc in all_chunks]
    bm25 = BM25Okapi(tokenized)
    corpus_meta = [{"text": doc.page_content, **doc.metadata} for doc in all_chunks]

    with open(BM25_INDEX_PATH, "wb") as f:
        pickle.dump({"bm25": bm25, "corpus": corpus_meta}, f)

    console.print(f"[green]BM25 index → {BM25_INDEX_PATH} ({len(all_chunks)} docs)[/green]")

# ── Orchestrator ──────────────────────────────────────────────────────────────


def run_ingestion(corpus_dir: Path = CORPUS_DIR, force: bool = False) -> None:
    console.rule("[bold cyan]Ingestion Pipeline[/bold cyan]")

    manifest = {} if force else load_manifest()
    embedder = build_embedder()
    pinecone_index = build_pinecone_index()

    files = list(discover_files(corpus_dir))
    console.print(f"[blue]Discovered {len(files)} files[/blue]")

    all_chunks: list[Document] = []
    skipped = 0
    failed = 0

    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(),
        TaskProgressColumn(),
        console=console,
    ) as progress:
        task = progress.add_task("Loading & chunking...", total=len(files))

        for path in files:
            rel = str(path.relative_to(corpus_dir))
            ext = path.suffix.lstrip(".")
            file_hash = _file_hash(path)

            if not force and manifest.get(rel) == file_hash:
                skipped += 1
                progress.advance(task)
                continue

            try:
                text = LOADERS[ext](path)
                if not text.strip():
                    console.print(f"[yellow]⚠  Empty: {rel}[/yellow]")
                    progress.advance(task)
                    continue

                chunks = chunk_document(text, path, ext)
                all_chunks.extend(chunks)
                manifest[rel] = file_hash

            except Exception as e:
                console.print(f"[red]✗ {rel}: {e}[/red]")
                failed += 1

            progress.advance(task)

    console.print(
        f"[blue]Skipped {skipped} unchanged | "
        f"{len(all_chunks)} chunks from {len(files) - skipped - failed} files | "
        f"{failed} failed[/blue]"
    )

    if not all_chunks:
        console.print("[yellow]Nothing new to index.[/yellow]")
        return

    console.print(f"[blue]Embedding {len(all_chunks)} chunks via LM Studio...[/blue]")
    embedded = embed_chunks(all_chunks, embedder)

    console.print("[blue]Upserting to Pinecone...[/blue]")
    upsert_to_pinecone(pinecone_index, embedded)
    console.print(f"[green]✓ {len(embedded)} vectors upserted[/green]")

    build_and_save_bm25(all_chunks)
    save_manifest(manifest)
    console.rule("[bold green]Done[/bold green]")


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Ingest corpus into Pinecone + BM25")
    parser.add_argument("--corpus", type=Path, default=CORPUS_DIR, help="Path to corpus root")
    parser.add_argument("--force", action="store_true", help="Re-index all files, ignore manifest")
    args = parser.parse_args()
    run_ingestion(corpus_dir=args.corpus, force=args.force)
