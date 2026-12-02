"""
Request and response schemas for the Helix RAG API.

Keeping all Pydantic models here means:
  - One place to look when you want to know what an endpoint accepts or returns
  - No model definitions scattered across route files
  - Easy to version (models_v2.py) if the API evolves
"""

from typing import Literal

from pydantic import BaseModel, Field


# ── Ingest ────────────────────────────────────────────────────────────────────


class IngestRequest(BaseModel):
    force: bool = Field(
        default=False,
        description="Re-index all files even if unchanged. Default: skip unchanged files.",
    )


class IngestResponse(BaseModel):
    status: Literal["started"]
    message: str


# ── Query ─────────────────────────────────────────────────────────────────────


class QueryRequest(BaseModel):
    query: str = Field(
        description="The question to answer.",
        min_length=3,
    )


class SourceChunk(BaseModel):
    source: str
    text: str
    rerank_score: float


class QueryResponse(BaseModel):
    query:      str
    answer:     str
    sources:    list[str]
    confidence: Literal["low", "medium", "high"]
    chunks:     list[SourceChunk]


# ── Health ────────────────────────────────────────────────────────────────────


class ServiceStatus(BaseModel):
    status:  Literal["ok", "error"]
    message: str


class HealthResponse(BaseModel):
    status:    Literal["ok", "degraded"]
    pinecone:  ServiceStatus
    lm_studio: ServiceStatus
    bm25:      ServiceStatus
