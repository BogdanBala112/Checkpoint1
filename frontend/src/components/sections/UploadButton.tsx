import { useCallback, useEffect, useRef, useState } from "react";
import SpecularButton from "../SpecularButton";

type UploadState = "idle" | "uploading" | "done" | "error";
type IngestState = "idle" | "running" | "done" | "error";

const ACCEPTED = ".pdf,.md,.html";
const API = "http://localhost:8000";
const SPINNER_MIN_MS = 2000;

function Spinner() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      style={{ animation: "spin 0.9s linear infinite", flexShrink: 0 }}
    >
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      <circle cx="14" cy="14" r="11" stroke="rgba(255,255,255,0.1)" strokeWidth="2.5" />
      <path
        d="M14 3 a11 11 0 0 1 11 11"
        stroke="#a78bfa"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function UploadButton() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploadState, setUploadState] = useState<UploadState>("idle");
  const [ingestState, setIngestState] = useState<IngestState>("idle");
  const [docs, setDocs] = useState<string[]>([]);

  const fetchDocs = useCallback(async () => {
    try {
      const res = await fetch(`${API}/documents`);
      if (!res.ok) return;
      const data = await res.json();
      setDocs(data.files ?? []);
    } catch {}
  }, []);

  useEffect(() => { fetchDocs(); }, [fetchDocs]);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadState("uploading");
    const body = new FormData();
    for (const file of files) body.append("files", file);
    try {
      const res = await fetch(`${API}/upload`, { method: "POST", body });
      if (!res.ok) throw new Error();
      setUploadState("done");
      await fetchDocs();
    } catch {
      setUploadState("error");
    }
  };

  const handleDelete = async (filename: string) => {
    try {
      const res = await fetch(`${API}/documents/${encodeURIComponent(filename)}`, {
        method: "DELETE",
      });
      if (!res.ok) return;
      setDocs((prev) => prev.filter((f) => f !== filename));
    } catch {}
  };

  const handleIngest = async () => {
    setIngestState("running");
    const start = Date.now();
    try {
      await fetch(`${API}/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: false }),
      });
    } catch {}
    // Keep spinner visible for at least SPINNER_MIN_MS
    const elapsed = Date.now() - start;
    if (elapsed < SPINNER_MIN_MS) {
      await new Promise((r) => setTimeout(r, SPINNER_MIN_MS - elapsed));
    }
    setDocs([]);
    setUploadState("idle");
    setIngestState("idle");
  };

  const isIngesting = ingestState === "running";

  const uploadLabel: Record<UploadState, string> = {
    idle: "Upload Documents",
    uploading: "Uploading…",
    done: "Upload More",
    error: "Try Again",
  };

  const ingestReady = docs.length > 0 && !isIngesting;
  const uploadDisabled = uploadState === "uploading" || isIngesting;
  const ingestDisabled = !ingestReady;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 24 }}>
      {/* Buttons + spinner row */}
      <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED}
          style={{ display: "none" }}
          onChange={(e) => handleFiles(e.target.files)}
        />

        <SpecularButton
          size="lg"
          tint="#5227FF"
          tintOpacity={uploadDisabled ? 0.03 : 0.12}
          lineColor={uploadDisabled ? "#555566" : "#a78bfa"}
          baseColor="#3a3a4a"
          textColor={uploadDisabled ? "#555566" : "#f0eeff"}
          glow={uploadDisabled ? 0 : 1.4}
          intensity={uploadDisabled ? 0.15 : 1}
          disabled={uploadDisabled}
          onClick={() => { setUploadState("idle"); inputRef.current?.click(); }}
        >
          {uploadLabel[uploadState]}
        </SpecularButton>

        {isIngesting ? (
          <Spinner />
        ) : (
          <SpecularButton
            size="lg"
            tint="#5227FF"
            tintOpacity={ingestDisabled ? 0.03 : 0.12}
            lineColor={ingestDisabled ? "#555566" : "#a78bfa"}
            baseColor="#3a3a4a"
            textColor={ingestDisabled ? "#555566" : "#f0eeff"}
            glow={ingestDisabled ? 0 : 1.4}
            intensity={ingestDisabled ? 0.15 : 1}
            disabled={ingestDisabled}
            onClick={handleIngest}
          >
            Ingest
          </SpecularButton>
        )}
      </div>

      {/* Document list */}
      {docs.length > 0 && (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            width: "100%",
            maxWidth: 400,
          }}
        >
          {docs.map((name) => (
            <li
              key={name}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "8px 12px",
                borderRadius: 8,
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.07)",
              }}
            >
              <span style={{ fontSize: 13, color: "#9090a0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {name}
              </span>
              <button
                onClick={() => handleDelete(name)}
                disabled={isIngesting}
                style={{
                  flexShrink: 0,
                  background: "none",
                  border: "none",
                  cursor: isIngesting ? "default" : "pointer",
                  color: "#555566",
                  padding: 4,
                  lineHeight: 1,
                  borderRadius: 4,
                  transition: "color 0.15s",
                  opacity: isIngesting ? 0.4 : 1,
                }}
                onMouseEnter={(e) => { if (!isIngesting) e.currentTarget.style.color = "#f87171"; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = "#555566"; }}
                aria-label={`Delete ${name}`}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M2 2l10 10M12 2L2 12" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
