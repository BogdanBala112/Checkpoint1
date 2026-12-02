"""
GET /health

Checks that all required services are reachable:
  - Pinecone  — can we connect to the index?
  - LM Studio — is the embedding server responding?
  - BM25      — does the index file exist on disk?

Returns overall status "ok" if all pass, "degraded" if any fail.
Useful to run before ingestion or querying to catch config issues early.
"""

import os
import httpx
from pathlib import Path

from fastapi import APIRouter
from api.models import HealthResponse, ServiceStatus

router = APIRouter()

LM_STUDIO_BASE_URL  = os.getenv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234")
PINECONE_API_KEY    = os.getenv("PINECONE_API_KEY")
PINECONE_INDEX_NAME = os.getenv("PINECONE_INDEX_NAME", "support-rag")
BM25_INDEX_PATH     = Path("evals/bm25_index.pkl")


def _check_pinecone() -> ServiceStatus:
    try:
        from pinecone import Pinecone
        pc = Pinecone(api_key=PINECONE_API_KEY)
        pc.Index(PINECONE_INDEX_NAME).describe_index_stats()
        return ServiceStatus(status="ok", message="Connected")
    except Exception as e:
        return ServiceStatus(status="error", message=str(e))


def _check_lm_studio() -> ServiceStatus:
    try:
        response = httpx.get(f"{LM_STUDIO_BASE_URL}/v1/models", timeout=5)
        response.raise_for_status()
        return ServiceStatus(status="ok", message="Reachable")
    except Exception as e:
        return ServiceStatus(status="error", message=str(e))


def _check_bm25() -> ServiceStatus:
    if BM25_INDEX_PATH.exists():
        return ServiceStatus(status="ok", message=f"Found at {BM25_INDEX_PATH}")
    return ServiceStatus(
        status="error",
        message=f"Not found at {BM25_INDEX_PATH}. Run POST /ingest first.",
    )


@router.get("/health", response_model=HealthResponse)
def health():
    pinecone  = _check_pinecone()
    lm_studio = _check_lm_studio()
    bm25      = _check_bm25()

    all_ok = all(s.status == "ok" for s in [pinecone, lm_studio, bm25])

    return HealthResponse(
        status="ok" if all_ok else "degraded",
        pinecone=pinecone,
        lm_studio=lm_studio,
        bm25=bm25,
    )
