# Helix RAG — Internal Support Assistant

> A RAG pipeline that answers internal support questions by retrieving from a
> mixed-format knowledge base (Markdown docs, PDF runbooks, HTML tickets) and generating
> grounded, citation-backed responses via Claude.

---

## Table of Contents

1. [Architecture](#architecture)
2. [Tech Stack](#tech-stack)
3. [Ingestion Pipeline](#ingestion-pipeline)
4. [Retrieval Strategy](#retrieval-strategy)
5. [Generation Chain](#generation-chain)
6. [Evaluation](#evaluation)
7. [How to Run](#how-to-run)
8. [What I'd Do Next](#what-id-do-next)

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
               │  Pinecone (dense vectors)
               │  BM25 index (sparse, on disk)
               ▼
┌────────────────────────────────────────────┐
│          RETRIEVAL  (src/retrieve.py)       │
│                                             │
│  ① BM25 keyword search    (sparse)         │
│  ② Semantic vector search (dense)          │
│  ③ RRF fusion → top-20                     │
│  ④ Cohere Rerank → top-5                   │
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
│  RAGAs: faithfulness, answer_relevancy,     │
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
| **Reranking** | Cohere `rerank-english-v3.0` | Cross-encoder that sees query + chunk together for precise re-ordering |
| **LLM** | Claude (`claude-sonnet-4-6`) via Anthropic API | Strong instruction-following, honest uncertainty, long-context |
| **Orchestration** | LangChain + LCEL | Composable, streamable, observable pipeline primitives |
| **Structured output** | Pydantic v2 | Type-safe, validated responses at every layer |
| **Evaluation** | RAGAs | Industry-standard: faithfulness, answer relevancy, context precision |
| **PDF parsing** | pdfplumber (primary) + PyMuPDF (fallback) | pdfplumber handles tables cleanly; PyMuPDF covers edge cases |
| **HTML parsing** | BeautifulSoup + lxml | Strips boilerplate, extracts ticket body |

---

## Ingestion Pipeline

**File:** `src/ingest.py`
**Run:** `python -m src.ingest --corpus .`

The ingestion pipeline converts raw documents into searchable vector records. It runs once
on initial setup and incrementally on corpus updates — unchanged files are skipped via a
content-hash manifest.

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

| Format | Chunk size | Overlap | Strategy | Reasoning |
|---|---|---|---|---|
| **Markdown** | 800 tokens | 100 | Header split → size cap | Headers (`##`, `###`) are semantic boundaries. A chunk about "Rate Limits" must not bleed into "Authentication". Two-phase: `MarkdownHeaderTextSplitter` first, then `RecursiveCharacterTextSplitter` as a size cap. |
| **PDF** | 1000 tokens | 150 | Size-based | Runbooks are procedural step-by-step content with no reliable header structure post-extraction. Larger chunks preserve procedure context. Higher overlap handles content split across page boundaries. |
| **HTML** | 500 tokens | 50 | Size-based (after strip) | Tickets are short and highly specific. Smaller chunks improve precision at retrieval. |

> **Why tokens, not characters?** A 1000-character chunk can be 150 or 400 tokens depending
> on content. Token-based splitting keeps chunks within the model's context budget and makes
> cost estimation predictable.

### Idempotency

Every file is SHA-256 hashed. A manifest at `evals/.ingest_manifest.json` tracks `{filepath: hash}`.
On re-run, unchanged files are skipped. `--force` bypasses this and re-indexes everything.

Chunk IDs are deterministic: `sha256(source_path + "::" + chunk_index)[:48]`. Pinecone's
`upsert` is therefore safe to call multiple times — same chunk always overwrites its own
record, never creates duplicates.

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

The retrieval layer runs on every query. Four stages built around one principle:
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
Both searches return their own ranked lists on incompatible score scales (BM25 vs cosine).
RRF merges them using rank positions only:

```
score(doc) = Σ  1 / (rank + 60)   across all lists where doc appears
```

The constant 60 (from the original RRF paper) dampens winner-takes-all effects.
A doc ranking first in both lists scores highest; a doc in only one list still gets credit.

**Stage 4 — Cohere Rerank**
Takes the top-20 from RRF and re-scores using Cohere's `rerank-english-v3.0`.
Unlike the bi-encoders in stages 1–2 (which embed query and chunk separately),
a cross-encoder sees query + chunk **together** — far more accurate but too slow
to run on the full corpus, so we only run it on the 20 shortlisted candidates.

### Why hybrid over pure vector search?

| Query type | Pure vector | BM25 | Hybrid + rerank |
|---|---|---|---|
| `"ticket-1189"` | ✗ IDs don't embed well | ✓ exact match | ✓ |
| `"why is billing slow"` | ✓ semantic match | ✗ wrong words | ✓ |
| `"401 error on valid key"` | ~ maybe | ✓ exact terms | ✓ |
| `"automation not triggering"` | ✓ finds "scheduled run failing" | ✗ | ✓ |

---

## Generation Chain

**Files:** `src/generate.py` · `src/prompts.py`

Takes the top-5 reranked chunks and generates a structured, grounded answer via Claude.

### LCEL pipeline

LCEL (LangChain Expression Language) composes pipeline steps with the `|` pipe operator.
Each step receives the output of the previous one. The chain is lazy — nothing runs
until `.invoke()` is called.

```
retrieved chunks
      │
      ▼
format_context()       — numbered context block with [N] SOURCE: path labels
      │
      ▼
ChatPromptTemplate     — injects context + question into system/human messages
      │
      ▼
ChatAnthropic          — Claude claude-sonnet-4-6, temperature=0
      │
      ▼
PydanticOutputParser   — parses JSON into validated RAGResponse
```

### Structured output

Every response is a validated Pydantic model:

```python
class RAGResponse(BaseModel):
    answer:     str                              # grounded answer from context only
    sources:    list[str]                        # exact file paths cited
    confidence: Literal["low", "medium", "high"] # based on context quality
```

If Claude returns malformed JSON or missing fields, the parser raises immediately
rather than silently passing broken data downstream.

### Prompt design

Prompts live in `src/prompts.py`, separate from chain logic. This means prompt
iterations don't require touching `generate.py`, and prompts can be versioned
independently.

```
SYSTEM:
  Role: internal support assistant for Helix.
  Rule 1: answer using ONLY the provided context.
  Rule 2: if context is insufficient, say so — never guess or use outside knowledge.
  Rule 3: cite only sources directly used in the answer.
  Rule 4: be concise, don't restate the question.
  Confidence rubric: high / medium / low defined precisely.
  [format instructions injected by PydanticOutputParser at build time]
---

## Evaluation

**File:** `evals/harness.py`
**Run:** `python -m evals.harness`

Runs all 50 test queries through the pipeline and scores results using RAGAs.

### Metrics

| Metric | What it measures | Threshold |
|---|---|---|
| **Faithfulness** | Does the answer only contain claims supported by retrieved context? Low = hallucination. | ≥ 0.70 |
| **Answer Relevancy** | Does the answer address the question asked? Low = off-topic or incomplete. | — |
| **Context Precision** | Are the retrieved chunks relevant to the question? Low = noisy retrieval. | ≥ 0.60 |
| **Source Precision** _(custom)_ | Fraction of expected source docs that were actually retrieved. | — |

### How RAGAs works

RAGAs is a collection of pre-built evaluation prompts + orchestration. It uses Claude
as the evaluator LLM internally — judging faithfulness by extracting individual claims
from the answer and verifying each one against the retrieved context separately.
Answer relevancy is computed by generating reverse questions from the answer and
measuring their semantic similarity to the original query via LM Studio embeddings.

RAGAs = pre-written eval prompts + orchestration. The LLM does the judging.
RAGAs tells it exactly how to judge.

### Outputs

```
evals/results/
├── results_<timestamp>.json   per-query scores, answers, retrieved sources (machine-readable)
└── summary_<timestamp>.md     aggregate scores + 3 failure cases (human-readable)
```

---

## How to Run

```bash
# 1. Install dependencies
pip install -e ".[dev]"

# 2. Start LM Studio and load text-embedding-bge-large-en-v1.5

# 3. Ingest the corpus (run once)
python -m src.ingest --corpus .

# 4. Ask a question
python -m src.pipeline --query "What is the maximum number of steps in a workflow?"

# 5. Run the full eval suite
python -m evals.harness
```

Run unit tests only (no live API calls):
```bash
pytest -m "not integration"
```

---

## What I'd Do Next

Ranked by impact:

1. **Replace Pinecone + BM25 pickle with Elasticsearch** — Elasticsearch handles dense,
   sparse, and hybrid search natively in a single query. Eliminates the BM25 pickle file,
   the manual RRF implementation, and keeps all data self-hosted. Biggest architectural
   improvement for a production system.

2. **Add per-query latency tracking** — currently there is no signal on retrieval or
   generation latency. Would add `time.perf_counter()` around each stage and log
   `p50/p95` per stage. Alert threshold at 3s end-to-end based on support team SLAs.

3. **Multi-query retrieval** — decompose complex questions into 2–3 sub-queries,
   retrieve independently, merge results before reranking. Improves recall on
   multi-hop questions like "what changed in billing between the Pro and Enterprise plans".

4. **Streaming responses** — LCEL supports `.stream()` with zero code changes to the
   chain. Would wire this into the pipeline CLI so answers stream token-by-token
   instead of waiting for the full response.

5. **Ground-truth expansion** — the 50-query eval set covers common cases but misses
   edge cases (empty corpus answers, multi-document synthesis). Would add 20 adversarial
   queries specifically designed to expose hallucination and retrieval failure.
