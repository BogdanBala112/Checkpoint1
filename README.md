# Helix RAG — Internal Support Assistant

> A production-grade RAG pipeline that answers internal support questions by retrieving from a
> mixed-format knowledge base (Markdown docs, PDF runbooks, HTML tickets) and generating
> grounded, citation-backed responses via Claude.

---

## Table of Contents

1. [Architecture](#architecture)
2. [Tech Stack](#tech-stack)
3. [Ingestion Pipeline](#ingestion-pipeline)
4. [Retrieval Strategy](#retrieval-strategy) _(coming)_
5. [Generation Chain](#generation-chain) _(coming)_
6. [Evaluation](#evaluation) _(coming)_
7. [How to Run](#how-to-run)
8. [What I'd Do Next](#whats-next)

---

## Architecture

```
corpus (PDF / MD / HTML)
         │
         ▼
┌────────────────────────────────────────────┐
│          INGESTION  (src/ingest.py)         │
│                                             │
│  discover → load → chunk → embed → index   │
│                                             │
│  · Format-aware loaders per doc type        │
│  · Two-phase Markdown splitting             │
│  · Token-counted chunks with rich metadata  │
│  · LM Studio embeddings (BGE-Large, 1024d) │
│  · Pinecone upsert (deterministic IDs)      │
│  · BM25 sparse index persisted locally      │
└──────────────┬─────────────────────────────┘
               │  Pinecone (dense)
               │  BM25 index (sparse, on disk)
               ▼
┌────────────────────────────────────────────┐
│          RETRIEVAL  (src/retrieve.py)       │
│                                             │
│  ① BM25 keyword search    (sparse)         │
│  ② Semantic vector search (dense)          │
│  ③ RRF fusion → top-20                     │
│  ④ Cross-encoder rerank   → top-5          │
└──────────────┬─────────────────────────────┘
               │  5 reranked chunks
               ▼
┌────────────────────────────────────────────┐
│          GENERATION  (src/generate.py)      │
│                                             │
│  LCEL: Prompt | Claude | OutputParser       │
│  Pydantic output: { answer, sources,        │
│                     confidence }            │
└──────────────┬─────────────────────────────┘
               ▼
┌────────────────────────────────────────────┐
│          EVALUATION  (evals/harness.py)     │
│                                             │
│  RAGAs: faithfulness, answer_relevance,     │
│          context_precision                  │
│  Output: results.json + summary.md          │
└────────────────────────────────────────────┘
```

---

## Tech Stack

| Layer | Tool | Reason |
|---|---|---|
| **Embeddings** | `text-embedding-bge-large-en-v1.5` via LM Studio | Local, free, 1024-dim, strong retrieval benchmarks |
| **Vector store** | Pinecone Serverless | Managed, scalable, supports metadata filtering |
| **Sparse search** | BM25 (`rank-bm25`) | Keyword-exact matching for IDs, names, error codes |
| **Reranking** | `cross-encoder/ms-marco-MiniLM-L-6-v2` via `sentence-transformers` | Local cross-encoder, sees query + chunk together for precise re-ordering |
| **LLM** | Claude (`claude-sonnet-4-6`) via Anthropic API | Strong instruction-following, honest uncertainty, long-context |
| **Orchestration** | LangChain + LCEL | Composable, streamable pipeline primitives |
| **Structured output** | Pydantic v2 | Type-safe, validated responses at every layer |
| **Evaluation** | RAGAs | Industry-standard: faithfulness, answer relevance, context precision |
| **PDF parsing** | pdfplumber (primary) + PyMuPDF (fallback) | pdfplumber handles tables; PyMuPDF covers edge cases |
| **HTML parsing** | BeautifulSoup + lxml | Strips boilerplate, extracts ticket body cleanly |

---

## Ingestion Pipeline

**File:** `src/ingest.py`
**Run:** `python -m src.ingest --corpus .`

The ingestion pipeline converts raw documents into searchable vector records. It runs once
on initial setup and incrementally on corpus updates (unchanged files are skipped via a
content-hash manifest).

### How it works

```
files on disk
     │
     ▼
[1] DISCOVER     Walk product-docs/, runbooks/, tickets/
                 Filter by extension: .md / .pdf / .html
     │
     ▼
[2] LOAD         Format-aware loader per extension
                 MD   → read raw text
                 PDF  → pdfplumber (text-native) or PyMuPDF (fallback)
                 HTML → BeautifulSoup strips boilerplate, returns body text
     │
     ▼
[3] CHUNK        Strategy differs per format (see table below)
                 Every chunk gets metadata: source, doc_type, category,
                 filename, chunk_index, token_count
     │
     ▼
[4] EMBED        Batches of 32 sent to LM Studio via OpenAI-compatible API
                 text-embedding-bge-large-en-v1.5 → 1024-dim float vectors
                 Retried up to 3x on failure (exponential backoff via tenacity)
     │
     ▼
[5] INDEX        Vectors upserted to Pinecone in batches of 100
                 Chunk text stored in Pinecone metadata (no disk reads at query time)
                 BM25 sparse index built from all chunks → saved to evals/bm25_index.pkl
```

### Chunking strategy

Different document types have different natural boundaries and use cases:

| Format | Chunk size | Overlap | Strategy | Reasoning |
|---|---|---|---|---|
| **Markdown** | 800 tokens | 100 | Header split → size cap | Headers (`##`, `###`) are semantic boundaries. A chunk about "Rate Limits" must not bleed into "Authentication". Two-phase: `MarkdownHeaderTextSplitter` first, then `RecursiveCharacterTextSplitter` as a size cap. |
| **PDF** | 1000 tokens | 150 | Size-based | Runbooks are procedural step-by-step content with no reliable header structure post-extraction. Larger chunks preserve procedure context. Higher overlap handles content split across page boundaries. |
| **HTML** | 500 tokens | 50 | Size-based (after strip) | Tickets are short and highly specific — a single resolved ticket should stay atomic. Smaller chunks improve precision at retrieval. |

> **Why tokens, not characters?** Character counts are model-agnostic but misleading — a
> 1000-character chunk can be 150 or 400 tokens depending on content. Token-based splitting
> keeps chunks within the model's context budget and makes cost estimation predictable.

### Idempotency

Every file is SHA-256 hashed. A manifest at `evals/.ingest_manifest.json` tracks `{filepath: hash}`.
On re-run, unchanged files are skipped. `--force` bypasses this and re-indexes everything.

Chunk IDs are deterministic: `sha256(source_path + "::" + chunk_index)[:48]`. Pinecone's
`upsert` (not `insert`) is therefore safe to call multiple times — same chunk always overwrites
its own record, never creates duplicates.

### Metadata stored per chunk

```json
{
  "source": "product-docs/workflows/creating-workflows.md",
  "doc_type": "product-doc",
  "category": "workflows",
  "filename": "creating-workflows.md",
  "extension": "md",
  "h2": "Step Limits",
  "chunk_index": 3,
  "token_count": 312,
  "text": "The maximum number of steps in a single workflow is 100..."
}
```

---

## Retrieval Strategy

**File:** `src/retrieve.py`

The retrieval layer runs on every query. It has 4 stages designed around a core principle:
**fast retrieval for recall, accurate reranking for precision**.

### How it works

```
query
  │
  ├──────────────────────┬──────────────────────┐
  ▼                      ▼
[1] BM25 search      [2] Semantic search
  (sparse, local)       (dense, Pinecone)
  top-20 by keyword     top-20 by meaning
  │                      │
  └──────────┬───────────┘
             ▼
       [3] RRF Fusion
       merge both ranked lists
       score = Σ 1/(rank + 60)
       unified top-20
             │
             ▼
       [4] Cohere Rerank
       (query, chunk) scored jointly
       final top-5 → LLM
```

### Stage breakdown

**Stage 1 — BM25 (sparse)**
Runs locally against `evals/bm25_index.pkl` built during ingestion. No API call.
Scores by term frequency + inverse document frequency. Excels at exact matches:
product names, error codes, ticket IDs, version numbers.

**Stage 2 — Semantic search (dense)**
Embeds the query via LM Studio (same model as ingestion), queries Pinecone by cosine
similarity. Excels at conceptual questions where the exact words may not appear in the
doc — e.g. "automation not firing" matches "scheduled run failing".

**Stage 3 — RRF Fusion**
Both searches return their own ranked lists. RRF merges them without caring about
score scales (BM25 and cosine scores are incompatible units). The formula:

```
score(doc) = Σ  1 / (rank + 60)
              across all lists where doc appears
```

A doc ranked 1st in both lists scores highest. A doc in only one list still gets credit.
The constant 60 (from the original RRF paper) dampens the advantage of rank 1 over rank 2,
producing a more balanced fusion.

**Stage 4 — Cohere Rerank**
Takes the top-20 from RRF and re-scores them using Cohere's `rerank-english-v3.0` model.
Unlike the bi-encoders used in stages 1 and 2 (which embed query and chunk separately),
Cohere's reranker is a cross-encoder — it sees query + chunk **together**, so every token
in the query can attend to every token in the chunk. Far more accurate, but requires an
API call so we only run it on 20 candidates, not the full corpus.

### Why hybrid over pure vector search?

| Query type | Pure vector | BM25 | Hybrid + rerank |
|---|---|---|---|
| `"ticket-1189"` | ✗ IDs don't embed well | ✓ exact match | ✓ |
| `"why is billing slow"` | ✓ semantic match | ✗ wrong words | ✓ |
| `"401 error on valid key"` | ~ maybe | ✓ exact terms | ✓ |
| `"automation not triggering"` | ✓ finds "scheduled run failing" | ✗ | ✓ |

---

## Generation Chain

> _Documented after `src/generate.py` is built._

---

## Evaluation

> _Documented after `evals/harness.py` is built._

---

## How to Run

```bash
# 1. Install dependencies
pip install -e ".[dev]"

# 2. Make sure LM Studio is running with text-embedding-bge-large-en-v1.5 loaded

# 3. Ingest the corpus
python -m src.ingest --corpus .

# 4. Ask a question
python -m src.pipeline --query "What is the maximum number of steps in a workflow?"

# 5. Run the full eval suite
python -m evals.harness
```

---

## What's Next

> _Filled in after the full build._
