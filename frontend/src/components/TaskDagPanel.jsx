import React from "react";
import { CheckCircle2, Clock, AlertTriangle, RefreshCw, ShieldAlert } from "lucide-react";

const STATUS_META = {
  done: { label: "DONE", cls: "badge-emerald", Icon: CheckCircle2 },
  in_progress: { label: "RUNNING", cls: "badge-cyan", Icon: Clock },
  waiting_hitl: { label: "HITL GATE", cls: "badge-amber", Icon: ShieldAlert },
  vetoed: { label: "VETOED", cls: "badge-rose", Icon: AlertTriangle },
  replanned: { label: "REPLANNED", cls: "badge-violet", Icon: RefreshCw },
  pending: { label: "PENDING", cls: "badge-slate", Icon: Clock },
};

export default function TaskDagPanel({ tasks = [] }) {
  if (!tasks || tasks.length === 0) {
    return <div className="empty-box">Dynamic Task DAG will appear once Commander initializes the incident plan.</div>;
  }

  return (
    <div className="dag-list">
      {tasks.map((t) => {
        const meta = STATUS_META[t.status] || STATUS_META.pending;
        const Icon = meta.Icon;
        return (
          <div key={t.id} className={`dag-node dag-${t.status || "pending"}`}>
            <div className="dag-top">
              <div className="dag-id-wrap">
                <span className="dag-id mono">{t.id}</span>
                <span className="dag-owner">{t.owner_agent}</span>
              </div>
              <span className={`badge ${meta.cls}`}>
                <Icon size={12} /> {meta.label}
              </span>
            </div>
            <div className="dag-title">{t.title}</div>
            <div className="dag-meta">
              <span>Depends: {t.depends_on?.length ? t.depends_on.join(", ") : "Root"}</span>
              {t.notes && <span className="dag-note">{t.notes}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
