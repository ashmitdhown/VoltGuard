import React, { useMemo, useState } from "react";
import { GitBranch, List } from "lucide-react";

const STATUS_STYLE = {
  done: { label: "Done", tag: "tag-green", stroke: "#059669", fill: "#ecfdf5" },
  in_progress: { label: "Running", tag: "tag-blue", stroke: "#1d4ed8", fill: "#eff6ff" },
  waiting_hitl: { label: "Awaiting Sign-off", tag: "tag-amber", stroke: "#d97706", fill: "#fffbeb" },
  vetoed: { label: "Vetoed", tag: "tag-red", stroke: "#be123c", fill: "#fff1f2" },
  replanned: { label: "Replanned", tag: "tag-indigo", stroke: "#4338ca", fill: "#eef2ff" },
  pending: { label: "Pending", tag: "", stroke: "#cbd5e1", fill: "#ffffff" },
};

export default function TaskDagPanel({ tasks = [] }) {
  const [viewMode, setViewMode] = useState("graph");
  const [selectedId, setSelectedId] = useState(null);

  const layout = useMemo(() => {
    if (!tasks || tasks.length === 0) return { nodes: [], edges: [], width: 640, height: 180 };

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
    const nodeW = 148;
    const nodeH = 56;
    const gapX = 32;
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

    const width = Math.max(600, padX * 2 + colKeys.length * (nodeW + gapX) - gapX);
    const height = Math.max(160, padY * 2 + maxRows * (nodeH + gapY) - gapY);
    return { nodes: Object.values(pos), edges, width, height };
  }, [tasks]);

  const selectedTask = tasks.find((t) => t.id === selectedId) || null;

  if (!tasks || tasks.length === 0) {
    return (
      <div className="empty-state">
        No active task graph. Run an incident from the Dispatch Console to view Commander task dependencies and adaptations.
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span className="panel-sub">Click any node to inspect owner, upstream dependencies, and replanning notes.</span>
        <div style={{ display: "flex", gap: 4 }}>
          <button className={`btn btn-sm ${viewMode === "graph" ? "btn-primary" : ""}`} onClick={() => setViewMode("graph")}>
            <GitBranch size={12} /> Graph
          </button>
          <button className={`btn btn-sm ${viewMode === "list" ? "btn-primary" : ""}`} onClick={() => setViewMode("list")}>
            <List size={12} /> Table
          </button>
        </div>
      </div>

      {viewMode === "graph" ? (
        <div className="dag-canvas">
          <svg
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            style={{ width: "100%", minWidth: Math.min(layout.width, 580), height: "auto", display: "block" }}
          >
            <defs>
              <marker id="edge-std" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#64748b" />
              </marker>
              <marker id="edge-replan" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#4338ca" />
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
                  stroke={e.isReplan ? "#4338ca" : "#94a3b8"}
                  strokeWidth={e.isReplan ? "1.6" : "1.2"}
                  strokeDasharray={e.isReplan ? "4 3" : "none"}
                  markerEnd={e.isReplan ? "url(#edge-replan)" : "url(#edge-std)"}
                />
              );
            })}

            {layout.nodes.map((n) => {
              const st = STATUS_STYLE[n.status] || STATUS_STYLE.pending;
              const isSel = n.id === selectedId;
              const shortTitle = n.title.length > 22 ? n.title.slice(0, 21) + "…" : n.title;
              return (
                <g key={n.id} style={{ cursor: "pointer" }} onClick={() => setSelectedId(isSel ? null : n.id)}>
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height={n.h}
                    rx="6"
                    fill={st.fill}
                    stroke={isSel ? "#111827" : st.stroke}
                    strokeWidth={isSel ? "2" : "1.2"}
                  />
                  <text x={n.x + 8} y={n.y + 15} fill="#1d4ed8" fontSize="9.5" fontWeight="700" fontFamily="monospace">
                    {n.id}
                  </text>
                  <text x={n.x + n.w - 8} y={n.y + 15} textAnchor="end" fill="#4b5563" fontSize="8.5" fontWeight="600">
                    {st.label}
                  </text>
                  <text x={n.x + 8} y={n.y + 32} fill="#111827" fontSize="9.8" fontWeight="600">
                    {shortTitle}
                  </text>
                  <text x={n.x + 8} y={n.y + 45} fill="#6b7280" fontSize="8.2">
                    {n.owner_agent}
                  </text>
                </g>
              );
            })}
          </svg>

          {selectedTask && (
            <div className="dag-detail">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>
                  <span className="mono">{selectedTask.id}</span> — {selectedTask.title}
                </strong>
                <span className={`tag ${(STATUS_STYLE[selectedTask.status] || STATUS_STYLE.pending).tag}`}>
                  {(STATUS_STYLE[selectedTask.status] || STATUS_STYLE.pending).label}
                </span>
              </div>
              <div style={{ color: "var(--muted)", marginTop: 4, fontSize: 12 }}>
                Assigned to: {selectedTask.owner_agent} · Depends on:{" "}
                {selectedTask.depends_on?.length ? selectedTask.depends_on.join(", ") : "None"}
                {selectedTask.notes ? ` · ${selectedTask.notes}` : ""}
              </div>
            </div>
          )}
        </div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Task ID</th>
              <th>Step</th>
              <th>Owner</th>
              <th>Depends On</th>
              <th>Status</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => {
              const st = STATUS_STYLE[t.status] || STATUS_STYLE.pending;
              return (
                <tr key={t.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>{t.id}</td>
                  <td>{t.title}</td>
                  <td className="mono" style={{ fontSize: 11 }}>{t.owner_agent}</td>
                  <td className="mono" style={{ fontSize: 11 }}>{t.depends_on?.length ? t.depends_on.join(", ") : "—"}</td>
                  <td><span className={`tag ${st.tag}`}>{st.label}</span></td>
                  <td style={{ fontSize: 11.5 }}>{t.notes || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
