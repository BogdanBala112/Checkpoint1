import Pipeline, { type PipelineNode } from "../react-bits/Pipeline";
import InterferenceRibbons from "../react-bits/InterferenceRibbons";
import UploadButton from "./UploadButton";

const RAG_NODES: PipelineNode[] = [
  {
    id: "ingest",
    title: "Document Ingest",
    description: "Load & parse files",
    status: "Corpus indexed",
    icon: "file",
    duration: 900,
  },
  {
    id: "chunk",
    title: "Chunking",
    description: "Split into passages",
    status: "Passages ready",
    icon: "layers",
    duration: 700,
  },
  {
    id: "embed",
    title: "Embedding",
    description: "Dense vectors",
    status: "Pinecone stored",
    icon: "cpu",
    duration: 1100,
  },
  {
    id: "bm25",
    title: "BM25 Search",
    description: "Sparse retrieval",
    status: "Top-20 results",
    icon: "search",
    duration: 600,
  },
  {
    id: "dense",
    title: "Dense Search",
    description: "Semantic retrieval",
    status: "Top-20 results",
    icon: "sparkles",
    duration: 600,
  },
  {
    id: "rrf",
    title: "RRF Fusion",
    description: "Rank fusion",
    status: "Top-20 merged",
    icon: "code",
    duration: 400,
  },
  {
    id: "rerank",
    title: "Reranking",
    description: "Cohere rerank",
    status: "Top-5 selected",
    icon: "shield",
    duration: 800,
  },
  {
    id: "generate",
    title: "Generation",
    description: "Claude claude-sonnet-4-6",
    status: "Answer ready",
    icon: "chat",
    duration: 1400,
  },
];

const RAG_EDGES: [string, string][] = [
  ["ingest", "chunk"],
  ["chunk", "embed"],
  ["chunk", "bm25"],
  ["embed", "dense"],
  ["bm25", "rrf"],
  ["dense", "rrf"],
  ["rrf", "rerank"],
  ["rerank", "generate"],
];

export default function PipelineSection() {
  return (
    <section
      style={{
        position: "relative",
        width: "100%",
        minHeight: "100svh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "80px 24px",
        boxSizing: "border-box",
        background: "linear-gradient(to bottom, #07070f 0%, #0d0d1a 60%, #0a0a14 100%)",
      }}
    >
      {/* Full-section background ribbons */}
      <InterferenceRibbons
        colors={["#5227FF", "#b060ff"]}
        backgroundColor="#07070f"
        wires={80}
        angle={0}
        twist={2}
        speed={0.6}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          zIndex: 0,
        }}
      />

      {/* Pipeline + upload button sit on top of the ribbons */}
      <div
        style={{
          position: "relative",
          zIndex: 1,
          width: "100%",
          maxWidth: 1200,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 48,
        }}
      >
        <Pipeline
          nodes={RAG_NODES}
          edges={RAG_EDGES}
          direction="vertical"
          nodeWidth={320}
          nodeColor="#1c1c27"
          textColor="#7a7a85"
          loop
          beam
          speed={1.2}
          pace={0.9}
          rest={2800}
        />
        <UploadButton />
      </div>
    </section>
  );
}
