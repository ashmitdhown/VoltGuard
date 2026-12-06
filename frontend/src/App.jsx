import React, { useEffect, useState } from "react";
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Download,
  FlaskConical,
  GitBranch,
  KeyRound,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";
import MicrogridPanel from "./components/MicrogridPanel.jsx";
import PhasePipeline from "./components/PhasePipeline.jsx";
import PowerChart from "./components/PowerChart.jsx";
import TaskDagPanel from "./components/TaskDagPanel.jsx";

const PRESETS = [
  {
    id: "S1",
    label: "Ambiguous Outage",
    prompt: "Feeder B just tripped near Oakridge Clinic. Stabilize the microgrid.",
    scada_preset: "HEATWAVE_41C",
    sim_wx: false,
  },
  {
    id: "S2",
    label: "41°C Thermal Veto",
    prompt: "Handle a 6-hour Feeder B heatwave constraint at 41C. Protect Residential Block C and allow EV V2G if required.",
    scada_preset: "HEATWAVE_41C",
    sim_wx: false,
  },
  {
    id: "S3",
    label: "Weather API Timeout",
    prompt: "Stabilize Oakridge microgrid for 6 hours at 41C; protect Residential Block C and enable V2G if needed.",
    scada_preset: "HEATWAVE_41C",
    sim_wx: true,
  },
  {
    id: "S4",
    label: "SCADA Meter Conflict",
    prompt: "Resolve 6-hour grid constraint at 41C. Protect Block C initially and allow V2G.",
    scada_preset: "METER_CONFLICT",
    sim_wx: false,
  },
];

const ROLE_LABELS = {
  COMMANDER: "Commander",
  GRID_ENGINEER: "Grid Engineer",
  COMPLIANCE_AUDITOR: "Compliance Auditor",
  HUMAN_OPERATOR: "Duty Operator",
  FIELD_DISPATCH: "Field Dispatch",
};

const MSG_TAG = {
  VETO: "tag-red",
  APPROVAL: "tag-green",
  PLAN: "tag-blue",
  HITL: "tag-amber",
  DISPATCH: "tag-indigo",
  INTAKE: "",
  PROPOSAL: "",
};

export default function App() {
  const [activeNav, setActiveNav] = useState("console");
  const [health, setHealth] = useState(null);
  const [scada, setScada] = useState(null);
  const [kbDocs, setKbDocs] = useState([]);
  const [kbQuery, setKbQuery] = useState("transformer T2 thermal derating 41C");
  const [kbSearchResults, setKbSearchResults] = useState([]);
  const [highlightedCitation, setHighlightedCitation] = useState("");

  const [incident, setIncident] = useState(null);
  const [selectedPreset, setSelectedPreset] = useState("S2");
  const [prompt, setPrompt] = useState(PRESETS[1].prompt);
  const [scadaPreset, setScadaPreset] = useState("HEATWAVE_41C");
  const [simWeatherFailure, setSimWeatherFailure] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [clarifyAnswers, setClarifyAnswers] = useState({
    horizon_hours: 6,
    protect_residential_block_c: true,
    allow_v2g: true,
  });
  const [hitlFeedback, setHitlFeedback] = useState("");
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [runtimeApiKey, setRuntimeApiKey] = useState("");
  const [runtimeModel, setRuntimeModel] = useState("");
  const [runtimeBaseUrl, setRuntimeBaseUrl] = useState("");
  const [evalReport, setEvalReport] = useState(null);
  const [evalRunning, setEvalRunning] = useState(false);

  const fetchInitial = async () => {
    try {
      const [hRes, sRes, kRes] = await Promise.all([
        fetch("/api/health"),
        fetch("/api/scada"),
        fetch("/api/kb/docs"),
      ]);
      if (hRes.ok) setHealth(await hRes.json());
      if (sRes.ok) setScada(await sRes.json());
      if (kRes.ok) {
        const kd = await kRes.json();
        setKbDocs(kd.documents || []);
      }
    } catch {
      setError("Backend server unreachable on port 8000.");
    }
  };

  useEffect(() => {
    fetchInitial();
  }, []);

  const syncScadaFromIncident = (incData) => {
    if (incData?.scada_snapshot?.feeders) {
      setScada(incData.scada_snapshot);
    }
  };

  const launchIncident = async () => {
    setLoading(true);
    setError("");
    try {
      const headers = { "Content-Type": "application/json" };
      if (runtimeApiKey.trim()) {
        headers["X-Api-Key"] = runtimeApiKey.trim();
        if (runtimeModel.trim()) headers["X-Llm-Model"] = runtimeModel.trim();
        if (runtimeBaseUrl.trim()) headers["X-Llm-Base-Url"] = runtimeBaseUrl.trim();
      }
      const res = await fetch("/api/incidents", {
        method: "POST",
        headers,
        body: JSON.stringify({
          user_input: prompt,
          simulate_weather_failure: simWeatherFailure,
          force_initial_unconstrained_pass: true,
          scada_preset: scadaPreset,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setIncident(data);
      syncScadaFromIncident(data);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const submitClarifications = async () => {
    if (!incident?.incident_id) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/incidents/${incident.incident_id}/clarify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: clarifyAnswers }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setIncident(data);
      syncScadaFromIncident(data);
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const submitHitl = async (decision, customConstraints = {}) => {
    if (!incident?.incident_id) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/incidents/${incident.incident_id}/hitl`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          feedback: hitlFeedback,
          constraints: customConstraints,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setIncident(data);
      syncScadaFromIncident(data);
      setHitlFeedback("");
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const injectFault = async (faultKey) => {
    setLoading(true);
    setError("");
    try {
      if (incident?.incident_id) {
        const res = await fetch(`/api/incidents/${incident.incident_id}/fault`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fault_key: faultKey }),
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        setIncident(data);
        syncScadaFromIncident(data);
      } else {
        const res = await fetch(`/api/scada/inject/${faultKey}`, { method: "POST" });
        if (res.ok) setScada(await res.json());
      }
    } catch (e) {
      setError(String(e.message || e));
    } finally {
      setLoading(false);
    }
  };

  const resetScada = async () => {
    const res = await fetch("/api/scada/inject/RESET", { method: "POST" });
    if (res.ok) setScada(await res.json());
    setIncident(null);
    setHighlightedCitation("");
    setError("");
  };

  const searchKnowledgeBase = async (queryText) => {
    const q = (queryText ?? kbQuery).trim();
    if (!q) return;
    const res = await fetch(`/api/kb/search?q=${encodeURIComponent(q)}&top_k=5`);
    if (res.ok) {
      const data = await res.json();
      setKbSearchResults(data.results || []);
    }
  };

  const jumpToCitation = (cit) => {
    setHighlightedCitation(cit);
    setActiveNav("rag");
  };

  const runEvalSuite = async () => {
    setActiveNav("eval");
    setEvalRunning(true);
    try {
      const res = await fetch("/api/eval/run?force_offline=true", { method: "POST" });
      if (res.ok) setEvalReport(await res.json());
    } finally {
      setEvalRunning(false);
    }
  };

  const llmStatus = incident?.llm_mode
    ? incident.llm_mode
    : runtimeApiKey.trim()
      ? `Custom · ${runtimeModel.trim() || health?.model || "openai/gpt-oss-120b"}`
      : health?.has_env_groq_key
        ? `Groq · ${health?.model || "openai/gpt-oss-120b"}`
        : "Offline Simulator";

  const audit = incident?.compliance_audit || {};
  const plan = incident?.dispatch_plan || {};
  const summary = plan.summary || {};
  const schedule = plan.hourly_schedule || [];

  return (
    <div className="layout">
      {/* LEFT SIDEBAR */}
      <aside className="sidebar">
        <div>
          <div className="brand-block">
            <div className="brand-name">VoltGuard</div>
            <div className="brand-desc">Oakridge Microgrid Operations</div>
          </div>

          <div className="nav-group">
            <div className="nav-label">Workspace</div>
            <button className={`nav-item ${activeNav === "console" ? "active" : ""}`} onClick={() => setActiveNav("console")}>
              <span className="nav-item-left"><Terminal size={15} /> Dispatch Console</span>
              {incident?.hitl_pending && <span className="tag tag-amber">Review</span>}
            </button>
            <button className={`nav-item ${activeNav === "plan" ? "active" : ""}`} onClick={() => setActiveNav("plan")}>
              <span className="nav-item-left"><GitBranch size={15} /> Plan & Tool Trace</span>
              <span className="nav-count">{incident?.task_dag?.length || 0}</span>
            </button>
            <button className={`nav-item ${activeNav === "grid" ? "active" : ""}`} onClick={() => setActiveNav("grid")}>
              <span className="nav-item-left"><Zap size={15} /> Grid & Forecast</span>
              <span className="nav-count">{schedule.length ? `${schedule.length}h` : "—"}</span>
            </button>
            <button className={`nav-item ${activeNav === "rag" ? "active" : ""}`} onClick={() => setActiveNav("rag")}>
              <span className="nav-item-left"><BookOpen size={15} /> SOP Regulations</span>
              <span className="nav-count">{incident?.rag_citations?.length || kbDocs.length}</span>
            </button>
            <button className={`nav-item ${activeNav === "eval" ? "active" : ""}`} onClick={() => setActiveNav("eval")}>
              <span className="nav-item-left"><FlaskConical size={15} /> Evaluation Suite</span>
              {evalReport && <span className="nav-count">{evalReport.passed}/{evalReport.total}</span>}
            </button>
          </div>

          <div className="sidebar-section" style={{ marginTop: 18 }}>
            <div className="nav-label" style={{ paddingLeft: 2 }}>Fault Simulation</div>
            <div className="fault-grid">
              <button className="btn btn-sm" onClick={() => injectFault("BESS2_FAULT")} disabled={loading}>
                Trip BESS-2 Inverter
              </button>
              <button className="btn btn-sm" onClick={() => injectFault("WEATHER_TIMEOUT")} disabled={loading}>
                Simulate Weather Timeout
              </button>
              <button className="btn btn-sm" onClick={() => injectFault("METER_CONFLICT")} disabled={loading}>
                Inject Meter Conflict
              </button>
              <button className="btn btn-sm" onClick={() => injectFault("LOW_DIESEL")} disabled={loading}>
                Low Diesel Reserve
              </button>
            </div>
          </div>
        </div>

        <div className="sidebar-section">
          <div style={{ fontSize: 11.5, color: "var(--muted)", padding: "0 2px" }}>
            Model: <strong style={{ color: "var(--ink)" }}>{llmStatus}</strong>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-sm" style={{ flex: 1 }} onClick={() => setShowKeyModal(true)}>
              <KeyRound size={12} /> API Key
            </button>
            <button className="btn btn-sm" style={{ flex: 1 }} onClick={resetScada}>
              <RefreshCw size={12} /> Reset
            </button>
          </div>
        </div>
      </aside>

      {/* MAIN WORKSPACE */}
      <div className="content-wrap">
        <header className="header-bar">
          <PhasePipeline incident={incident} loading={loading} scada={scada} />
          {incident?.incident_id && (
            <span className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>
              Session {incident.incident_id}
            </span>
          )}
        </header>

        {error && (
          <div style={{ padding: "9px 24px", background: "var(--red-bg)", borderBottom: "1px solid var(--red-border)", color: "var(--red)", fontSize: 12.5 }}>
            {error}
          </div>
        )}

        <main className="workspace">
          {/* VIEW 1: DISPATCH CONSOLE */}
          {activeNav === "console" && (
            <div className="console-grid">
              <div className="stack">
                {/* Incident Command Input */}
                <div className="panel">
                  <div className="panel-head">
                    <span className="panel-title">Incident Report</span>
                    <span className="panel-sub">Natural-language grid dispatch request</span>
                  </div>
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="Enter feeder trip, heatwave condition, or target duration..."
                  />
                  <div className="preset-row">
                    {PRESETS.map((p) => (
                      <button
                        key={p.id}
                        className={`preset-chip ${selectedPreset === p.id ? "active" : ""}`}
                        onClick={() => {
                          setSelectedPreset(p.id);
                          setPrompt(p.prompt);
                          setScadaPreset(p.scada_preset);
                          setSimWeatherFailure(p.sim_wx);
                        }}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12, gap: 10, flexWrap: "wrap" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--ink-secondary)", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={simWeatherFailure}
                        onChange={(e) => setSimWeatherFailure(e.target.checked)}
                      />
                      Simulate weather API timeout
                    </label>
                    <button className="btn btn-primary" onClick={launchIncident} disabled={loading}>
                      <Play size={13} /> {loading ? "Running Triage..." : "Run Triage"}
                    </button>
                  </div>
                </div>

                {/* Clarification Card */}
                {incident?.needs_clarification && (
                  <div className="panel panel-warn">
                    <div className="panel-head">
                      <span className="panel-title">Clarifying Questions Required</span>
                      <span className="tag tag-amber">Intake Paused</span>
                    </div>
                    <p style={{ margin: "0 0 12px", fontSize: 12.5, color: "var(--ink-secondary)" }}>
                      The request is missing required operating constraints. Confirm the parameters below to continue:
                    </p>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
                      <div>
                        <div style={{ fontWeight: 500, marginBottom: 4 }}>Stabilization horizon</div>
                        <div style={{ display: "flex", gap: 6 }}>
                          {[4, 6, 8].map((h) => (
                            <button
                              key={h}
                              className={`btn btn-sm ${clarifyAnswers.horizon_hours === h ? "btn-primary" : ""}`}
                              onClick={() => setClarifyAnswers((a) => ({ ...a, horizon_hours: h }))}
                            >
                              {h} hours
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 500, marginBottom: 4 }}>Residential Block C (FEEDER-C1)</div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            className={`btn btn-sm ${clarifyAnswers.protect_residential_block_c ? "btn-primary" : ""}`}
                            onClick={() => setClarifyAnswers((a) => ({ ...a, protect_residential_block_c: true }))}
                          >
                            Keep 95 kW eco-cooling
                          </button>
                          <button
                            className={`btn btn-sm ${!clarifyAnswers.protect_residential_block_c ? "btn-primary" : ""}`}
                            onClick={() => setClarifyAnswers((a) => ({ ...a, protect_residential_block_c: false }))}
                          >
                            Allow curtailment
                          </button>
                        </div>
                      </div>
                      <div>
                        <div style={{ fontWeight: 500, marginBottom: 4 }}>EV Fleet V2G emergency export</div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            className={`btn btn-sm ${clarifyAnswers.allow_v2g ? "btn-primary" : ""}`}
                            onClick={() => setClarifyAnswers((a) => ({ ...a, allow_v2g: true }))}
                          >
                            Permit up to 100 kW
                          </button>
                          <button
                            className={`btn btn-sm ${!clarifyAnswers.allow_v2g ? "btn-primary" : ""}`}
                            onClick={() => setClarifyAnswers((a) => ({ ...a, allow_v2g: false }))}
                          >
                            Do not use V2G
                          </button>
                        </div>
                      </div>
                      <div style={{ marginTop: 4 }}>
                        <button className="btn btn-amber" onClick={submitClarifications} disabled={loading}>
                          Confirm Constraints & Plan
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Operator HITL Review */}
                {incident?.hitl_pending && (
                  <div className="panel panel-warn">
                    <div className="panel-head">
                      <span className="panel-title">Operator Authorization Required</span>
                      <span className="tag tag-amber">HITL Gate</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", marginBottom: 10 }}>
                      <strong>Compliance Summary:</strong> {audit.summary}
                      {audit.warnings?.length > 0 && (
                        <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                          {audit.warnings.map((w, i) => <li key={i}>{w}</li>)}
                        </ul>
                      )}
                    </div>

                    {plan.feeder_commands && (
                      <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden", marginBottom: 10 }}>
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Feeder</th>
                              <th>Proposed Action</th>
                              <th>Allocated</th>
                            </tr>
                          </thead>
                          <tbody>
                            {Object.entries(plan.feeder_commands).map(([fid, cmd]) => (
                              <tr key={fid}>
                                <td className="mono" style={{ fontWeight: 600 }}>{fid}</td>
                                <td>{cmd.breaker_status}</td>
                                <td className="mono">{cmd.allocated_kw} / {cmd.base_demand_kw} kW</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <input
                      type="text"
                      value={hitlFeedback}
                      onChange={(e) => setHitlFeedback(e.target.value)}
                      placeholder="Optional operator directive (e.g., Disable V2G and shed Block C)..."
                      style={{ marginBottom: 10 }}
                    />
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button className="btn btn-green" onClick={() => submitHitl("APPROVE")} disabled={loading}>
                        <ShieldCheck size={14} /> Approve & Execute
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => submitHitl("MODIFY", { allow_v2g: !incident.allow_v2g })}
                        disabled={loading}
                      >
                        {incident.allow_v2g ? "Disable V2G & Replan" : "Enable V2G & Replan"}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => submitHitl("MODIFY", { protect_residential_block_c: !incident.protect_residential_block_c })}
                        disabled={loading}
                      >
                        {incident.protect_residential_block_c ? "Allow Shed Block C" : "Protect Block C"}
                      </button>
                      <button className="btn btn-red btn-sm" onClick={() => submitHitl("REJECT")} disabled={loading}>
                        Reject
                      </button>
                    </div>
                  </div>
                )}

                {/* Dispatched Output Card */}
                {incident?.phase === "COMPLETED" && incident?.generated_docs?.pdf_filename && (
                  <div className="panel panel-success">
                    <div className="panel-head">
                      <span className="panel-title">
                        <CheckCircle2 size={15} color="#047857" /> Switching Order Committed
                      </span>
                      <span className="tag tag-green">SCADA Updated</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", whiteSpace: "pre-wrap", marginBottom: 12 }}>
                      {incident.advisories}
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <a
                        className="btn btn-green btn-sm"
                        href={`/api/reports/${incident.generated_docs.pdf_filename}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Download size={13} /> Switching Order (PDF)
                      </a>
                      <a
                        className="btn btn-sm"
                        href={`/api/reports/${incident.generated_docs.markdown_filename}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Download size={13} /> Audit Log (Markdown)
                      </a>
                    </div>
                  </div>
                )}

                {/* Agent Collaboration Timeline */}
                <div className="panel">
                  <div className="panel-head">
                    <span className="panel-title">Agent Execution Log</span>
                    <button className="btn btn-sm" onClick={() => setActiveNav("plan")}>
                      <Activity size={12} /> View Graph & Tools
                    </button>
                  </div>
                  {(!incident?.agent_messages || incident.agent_messages.length === 0) ? (
                    <div className="empty-state">
                      Submit an incident above to observe task planning, tool calls, compliance vetoes, and operator gating.
                    </div>
                  ) : (
                    <div className="feed-list">
                      {incident.agent_messages.map((m) => (
                        <div key={m.id} className="feed-item">
                          <div className="feed-head">
                            <div>
                              <span className="feed-actor">{ROLE_LABELS[m.from_agent] || m.from_agent}</span>
                              <span style={{ color: "var(--muted)" }}> → {ROLE_LABELS[m.to_agent] || m.to_agent}</span>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <span className={`tag ${MSG_TAG[m.msg_type] || ""}`}>{m.msg_type}</span>
                              <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>{m.timestamp}</span>
                            </div>
                          </div>
                          <div className="feed-body">{m.content}</div>
                          {m.citations?.length > 0 && (
                            <div>
                              {m.citations.map((c, idx) => (
                                <button key={idx} className="cite-link mono" onClick={() => jumpToCitation(c)}>
                                  <BookOpen size={10} /> {c}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: POWER FORECAST & LIVE SUBSTATION STATE */}
              <div className="stack">
                <div className="panel">
                  <div className="panel-head">
                    <span className="panel-title">Dispatch Forecast</span>
                    {summary.t2_peak_kw !== undefined && (
                      <span className="mono" style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                        {summary.slot0_served_kw} / {summary.total_base_demand_kw} kW served
                      </span>
                    )}
                  </div>
                  <PowerChart schedule={schedule} baseDemandKw={summary.total_base_demand_kw || 820} />
                  {summary.t2_peak_kw !== undefined && (
                    <div className="metric-row" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 12 }}>
                      <div className="metric-cell">
                        <div className="metric-label">T2 Slot-0 / Thermal Cap</div>
                        <div className="metric-val mono">
                          {schedule[0]?.t2_kw ?? summary.t2_peak_kw} / {summary.t2_derated_limit_kw} kW
                        </div>
                      </div>
                      <div className="metric-cell">
                        <div className="metric-label">Tier-1 Unserved</div>
                        <div className="metric-val mono" style={{ color: summary.tier1_unserved_kwh === 0 ? "var(--green)" : "var(--red)" }}>
                          {summary.tier1_unserved_kwh} kWh
                        </div>
                      </div>
                      <div className="metric-cell">
                        <div className="metric-label">End SoC (B1 / B2)</div>
                        <div className="metric-val mono">{summary.bess1_end_soc_pct}% / {summary.bess2_end_soc_pct}%</div>
                      </div>
                      <div className="metric-cell">
                        <div className="metric-label">Diesel / EV V2G</div>
                        <div className="metric-val mono">{summary.diesel_fuel_used_liters} L / {summary.v2g_kwh_total} kWh</div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-head">
                    <span className="panel-title">Substation SCADA State</span>
                    <span className="panel-sub">Live SQLite telemetry</span>
                  </div>
                  <MicrogridPanel scada={scada} />
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: PLAN & TOOL TRACE */}
          {activeNav === "plan" && (
            <div className="stack">
              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">Dynamic Task Dependency Graph</span>
                  {incident && (
                    <span className="tag tag-indigo">
                      {incident.task_dag?.length || 0} tasks · {incident.iteration_count || 0} cycle(s)
                    </span>
                  )}
                </div>
                <TaskDagPanel tasks={incident?.task_dag || []} />
              </div>

              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">Tool Invocation Trace</span>
                  <span className="panel-sub">SCADA queries, weather API calls, RAG lookups, LP solver & PDF export</span>
                </div>
                {(!incident?.tool_traces || incident.tool_traces.length === 0) ? (
                  <div className="empty-state">No tool calls recorded yet. Run an incident in the Dispatch Console.</div>
                ) : (
                  <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Agent</th>
                          <th>Tool</th>
                          <th>Status</th>
                          <th>Arguments</th>
                          <th>Result Summary</th>
                        </tr>
                      </thead>
                      <tbody>
                        {incident.tool_traces.map((t) => (
                          <tr key={t.id}>
                            <td className="mono" style={{ fontSize: 11 }}>{t.timestamp}</td>
                            <td style={{ fontWeight: 500 }}>{ROLE_LABELS[t.agent] || t.agent}</td>
                            <td className="mono" style={{ fontSize: 11.5 }}>{t.tool_name}</td>
                            <td>
                              <span className={`tag ${t.status === "OK" ? "tag-green" : t.status === "FALLBACK" ? "tag-amber" : "tag-red"}`}>
                                {t.status}
                              </span>
                            </td>
                            <td className="mono" style={{ fontSize: 11, maxWidth: 200 }}>{JSON.stringify(t.inputs)}</td>
                            <td style={{ fontSize: 12 }}>{t.summary}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 3: GRID & FORECAST */}
          {activeNav === "grid" && (
            <div className="console-grid">
              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">Hourly Power Dispatch Schedule</span>
                </div>
                {schedule.length === 0 ? (
                  <div className="empty-state">No optimization schedule computed yet.</div>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="data-table mono" style={{ fontSize: 11.5 }}>
                      <thead>
                        <tr>
                          <th>Slot</th>
                          <th>Temp</th>
                          <th>PV</th>
                          <th>T2 / Cap</th>
                          <th>BESS-1</th>
                          <th>BESS-2</th>
                          <th>DG-1</th>
                          <th>V2G</th>
                          <th>Served</th>
                          <th>Shed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {schedule.map((s) => (
                          <tr key={s.slot}>
                            <td>H+{s.slot} ({String(s.hour_of_day).padStart(2, "0")}:00)</td>
                            <td>{s.ambient_temp_c}°C</td>
                            <td>{s.pv_kw}</td>
                            <td>{s.t2_kw} / {s.t2_limit_kw}</td>
                            <td>{s.bess1_kw} ({s.bess1_soc_end_pct}%)</td>
                            <td>{s.bess2_kw} ({s.bess2_soc_end_pct}%)</td>
                            <td>{s.dg1_kw}</td>
                            <td>{s.v2g_kw}</td>
                            <td style={{ color: "var(--green)", fontWeight: 600 }}>{s.total_served_load_kw}</td>
                            <td style={{ color: s.total_shed_kw > 0 ? "var(--amber)" : "inherit" }}>{s.total_shed_kw}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div style={{ marginTop: 18 }}>
                  <PowerChart schedule={schedule} baseDemandKw={summary.total_base_demand_kw || 820} />
                </div>
              </div>

              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">Feeder Breakers & Asset Telemetry</span>
                </div>
                <MicrogridPanel scada={scada} />
              </div>
            </div>
          )}

          {/* VIEW 4: SOP REGULATIONS (RAG) */}
          {activeNav === "rag" && (
            <div className="stack">
              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">SOP Knowledge Base Search (Hybrid BM25 + TF-IDF)</span>
                  <span className="panel-sub">{kbDocs.length} documents · {health?.kb_chunks || 17} indexed sections</span>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    value={kbQuery}
                    onChange={(e) => setKbQuery(e.target.value)}
                    placeholder="Search municipal priority codes, thermal derating limits, diesel curfews..."
                    onKeyDown={(e) => e.key === "Enter" && searchKnowledgeBase()}
                  />
                  <button className="btn btn-primary" onClick={() => searchKnowledgeBase()}>
                    <Search size={13} /> Search
                  </button>
                </div>

                {kbSearchResults.length > 0 && (
                  <div className="feed-list" style={{ marginTop: 14 }}>
                    {kbSearchResults.map((c) => (
                      <div key={c.chunk_id} className="feed-item">
                        <div className="feed-head">
                          <span className="tag tag-blue mono">{c.citation}</span>
                          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                            Combined {c.score} (BM25 {c.bm25_score} · Vector {c.cosine_score})
                          </span>
                        </div>
                        <div className="feed-body" style={{ fontSize: 12.5 }}>{c.content}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">
                    {incident?.rag_citations?.length
                      ? `Citations Retrieved in ${incident.incident_id}`
                      : "Indexed Policy & Engineering Manuals"}
                  </span>
                </div>
                {(incident?.rag_citations || []).length === 0 ? (
                  <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Document</th>
                          <th>Title</th>
                          <th>Sections</th>
                        </tr>
                      </thead>
                      <tbody>
                        {kbDocs.map((d) => (
                          <tr key={d.doc_id}>
                            <td className="mono" style={{ fontWeight: 600 }}>{d.doc_id}</td>
                            <td>{d.title}</td>
                            <td className="mono">{d.chunk_count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="feed-list">
                    {incident.rag_citations.map((c) => (
                      <div
                        key={c.chunk_id}
                        className="feed-item"
                        style={
                          highlightedCitation && c.citation === highlightedCitation
                            ? { background: "#eff6ff", padding: "10px 12px", borderRadius: 6 }
                            : {}
                        }
                      >
                        <div className="feed-head">
                          <span className="tag tag-blue mono">{c.citation}</span>
                          <span className="mono" style={{ fontSize: 11, color: "var(--muted)" }}>
                            Score {c.score} (BM25 {c.bm25_score} · Vector {c.cosine_score})
                          </span>
                        </div>
                        <div className="feed-body" style={{ fontSize: 12.5 }}>{c.content}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 5: EVALUATION SUITE */}
          {activeNav === "eval" && (
            <div className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">5-Scenario Agentic Evaluation Suite</div>
                  <div className="panel-sub">
                    Tests incomplete intake, thermal veto replanning, weather API failure recovery, conflicting meters + HITL edit, and mid-run BESS-2 fault.
                  </div>
                </div>
                <button className="btn btn-primary" onClick={runEvalSuite} disabled={evalRunning}>
                  <Play size={13} /> {evalRunning ? "Running Suite..." : "Run All 5 Scenarios"}
                </button>
              </div>

              {!evalReport && !evalRunning && (
                <div className="empty-state">
                  Click "Run All 5 Scenarios" to execute the full automated evaluation harness and inspect pass/fail metrics.
                </div>
              )}

              {evalReport && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ marginBottom: 12 }}>
                    <span className="tag tag-green">
                      Passed {evalReport.passed}/{evalReport.total} ({evalReport.pass_rate_pct}%)
                    </span>
                  </div>
                  <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Scenario</th>
                          <th>Capability Tested</th>
                          <th>Result</th>
                          <th>Cycles</th>
                          <th>Veto</th>
                          <th>Fallback</th>
                          <th>T2 Peak</th>
                          <th>Tier-1 Loss</th>
                          <th>Runtime</th>
                        </tr>
                      </thead>
                      <tbody>
                        {evalReport.results.map((r) => (
                          <tr key={r.scenario_id}>
                            <td style={{ fontWeight: 600 }}>{r.name}</td>
                            <td>{r.category}</td>
                            <td>
                              <span className={`tag ${r.passed ? "tag-green" : "tag-red"}`}>
                                {r.passed ? "PASS" : "FAIL"}
                              </span>
                            </td>
                            <td className="mono">{r.iterations}</td>
                            <td>{r.veto_triggered ? "Yes" : "No"}</td>
                            <td>{r.fallback_triggered ? "Yes" : "No"}</td>
                            <td className="mono">{r.t2_peak_kw} kW</td>
                            <td className="mono">{r.tier1_unserved_kwh} kWh</td>
                            <td className="mono">{r.elapsed_ms} ms</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* MODEL & API KEY MODAL */}
      {showKeyModal && (
        <div className="modal-backdrop" onClick={() => setShowKeyModal(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-head">
              <span className="panel-title">Model & API Key Configuration</span>
            </div>
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 0 }}>
              Leave blank to use the default <code>openai/gpt-oss-120b</code> from <code>backend/.env</code>. Provide an API key to use any Groq model or OpenAI-compatible provider (kept in browser memory only).
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 4 }}>API Key</div>
                <input
                  type="password"
                  value={runtimeApiKey}
                  onChange={(e) => setRuntimeApiKey(e.target.value)}
                  placeholder="gsk_... or sk-... (blank = use backend/.env default)"
                />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 4 }}>Model ID (optional)</div>
                <input
                  type="text"
                  value={runtimeModel}
                  onChange={(e) => setRuntimeModel(e.target.value)}
                  placeholder="openai/gpt-oss-120b (or gpt-4o, llama-3.3-70b-versatile, etc.)"
                />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 4 }}>Base URL (optional for OpenAI-compatible providers)</div>
                <input
                  type="text"
                  value={runtimeBaseUrl}
                  onChange={(e) => setRuntimeBaseUrl(e.target.value)}
                  placeholder="Auto (Groq for gsk_, OpenAI for sk-) or https://openrouter.ai/api/v1"
                />
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 14 }}>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setRuntimeApiKey("");
                  setRuntimeModel("");
                  setRuntimeBaseUrl("");
                }}
              >
                Reset to Default
              </button>
              <button className="btn btn-primary" onClick={() => setShowKeyModal(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
