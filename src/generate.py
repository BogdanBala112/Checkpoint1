"""
Generation chain: retrieved chunks → structured answer via Claude

Uses LangChain Expression Language (LCEL) to compose a pipeline:

    format_context | prompt | llm | output_parser

The LLM is Claude (claude-sonnet-4-6) via the Anthropic API.
Prompt templates live in src/prompts.py — edit them there, not here.

Output is a validated Pydantic model with three fields:
    answer     — grounded response derived only from the provided context
    sources    — list of source file paths cited in the answer
    confidence — low | medium | high, based on context quality

Run:
    python -m src.generate --query "What is the max steps in a workflow?"
"""

import os
from typing import Literal

from dotenv import load_dotenv
from langchain_anthropic import ChatAnthropic
from langchain_core.output_parsers import PydanticOutputParser
from pydantic import BaseModel, Field

from src.prompts import RAG_PROMPT

load_dotenv()

# ── Config ────────────────────────────────────────────────────────────────────

ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")
ANTHROPIC_MODEL   = os.getenv("ANTHROPIC_CHAT_MODEL", "claude-sonnet-4-6")

# ── Structured output schema ──────────────────────────────────────────────────


class RAGResponse(BaseModel):
    """
    Structured response from the RAG generation chain.

    Every field is required — the chain will not return a partial response.
    This makes downstream processing (eval harness, pipeline.py) reliable
    and type-safe.
    """

    answer: str = Field(
        description=(
            "A direct, grounded answer derived solely from the provided context. "
            "If the context is insufficient, state that explicitly. "
            "Do not use outside knowledge."
        )
    )
    sources: list[str] = Field(
        description=(
            "Exact source file paths whose content is directly reflected in the answer. "
            "Use the SOURCE path as shown in the context (e.g. 'product-docs/billing/plans.md')."
        )
    )
    confidence: Literal["low", "medium", "high"] = Field(
        description=(
            "Confidence level: 'high' if context fully answers the question; "
            "'medium' if partial or requires inference; "
            "'low' if context is tangential or the answer is uncertain."
        )
    )


# ── Context formatter ─────────────────────────────────────────────────────────


def format_context(chunks: list[dict]) -> str:
    """
    Format retrieved chunks into a numbered context block for the prompt.

    Each chunk is labelled with its source path so Claude can reference it
    accurately in the sources field. The separator makes section boundaries
    visually clear in the prompt.
    """
    sections = []
    for i, chunk in enumerate(chunks, 1):
        source = chunk.get("source", "unknown")
        text = chunk.get("text", "").strip()
        sections.append(f"[{i}] SOURCE: {source}\n{text}")
    return "\n\n---\n\n".join(sections)


# ── LCEL chain ────────────────────────────────────────────────────────────────


def build_chain():
    """
    Build and return the LCEL generation chain.

    Chain structure (each | passes output to the next step):

        RAG_PROMPT            — formats system + human messages
              |
        ChatAnthropic         — calls Claude, returns AIMessage
              |
        PydanticOutputParser  — parses JSON response into RAGResponse

    temperature=0 for deterministic, factual output.
    The chain is lazy — nothing executes until .invoke() is called.
    """
    llm = ChatAnthropic(
        model=ANTHROPIC_MODEL,
        api_key=ANTHROPIC_API_KEY,
        temperature=0,
        max_tokens=1024,
    )

    parser = PydanticOutputParser(pydantic_object=RAGResponse)

    # Inject format instructions into the prompt at build time
    prompt = RAG_PROMPT.partial(
        format_instructions=parser.get_format_instructions()
    )

    return prompt | llm | parser


# ── Lazy singleton ────────────────────────────────────────────────────────────

_chain = None


def _get_chain():
    global _chain
    if _chain is None:
        _chain = build_chain()
    return _chain


# ── Main generation function ──────────────────────────────────────────────────


def generate(query: str, chunks: list[dict]) -> RAGResponse:
    """
    Generate a structured answer from a query and its retrieved chunks.

    Args:
        query:  The user's question.
        chunks: Retrieved and reranked chunks from retrieve.py.

    Returns:
        RAGResponse with answer, sources, and confidence.
    """
    chain = _get_chain()
    context = format_context(chunks)

    return chain.invoke({
        "context": context,
        "question": query,
    })


# ── CLI ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse

    from rich.console import Console
    from rich.panel import Panel
    from rich.text import Text

    from src.retrieve import retrieve

    console = Console()
    parser = argparse.ArgumentParser(description="Run the full generation chain")
    parser.add_argument("--query", required=True, help="Question to answer")
    args = parser.parse_args()

    console.print(f"\n[bold blue]Query:[/bold blue] {args.query}\n")
    console.print("[dim]Retrieving context...[/dim]")

    chunks = retrieve(args.query)
    console.print(f"[dim]Retrieved {len(chunks)} chunks. Generating answer...[/dim]\n")

    response = generate(args.query, chunks)

    confidence_color = {"high": "green", "medium": "yellow", "low": "red"}[response.confidence]

    console.print(Panel(Text(response.answer), title="[bold]Answer[/bold]", border_style="cyan"))
    console.print("\n[bold]Sources:[/bold]")
    for src in response.sources:
        console.print(f"  · {src}")
    console.print(f"\n[bold]Confidence:[/bold] [{confidence_color}]{response.confidence}[/{confidence_color}]")
