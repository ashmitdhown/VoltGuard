import React from "react";
import { AlertTriangle } from "lucide-react";

const STAGES = [
  { key: "INTAKE", label: "Intake" },
  { key: "PLANNING", label: "Planning" },
  { key: "ENGINEERING", label: "Optimization" },
  { key: "COMPLIANCE_AUDIT", label: "Compliance Audit" },
  { key: "HITL_GATE", label: "Operator Review" },
  { key: "COMPLETED", label: "Dispatched" },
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
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", width: "100%" }}>
      <div className="stepper">
        {STAGES.map((st, idx) => {
          const isDone = activeIdx > idx || phase === "COMPLETED";
          const isCurrent = activeIdx === idx && phase !== "COMPLETED";
          const isWarn = isCurrent && (phase === "CLARIFICATION_REQUIRED" || phase === "HITL_GATE" || phase === "REPLANNING");
          return (
            <span
              key={st.key}
              className={`step-pill ${isDone ? "step-done" : ""} ${isCurrent ? (isWarn ? "step-warn" : "step-active") : ""}`}
            >
              <span>{idx + 1}.</span>
              <span>{st.label}</span>
            </span>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        {incident?.iteration_count > 1 && (
          <span className="tag tag-indigo">Replan cycles: {incident.iteration_count}</span>
        )}
        {faulted.length > 0 && (
          <span className="tag tag-red">
            <AlertTriangle size={11} /> Asset fault: {faulted.join(", ")}
          </span>
        )}
        {sensorConflict && (
          <span className="tag tag-amber">
            <AlertTriangle size={11} /> Meter delta {diag.discrepancy_pct}%
          </span>
        )}
        {degradedWx && (
          <span className="tag tag-amber">
            <AlertTriangle size={11} /> Degraded PV (-35%)
          </span>
        )}
      </div>
    </div>
  );
}
