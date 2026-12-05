"""
End-to-end pipeline: query → answer

This is the single entry point for the RAG system.
It orchestrates the two runtime stages:

    1. retrieve(query)   — hybrid search + RRF + Cohere rerank → top-5 chunks
    2. generate(query, chunks) — LCEL chain → structured RAGResponse

Ingestion is a separate offline step (src/ingest.py) and is NOT called here.

Usage:
    # As a module (from other Python code):
    from src.pipeline import run
    response = run("What is the max steps in a workflow?")

    # As a CLI:
    python -m src.pipeline --query "What is the max steps in a workflow?"
    python -m src.pipeline --query "..." --show-context
"""

from dataclasses import dataclass

from src.generate import RAGResponse, generate
from src.retrieve import retrieve


# ── Response wrapper ──────────────────────────────────────────────────────────


@dataclass
class PipelineResult:
    """
    Full pipeline output — wraps RAGResponse with the retrieved context.

    Including the chunks in the result makes the eval harness and debug
    tooling simpler: everything needed to score a response is in one object.
    """
    query:    str
    response: RAGResponse
    chunks:   list[dict]

    @property
    def answer(self) -> str:
        return self.response.answer

    @property
    def sources(self) -> list[str]:
        return self.response.sources

    @property
    def confidence(self) -> str:
        return self.response.confidence


# ── Main pipeline function ────────────────────────────────────────────────────


def run(query: str) -> PipelineResult:
    """
    Run the full RAG pipeline for a single query.

    Args:
        query: The user's question in natural language.

    Returns:
        PipelineResult containing the structured answer, sources,
        confidence level, and the raw retrieved chunks.
    """
    chunks = retrieve(query)
    response = generate(query, chunks)

    return PipelineResult(
        query=query,
        response=response,
        chunks=chunks,
    )


# ── CLI ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse

    from rich.console import Console
    from rich.panel import Panel
    from rich.rule import Rule
    from rich.text import Text

    console = Console()

    parser = argparse.ArgumentParser(description="Run the RAG pipeline end-to-end")
    parser.add_argument("--query", required=True, help="Question to answer")
    parser.add_argument(
        "--show-context",
        action="store_true",
        help="Print the retrieved chunks before the answer",
    )
    args = parser.parse_args()

    console.print(Rule("[bold cyan]Helix RAG[/bold cyan]"))
    console.print(f"\n[bold]Query:[/bold] {args.query}\n")

    result = run(args.query)

    if args.show_context:
        console.print(Rule("[dim]Retrieved Context[/dim]"))
        for i, chunk in enumerate(result.chunks, 1):
            console.print(f"\n[dim cyan]#{i} {chunk.get('source')} "
                          f"(rerank: {chunk.get('rerank_score', 0):.3f})[/dim cyan]")
            console.print(f"[dim]{chunk.get('text', '')[:200]}...[/dim]")
        console.print()

    confidence_color = {"high": "green", "medium": "yellow", "low": "red"}[result.confidence]

    console.print(Rule("[dim]Answer[/dim]"))
    console.print(Panel(Text(result.answer), border_style="cyan"))

    console.print("\n[bold]Sources:[/bold]")
    for src in result.sources:
        console.print(f"  · {src}")

    console.print(
        f"\n[bold]Confidence:[/bold] "
        f"[{confidence_color}]{result.confidence}[/{confidence_color}]"
    )
    console.print()
