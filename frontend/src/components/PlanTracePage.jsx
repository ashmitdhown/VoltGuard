import React from "react";
import TaskDagPanel from "./TaskDagPanel.jsx";

const ROLE_LABELS = {
  COMMANDER: "Commander",
  GRID_ENGINEER: "Grid Engineer",
  COMPLIANCE_AUDITOR: "Compliance Auditor",
  HUMAN_OPERATOR: "Duty Operator",
  FIELD_DISPATCH: "Field Dispatch",
};

export default function PlanTracePage({ incident }) {
  const tasks = incident?.task_dag || [];
  const traces = incident?.tool_traces || [];
  const audit = incident?.compliance_audit || {};
  const fallbacks = traces.filter((t) => t.status === "FALLBACK" || t.status === "ERROR").length;

  return (
    <div className="stack">
      {/* Top KPI Summary Strip */}
      <div className="metric-row-5">
        <div className="metric-cell">
          <div className="metric-label">Task Nodes</div>
          <div className="metric-val mono">{tasks.length}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Planning Cycles</div>
          <div className="metric-val mono">{incident?.iteration_count || 0}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Tool Calls</div>
          <div className="metric-val mono">{traces.length}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Errors / Fallbacks</div>
          <div className="metric-val mono" style={{ color: fallbacks > 0 ? "var(--amber)" : "var(--ink)" }}>
            {fallbacks}
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Compliance Audit</div>
          <div className="metric-val" style={{ fontSize: 13.5, color: audit.status === "APPROVED" ? "var(--green)" : audit.status === "VETOED" ? "var(--red)" : "var(--muted)" }}>
            {audit.status || "Pending"}
          </div>
        </div>
      </div>

      {/* Dynamic Task DAG */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">Dynamic Task Dependency Graph</div>
            <div className="panel-sub">Dashed indigo edges indicate runtime plan adaptations triggered by vetoes, faults, or operator changes.</div>
          </div>
          {incident && (
            <span className="tag tag-indigo">
              {tasks.filter((t) => t.status === "done").length}/{tasks.length} completed
            </span>
          )}
        </div>
        <TaskDagPanel tasks={tasks} />
      </div>

      {/* Formatted Tool Invocation Trace */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">Tool Execution Audit Trail</div>
            <div className="panel-sub">Chronological log of database, weather forecast, RAG, LP solver, and document-generation tool calls.</div>
          </div>
        </div>

        {traces.length === 0 ? (
          <div className="empty-state">No tool calls recorded yet. Run an incident from the Dispatch Console.</div>
        ) : (
          <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Agent</th>
                  <th>Tool</th>
                  <th>Status</th>
                  <th>Parameters</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {traces.map((t) => {
                  const entries = Object.entries(t.inputs || {});
                  return (
                    <tr key={t.id}>
                      <td className="mono" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{t.timestamp}</td>
                      <td style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{ROLE_LABELS[t.agent] || t.agent}</td>
                      <td className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>{t.tool_name}</td>
                      <td>
                        <span className={`tag ${t.status === "OK" ? "tag-green" : t.status === "FALLBACK" ? "tag-amber" : "tag-red"}`}>
                          {t.status}
                        </span>
                      </td>
                      <td style={{ maxWidth: 260 }}>
                        {entries.length === 0 ? (
                          <span style={{ color: "var(--muted)", fontSize: 11.5 }}>none</span>
                        ) : (
                          <div className="kv-wrap">
                            {entries.map(([k, v]) => (
                              <span key={k} className="kv-chip mono">
                                {k}: {String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ fontSize: 12.5 }}>{t.summary}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
