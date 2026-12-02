"""
Tests for src/retrieve.py

Unit tests: test RRF logic and BM25 loading with no live API calls.
Integration tests: require LM Studio + Pinecone + BM25 index on disk.

Run unit tests only:
    pytest tests/test_retrieve.py -m "not integration"
"""

import pickle
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from rank_bm25 import BM25Okapi

from src.retrieve import reciprocal_rank_fusion


# ── RRF Fusion (pure logic, no APIs) ─────────────────────────────────────────


def test_rrf_single_list():
    """RRF with one list should preserve rank order."""
    ranked = [
        {"source": "a.md", "chunk_index": 0},
        {"source": "b.md", "chunk_index": 0},
        {"source": "c.md", "chunk_index": 0},
    ]
    result = reciprocal_rank_fusion([ranked])
    sources = [r["source"] for r in result]
    assert sources == ["a.md", "b.md", "c.md"]


def test_rrf_boosts_docs_in_multiple_lists():
    """A doc appearing in both lists should outscore a doc in only one."""
    list1 = [
        {"source": "a.md", "chunk_index": 0},  # rank 0
        {"source": "b.md", "chunk_index": 0},  # rank 1
    ]
    list2 = [
        {"source": "c.md", "chunk_index": 0},  # rank 0 — only in list2
        {"source": "a.md", "chunk_index": 0},  # rank 1 — also in list1
    ]
    result = reciprocal_rank_fusion([list1, list2])
    sources = [r["source"] for r in result]

    # a.md appears in both lists — should rank above c.md (only in list2)
    assert sources.index("a.md") < sources.index("c.md")


def test_rrf_attaches_rrf_score():
    """Every result should have an rrf_score field."""
    ranked = [{"source": "a.md", "chunk_index": 0}]
    result = reciprocal_rank_fusion([ranked])
    assert "rrf_score" in result[0]
    assert isinstance(result[0]["rrf_score"], float)


def test_rrf_scores_are_positive():
    ranked = [{"source": "a.md", "chunk_index": i} for i in range(5)]
    result = reciprocal_rank_fusion([ranked])
    assert all(r["rrf_score"] > 0 for r in result)


def test_rrf_sorted_descending():
    """Results must be sorted by rrf_score descending."""
    list1 = [{"source": f"{i}.md", "chunk_index": 0} for i in range(10)]
    list2 = [{"source": f"{i}.md", "chunk_index": 0} for i in range(10)]
    result = reciprocal_rank_fusion([list1, list2])
    scores = [r["rrf_score"] for r in result]
    assert scores == sorted(scores, reverse=True)


def test_rrf_empty_lists():
    """Empty input should return an empty list without error."""
    assert reciprocal_rank_fusion([]) == []
    assert reciprocal_rank_fusion([[]]) == []


def test_rrf_deduplicates():
    """Same doc appearing multiple times in one list should not create duplicates."""
    ranked = [
        {"source": "a.md", "chunk_index": 0},
        {"source": "a.md", "chunk_index": 0},
    ]
    result = reciprocal_rank_fusion([ranked])
    ids = [r["source"] + str(r["chunk_index"]) for r in result]
    assert len(ids) == len(set(ids))


def test_rrf_k_parameter_affects_scores():
    """Higher k should produce lower scores (more dampened)."""
    ranked = [{"source": "a.md", "chunk_index": 0}]
    result_k60  = reciprocal_rank_fusion([ranked], k=60)
    result_k120 = reciprocal_rank_fusion([ranked], k=120)
    assert result_k60[0]["rrf_score"] > result_k120[0]["rrf_score"]


# ── BM25 loading ──────────────────────────────────────────────────────────────


def test_bm25_load_raises_if_missing(monkeypatch, tmp_path):
    """Should raise FileNotFoundError if BM25 index not found."""
    monkeypatch.setattr("src.retrieve.BM25_INDEX_PATH", tmp_path / "missing.pkl")
    monkeypatch.setattr("src.retrieve._bm25_data", None)

    from src.retrieve import _get_bm25_data
    with pytest.raises(FileNotFoundError, match="Run ingestion first"):
        _get_bm25_data()


def test_bm25_search_returns_list(monkeypatch, tmp_path):
    """BM25 search should return a list of dicts with expected fields."""
    # Build a minimal BM25 index in a temp file
    corpus = [
        {"text": "workflow step limit is 100", "source": "a.md", "chunk_index": 0},
        {"text": "billing plan costs 299 per month", "source": "b.md", "chunk_index": 0},
    ]
    tokenized = [doc["text"].lower().split() for doc in corpus]
    bm25 = BM25Okapi(tokenized)

    bm25_path = tmp_path / "bm25_index.pkl"
    with open(bm25_path, "wb") as f:
        pickle.dump({"bm25": bm25, "corpus": corpus}, f)

    monkeypatch.setattr("src.retrieve.BM25_INDEX_PATH", bm25_path)
    monkeypatch.setattr("src.retrieve._bm25_data", None)

    from src.retrieve import bm25_search
    results = bm25_search("workflow step limit", top_k=2)

    assert isinstance(results, list)
    assert len(results) > 0
    assert "bm25_score" in results[0]
    assert "bm25_rank" in results[0]


def test_bm25_search_ranks_relevant_first(monkeypatch, tmp_path):
    """The most keyword-matched doc should rank first."""
    corpus = [
        {"text": "billing invoice payment method", "source": "billing.md", "chunk_index": 0},
        {"text": "workflow step limit 100 workflow", "source": "workflow.md", "chunk_index": 0},
    ]
    tokenized = [doc["text"].lower().split() for doc in corpus]
    bm25 = BM25Okapi(tokenized)

    bm25_path = tmp_path / "bm25_index.pkl"
    with open(bm25_path, "wb") as f:
        pickle.dump({"bm25": bm25, "corpus": corpus}, f)

    monkeypatch.setattr("src.retrieve.BM25_INDEX_PATH", bm25_path)
    monkeypatch.setattr("src.retrieve._bm25_data", None)

    from src.retrieve import bm25_search
    results = bm25_search("workflow step limit")
    assert results[0]["source"] == "workflow.md"


# ── Integration ───────────────────────────────────────────────────────────────


@pytest.mark.integration
def test_retrieve_returns_results_for_all_test_queries():
    """
    Every query in the test set must return at least 1 result.
    Requires: LM Studio running, Pinecone indexed, BM25 index on disk.
    """
    import json
    from src.retrieve import retrieve

    test_set = json.loads(Path("evals/test_set.json").read_text())
    for item in test_set["queries"]:
        results = retrieve(item["query"])
        assert len(results) >= 1, f"No results for query: {item['query']}"


@pytest.mark.integration
def test_retrieve_results_have_required_fields():
    """Each retrieved chunk must have text and source fields."""
    from src.retrieve import retrieve
    results = retrieve("What is the maximum number of steps in a workflow?")
    for r in results:
        assert "text" in r, "Missing 'text' field in retrieved chunk"
        assert "source" in r, "Missing 'source' field in retrieved chunk"
        assert r["text"].strip() != "", "Empty text in retrieved chunk"
