"""
Retrieval layer: hybrid search (BM25 + semantic) → RRF fusion → Cohere rerank

Stage 1 — BM25 (sparse):
    Keyword search over the local BM25 index built during ingestion.
    Excels at exact matches: product names, error codes, ticket IDs.

Stage 2 — Semantic (dense):
    Embed the query via LM Studio, query Pinecone for the top-k closest vectors.
    Excels at conceptual questions where the exact words may not match.

Stage 3 — RRF Fusion:
    Combines both ranked lists using Reciprocal Rank Fusion.
    score(doc) = Σ 1 / (rank + 60) across all lists.
    Rank-based (not score-based) so incompatible score scales don't matter.
    Produces a unified top-20 candidate list.

Stage 4 — Cohere Rerank:
    Sends (query, candidate_chunks) to Cohere's rerank API.
    The model scores each (query, chunk) pair jointly — far more accurate
    than the bi-encoder similarity used in stages 1 and 2.
    Narrows candidates down to the final top-5.

Run:
    python -m src.retrieve --query "What is the max steps in a workflow?"
    python -m src.retrieve --query "..." --debug
"""

import os
import pickle
from pathlib import Path

import cohere
from dotenv import load_dotenv
from langchain_openai import OpenAIEmbeddings
from pinecone import Pinecone

load_dotenv()

# ── Config ────────────────────────────────────────────────────────────────────

LM_STUDIO_BASE_URL  = os.getenv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234")
EMBEDDING_MODEL     = os.getenv("LM_STUDIO_EMBEDDING_MODEL", "text-embedding-bge-large-en-v1.5")
PINECONE_API_KEY    = os.getenv("PINECONE_API_KEY")
PINECONE_INDEX_NAME = os.getenv("PINECONE_INDEX_NAME", "support-rag")
COHERE_API_KEY      = os.getenv("COHERE_API_KEY")
RETRIEVAL_TOP_K     = int(os.getenv("RETRIEVAL_TOP_K", "20"))  # candidates before rerank
RETRIEVAL_TOP_N     = int(os.getenv("RETRIEVAL_TOP_N", "5"))   # final chunks after rerank

BM25_INDEX_PATH = Path("evals/bm25_index.pkl")

# RRF constant — dampens the advantage of rank 1 over rank 2.
# 60 is the standard default from the original RRF paper.
RRF_K = 60

# ── Lazy-loaded singletons ────────────────────────────────────────────────────
# Heavy resources loaded once and reused across calls.
# Avoids re-initialising models/connections on every query in pipeline.py.

_embedder: OpenAIEmbeddings | None = None
_pinecone_index = None
_bm25_data: dict | None = None
_cohere_client: cohere.Client | None = None


def _get_embedder() -> OpenAIEmbeddings:
    global _embedder
    if _embedder is None:
        _embedder = OpenAIEmbeddings(
            model=EMBEDDING_MODEL,
            base_url=f"{LM_STUDIO_BASE_URL}/v1",
            api_key="lm-studio",
            check_embedding_ctx_length=False,
        )
    return _embedder


def _get_pinecone_index():
    global _pinecone_index
    if _pinecone_index is None:
        pc = Pinecone(api_key=PINECONE_API_KEY)
        _pinecone_index = pc.Index(PINECONE_INDEX_NAME)
    return _pinecone_index


def _get_bm25_data() -> dict:
    """Load BM25 index + corpus metadata from disk."""
    global _bm25_data
    if _bm25_data is None:
        if not BM25_INDEX_PATH.exists():
            raise FileNotFoundError(
                f"BM25 index not found at {BM25_INDEX_PATH}. "
                "Run ingestion first: python -m src.ingest --corpus ."
            )
        with open(BM25_INDEX_PATH, "rb") as f:
            _bm25_data = pickle.load(f)
    return _bm25_data


def _get_cohere_client() -> cohere.Client:
    global _cohere_client
    if _cohere_client is None:
        _cohere_client = cohere.Client(api_key=COHERE_API_KEY)
    return _cohere_client


# ── Stage 1: BM25 search (sparse) ────────────────────────────────────────────


def bm25_search(query: str, top_k: int = RETRIEVAL_TOP_K) -> list[dict]:
    """
    Score every chunk in the local corpus using BM25 and return the top-k.

    BM25 operates on raw tokens (words), not embeddings.
    It rewards chunks where query terms appear frequently AND are rare
    across the corpus (high IDF = informative term).
    No API call, no GPU — pure in-memory statistics.
    """
    data = _get_bm25_data()
    bm25 = data["bm25"]
    corpus = data["corpus"]

    tokenized_query = query.lower().split()
    scores = bm25.get_scores(tokenized_query)

    # Pair each score with its corpus entry, sort descending
    scored = sorted(enumerate(scores), key=lambda x: x[1], reverse=True)[:top_k]

    results = []
    for rank, (idx, score) in enumerate(scored):
        entry = {**corpus[idx], "bm25_score": float(score), "bm25_rank": rank}
        results.append(entry)

    return results


# ── Stage 2: Semantic search (dense) ─────────────────────────────────────────


def semantic_search(query: str, top_k: int = RETRIEVAL_TOP_K) -> list[dict]:
    """
    Embed the query and retrieve the top-k closest vectors from Pinecone.

    Cosine similarity compares the query vector against every stored vector.
    Returns chunks whose meaning is closest to the query — even if the
    exact words don't appear anywhere in the chunk.
    """
    embedder = _get_embedder()
    index = _get_pinecone_index()

    query_vector = embedder.embed_query(query)
    response = index.query(
        vector=query_vector,
        top_k=top_k,
        include_metadata=True,
    )

    results = []
    for rank, match in enumerate(response.matches):
        entry = {
            **match.metadata,
            "vector_score": float(match.score),
            "vector_rank": rank,
        }
        results.append(entry)

    return results


# ── Stage 3: RRF Fusion ───────────────────────────────────────────────────────


def reciprocal_rank_fusion(
    ranked_lists: list[list[dict]],
    key: str = "source",
    k: int = RRF_K,
) -> list[dict]:
    """
    Merge multiple ranked lists into one using Reciprocal Rank Fusion.

    For each document, its RRF score = Σ 1/(rank + k) across all lists
    where it appears. Documents appearing in multiple lists are naturally
    boosted — they were considered relevant by multiple methods.

    We use rank position (not raw scores) so incompatible score scales
    between BM25 and cosine similarity don't affect the result.

    Args:
        ranked_lists: Each list sorted best-first.
        key: Metadata field used to identify the same doc across lists.
        k: RRF constant (60 per the original paper). Higher = flatter
           distribution, less winner-takes-all.
    """
    rrf_scores: dict[str, float] = {}
    doc_store: dict[str, dict] = {}

    for ranked_list in ranked_lists:
        for rank, doc in enumerate(ranked_list):
            # Unique identity = source path + chunk position
            doc_id = doc.get(key, "") + "::" + str(doc.get("chunk_index", 0))
            rrf_scores[doc_id] = rrf_scores.get(doc_id, 0.0) + 1.0 / (rank + k)
            if doc_id not in doc_store:
                doc_store[doc_id] = doc

    sorted_ids = sorted(rrf_scores, key=lambda x: rrf_scores[x], reverse=True)

    return [
        {**doc_store[doc_id], "rrf_score": rrf_scores[doc_id]}
        for doc_id in sorted_ids
    ]


# ── Stage 4: Cohere Rerank ────────────────────────────────────────────────────


def rerank(query: str, candidates: list[dict], top_n: int = RETRIEVAL_TOP_N) -> list[dict]:
    """
    Re-score candidates using Cohere's rerank API.

    Cohere Rerank uses a cross-encoder internally — it sees the query and
    each candidate chunk together as a single input, allowing every token
    in the query to attend to every token in the chunk. This is far more
    accurate than the bi-encoder similarity used in BM25 and semantic search,
    but too expensive to run on the full corpus.

    We only run this on the top-20 from RRF — fast retrieval for recall,
    accurate reranking for precision.
    """
    client = _get_cohere_client()
    documents = [c.get("text", "") for c in candidates]

    response = client.rerank(
        model="rerank-english-v3.0",
        query=query,
        documents=documents,
        top_n=top_n,
    )

    reranked = []
    for result in response.results:
        doc = {
            **candidates[result.index],
            "rerank_score": result.relevance_score,
        }
        reranked.append(doc)

    return reranked


# ── Main retrieval function ───────────────────────────────────────────────────


def retrieve(
    query: str,
    top_k: int = RETRIEVAL_TOP_K,
    top_n: int = RETRIEVAL_TOP_N,
) -> list[dict]:
    """
    Full hybrid retrieval pipeline for a single query.

    Returns top_n chunks, each as a dict with:
        text          — chunk content to pass to the LLM
        source        — original file path (used as citation)
        doc_type      — product-doc | runbook | ticket
        category      — sub-category (workflows, billing, etc.)
        rerank_score  — final relevance score from Cohere
        rrf_score     — intermediate fusion score
    """
    bm25_results     = bm25_search(query, top_k=top_k)
    semantic_results = semantic_search(query, top_k=top_k)

    candidates = reciprocal_rank_fusion(
        [bm25_results, semantic_results],
        key="source",
    )[:top_k]

    reranked = rerank(query, candidates, top_n=top_n)

    # Deduplicate by text content — same chunk can appear from both BM25
    # and semantic search with slightly different metadata but identical text.
    seen_texts: set[str] = set()
    unique: list[dict] = []
    for chunk in reranked:
        text = chunk.get("text", "")
        if text not in seen_texts:
            seen_texts.add(text)
            unique.append(chunk)

    return unique


# ── Debug helper ──────────────────────────────────────────────────────────────


def retrieve_with_debug(query: str) -> dict:
    """
    Same as retrieve() but exposes intermediate results at each stage.
    Useful for understanding where retrieval succeeds or fails.
    """
    bm25_results     = bm25_search(query)
    semantic_results = semantic_search(query)
    fused            = reciprocal_rank_fusion([bm25_results, semantic_results])[:RETRIEVAL_TOP_K]
    final            = rerank(query, fused)

    return {
        "query":          query,
        "bm25_top5":      bm25_results[:5],
        "semantic_top5":  semantic_results[:5],
        "rrf_top20":      fused,
        "final_top_n":    final,
    }


# ── CLI ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse
    from rich.console import Console
    from rich.pretty import Pretty

    console = Console()
    parser = argparse.ArgumentParser(description="Run retrieval for a query")
    parser.add_argument("--query", required=True)
    parser.add_argument("--debug", action="store_true", help="Show intermediate stage results")
    args = parser.parse_args()

    if args.debug:
        result = retrieve_with_debug(args.query)
        console.print(Pretty(result))
    else:
        chunks = retrieve(args.query)
        for i, chunk in enumerate(chunks, 1):
            console.print(f"\n[bold cyan]#{i}[/bold cyan] [{chunk.get('source')}]")
            console.print(f"Rerank score: {chunk.get('rerank_score', 0):.4f}")
            console.print(chunk.get("text", "")[:300] + "...")
