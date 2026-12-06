import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  FlaskConical,
  KeyRound,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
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
    label: "1. Ambiguous Outage (Clarifying Q&A)",
    sub: "Missing horizon & Block C policy -> interactive requirement clarification",
    prompt: "Feeder B just tripped near Oakridge Clinic. Stabilize the microgrid.",
    scada_preset: "HEATWAVE_41C",
    sim_wx: false,
  },
  {
    id: "S2",
    label: "2. 41°C Heatwave Thermal Veto Loop",
    sub: "Compliance catches SOP-02 T2 cap (520kW) -> Commander enables V2G replan",
    prompt: "Handle a 6-hour Feeder B heatwave constraint at 41C. Protect Residential Block C and allow EV V2G if required.",
    scada_preset: "HEATWAVE_41C",
    sim_wx: false,
  },
  {
    id: "S3",
    label: "3. Weather API Timeout + SOP-05 Fallback",
    sub: "Solar API returns HTTP 504 -> P10 conservative -35% PV baseline",
    prompt: "Stabilize Oakridge microgrid for 6 hours at 41C; protect Residential Block C and enable V2G if needed.",
    scada_preset: "HEATWAVE_41C",
    sim_wx: true,
  },
  {
    id: "S4",
    label: "4. Conflicting SCADA Meters (>10% Delta)",
    sub: "Bus 910kW vs Smart 760kW -> SOP-05 Sec.2.1 conservative scaling + HITL modify",
    prompt: "Resolve 6-hour grid constraint at 41C. Protect Block C initially and allow V2G.",
    scada_preset: "METER_CONFLICT",
    sim_wx: false,
  },
];

const AGENT_COLORS = {
  COMMANDER: "#38bdf8",
  GRID_ENGINEER: "#34d399",
  COMPLIANCE_AUDITOR: "#fb7185",
  HUMAN_OPERATOR: "#fbbf24",
  FIELD_DISPATCH: "#a78bfa",
};

export default function App() {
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
  const [centerTab, setCenterTab] = useState("bus");

  const [clarifyAnswers, setClarifyAnswers] = useState({
    horizon_hours: 6,
    protect_residential_block_c: true,
    allow_v2g: true,
  });
  const [hitlFeedback, setHitlFeedback] = useState("");
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [runtimeGroqKey, setRuntimeGroqKey] = useState("");
  const [showEvalModal, setShowEvalModal] = useState(false);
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
      setError("Backend unreachable on :8000 — start FastAPI server first.");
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
      if (runtimeGroqKey.trim()) {
        headers["X-Groq-Api-Key"] = runtimeGroqKey.trim();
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
    setCenterTab("rag");
  };

  const runEvalLab = async () => {
    setShowEvalModal(true);
    setEvalRunning(true);
    try {
      const res = await fetch("/api/eval/run?force_offline=true", { method: "POST" });
      if (res.ok) setEvalReport(await res.json());
    } finally {
      setEvalRunning(false);
    }
  };

  const llmBadge = incident?.llm_mode
    ? incident.llm_mode
    : health?.has_env_groq_key || runtimeGroqKey.trim()
      ? `GROQ (${health?.model || "openai/gpt-oss-120b"})`
      : "OFFLINE SIMULATOR (Set Groq Key)";

  const audit = incident?.compliance_audit || {};
  const plan = incident?.dispatch_plan || {};
  const summary = plan.summary || {};
  const schedule = plan.hourly_schedule || [];

  return (
    <div className="app-shell">
      {/* TOP BAR */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Zap size={18} />
          </div>
          <div>
            <h1>VoltGuard // Autonomous Microgrid Triage Commander</h1>
            <div className="brand-sub">
              LangGraph Multi-Agent Orchestrator · Hybrid BM25/TF-IDF RAG ({health?.kb_chunks || 17} SOP chunks) · HiGHS LP Optimizer · HITL Safety Gate
            </div>
          </div>
        </div>

        <div className="top-actions">
          <span className={`badge ${llmBadge.includes("GROQ") ? "badge-emerald" : "badge-amber"}`}>
            <Cpu size={12} /> {llmBadge}
          </span>
          {incident?.incident_id && (
            <span className="badge badge-slate mono">{incident.incident_id}</span>
          )}
          <button className="btn btn-sm" onClick={() => setShowKeyModal(true)}>
            <KeyRound size={13} /> Groq Key
          </button>
          <button className="btn btn-sm" onClick={runEvalLab}>
            <FlaskConical size={13} /> Evaluation Lab
          </button>
          <button className="btn btn-sm" onClick={resetScada}>
            <RefreshCw size={13} /> Reset SCADA
          </button>
        </div>
      </header>

      {/* LIVE 6-STAGE AGENTIC PIPELINE STEPPER */}
      <PhasePipeline incident={incident} loading={loading} scada={scada} />

      {error && (
        <div style={{ padding: "8px 18px", background: "rgba(225,29,72,0.16)", color: "#fda4af", fontSize: 12.5 }}>
          {error}
        </div>
      )}

      {/* MAIN 3-COLUMN CONTROL ROOM */}
      <main className="main-grid">
        {/* LEFT COLUMN: INCIDENT INTAKE, CLARIFICATIONS & FAULT INJECTOR */}
        <section className="col">
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Terminal size={14} /> Incident Command Intake</span>
            </div>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe the microgrid fault, heatwave, or triage objective..."
            />
            <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, marginTop: 8, color: "#cbd5e1", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={simWeatherFailure}
                onChange={(e) => setSimWeatherFailure(e.target.checked)}
              />
              Simulate Weather/Solar API Timeout (SOP-05 Test)
            </label>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button className="btn btn-primary" style={{ flex: 1 }} onClick={launchIncident} disabled={loading}>
                <Play size={13} /> {loading ? "Orchestrating Agents..." : "Launch Agent Triage"}
              </button>
            </div>

            <div style={{ marginTop: 12, fontSize: 10.5, color: "var(--muted)", fontWeight: 700, letterSpacing: "0.05em" }}>
              DEMO SCENARIO PRESETS
            </div>
            <div className="preset-grid">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  className={`preset-btn ${selectedPreset === p.id ? "preset-active" : ""}`}
                  onClick={() => {
                    setSelectedPreset(p.id);
                    setPrompt(p.prompt);
                    setScadaPreset(p.scada_preset);
                    setSimWeatherFailure(p.sim_wx);
                  }}
                >
                  <strong>{p.label}</strong>
                  <span>{p.sub}</span>
                </button>
              ))}
            </div>
          </div>

          {/* CLARIFYING QUESTIONS CARD */}
          {incident?.needs_clarification && (
            <div className="card card-highlight">
              <div className="card-header">
                <span className="card-title"><AlertTriangle size={14} color="#fbbf24" /> Clarification Needed</span>
                <span className="badge badge-amber">INTAKE PAUSED</span>
              </div>
              <div style={{ fontSize: 12, marginBottom: 9, color: "#fde68a" }}>
                Intake Analyzer detected missing operational constraints before optimization:
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 12 }}>
                <div>
                  <div style={{ marginBottom: 4, color: "#cbd5e1" }}>1. Target Stabilization Horizon:</div>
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
                  <div style={{ marginBottom: 4, color: "#cbd5e1" }}>2. Residential Block C (Senior Living):</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className={`btn btn-sm ${clarifyAnswers.protect_residential_block_c ? "btn-primary" : ""}`}
                      onClick={() => setClarifyAnswers((a) => ({ ...a, protect_residential_block_c: true }))}
                    >
                      Protect (95kW Eco)
                    </button>
                    <button
                      className={`btn btn-sm ${!clarifyAnswers.protect_residential_block_c ? "btn-primary" : ""}`}
                      onClick={() => setClarifyAnswers((a) => ({ ...a, protect_residential_block_c: false }))}
                    >
                      Allow Shed
                    </button>
                  </div>
                </div>
                <div>
                  <div style={{ marginBottom: 4, color: "#cbd5e1" }}>3. EV Fleet Depot V2G (up to 100kW):</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className={`btn btn-sm ${clarifyAnswers.allow_v2g ? "btn-primary" : ""}`}
                      onClick={() => setClarifyAnswers((a) => ({ ...a, allow_v2g: true }))}
                    >
                      Allow V2G
                    </button>
                    <button
                      className={`btn btn-sm ${!clarifyAnswers.allow_v2g ? "btn-primary" : ""}`}
                      onClick={() => setClarifyAnswers((a) => ({ ...a, allow_v2g: false }))}
                    >
                      Disable V2G
                    </button>
                  </div>
                </div>
                <button className="btn btn-amber" onClick={submitClarifications} disabled={loading}>
                  Confirm Parameters & Resume Planning
                </button>
              </div>
            </div>
          )}

          {/* LIVE FAULT / CHAOS INJECTOR */}
          <div className="card">
            <div className="card-header">
              <span className="card-title"><AlertTriangle size={14} color="#fb7185" /> Mid-Execution Chaos Injector</span>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 8 }}>
              Inject real disruptions into SQLite/APIs mid-incident to observe Commander DAG rewiring:
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
              <button className="btn btn-sm" onClick={() => injectFault("BESS2_FAULT")} disabled={loading}>
                Trip BESS-2 Inverter
              </button>
              <button className="btn btn-sm" onClick={() => injectFault("WEATHER_TIMEOUT")} disabled={loading}>
                Break Weather API
              </button>
              <button className="btn btn-sm" onClick={() => injectFault("METER_CONFLICT")} disabled={loading}>
                SCADA Meter Conflict
              </button>
              <button className="btn btn-sm" onClick={() => injectFault("LOW_DIESEL")} disabled={loading}>
                Low Diesel Warning
              </button>
            </div>
          </div>
        </section>

        {/* CENTER COLUMN: VISUAL TASK DAG + 4-TAB GLASS-BOX EXECUTION INSPECTOR */}
        <section className="col">
          <div className="card">
            <div className="card-header">
              <span className="card-title"><Activity size={14} /> Dynamic Task Dependency Graph (DAG)</span>
              {incident && (
                <span className="badge badge-violet">
                  Cycles: {incident.iteration_count || 0} · Tasks: {incident.task_dag?.length || 0}
                </span>
              )}
            </div>
            <TaskDagPanel tasks={incident?.task_dag || []} />
          </div>

          <div className="card" style={{ flex: 1 }}>
            <div className="tabs">
              <button className={`tab ${centerTab === "bus" ? "active" : ""}`} onClick={() => setCenterTab("bus")}>
                Agent Message Bus ({incident?.agent_messages?.length || 0})
              </button>
              <button className={`tab ${centerTab === "tools" ? "active" : ""}`} onClick={() => setCenterTab("tools")}>
                Tool Traces ({incident?.tool_traces?.length || 0})
              </button>
              <button className={`tab ${centerTab === "rag" ? "active" : ""}`} onClick={() => setCenterTab("rag")}>
                RAG & Knowledge Base ({incident?.rag_citations?.length || 0})
              </button>
              <button className={`tab ${centerTab === "schedule" ? "active" : ""}`} onClick={() => setCenterTab("schedule")}>
                Hourly Dispatch ({schedule.length}h)
              </button>
            </div>

            {centerTab === "bus" && (
              <div className="bus-list">
                {(!incident?.agent_messages || incident.agent_messages.length === 0) && (
                  <div className="empty-box">Launch an incident to watch live multi-agent negotiation, vetoes, and tool reasoning.</div>
                )}
                {(incident?.agent_messages || []).map((m) => (
                  <div key={m.id} className={`msg-card msg-${m.msg_type}`}>
                    <div className="msg-head">
                      <span>
                        <strong style={{ color: AGENT_COLORS[m.from_agent] || "#f8fafc" }}>{m.from_agent}</strong>
                        <span style={{ color: "var(--muted)" }}> → {m.to_agent}</span>
                      </span>
                      <span className="mono" style={{ color: "var(--muted)", fontSize: 10 }}>
                        {m.msg_type} · {m.timestamp}
                      </span>
                    </div>
                    <div className="msg-body">{m.content}</div>
                    {m.citations?.length > 0 && (
                      <div className="cit-row">
                        {m.citations.map((c, idx) => (
                          <button key={idx} className="cit-chip mono" onClick={() => jumpToCitation(c)} title="Inspect SOP clause">
                            <BookOpen size={10} /> {c}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {centerTab === "tools" && (
              <div className="bus-list">
                {(!incident?.tool_traces || incident.tool_traces.length === 0) && (
                  <div className="empty-box">Tool execution traces will stream here once agents invoke SCADA, Weather, RAG, and LP tools.</div>
                )}
                {(incident?.tool_traces || []).map((t) => (
                  <div key={t.id} className="msg-card">
                    <div className="msg-head">
                      <span className="mono" style={{ fontWeight: 700, color: "#67e8f9" }}>
                        {t.agent} :: {t.tool_name}()
                      </span>
                      <span className={`badge ${t.status === "OK" ? "badge-emerald" : t.status === "FALLBACK" ? "badge-amber" : "badge-rose"}`}>
                        {t.status}
                      </span>
                    </div>
                    <div className="msg-body">{t.summary}</div>
                    <div className="mono" style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                      Args: {JSON.stringify(t.inputs)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {centerTab === "rag" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {/* Live KB Query Bar */}
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    type="text"
                    value={kbQuery}
                    onChange={(e) => setKbQuery(e.target.value)}
                    placeholder="Query SOP Knowledge Base (BM25 + TF-IDF Hybrid)..."
                    onKeyDown={(e) => e.key === "Enter" && searchKnowledgeBase()}
                  />
                  <button className="btn btn-primary btn-sm" onClick={() => searchKnowledgeBase()}>
                    <Search size={13} /> Search
                  </button>
                </div>

                {kbSearchResults.length > 0 && (
                  <div style={{ padding: 8, background: "#070c17", border: "1px solid var(--border)", borderRadius: 8 }}>
                    <div style={{ fontSize: 10.5, color: "var(--cyan)", fontWeight: 700, marginBottom: 6 }}>
                      LIVE KB QUERY RESULTS
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 170, overflowY: "auto" }}>
                      {kbSearchResults.map((c) => (
                        <div key={c.chunk_id} className="msg-card" style={{ padding: 8 }}>
                          <div className="msg-head">
                            <span className="cit-chip mono">{c.citation}</span>
                            <span className="mono" style={{ fontSize: 10, color: "var(--muted)" }}>
                              Score {c.score} (BM25 {c.bm25_score} / Vec {c.cosine_score})
                            </span>
                          </div>
                          <div className="msg-body" style={{ fontSize: 11.5 }}>{c.content}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 700 }}>
                  INCIDENT RAG CITATIONS ({incident?.rag_citations?.length || 0}) · INDEXED SOP CORPUS ({kbDocs.length} DOCS)
                </div>
                <div className="bus-list" style={{ maxHeight: 300 }}>
                  {(incident?.rag_citations || []).length === 0 ? (
                    kbDocs.map((d) => (
                      <div key={d.doc_id} className="msg-card" style={{ padding: 8 }}>
                        <div className="msg-head">
                          <strong className="mono" style={{ color: "var(--cyan)" }}>{d.doc_id}</strong>
                          <span className="badge badge-slate">{d.chunk_count} sections</span>
                        </div>
                        <div style={{ fontSize: 12 }}>{d.title}</div>
                      </div>
                    ))
                  ) : (
                    (incident?.rag_citations || []).map((c) => (
                      <div
                        key={c.chunk_id}
                        className="msg-card"
                        style={
                          highlightedCitation && c.citation === highlightedCitation
                            ? { borderColor: "#22d3ee", boxShadow: "0 0 0 1px rgba(34,211,238,0.4)" }
                            : {}
                        }
                      >
                        <div className="msg-head">
                          <span className="cit-chip mono"><BookOpen size={10} /> {c.citation}</span>
                          <span className="mono" style={{ fontSize: 10.5, color: "var(--muted)" }}>
                            Fusion {c.score} (BM25 {c.bm25_score} / Vec {c.cosine_score})
                          </span>
                        </div>
                        <div className="msg-body" style={{ fontSize: 11.5 }}>{c.content}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {centerTab === "schedule" && (
              <div style={{ overflowX: "auto", maxHeight: 440, overflowY: "auto" }}>
                {schedule.length === 0 ? (
                  <div className="empty-box">No dispatch schedule computed yet.</div>
                ) : (
                  <table className="eval-table mono">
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
                          <td style={{ color: s.v2g_kw > 0 ? "#c4b5fd" : "inherit" }}>{s.v2g_kw}</td>
                          <td style={{ color: "#6ee7b7" }}>{s.total_served_load_kw}</td>
                          <td style={{ color: s.total_shed_kw > 0 ? "#fcd34d" : "inherit" }}>{s.total_shed_kw}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: HITL GATE, POWER DISPATCH CHART & LIVE SCADA */}
        <section className="col">
          {/* HITL AUTHORIZATION GATE */}
          {incident?.hitl_pending && (
            <div className="card card-highlight">
              <div className="card-header">
                <span className="card-title"><ShieldAlert size={15} color="#fbbf24" /> Operator HITL Authorization Gate</span>
                <span className="badge badge-amber">APPROVAL REQUIRED</span>
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.45, marginBottom: 8 }}>
                <strong>Compliance Verdict:</strong> {audit.summary}
                {audit.warnings?.length > 0 && (
                  <ul style={{ margin: "6px 0 0 16px", padding: 0, color: "#fde68a" }}>
                    {audit.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                )}
              </div>

              {/* Proposed immediate breaker cuts preview */}
              {plan.feeder_commands && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
                  {Object.entries(plan.feeder_commands).map(([fid, cmd]) => (
                    <span
                      key={fid}
                      className={`badge ${
                        cmd.breaker_status === "CLOSED"
                          ? "badge-emerald"
                          : cmd.breaker_status === "V2G_EXPORT"
                            ? "badge-violet"
                            : cmd.breaker_status === "ECO_THROTTLED"
                              ? "badge-amber"
                              : "badge-rose"
                      } mono`}
                    >
                      {fid}: {cmd.breaker_status} ({cmd.allocated_kw}kW)
                    </span>
                  ))}
                </div>
              )}

              <input
                type="text"
                value={hitlFeedback}
                onChange={(e) => setHitlFeedback(e.target.value)}
                placeholder="Optional directive (e.g., 'Disable V2G and shed Block C')..."
                style={{ marginBottom: 8 }}
              />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn btn-emerald" style={{ flex: 1 }} onClick={() => submitHitl("APPROVE")} disabled={loading}>
                  <ShieldCheck size={14} /> Approve & Commit
                </button>
                <button
                  className="btn btn-amber btn-sm"
                  onClick={() => submitHitl("MODIFY", { allow_v2g: !incident.allow_v2g })}
                  disabled={loading}
                >
                  Toggle V2G & Replan
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    submitHitl("MODIFY", {
                      protect_residential_block_c: !incident.protect_residential_block_c,
                    })
                  }
                  disabled={loading}
                >
                  Toggle Block C
                </button>
                <button className="btn btn-rose btn-sm" onClick={() => submitHitl("REJECT")} disabled={loading}>
                  Reject
                </button>
              </div>
            </div>
          )}

          {/* COMPLETED SWITCHING ORDER BANNER */}
          {incident?.phase === "COMPLETED" && incident?.generated_docs?.pdf_filename && (
            <div className="card card-success">
              <div className="card-header">
                <span className="card-title"><CheckCircle2 size={15} color="#34d399" /> Switching Order Executed</span>
                <span className="badge badge-emerald">SCADA COMMITTED</span>
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.45, whiteSpace: "pre-wrap", marginBottom: 10 }}>
                {incident.advisories}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <a
                  className="btn btn-emerald btn-sm"
                  href={`/api/reports/${incident.generated_docs.pdf_filename}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download size={13} /> Switching Order PDF
                </a>
                <a
                  className="btn btn-sm"
                  href={`/api/reports/${incident.generated_docs.markdown_filename}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Download size={13} /> Markdown Audit
                </a>
              </div>
            </div>
          )}

          {/* POWER DISPATCH & BESS SOC CHART */}
          <div className="card">
            <div className="card-header">
              <span className="card-title">Power Dispatch & BESS SoC Forecast</span>
              {summary.t2_peak_kw !== undefined && (
                <span className="mono" style={{ fontSize: 11, color: "#67e8f9" }}>
                  Served: {summary.slot0_served_kw}/{summary.total_base_demand_kw} kW
                </span>
              )}
            </div>
            <PowerChart schedule={schedule} baseDemandKw={summary.total_base_demand_kw || 820} />
            {summary.t2_peak_kw !== undefined && (
              <div className="kpi-grid" style={{ marginTop: 10 }}>
                <div className="kpi-box">
                  <div className="kpi-label">T2 Slot-0 / Thermal Limit</div>
                  <div className="kpi-val mono">
                    {schedule[0]?.t2_kw ?? summary.t2_peak_kw} / {summary.t2_derated_limit_kw} kW
                  </div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Tier-1 Unserved Energy</div>
                  <div className="kpi-val mono" style={{ color: summary.tier1_unserved_kwh === 0 ? "#34d399" : "#fb7185" }}>
                    {summary.tier1_unserved_kwh} kWh
                  </div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">BESS End SoC (B1 / B2)</div>
                  <div className="kpi-val mono">{summary.bess1_end_soc_pct}% / {summary.bess2_end_soc_pct}%</div>
                </div>
                <div className="kpi-box">
                  <div className="kpi-label">Diesel Used / EV V2G</div>
                  <div className="kpi-val mono">{summary.diesel_fuel_used_liters}L / {summary.v2g_kwh_total} kWh</div>
                </div>
              </div>
            )}
          </div>

          {/* LIVE SCADA BREAKER & ASSET PANEL */}
          <div className="card">
            <div className="card-header">
              <span className="card-title">Live SCADA Breaker & Asset Matrix</span>
              <span className="badge badge-cyan">SQLITE LIVE</span>
            </div>
            <MicrogridPanel scada={scada} />
          </div>
        </section>
      </main>

      {/* GROQ KEY MODAL (IN-MEMORY ONLY) */}
      {showKeyModal && (
        <div className="modal-backdrop" onClick={() => setShowKeyModal(false)}>
          <div className="modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <span className="card-title"><KeyRound size={14} /> Groq API Key (openai/gpt-oss-120b)</span>
            </div>
            <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0 }}>
              Optional runtime override kept only in browser memory and forwarded via <code>X-Groq-Api-Key</code> header. Or configure <code>GROQ_API_KEY</code> in <code>backend/.env</code>.
            </p>
            <input
              type="password"
              value={runtimeGroqKey}
              onChange={(e) => setRuntimeGroqKey(e.target.value)}
              placeholder="gsk_..."
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button className="btn btn-primary" onClick={() => setShowKeyModal(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* EVALUATION LAB MODAL */}
      {showEvalModal && (
        <div className="modal-backdrop" onClick={() => setShowEvalModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <span className="card-title"><FlaskConical size={15} /> VoltGuard 5-Scenario Agentic Evaluation Suite</span>
              <button className="btn btn-sm" onClick={() => setShowEvalModal(false)}>Close</button>
            </div>
            {evalRunning && <div className="empty-box">Running all 5 agentic stress-test scenarios...</div>}
            {!evalRunning && evalReport && (
              <div>
                <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
                  <span className="badge badge-emerald">
                    Passed: {evalReport.passed}/{evalReport.total} ({evalReport.pass_rate_pct}%)
                  </span>
                </div>
                <table className="eval-table">
                  <thead>
                    <tr>
                      <th>Scenario</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Iters</th>
                      <th>Veto</th>
                      <th>Fallback</th>
                      <th>T2 Peak</th>
                      <th>T1 Loss</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evalReport.results.map((r) => (
                      <tr key={r.scenario_id}>
                        <td><strong>{r.name}</strong></td>
                        <td>{r.category}</td>
                        <td>
                          <span className={`badge ${r.passed ? "badge-emerald" : "badge-rose"}`}>
                            {r.passed ? "PASS" : "FAIL"}
                          </span>
                        </td>
                        <td>{r.iterations}</td>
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
            )}
          </div>
        </div>
      )}
    </div>
  );
}
