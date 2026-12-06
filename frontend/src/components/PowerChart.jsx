import React, { useState } from "react";

const SOURCES = [
  { key: "pv_kw", label: "Solar PV", color: "#d97706" },
  { key: "t2_kw", label: "Transformer T2", color: "#2563eb" },
  { key: "bess1_kw", label: "BESS-1", color: "#059669" },
  { key: "bess2_kw", label: "BESS-2", color: "#10b981" },
  { key: "dg1_kw", label: "Diesel DG-1", color: "#e11d48" },
  { key: "v2g_kw", label: "EV V2G", color: "#4f46e5" },
];

export default function PowerChart({ schedule = [], baseDemandKw = 820 }) {
  const [hoveredSlot, setHoveredSlot] = useState(null);

  if (!schedule || schedule.length === 0) {
    return (
      <div className="empty-state">
        Run an incident to compute the hourly dispatch schedule and battery state-of-charge profile.
      </div>
    );
  }

  const maxY = Math.max(
    900,
    baseDemandKw + 40,
    ...schedule.map((s) => Math.max(s.total_supply_kw || 0, s.total_served_load_kw || 0))
  );
  const width = 460;
  const height = 185;
  const padL = 40;
  const padR = 14;
  const padT = 18;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const barW = Math.min(40, (plotW / schedule.length) * 0.58);

  const yPos = (val) => padT + plotH - (val / maxY) * plotH;

  const socH = 74;
  const socPadT = 10;
  const socPadB = 18;
  const socPlotH = socH - socPadT - socPadB;
  const socY = (pct) => socPadT + socPlotH - (Math.min(100, Math.max(0, pct)) / 100) * socPlotH;

  const buildPath = (key) =>
    schedule
      .map((s, i) => {
        const cx = padL + (i + 0.5) * (plotW / schedule.length);
        return `${i === 0 ? "M" : "L"} ${cx} ${socY(s[key] || 0)}`;
      })
      .join(" ");

  const active = hoveredSlot !== null ? schedule[hoveredSlot] : schedule[0];

  return (
    <div>
      <div className="chart-bar-info mono">
        <span>
          <strong>H+{active.slot} ({String(active.hour_of_day).padStart(2, "0")}:00)</strong> · {active.ambient_temp_c}°C
        </span>
        <span>
          Served <strong>{active.total_served_load_kw}</strong> kW · Shed{" "}
          <strong style={{ color: active.total_shed_kw > 0 ? "#b45309" : "#047857" }}>
            {active.total_shed_kw}
          </strong>{" "}
          kW
        </span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="chart-svg">
        {[0, 250, 500, 750].map((tick) => (
          <g key={tick}>
            <line x1={padL} y1={yPos(tick)} x2={width - padR} y2={yPos(tick)} stroke="#e2e8f0" strokeDasharray="3 3" />
            <text x={padL - 6} y={yPos(tick) + 3} textAnchor="end" fill="#6b7280" fontSize="9">
              {tick}
            </text>
          </g>
        ))}

        <line x1={padL} y1={yPos(baseDemandKw)} x2={width - padR} y2={yPos(baseDemandKw)} stroke="#9ca3af" strokeWidth="1" strokeDasharray="2 3" />
        <text x={padL + 4} y={yPos(baseDemandKw) - 4} fill="#6b7280" fontSize="8.5">
          Base Demand ({baseDemandKw} kW)
        </text>

        {schedule[0]?.t2_limit_kw > 0 && (
          <g>
            <line x1={padL} y1={yPos(schedule[0].t2_limit_kw)} x2={width - padR} y2={yPos(schedule[0].t2_limit_kw)} stroke="#dc2626" strokeWidth="1.4" strokeDasharray="5 3" />
            <text x={width - padR - 2} y={yPos(schedule[0].t2_limit_kw) - 4} textAnchor="end" fill="#dc2626" fontSize="8.5" fontWeight="600">
              T2 Thermal Cap ({schedule[0].t2_limit_kw} kW)
            </text>
          </g>
        )}

        {schedule.map((slot, i) => {
          const cx = padL + (i + 0.5) * (plotW / schedule.length);
          const isHover = hoveredSlot === i;
          let acc = 0;
          return (
            <g
              key={slot.slot}
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoveredSlot(i)}
              onMouseLeave={() => setHoveredSlot(null)}
            >
              {isHover && (
                <rect x={cx - barW / 2 - 4} y={padT} width={barW + 8} height={plotH} fill="#f1f5f9" rx="3" />
              )}
              {SOURCES.map((src) => {
                const val = Number(slot[src.key] || 0);
                if (val <= 0) return null;
                const yTop = yPos(acc + val);
                const yBot = yPos(acc);
                acc += val;
                return (
                  <rect
                    key={src.key}
                    x={cx - barW / 2}
                    y={yTop}
                    width={barW}
                    height={Math.max(1, yBot - yTop)}
                    fill={src.color}
                    opacity={hoveredSlot === null || isHover ? 0.92 : 0.65}
                    rx="1.5"
                  />
                );
              })}
              <text x={cx} y={height - 8} textAnchor="middle" fill={isHover ? "#111827" : "#6b7280"} fontSize="9.5" fontWeight={isHover ? "700" : "400"}>
                H+{slot.slot}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="legend-list">
        {SOURCES.map((s) => (
          <span key={s.key} className="legend-entry">
            <span className="legend-swatch" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>

      <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>
          <span>Battery State of Charge (%)</span>
          <span className="mono">
            <span style={{ color: "#047857" }}>BESS-1: {active.bess1_soc_end_pct}%</span>{" · "}
            <span style={{ color: "#1d4ed8" }}>BESS-2: {active.bess2_soc_end_pct}%</span>
          </span>
        </div>
        <svg viewBox={`0 0 ${width} ${socH}`} className="chart-svg">
          <line x1={padL} y1={socY(15)} x2={width - padR} y2={socY(15)} stroke="#dc2626" strokeDasharray="3 3" strokeWidth="1" />
          <text x={padL - 5} y={socY(15) + 3} textAnchor="end" fill="#dc2626" fontSize="8">15%</text>
          <text x={padL - 5} y={socY(50) + 3} textAnchor="end" fill="#6b7280" fontSize="8">50%</text>
          <path d={buildPath("bess1_soc_end_pct")} fill="none" stroke="#059669" strokeWidth="1.8" />
          <path d={buildPath("bess2_soc_end_pct")} fill="none" stroke="#1d4ed8" strokeWidth="1.8" />
          {schedule.map((s, i) => {
            const cx = padL + (i + 0.5) * (plotW / schedule.length);
            return (
              <g key={s.slot}>
                <circle cx={cx} cy={socY(s.bess1_soc_end_pct)} r="2.6" fill="#059669" />
                <circle cx={cx} cy={socY(s.bess2_soc_end_pct)} r="2.6" fill="#1d4ed8" />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
