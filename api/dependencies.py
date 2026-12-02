"""
Shared FastAPI dependencies.

FastAPI's dependency injection system calls these functions automatically
when a route declares them. Resources are initialised once on first use
and reused across all requests — no reconnecting on every call.
"""

import os
from pathlib import Path

from dotenv import load_dotenv
from pinecone import Pinecone


load_dotenv()

PINECONE_API_KEY    = os.getenv("PINECONE_API_KEY")
PINECONE_INDEX_NAME = os.getenv("PINECONE_INDEX_NAME", "support-rag")
LM_STUDIO_BASE_URL  = os.getenv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234")
BM25_INDEX_PATH     = Path("evals/bm25_index.pkl")


def get_pinecone_index():
    """Return the Pinecone index — shared across all requests."""
    pc = Pinecone(api_key=PINECONE_API_KEY)
    return pc.Index(PINECONE_INDEX_NAME)
