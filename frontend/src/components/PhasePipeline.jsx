import React from "react";
import {
  ClipboardList,
  GitBranch,
  Cpu,
  Scale,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";

const STAGES = [
  { key: "INTAKE", label: "1. Intake & Ambiguity", Icon: ClipboardList },
  { key: "PLANNING", label: "2. Commander DAG", Icon: GitBranch },
  { key: "ENGINEERING", label: "3. Grid & LP Tools", Icon: Cpu },
  { key: "COMPLIANCE_AUDIT", label: "4. Compliance RAG", Icon: Scale },
  { key: "HITL_GATE", label: "5. HITL Gate", Icon: ShieldAlert },
  { key: "COMPLETED", label: "6. Dispatch & PDF", Icon: CheckCircle2 },
];

const PHASE_INDEX = {
  INTAKE: 0,
  CLARIFICATION_REQUIRED: 0,
  PLANNING: 1,
  REPLANNING: 1,
  ENGINEERING: 2,
  COMPLIANCE_AUDIT: 3,
  HITL_GATE: 4,
  DISPATCHING: 5,
  COMPLETED: 5,
};

export default function PhasePipeline({ incident, loading, scada }) {
  const phase = incident?.phase || (loading ? "PLANNING" : null);
  const activeIdx = phase ? (PHASE_INDEX[phase] ?? 0) : -1;
  const diag = scada?.diagnostics || incident?.scada_snapshot?.diagnostics || {};
  const faulted = diag.faulted_assets || [];
  const sensorConflict = diag.sensor_conflict;
  const degradedWx = incident?.weather_forecast?.status === "DEGRADED_FORECAST";

  return (
    <div className="pipeline-bar">
      <div className="pipeline-steps">
        {STAGES.map((st, idx) => {
          const Icon = st.Icon;
          const isDone = activeIdx > idx || phase === "COMPLETED";
          const isCurrent = activeIdx === idx && phase !== "COMPLETED";
          const isWarn = isCurrent && (phase === "CLARIFICATION_REQUIRED" || phase === "HITL_GATE" || phase === "REPLANNING");
          return (
            <React.Fragment key={st.key}>
              <div
                className={`pipe-step ${isDone ? "pipe-done" : ""} ${isCurrent ? "pipe-active" : ""} ${isWarn ? "pipe-warn" : ""}`}
              >
                <Icon size={13} />
                <span>{st.label}</span>
              </div>
              {idx < STAGES.length - 1 && <div className={`pipe-conn ${isDone ? "pipe-conn-done" : ""}`} />}
            </React.Fragment>
          );
        })}
      </div>

      <div className="pipeline-alerts">
        {incident?.iteration_count > 1 && (
          <span className="badge badge-violet">
            Replan Cycles: {incident.iteration_count}
          </span>
        )}
        {faulted.length > 0 && (
          <span className="badge badge-rose">
            <AlertTriangle size={11} /> Asset Fault: {faulted.join(", ")}
          </span>
        )}
        {sensorConflict && (
          <span className="badge badge-amber">
            <AlertTriangle size={11} /> Meter Conflict ({diag.discrepancy_pct}%)
          </span>
        )}
        {degradedWx && (
          <span className="badge badge-amber">
            <AlertTriangle size={11} /> DEGRADED PV (-35%)
          </span>
        )}
      </div>
    </div>
  );
}
