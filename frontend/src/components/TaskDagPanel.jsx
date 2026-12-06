import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  GitBranch,
  List,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";

const STATUS_META = {
  done: { label: "DONE", cls: "badge-emerald", stroke: "#10b981", fill: "rgba(16,185,129,0.12)", Icon: CheckCircle2 },
  in_progress: { label: "RUNNING", cls: "badge-cyan", stroke: "#22d3ee", fill: "rgba(34,211,238,0.14)", Icon: Clock },
  waiting_hitl: { label: "HITL GATE", cls: "badge-amber", stroke: "#f59e0b", fill: "rgba(245,158,11,0.16)", Icon: ShieldAlert },
  vetoed: { label: "VETOED", cls: "badge-rose", stroke: "#f43f5e", fill: "rgba(244,63,94,0.16)", Icon: AlertTriangle },
  replanned: { label: "REPLANNED", cls: "badge-violet", stroke: "#a78bfa", fill: "rgba(167,139,250,0.14)", Icon: RefreshCw },
  pending: { label: "PENDING", cls: "badge-slate", stroke: "#334155", fill: "rgba(15,23,42,0.8)", Icon: Clock },
};

export default function TaskDagPanel({ tasks = [] }) {
  const [viewMode, setViewMode] = useState("graph");
  const [selectedId, setSelectedId] = useState(null);

  const layout = useMemo(() => {
    if (!tasks || tasks.length === 0) return { nodes: [], edges: [], width: 600, height: 180 };

    const depthById = {};
    const getDepth = (id, seen = new Set()) => {
      if (depthById[id] !== undefined) return depthById[id];
      if (seen.has(id)) return 0;
      seen.add(id);
      const t = tasks.find((x) => x.id === id);
      if (!t || !t.depends_on || t.depends_on.length === 0) {
        depthById[id] = 0;
        return 0;
      }
      const d = 1 + Math.max(...t.depends_on.map((dep) => getDepth(dep, new Set(seen))));
      depthById[id] = d;
      return d;
    };

    tasks.forEach((t) => getDepth(t.id));
    const cols = {};
    tasks.forEach((t) => {
      const col = depthById[t.id] || 0;
      cols[col] = cols[col] || [];
      cols[col].push(t);
    });

    const colKeys = Object.keys(cols).map(Number).sort((a, b) => a - b);
    const maxRows = Math.max(1, ...colKeys.map((k) => cols[k].length));
    const nodeW = 132;
    const nodeH = 54;
    const gapX = 28;
    const gapY = 16;
    const padX = 14;
    const padY = 14;

    const pos = {};
    colKeys.forEach((cIdx, ci) => {
      const list = cols[cIdx];
      const totalColH = list.length * nodeH + (list.length - 1) * gapY;
      const fullH = maxRows * nodeH + (maxRows - 1) * gapY;
      const startY = padY + (fullH - totalColH) / 2;
      list.forEach((t, ri) => {
        pos[t.id] = {
          ...t,
          x: padX + ci * (nodeW + gapX),
          y: startY + ri * (nodeH + gapY),
          w: nodeW,
          h: nodeH,
        };
      });
    });

    const edges = [];
    tasks.forEach((t) => {
      (t.depends_on || []).forEach((dep) => {
        if (pos[dep] && pos[t.id]) {
          edges.push({
            from: pos[dep],
            to: pos[t.id],
            isReplan: t.id.includes("-R") || t.status === "replanned" || pos[dep].status === "vetoed",
          });
        }
      });
    });

    const width = Math.max(540, padX * 2 + colKeys.length * (nodeW + gapX) - gapX);
    const height = Math.max(150, padY * 2 + maxRows * (nodeH + gapY) - gapY);
    return { nodes: Object.values(pos), edges, width, height };
  }, [tasks]);

  const selectedTask = tasks.find((t) => t.id === selectedId) || null;

  if (!tasks || tasks.length === 0) {
    return (
      <div className="empty-box">
        Dynamic Task DAG will appear here once the Commander decomposes the incident into dependent tasks.
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>
          Click any task node to inspect dependencies & adaptation notes
        </span>
        <div style={{ display: "flex", gap: 4 }}>
          <button
            className={`btn btn-sm ${viewMode === "graph" ? "btn-primary" : ""}`}
            onClick={() => setViewMode("graph")}
          >
            <GitBranch size={12} /> Graph
          </button>
          <button
            className={`btn btn-sm ${viewMode === "list" ? "btn-primary" : ""}`}
            onClick={() => setViewMode("list")}
          >
            <List size={12} /> List
          </button>
        </div>
      </div>

      {viewMode === "graph" ? (
        <div className="dag-svg-wrap">
          <svg
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            style={{ width: "100%", minWidth: Math.min(layout.width, 540), height: "auto", display: "block" }}
          >
            <defs>
              <marker id="arrow-cyan" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#38bdf8" />
              </marker>
              <marker id="arrow-replan" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#a78bfa" />
              </marker>
            </defs>

            {layout.edges.map((e, i) => {
              const x1 = e.from.x + e.from.w;
              const y1 = e.from.y + e.from.h / 2;
              const x2 = e.to.x - 2;
              const y2 = e.to.y + e.to.h / 2;
              const mx = (x1 + x2) / 2;
              return (
                <path
                  key={i}
                  d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={e.isReplan ? "#a78bfa" : "#38bdf8"}
                  strokeWidth={e.isReplan ? "1.8" : "1.4"}
                  strokeDasharray={e.isReplan ? "4 3" : "none"}
                  markerEnd={e.isReplan ? "url(#arrow-replan)" : "url(#arrow-cyan)"}
                  opacity="0.82"
                />
              );
            })}

            {layout.nodes.map((n) => {
              const meta = STATUS_META[n.status] || STATUS_META.pending;
              const isSel = n.id === selectedId;
              const shortTitle = n.title.length > 21 ? n.title.slice(0, 20) + "…" : n.title;
              return (
                <g
                  key={n.id}
                  style={{ cursor: "pointer" }}
                  onClick={() => setSelectedId(isSel ? null : n.id)}
                >
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height={n.h}
                    rx="8"
                    fill={meta.fill}
                    stroke={isSel ? "#ffffff" : meta.stroke}
                    strokeWidth={isSel ? "2" : "1.3"}
                  />
                  <text x={n.x + 8} y={n.y + 15} fill="#67e8f9" fontSize="9.5" fontWeight="700" fontFamily="monospace">
                    {n.id}
                  </text>
                  <text x={n.x + n.w - 8} y={n.y + 15} textAnchor="end" fill="#cbd5e1" fontSize="8" fontWeight="700">
                    {meta.label}
                  </text>
                  <text x={n.x + 8} y={n.y + 31} fill="#f8fafc" fontSize="9.5" fontWeight="600">
                    {shortTitle}
                  </text>
                  <text x={n.x + 8} y={n.y + 44} fill="#94a3b8" fontSize="8">
                    {n.owner_agent}
                  </text>
                </g>
              );
            })}
          </svg>

          {selectedTask && (
            <div className="dag-inspector">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>
                  <span className="mono" style={{ color: "var(--cyan)" }}>{selectedTask.id}</span> — {selectedTask.title}
                </strong>
                <span className={`badge ${(STATUS_META[selectedTask.status] || STATUS_META.pending).cls}`}>
                  {(STATUS_META[selectedTask.status] || STATUS_META.pending).label}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
                Owner: {selectedTask.owner_agent} · Depends on: {selectedTask.depends_on?.length ? selectedTask.depends_on.join(", ") : "Root"}
                {selectedTask.notes ? ` · Note: ${selectedTask.notes}` : ""}
              </div>
            </div>
          )}
        </div>
      ) : (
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
      )}
    </div>
  );
}
