"""
POST /ingest

Triggers the ingestion pipeline in the background.

Why background? Ingesting ~100 documents takes several minutes (embedding
each chunk via LM Studio is the bottleneck). If we ran it synchronously,
the HTTP request would time out before it finished.

Instead we return immediately with { "status": "started" } and the
ingestion runs in a FastAPI BackgroundTask — the server stays responsive
for other requests while ingestion is running.
"""

import os
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, HTTPException, UploadFile, File
from api.models import IngestRequest, IngestResponse

router = APIRouter()

CORPUS_DIR = Path(os.getenv("CORPUS_DIR", "."))


def _run_ingestion(force: bool) -> None:
    """Called in the background — imports here to avoid slowing down startup."""
    from src.ingest import run_ingestion
    run_ingestion(corpus_dir=CORPUS_DIR, force=force)


@router.post("/ingest", response_model=IngestResponse)
def ingest(request: IngestRequest, background_tasks: BackgroundTasks):
    background_tasks.add_task(_run_ingestion, force=request.force)

    return IngestResponse(
        status="started",
        message=(
            "Ingestion started in the background. "
            "Check server logs for progress. "
            f"Force re-index: {request.force}."
        ),
    )


@router.get("/documents")
def list_documents():
    """List all files currently in product-docs/."""
    dest_dir = CORPUS_DIR / "product-docs"
    if not dest_dir.exists():
        return {"files": []}
    files = sorted(
        f.name for f in dest_dir.iterdir() if f.is_file()
    )
    return {"files": files}


@router.delete("/documents/{filename}")
def delete_document(filename: str):
    """Delete a single file from product-docs/."""
    dest_dir = CORPUS_DIR / "product-docs"
    path = (dest_dir / filename).resolve()
    # Prevent path traversal
    if not str(path).startswith(str(dest_dir.resolve())):
        raise HTTPException(status_code=400, detail="Invalid filename.")
    if not path.exists():
        raise HTTPException(status_code=404, detail="File not found.")
    path.unlink()
    return {"deleted": filename}


@router.post("/upload", response_model=IngestResponse)
async def upload(
    files: list[UploadFile] = File(...),
):
    """Save uploaded files to CORPUS_DIR then trigger ingestion."""
    dest_dir = CORPUS_DIR / "product-docs"
    dest_dir.mkdir(parents=True, exist_ok=True)
    for upload_file in files:
        dest = dest_dir / (upload_file.filename or "upload")
        content = await upload_file.read()
        dest.write_bytes(content)

    names = ", ".join(f.filename or "?" for f in files)
    return IngestResponse(
        status="started",
        message=f"Saved {len(files)} file(s) ({names}).",
    )
