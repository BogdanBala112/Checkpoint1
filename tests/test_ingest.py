"""
Tests for src/ingest.py

Unit tests: no API calls, no Pinecone, no LM Studio needed.
Integration tests: marked with @pytest.mark.integration — require live services.

Run unit tests only:
    pytest tests/test_ingest.py -m "not integration"

Run all including integration:
    pytest tests/test_ingest.py
"""

import hashlib
import json
import tempfile
from pathlib import Path

import pytest

from src.ingest import (
    SPLITTERS,
    _chunk_id,
    _file_hash,
    _infer_category,
    _infer_doc_type,
    chunk_document,
    discover_files,
    load_html,
    load_manifest,
    load_markdown,
    save_manifest,
)

# ── Fixtures ──────────────────────────────────────────────────────────────────


@pytest.fixture
def tmp_corpus(tmp_path: Path) -> Path:
    """Create a minimal corpus directory structure for testing."""
    (tmp_path / "product-docs" / "workflows").mkdir(parents=True)
    (tmp_path / "runbooks" / "engineering").mkdir(parents=True)
    (tmp_path / "tickets").mkdir(parents=True)

    (tmp_path / "product-docs" / "workflows" / "creating-workflows.md").write_text(
        "# Creating Workflows\n\n## Step Limits\n\nThe maximum steps is 100.\n\n"
        "## Timeouts\n\nWorkflows time out after 30 minutes."
    )
    (tmp_path / "tickets" / "ticket-1001.html").write_text(
        "<html><body><h1>Ticket</h1><p>User cannot log in. Resolution: reset password.</p></body></html>"
    )

    return tmp_path


@pytest.fixture
def sample_md_path(tmp_corpus: Path) -> Path:
    return tmp_corpus / "product-docs" / "workflows" / "creating-workflows.md"


@pytest.fixture
def sample_html_path(tmp_corpus: Path) -> Path:
    return tmp_corpus / "tickets" / "ticket-1001.html"


# ── File discovery ────────────────────────────────────────────────────────────


def test_discover_files_finds_md(tmp_corpus: Path):
    files = list(discover_files(tmp_corpus))
    extensions = {f.suffix for f in files}
    assert ".md" in extensions


def test_discover_files_finds_html(tmp_corpus: Path):
    files = list(discover_files(tmp_corpus))
    extensions = {f.suffix for f in files}
    assert ".html" in extensions


def test_discover_files_ignores_unknown_extensions(tmp_corpus: Path):
    (tmp_corpus / "product-docs" / "workflows" / "ignore.txt").write_text("ignore me")
    files = list(discover_files(tmp_corpus))
    assert all(f.suffix in {".md", ".pdf", ".html"} for f in files)


def test_discover_files_ignores_unknown_dirs(tmp_corpus: Path):
    (tmp_corpus / "random-dir").mkdir()
    (tmp_corpus / "random-dir" / "file.md").write_text("should not be found")
    files = list(discover_files(tmp_corpus))
    sources = [str(f) for f in files]
    assert not any("random-dir" in s for s in sources)


# ── Loaders ───────────────────────────────────────────────────────────────────


def test_load_markdown_returns_text(sample_md_path: Path):
    text = load_markdown(sample_md_path)
    assert isinstance(text, str)
    assert len(text) > 0
    assert "maximum steps is 100" in text


def test_load_html_strips_tags(sample_html_path: Path):
    text = load_html(sample_html_path)
    assert "<html>" not in text
    assert "<body>" not in text
    assert "reset password" in text


def test_load_html_removes_scripts(tmp_path: Path):
    html_path = tmp_path / "test.html"
    html_path.write_text(
        "<html><head><script>alert('xss')</script></head>"
        "<body><p>Real content</p></body></html>"
    )
    text = load_html(html_path)
    assert "alert" not in text
    assert "Real content" in text


# ── Metadata inference ────────────────────────────────────────────────────────


def test_infer_doc_type_product_doc(sample_md_path: Path):
    assert _infer_doc_type(sample_md_path) == "product-doc"


def test_infer_doc_type_ticket(sample_html_path: Path):
    assert _infer_doc_type(sample_html_path) == "ticket"


def test_infer_category_workflows(sample_md_path: Path):
    assert _infer_category(sample_md_path) == "workflows"


def test_infer_category_tickets(sample_html_path: Path):
    assert _infer_category(sample_html_path) == "tickets"


# ── Chunking ──────────────────────────────────────────────────────────────────


def test_chunk_document_returns_chunks(sample_md_path: Path, tmp_corpus: Path):
    text = load_markdown(sample_md_path)
    chunks = chunk_document(text, sample_md_path, "md")
    assert len(chunks) >= 1


def test_chunk_document_metadata_fields(sample_md_path: Path, tmp_corpus: Path):
    text = load_markdown(sample_md_path)
    chunks = chunk_document(text, sample_md_path, "md")
    required_fields = {"source", "doc_type", "category", "chunk_index", "token_count"}
    for chunk in chunks:
        assert required_fields.issubset(chunk.metadata.keys()), (
            f"Missing fields: {required_fields - chunk.metadata.keys()}"
        )


def test_chunk_document_non_empty_text(sample_md_path: Path):
    text = load_markdown(sample_md_path)
    chunks = chunk_document(text, sample_md_path, "md")
    for chunk in chunks:
        assert chunk.page_content.strip() != ""


def test_chunk_document_token_count_positive(sample_md_path: Path):
    text = load_markdown(sample_md_path)
    chunks = chunk_document(text, sample_md_path, "md")
    for chunk in chunks:
        assert chunk.metadata["token_count"] > 0


def test_chunk_sizes_within_limit(tmp_path: Path):
    """Chunks must not exceed their configured token limits."""
    md_path = tmp_path / "product-docs" / "test.md"
    md_path.parent.mkdir(parents=True)
    # Create a long document that forces splitting
    md_path.write_text("## Section\n\n" + ("word " * 2000))

    text = load_markdown(md_path)
    chunks = chunk_document(text, md_path, "md")

    from src.ingest import _token_len
    max_tokens = SPLITTERS["md"].chunk_size
    for chunk in chunks:
        assert _token_len(chunk.page_content) <= max_tokens + 50  # small buffer for overlap


# ── Chunk IDs ─────────────────────────────────────────────────────────────────


def test_chunk_id_is_deterministic():
    id1 = _chunk_id("product-docs/workflows/test.md", 0)
    id2 = _chunk_id("product-docs/workflows/test.md", 0)
    assert id1 == id2


def test_chunk_id_differs_by_index():
    id1 = _chunk_id("product-docs/workflows/test.md", 0)
    id2 = _chunk_id("product-docs/workflows/test.md", 1)
    assert id1 != id2


def test_chunk_id_differs_by_source():
    id1 = _chunk_id("product-docs/workflows/test.md", 0)
    id2 = _chunk_id("product-docs/billing/plans.md", 0)
    assert id1 != id2


def test_chunk_id_length():
    chunk_id = _chunk_id("some/path.md", 0)
    assert len(chunk_id) == 48


# ── File hashing ──────────────────────────────────────────────────────────────


def test_file_hash_is_consistent(sample_md_path: Path):
    h1 = _file_hash(sample_md_path)
    h2 = _file_hash(sample_md_path)
    assert h1 == h2


def test_file_hash_changes_with_content(tmp_path: Path):
    f = tmp_path / "test.md"
    f.write_text("original content")
    h1 = _file_hash(f)
    f.write_text("modified content")
    h2 = _file_hash(f)
    assert h1 != h2


# ── Manifest ──────────────────────────────────────────────────────────────────


def test_manifest_save_and_load(tmp_path: Path, monkeypatch):
    manifest_path = tmp_path / "manifest.json"
    monkeypatch.setattr("src.ingest.MANIFEST_PATH", manifest_path)

    data = {"product-docs/test.md": "abc123"}
    save_manifest(data)
    loaded = load_manifest()
    assert loaded == data


def test_load_manifest_returns_empty_if_missing(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("src.ingest.MANIFEST_PATH", tmp_path / "nonexistent.json")
    assert load_manifest() == {}


# ── Integration ───────────────────────────────────────────────────────────────


@pytest.mark.integration
def test_run_ingestion_no_exceptions(tmp_corpus: Path):
    """Full ingestion run against a minimal corpus — requires LM Studio + Pinecone."""
    from src.ingest import run_ingestion
    run_ingestion(corpus_dir=tmp_corpus, force=True)
