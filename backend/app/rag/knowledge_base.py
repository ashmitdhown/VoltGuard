"""Hybrid BM25 + TF-IDF cosine RAG pipeline with strict section citations."""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from rank_bm25 import BM25Okapi
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from app.config import get_settings


@dataclass
class KBChunk:
    chunk_id: str
    doc_id: str
    doc_title: str
    section: str
    citation: str
    content: str


def _tokenize(text: str) -> list[str]:
    return re.findall(r"[a-z0-9\-]+", text.lower())


class HybridKnowledgeBase:
    """Indexes markdown SOP documents at section granularity with hybrid retrieval."""

    def __init__(self, kb_dir: Path | None = None):
        settings = get_settings()
        self.kb_dir = kb_dir or settings.resolve_path(settings.kb_dir)
        self.chunks: list[KBChunk] = []
        self._bm25: BM25Okapi | None = None
        self._vectorizer: TfidfVectorizer | None = None
        self._tfidf_matrix: Any = None
        self.load_and_index()

    def load_and_index(self) -> None:
        self.chunks = []
        if not self.kb_dir.exists():
            return

        for md_path in sorted(self.kb_dir.glob("*.md")):
            raw = md_path.read_text(encoding="utf-8")
            lines = raw.splitlines()
            doc_title = lines[0].lstrip("# ").strip() if lines else md_path.stem
            doc_id_match = re.match(r"^(SOP-\d+)", md_path.name)
            doc_id = doc_id_match.group(1) if doc_id_match else md_path.stem

            # Split on markdown ## or ### headings to preserve exact section citations
            current_section = "§0.0 Overview"
            buffer: list[str] = []
            idx = 0

            def flush_chunk(sec: str, buf: list[str], chunk_idx: int) -> None:
                body = "\n".join(buf).strip()
                if not body:
                    return
                sec_code_match = re.search(r"§[\d.]+", sec)
                sec_code = sec_code_match.group(0) if sec_code_match else sec[:24]
                citation = f"[{doc_id} {sec_code}]"
                self.chunks.append(
                    KBChunk(
                        chunk_id=f"{doc_id}-{chunk_idx}",
                        doc_id=doc_id,
                        doc_title=doc_title,
                        section=sec,
                        citation=citation,
                        content=f"{doc_title} | {sec}\n{body}",
                    )
                )

            for line in lines:
                if line.startswith("## ") or line.startswith("### "):
                    flush_chunk(current_section, buffer, idx)
                    idx += 1
                    current_section = line.lstrip("# ").strip()
                    buffer = []
                else:
                    buffer.append(line)
            flush_chunk(current_section, buffer, idx)

        if not self.chunks:
            return

        tokenized_corpus = [_tokenize(c.content) for c in self.chunks]
        self._bm25 = BM25Okapi(tokenized_corpus)
        self._vectorizer = TfidfVectorizer(ngram_range=(1, 2), stop_words="english")
        self._tfidf_matrix = self._vectorizer.fit_transform([c.content for c in self.chunks])

    def search(self, query: str, top_k: int = 5) -> list[dict[str, Any]]:
        """Retrieve top-k KB chunks using fused BM25 + TF-IDF cosine similarity."""
        if not self.chunks or self._bm25 is None or self._vectorizer is None:
            return []

        q_tokens = _tokenize(query)
        bm25_scores = np.array(self._bm25.get_scores(q_tokens), dtype=float)
        if bm25_scores.max() > 0:
            bm25_norm = bm25_scores / bm25_scores.max()
        else:
            bm25_norm = bm25_scores

        q_vec = self._vectorizer.transform([query])
        cos_scores = cosine_similarity(q_vec, self._tfidf_matrix).flatten()
        if cos_scores.max() > 0:
            cos_norm = cos_scores / cos_scores.max()
        else:
            cos_norm = cos_scores

        combined = 0.52 * bm25_norm + 0.48 * cos_norm
        ranked_indices = np.argsort(combined)[::-1][:top_k]

        results: list[dict[str, Any]] = []
        for rank, idx in enumerate(ranked_indices, start=1):
            chunk = self.chunks[int(idx)]
            score = float(combined[int(idx)])
            if score <= 0.01 and rank > 2:
                continue
            results.append(
                {
                    "rank": rank,
                    "chunk_id": chunk.chunk_id,
                    "doc_id": chunk.doc_id,
                    "doc_title": chunk.doc_title,
                    "section": chunk.section,
                    "citation": chunk.citation,
                    "score": round(score, 4),
                    "bm25_score": round(float(bm25_norm[int(idx)]), 4),
                    "cosine_score": round(float(cos_norm[int(idx)]), 4),
                    "content": chunk.content,
                }
            )
        return results

    def list_documents(self) -> list[dict[str, Any]]:
        docs: dict[str, dict[str, Any]] = {}
        for c in self.chunks:
            if c.doc_id not in docs:
                docs[c.doc_id] = {
                    "doc_id": c.doc_id,
                    "title": c.doc_title,
                    "sections": [],
                    "chunk_count": 0,
                }
            docs[c.doc_id]["sections"].append({"citation": c.citation, "section": c.section})
            docs[c.doc_id]["chunk_count"] += 1
        return list(docs.values())


_kb_instance: HybridKnowledgeBase | None = None


def get_knowledge_base() -> HybridKnowledgeBase:
    global _kb_instance
    if _kb_instance is None:
        _kb_instance = HybridKnowledgeBase()
    return _kb_instance
