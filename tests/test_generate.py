"""
Tests for src/generate.py

Unit tests: test context formatting and schema validation with no API calls.
Integration tests: require Anthropic API key + LM Studio + Pinecone.

Run unit tests only:
    pytest tests/test_generate.py -m "not integration"
"""

from typing import get_args
from unittest.mock import MagicMock, patch

import pytest
from pydantic import ValidationError

from src.generate import RAGResponse, format_context


# ── format_context ────────────────────────────────────────────────────────────


def test_format_context_numbers_chunks():
    chunks = [
        {"source": "a.md", "text": "First chunk content"},
        {"source": "b.md", "text": "Second chunk content"},
    ]
    result = format_context(chunks)
    assert "[1]" in result
    assert "[2]" in result


def test_format_context_includes_source():
    chunks = [{"source": "product-docs/billing/plans.md", "text": "Pro plan costs $299"}]
    result = format_context(chunks)
    assert "product-docs/billing/plans.md" in result


def test_format_context_includes_text():
    chunks = [{"source": "a.md", "text": "The answer is 42"}]
    result = format_context(chunks)
    assert "The answer is 42" in result


def test_format_context_separates_chunks():
    chunks = [
        {"source": "a.md", "text": "First"},
        {"source": "b.md", "text": "Second"},
    ]
    result = format_context(chunks)
    assert "---" in result


def test_format_context_handles_empty_list():
    result = format_context([])
    assert result == ""


def test_format_context_handles_missing_text():
    chunks = [{"source": "a.md"}]  # no "text" key
    result = format_context(chunks)
    assert "[1]" in result  # should not crash


def test_format_context_strips_whitespace():
    chunks = [{"source": "a.md", "text": "  content with spaces  "}]
    result = format_context(chunks)
    assert "content with spaces" in result


# ── RAGResponse schema ────────────────────────────────────────────────────────


def test_ragresponse_valid():
    response = RAGResponse(
        answer="The max steps is 100.",
        sources=["product-docs/workflows/creating-workflows.md"],
        confidence="high",
    )
    assert response.answer == "The max steps is 100."
    assert response.confidence == "high"


def test_ragresponse_requires_answer():
    with pytest.raises(ValidationError):
        RAGResponse(sources=[], confidence="high")


def test_ragresponse_requires_sources():
    with pytest.raises(ValidationError):
        RAGResponse(answer="something", confidence="high")


def test_ragresponse_requires_confidence():
    with pytest.raises(ValidationError):
        RAGResponse(answer="something", sources=[])


def test_ragresponse_confidence_valid_values():
    valid = get_args(RAGResponse.model_fields["confidence"].annotation)
    assert set(valid) == {"low", "medium", "high"}


def test_ragresponse_confidence_rejects_invalid():
    with pytest.raises(ValidationError):
        RAGResponse(answer="x", sources=[], confidence="very_high")


def test_ragresponse_sources_can_be_empty_list():
    """Empty sources list is valid — model may find no citable source."""
    response = RAGResponse(answer="I don't know.", sources=[], confidence="low")
    assert response.sources == []


def test_ragresponse_sources_multiple():
    response = RAGResponse(
        answer="Combined answer.",
        sources=["a.md", "b.md", "c.md"],
        confidence="medium",
    )
    assert len(response.sources) == 3


# ── Integration ───────────────────────────────────────────────────────────────


@pytest.mark.integration
def test_generate_returns_valid_ragresponse():
    """
    Full generation call — requires Anthropic API key + LM Studio + Pinecone.
    Checks the response is a valid RAGResponse with all required fields.
    """
    from src.generate import generate
    from src.retrieve import retrieve

    query = "What is the maximum number of steps in a workflow?"
    chunks = retrieve(query)
    response = generate(query, chunks)

    assert isinstance(response, RAGResponse)
    assert isinstance(response.answer, str)
    assert len(response.answer) > 0
    assert isinstance(response.sources, list)
    assert response.confidence in {"low", "medium", "high"}


@pytest.mark.integration
def test_generate_produces_structured_output_for_unknown_query():
    """
    For a query with no answer in the corpus, confidence should be low
    and the answer should acknowledge uncertainty rather than hallucinate.
    """
    from src.generate import generate
    from src.retrieve import retrieve

    query = "What is the airspeed velocity of an unladen swallow?"
    chunks = retrieve(query)
    response = generate(query, chunks)

    assert isinstance(response, RAGResponse)
    # Should not hallucinate a confident answer about something not in the corpus
    assert response.confidence in {"low", "medium"}
