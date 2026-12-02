"""
Prompt templates for the RAG generation chain.

Keeping prompts in a dedicated module serves two purposes:
  1. Prompts are configuration, not code — they should be easy to find,
     read, and iterate on without touching chain logic.
  2. The same prompt components can be reused across different chains
     (e.g. the eval harness may use a different prompt than the pipeline).

Prompt design principles applied here:
  - System message establishes role + hard constraints up front
  - Context block uses explicit numbered SOURCE labels for accurate citation
  - Confidence rubric is defined precisely so the model applies it consistently
  - "I don't know" instruction is mandatory — prevents the model from filling
    gaps with outside knowledge (the #1 cause of hallucination in RAG systems)
  - Format instructions are injected at runtime by PydanticOutputParser
"""

from langchain_core.prompts import ChatPromptTemplate

# ── System prompt ─────────────────────────────────────────────────────────────
# Injected as the system message in every Claude call.
# {format_instructions} is filled in at chain-build time by PydanticOutputParser.

SYSTEM_PROMPT = """\
You are an internal support assistant for a SaaS company called Helix.
Your job is to answer employee questions using ONLY the context provided to you.

Rules you must follow without exception:
1. Ground every part of your answer in the provided context. Do not use outside knowledge.
2. If the context does not contain enough information to answer, respond with:
   "I don't have enough information in the available documentation to answer this."
   Do not guess, infer beyond what is written, or fill gaps from memory.
3. Cite only the specific source(s) whose content is directly reflected in your answer.
   Use the exact SOURCE path shown in the context block (e.g. 'product-docs/billing/plans.md').
4. Be concise and direct. Do not restate the question. Do not add filler.
5. If multiple sources are relevant, synthesise them into a single coherent answer.

Confidence rubric — apply this precisely:
  high   → context directly and completely answers the question with no inference needed
  medium → context partially answers, or a small logical step is required
  low    → context is only tangentially related, or the answer is uncertain

{format_instructions}
"""

# ── Human prompt ──────────────────────────────────────────────────────────────
# Injected as the human message. Contains the retrieved context and the query.
# Context is pre-formatted by format_context() in generate.py before injection.

HUMAN_PROMPT = """\
CONTEXT:
{context}

QUESTION:
{question}

Respond with a valid JSON object matching the required format.
"""

# ── Assembled template ────────────────────────────────────────────────────────

RAG_PROMPT = ChatPromptTemplate.from_messages([
    ("system", SYSTEM_PROMPT),
    ("human", HUMAN_PROMPT),
])
