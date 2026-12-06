import React, { useState } from "react";
import { BookOpen, Search } from "lucide-react";

function FormattedSopContent({ content }) {
  const lines = (content || "").split("\n").filter((l) => l.trim() !== "");
  const headerLine = lines[0] || "";
  const bodyLines = lines.slice(1);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {headerLine && (
        <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)", marginBottom: 2 }}>
          {headerLine.replace(/^#+\s*/, "")}
        </div>
      )}
      {bodyLines.map((raw, i) => {
        const clean = raw.replace(/\*\*/g, "").replace(/^[-*]\s*/, "").trim();
        const isBullet = raw.trim().startsWith("-") || raw.trim().startsWith("*");
        return (
          <div
            key={i}
            style={{
              fontSize: 12.5,
              color: "var(--ink-secondary)",
              paddingLeft: isBullet ? 14 : 0,
              position: "relative",
              lineHeight: 1.5,
            }}
          >
            {isBullet && (
              <span style={{ position: "absolute", left: 3, color: "var(--muted)" }}>•</span>
            )}
            {clean}
          </div>
        );
      })}
    </div>
  );
}

export default function SopRegulationsPage({
  kbDocs = [],
  kbChunksCount = 19,
  incident,
  kbQuery,
  setKbQuery,
  kbSearchResults,
  onSearch,
  highlightedCitation,
}) {
  const [selectedDocId, setSelectedDocId] = useState("ALL");
  const citations = incident?.rag_citations || [];

  const filteredCitations =
    selectedDocId === "ALL"
      ? citations
      : citations.filter((c) => c.doc_id === selectedDocId);

  return (
    <div className="sop-grid">
      {/* Left Directory */}
      <div className="stack">
        <div className="panel">
          <div className="panel-head">
            <span className="panel-title">SOP Corpus</span>
            <span className="panel-sub">{kbDocs.length} manuals</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <button
              className={`sop-doc-btn ${selectedDocId === "ALL" ? "active" : ""}`}
              onClick={() => setSelectedDocId("ALL")}
            >
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 600 }}>
                <span>All Cited Clauses</span>
                <span className="mono">{citations.length}</span>
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>{kbChunksCount} total indexed sections</span>
            </button>

            {kbDocs.map((d) => {
              const docTitle = d.title.replace(/^SOP-\d+:\s*/i, "");
              const citedCount = citations.filter((c) => c.doc_id === d.doc_id).length;
              return (
                <button
                  key={d.doc_id}
                  className={`sop-doc-btn ${selectedDocId === d.doc_id ? "active" : ""}`}
                  onClick={() => {
                    setSelectedDocId(d.doc_id);
                    onSearch(docTitle);
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: "var(--accent)" }}>
                      {d.doc_id}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                      {citedCount > 0 ? `${citedCount} cited` : `${d.chunk_count} sec`}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", fontWeight: 500 }}>
                    {docTitle}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Search & Clauses */}
      <div className="stack">
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Hybrid RAG Policy Search (BM25 + TF-IDF Cosine)</div>
              <div className="panel-sub">Verify the exact regulatory text retrieved by Compliance Auditor to ground dispatch limits.</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="Query thermal derating, Tier-1 SLAs, diesel curfew, V2G rules..."
              onKeyDown={(e) => e.key === "Enter" && onSearch()}
            />
            <button className="btn btn-primary" onClick={() => onSearch()}>
              <Search size={13} /> Search
            </button>
          </div>

          {kbSearchResults.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                Search Results ({kbSearchResults.length})
              </div>
              {kbSearchResults.map((c) => (
                <div key={c.chunk_id} className="clause-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
                    <span className="tag tag-blue mono"><BookOpen size={11} /> {c.citation}</span>
                    <div style={{ display: "flex", gap: 10, fontSize: 11, color: "var(--muted)" }} className="mono">
                      <span>Fusion: <strong>{c.score}</strong></span>
                      <span>BM25: {c.bm25_score}</span>
                      <span>Vector: {c.cosine_score}</span>
                    </div>
                  </div>
                  <FormattedSopContent content={c.content} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <span className="panel-title">
              {incident?.incident_id
                ? `Clauses Grounding ${incident.incident_id}`
                : "Active Incident Citations"}
            </span>
            <span className="panel-sub">{filteredCitations.length} clause(s)</span>
          </div>

          {filteredCitations.length === 0 ? (
            <div className="empty-state">
              {citations.length === 0
                ? "Run an incident in the Dispatch Console (or select a document on the left) to inspect retrieved regulatory clauses."
                : `No clauses cited from ${selectedDocId} in this incident.`}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {filteredCitations.map((c) => (
                <div
                  key={c.chunk_id}
                  className={`clause-card ${highlightedCitation === c.citation ? "highlighted" : ""}`}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
                    <span className="tag tag-blue mono"><BookOpen size={11} /> {c.citation}</span>
                    <div style={{ display: "flex", gap: 10, fontSize: 11, color: "var(--muted)" }} className="mono">
                      <span>Fusion: <strong>{c.score}</strong></span>
                      <span>BM25: {c.bm25_score}</span>
                      <span>Vector: {c.cosine_score}</span>
                    </div>
                  </div>
                  <FormattedSopContent content={c.content} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
