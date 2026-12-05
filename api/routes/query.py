"""
POST /query

Runs a user question through the full RAG pipeline and returns a
structured answer with sources and confidence.

Flow:
  1. Validate the request (Pydantic — min 3 chars, non-empty)
  2. retrieve(query) — hybrid search + RRF + Cohere rerank → top-5 chunks
  3. generate(query, chunks) — LCEL chain → RAGResponse
  4. Return QueryResponse with answer, sources, confidence, and raw chunks
"""

from fastapi import APIRouter, HTTPException
from api.models import QueryRequest, QueryResponse, SourceChunk

router = APIRouter()


@router.post("/query", response_model=QueryResponse)
def query(request: QueryRequest):
    try:
        from src.pipeline import run
        result = run(request.query)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    chunks = [
        SourceChunk(
            source=c.get("source", "unknown"),
            text=c.get("text", ""),
            rerank_score=c.get("rerank_score", 0.0),
        )
        for c in result.chunks
    ]

    return QueryResponse(
        query=result.query,
        answer=result.answer,
        sources=result.sources,
        confidence=result.confidence,
        chunks=chunks,
    )
