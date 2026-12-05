"""
Tests for evals/harness.py

Unit tests: test data loading, source precision, and output writing with no API calls.
Integration tests: require the full pipeline (LM Studio + Pinecone + APIs).

Run unit tests only:
    pytest tests/test_evals.py -m "not integration"
"""

import json
import tempfile
from pathlib import Path
from unittest.mock import patch

import pytest

from evals.harness import compute_source_precision, load_test_set


# ── Test set loading ──────────────────────────────────────────────────────────


def test_load_test_set_returns_50_queries():
    queries = load_test_set()
    assert len(queries) == 50


def test_load_test_set_has_required_fields():
    queries = load_test_set()
    required = {"id", "query", "ground_truth_answer", "expected_sources"}
    for q in queries:
        assert required.issubset(q.keys()), (
            f"Query {q.get('id')} missing fields: {required - q.keys()}"
        )


def test_load_test_set_queries_are_non_empty():
    queries = load_test_set()
    for q in queries:
        assert q["query"].strip() != "", f"Empty query in {q['id']}"


def test_load_test_set_ground_truth_non_empty():
    queries = load_test_set()
    for q in queries:
        assert q["ground_truth_answer"].strip() != "", f"Empty ground truth in {q['id']}"


def test_load_test_set_expected_sources_non_empty():
    queries = load_test_set()
    for q in queries:
        assert len(q["expected_sources"]) >= 1, f"No expected sources in {q['id']}"


def test_load_test_set_limit():
    queries = load_test_set(limit=5)
    assert len(queries) == 5


def test_load_test_set_category_filter():
    queries = load_test_set(category="billing")
    assert all(q["category"] == "billing" for q in queries)
    assert len(queries) > 0


def test_load_test_set_category_filter_unknown():
    queries = load_test_set(category="nonexistent_category")
    assert queries == []


# ── Source precision ──────────────────────────────────────────────────────────


def test_compute_source_precision_perfect():
    results = [
        {
            "expected_sources":  ["a.md"],
            "retrieved_sources": ["a.md", "b.md"],
        }
    ]
    assert compute_source_precision(results) == 1.0


def test_compute_source_precision_zero():
    results = [
        {
            "expected_sources":  ["a.md"],
            "retrieved_sources": ["b.md", "c.md"],
        }
    ]
    assert compute_source_precision(results) == 0.0


def test_compute_source_precision_partial():
    results = [
        {
            "expected_sources":  ["a.md", "b.md"],
            "retrieved_sources": ["a.md", "c.md"],  # only 1 of 2 expected found
        }
    ]
    score = compute_source_precision(results)
    assert score == 0.5


def test_compute_source_precision_skips_errors():
    results = [
        {"error": "pipeline failed"},
        {
            "expected_sources":  ["a.md"],
            "retrieved_sources": ["a.md"],
        },
    ]
    assert compute_source_precision(results) == 1.0


def test_compute_source_precision_empty_results():
    assert compute_source_precision([]) == 0.0


def test_compute_source_precision_all_errors():
    results = [{"error": "failed"}, {"error": "failed"}]
    assert compute_source_precision(results) == 0.0


def test_compute_source_precision_multiple_queries():
    results = [
        {
            "expected_sources":  ["a.md"],
            "retrieved_sources": ["a.md"],  # hit
        },
        {
            "expected_sources":  ["b.md"],
            "retrieved_sources": ["c.md"],  # miss
        },
    ]
    score = compute_source_precision(results)
    assert score == 0.5


# ── Integration ───────────────────────────────────────────────────────────────


@pytest.mark.integration
def test_harness_writes_results_json(tmp_path):
    """
    Full harness run — requires all services live.
    Checks that a results JSON file is written to evals/results/.
    """
    from evals.harness import run_harness
    from pathlib import Path

    # Patch the results dir to use tmp_path so we don't pollute evals/results/
    with patch("evals.harness.RESULTS_DIR", tmp_path):
        run_harness(limit=3)

    result_files = list(tmp_path.glob("results_*.json"))
    assert len(result_files) == 1, "Expected exactly one results JSON file"

    data = json.loads(result_files[0].read_text())
    assert "aggregate_scores" in data
    assert "results" in data
    assert len(data["results"]) == 3


@pytest.mark.integration
def test_harness_results_json_has_scores(tmp_path):
    """Aggregate scores must include the three RAGAs metrics."""
    from evals.harness import run_harness

    with patch("evals.harness.RESULTS_DIR", tmp_path):
        run_harness(limit=3)

    result_files = list(tmp_path.glob("results_*.json"))
    data = json.loads(result_files[0].read_text())
    scores = data["aggregate_scores"]

    assert "faithfulness" in scores
    assert "answer_relevancy" in scores
    assert "context_precision" in scores
    assert all(0.0 <= v <= 1.0 for v in scores.values())
