"""
Evaluation harness: runs the 50-query test set through the pipeline and
scores results using RAGAs.

Three metrics are computed:
    faithfulness       — does the answer only use information from the retrieved context?
                         Scores 0-1. Hallucination = low faithfulness.
    answer_relevancy   — does the answer actually address the question asked?
                         Scores 0-1. Off-topic answers = low relevancy.
    context_precision  — are the retrieved chunks relevant to the question?
                         Scores 0-1. Noisy retrieval = low precision.

RAGAs uses Claude (via LangChain) as the evaluator LLM and LM Studio for
embeddings — the same models we use in the pipeline, keeping the stack consistent.

Outputs:
    evals/results/results.json   — per-query scores + metadata (machine-readable)
    evals/results/summary.md     — aggregate scores + failure analysis (human-readable)

Run:
    python -m evals.harness
    python -m evals.harness --limit 10   # run first 10 queries only (useful for testing)
    python -m evals.harness --category billing  # run a specific category only
"""

import json
import os
from datetime import datetime
from pathlib import Path

from datasets import Dataset
from dotenv import load_dotenv
from langchain_anthropic import ChatAnthropic
from langchain_openai import OpenAIEmbeddings
from ragas import evaluate
from ragas.embeddings import LangchainEmbeddingsWrapper
from ragas.llms import LangchainLLMWrapper
from ragas.metrics import answer_relevancy, context_precision, faithfulness
from rich.console import Console
from rich.progress import BarColumn, Progress, SpinnerColumn, TaskProgressColumn, TextColumn
from rich.table import Table

from src.pipeline import run as pipeline_run

load_dotenv()

console = Console()

# ── Config ────────────────────────────────────────────────────────────────────

TEST_SET_PATH  = Path("evals/test_set.json")
RESULTS_DIR    = Path("evals/results")

LM_STUDIO_BASE_URL = os.getenv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234")
EMBEDDING_MODEL    = os.getenv("LM_STUDIO_EMBEDDING_MODEL", "text-embedding-bge-large-en-v1.5")
ANTHROPIC_API_KEY  = os.getenv("ANTHROPIC_API_KEY")
ANTHROPIC_MODEL    = os.getenv("ANTHROPIC_CHAT_MODEL", "claude-sonnet-4-6")

# Thresholds from the checkpoint requirements
FAITHFULNESS_THRESHOLD      = 0.70
CONTEXT_PRECISION_THRESHOLD = 0.60

# ── Test set loader ───────────────────────────────────────────────────────────


def load_test_set(
    limit: int | None = None,
    category: str | None = None,
) -> list[dict]:
    """Load queries from test_set.json with optional filters."""
    data = json.loads(TEST_SET_PATH.read_text())
    queries = data["queries"]

    if category:
        queries = [q for q in queries if q.get("category") == category]
    if limit:
        queries = queries[:limit]

    return queries


# ── Pipeline runner ───────────────────────────────────────────────────────────


def run_pipeline_on_test_set(queries: list[dict]) -> list[dict]:
    """
    Run every query through the full pipeline and collect results.

    Returns a list of result dicts, one per query, containing both
    the pipeline output and the ground-truth data for scoring.
    Failures are caught per-query so one bad query doesn't abort the run.
    """
    results = []

    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(),
        TaskProgressColumn(),
        console=console,
    ) as progress:
        task = progress.add_task("Running pipeline...", total=len(queries))

        for q in queries:
            query_text = q["query"]
            try:
                result = pipeline_run(query_text)
                results.append({
                    "id":               q["id"],
                    "query":            query_text,
                    "answer":           result.answer,
                    "sources":          result.sources,
                    "confidence":       result.confidence,
                    "contexts":         [c.get("text", "") for c in result.chunks],
                    "retrieved_sources": [c.get("source", "") for c in result.chunks],
                    "ground_truth":     q["ground_truth_answer"],
                    "expected_sources": q["expected_sources"],
                    "difficulty":       q.get("difficulty", "unknown"),
                    "category":         q.get("category", "unknown"),
                    "notes":            q.get("notes", ""),
                    "error":            None,
                })
            except Exception as e:
                console.print(f"[red]✗ {q['id']} failed: {e}[/red]")
                results.append({
                    "id":    q["id"],
                    "query": query_text,
                    "error": str(e),
                })

            progress.advance(task)

    return results


# ── RAGAs evaluator ───────────────────────────────────────────────────────────


def build_ragas_evaluators():
    """
    Configure RAGAs to use Claude as the evaluator LLM and LM Studio for embeddings.

    RAGAs uses an LLM internally to judge faithfulness and relevancy.
    We use the same models as the pipeline for consistency.
    """
    evaluator_llm = LangchainLLMWrapper(
        ChatAnthropic(
            model=ANTHROPIC_MODEL,
            api_key=ANTHROPIC_API_KEY,
            temperature=0,
        )
    )

    evaluator_embeddings = LangchainEmbeddingsWrapper(
        OpenAIEmbeddings(
            model=EMBEDDING_MODEL,
            base_url=f"{LM_STUDIO_BASE_URL}/v1",
            api_key="lm-studio",
            check_embedding_ctx_length=False,
        )
    )

    return evaluator_llm, evaluator_embeddings


def score_with_ragas(pipeline_results: list[dict]) -> dict:
    """
    Run RAGAs evaluation on successful pipeline results.

    RAGAs expects a HuggingFace Dataset with these columns:
        question   — the query string
        answer     — the generated answer
        contexts   — list of retrieved chunk texts (list of lists)
        ground_truth — the reference answer

    Returns the RAGAs result object (scores accessible as a dict).
    """
    successful = [r for r in pipeline_results if not r.get("error")]

    if not successful:
        raise ValueError("No successful results to evaluate.")

    dataset = Dataset.from_list([
        {
            "question":    r["query"],
            "answer":      r["answer"],
            "contexts":    r["contexts"],
            "ground_truth": r["ground_truth"],
        }
        for r in successful
    ])

    evaluator_llm, evaluator_embeddings = build_ragas_evaluators()

    console.print("[blue]Running RAGAs evaluation...[/blue]")
    scores = evaluate(
        dataset=dataset,
        metrics=[faithfulness, answer_relevancy, context_precision],
        llm=evaluator_llm,
        embeddings=evaluator_embeddings,
    )

    return scores


# ── Source precision helper ───────────────────────────────────────────────────


def compute_source_precision(results: list[dict]) -> float:
    """
    Custom metric: what fraction of retrieved sources match expected sources?

    RAGAs context_precision scores semantic relevance — this scores exact
    source document match, which is a stricter and more interpretable check.
    """
    hits = 0
    total = 0
    for r in results:
        if r.get("error"):
            continue
        expected = set(r.get("expected_sources", []))
        retrieved = set(r.get("retrieved_sources", []))
        if expected:
            hits += len(expected & retrieved)
            total += len(expected)

    return hits / total if total > 0 else 0.0


# ── Results writers ───────────────────────────────────────────────────────────


def write_json_results(
    pipeline_results: list[dict],
    ragas_scores: dict,
    source_precision: float,
    output_path: Path,
) -> None:
    """Write full per-query results + aggregate scores to JSON."""
    # RAGAs returns a dict-like object — convert to plain dict
    scores_dict = {
        "faithfulness":      float(ragas_scores["faithfulness"]),
        "answer_relevancy":  float(ragas_scores["answer_relevancy"]),
        "context_precision": float(ragas_scores["context_precision"]),
        "source_precision":  source_precision,
    }

    output = {
        "run_timestamp":    datetime.utcnow().isoformat(),
        "total_queries":    len(pipeline_results),
        "successful":       sum(1 for r in pipeline_results if not r.get("error")),
        "failed":           sum(1 for r in pipeline_results if r.get("error")),
        "aggregate_scores": scores_dict,
        "thresholds": {
            "faithfulness":      FAITHFULNESS_THRESHOLD,
            "context_precision": CONTEXT_PRECISION_THRESHOLD,
        },
        "passed": (
            scores_dict["faithfulness"] >= FAITHFULNESS_THRESHOLD
            and scores_dict["context_precision"] >= CONTEXT_PRECISION_THRESHOLD
        ),
        "results": pipeline_results,
    }

    output_path.write_text(json.dumps(output, indent=2))
    console.print(f"[green]✓ JSON results → {output_path}[/green]")


def write_markdown_summary(
    pipeline_results: list[dict],
    ragas_scores: dict,
    source_precision: float,
    output_path: Path,
) -> None:
    """Write a human-readable summary with scores and failure analysis."""
    faithful   = float(ragas_scores["faithfulness"])
    relevancy  = float(ragas_scores["answer_relevancy"])
    precision  = float(ragas_scores["context_precision"])

    def status(score: float, threshold: float) -> str:
        return "✅ PASS" if score >= threshold else "❌ FAIL"

    lines = [
        "# RAG Evaluation Summary",
        "",
        f"**Run:** {datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC')}",
        f"**Queries:** {len(pipeline_results)} total, "
        f"{sum(1 for r in pipeline_results if not r.get('error'))} successful",
        "",
        "## Aggregate Scores",
        "",
        "| Metric | Score | Threshold | Result |",
        "|---|---|---|---|",
        f"| Faithfulness | {faithful:.3f} | ≥ {FAITHFULNESS_THRESHOLD} | {status(faithful, FAITHFULNESS_THRESHOLD)} |",
        f"| Answer Relevancy | {relevancy:.3f} | — | — |",
        f"| Context Precision | {precision:.3f} | ≥ {CONTEXT_PRECISION_THRESHOLD} | {status(precision, CONTEXT_PRECISION_THRESHOLD)} |",
        f"| Source Precision (custom) | {source_precision:.3f} | — | — |",
        "",
        "## Metric Definitions",
        "",
        "- **Faithfulness** — does the answer only contain claims supported by the retrieved context? "
        "Low score = hallucination.",
        "- **Answer Relevancy** — does the answer address the question? "
        "Low score = off-topic or incomplete.",
        "- **Context Precision** — are the retrieved chunks relevant to the question? "
        "Low score = noisy retrieval.",
        "- **Source Precision** — fraction of expected source documents that were actually retrieved.",
        "",
        "## Representative Failure Cases",
        "",
    ]

    # Find 3 failure cases: low confidence or errors
    failures = [
        r for r in pipeline_results
        if r.get("error") or r.get("confidence") == "low"
    ][:3]

    if failures:
        for i, r in enumerate(failures, 1):
            lines.append(f"### Failure {i} — {r.get('id', 'unknown')} ({r.get('category', '')})")
            lines.append(f"**Query:** {r.get('query', '')}")
            if r.get("error"):
                lines.append(f"**Error:** {r['error']}")
            else:
                lines.append(f"**Answer:** {r.get('answer', '')[:300]}")
                lines.append(f"**Confidence:** {r.get('confidence')}")
                lines.append(f"**Expected sources:** {r.get('expected_sources')}")
                lines.append(f"**Retrieved sources:** {r.get('retrieved_sources')}")
            lines.append("")
    else:
        lines.append("No low-confidence or failed queries detected.")
        lines.append("")

    output_path.write_text("\n".join(lines))
    console.print(f"[green]✓ Markdown summary → {output_path}[/green]")


# ── Orchestrator ──────────────────────────────────────────────────────────────


def run_harness(limit: int | None = None, category: str | None = None) -> None:
    console.rule("[bold cyan]RAG Evaluation Harness[/bold cyan]")

    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Load test set
    queries = load_test_set(limit=limit, category=category)
    console.print(f"[blue]Loaded {len(queries)} queries[/blue]")

    # 2. Run pipeline on every query
    pipeline_results = run_pipeline_on_test_set(queries)

    # 3. Score with RAGAs
    ragas_scores = score_with_ragas(pipeline_results)

    # 4. Compute custom source precision
    source_precision = compute_source_precision(pipeline_results)

    # 5. Print results table to console
    table = Table(title="Evaluation Results", show_header=True)
    table.add_column("Metric",    style="cyan")
    table.add_column("Score",     style="bold")
    table.add_column("Threshold", style="dim")
    table.add_column("Status")

    faithful  = float(ragas_scores["faithfulness"])
    relevancy = float(ragas_scores["answer_relevancy"])
    precision = float(ragas_scores["context_precision"])

    table.add_row(
        "Faithfulness", f"{faithful:.3f}", f"≥ {FAITHFULNESS_THRESHOLD}",
        "[green]PASS[/green]" if faithful >= FAITHFULNESS_THRESHOLD else "[red]FAIL[/red]"
    )
    table.add_row(
        "Answer Relevancy", f"{relevancy:.3f}", "—", "—"
    )
    table.add_row(
        "Context Precision", f"{precision:.3f}", f"≥ {CONTEXT_PRECISION_THRESHOLD}",
        "[green]PASS[/green]" if precision >= CONTEXT_PRECISION_THRESHOLD else "[red]FAIL[/red]"
    )
    table.add_row(
        "Source Precision", f"{source_precision:.3f}", "—", "—"
    )

    console.print(table)

    # 6. Write outputs
    timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    write_json_results(
        pipeline_results, ragas_scores, source_precision,
        RESULTS_DIR / f"results_{timestamp}.json",
    )
    write_markdown_summary(
        pipeline_results, ragas_scores, source_precision,
        RESULTS_DIR / f"summary_{timestamp}.md",
    )

    console.rule("[bold green]Done[/bold green]")


# ── CLI ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Run the RAG evaluation harness")
    parser.add_argument("--limit",    type=int,  default=None, help="Number of queries to run")
    parser.add_argument("--category", type=str,  default=None, help="Filter by category")
    args = parser.parse_args()

    run_harness(limit=args.limit, category=args.category)
