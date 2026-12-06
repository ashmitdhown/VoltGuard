import React from "react";
import { Play } from "lucide-react";

export default function EvaluationPage({
  scenarios = [],
  evalReport,
  evalRunning,
  onRunEval,
}) {
  const avgMs =
    evalReport?.results?.length > 0
      ? (
          evalReport.results.reduce((s, r) => s + Number(r.elapsed_ms || 0), 0) /
          evalReport.results.length
        ).toFixed(1)
      : null;

  const totalT1Loss =
    evalReport?.results?.length > 0
      ? evalReport.results.reduce((s, r) => s + Number(r.tier1_unserved_kwh || 0), 0).toFixed(1)
      : null;

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">5-Scenario Agentic Evaluation Suite</div>
            <div className="panel-sub">
              Verifies non-linear planning, requirement clarification, RAG conflict vetoes, external tool fallback, HITL modification, and mid-run fault recovery.
            </div>
          </div>
          <button className="btn btn-primary" onClick={onRunEval} disabled={evalRunning}>
            <Play size={13} /> {evalRunning ? "Executing Suite..." : "Run All 5 Scenarios"}
          </button>
        </div>

        {/* Benchmark KPI Strip once run */}
        {evalReport && (
          <div className="metric-row" style={{ marginBottom: 14 }}>
            <div className="metric-cell">
              <div className="metric-label">Suite Pass Rate</div>
              <div className="metric-val mono" style={{ color: evalReport.passed === evalReport.total ? "var(--green)" : "var(--red)" }}>
                {evalReport.passed}/{evalReport.total} ({evalReport.pass_rate_pct}%)
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-label">Total Tier-1 Loss</div>
              <div className="metric-val mono" style={{ color: totalT1Loss === "0.0" ? "var(--green)" : "var(--red)" }}>
                {totalT1Loss} kWh
              </div>
            </div>
            <div className="metric-cell">
              <div className="metric-label">Avg Scenario Runtime</div>
              <div className="metric-val mono">{avgMs} ms</div>
            </div>
            <div className="metric-cell">
              <div className="metric-label">Adaptation Loops Verified</div>
              <div className="metric-val mono">
                {evalReport.results.filter((r) => r.veto_triggered || r.iterations > 1).length} / {evalReport.total}
              </div>
            </div>
          </div>
        )}

        {/* Pre-loaded Scenario Cards */}
        <div className="scenario-grid">
          {scenarios.map((sc) => {
            const res = evalReport?.results?.find((r) => r.scenario_id === sc.id);
            return (
              <div key={sc.id} className="scenario-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <span className="tag tag-blue">{sc.category}</span>
                  {res && (
                    <span className={`tag ${res.passed ? "tag-green" : "tag-red"}`}>
                      {res.passed ? "PASS" : "FAIL"}
                    </span>
                  )}
                </div>
                <div style={{ fontWeight: 600, fontSize: 13, color: "var(--ink)" }}>{sc.name}</div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", lineHeight: 1.45 }}>
                  {sc.description}
                </div>
                {res && (
                  <div className="mono" style={{ fontSize: 11, color: "var(--muted)", marginTop: "auto", paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                    Cycles: {res.iterations} · Citations: {res.citations_count} · {res.elapsed_ms} ms
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Detailed Benchmark Table */}
      {evalReport && (
        <div className="panel">
          <div className="panel-head">
            <span className="panel-title">Detailed Scenario Metrics</span>
            <span className="panel-sub">Deterministic offline mode for reproducible CI grading</span>
          </div>
          <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflowX: "auto" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Scenario</th>
                  <th>Status</th>
                  <th className="num-right">Cycles</th>
                  <th>Clarified</th>
                  <th>Veto Loop</th>
                  <th>API Fallback</th>
                  <th className="num-right">T2 Peak</th>
                  <th className="num-right">Tier-1 Loss</th>
                  <th className="num-right">Runtime</th>
                </tr>
              </thead>
              <tbody>
                {evalReport.results.map((r) => (
                  <tr key={r.scenario_id}>
                    <td style={{ fontWeight: 600 }}>{r.name}</td>
                    <td>
                      <span className={`tag ${r.passed ? "tag-green" : "tag-red"}`}>
                        {r.passed ? "PASS" : "FAIL"}
                      </span>
                    </td>
                    <td className="mono num-right">{r.iterations}</td>
                    <td>{r.asked_clarification ? "Yes" : "—"}</td>
                    <td>{r.veto_triggered ? "Yes" : "—"}</td>
                    <td>{r.fallback_triggered ? "Yes" : "—"}</td>
                    <td className="mono num-right">{r.t2_peak_kw} kW</td>
                    <td className="mono num-right" style={{ color: r.tier1_unserved_kwh === 0 ? "var(--green)" : "var(--red)" }}>
                      {r.tier1_unserved_kwh} kWh
                    </td>
                    <td className="mono num-right">{r.elapsed_ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
