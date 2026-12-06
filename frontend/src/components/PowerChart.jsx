import React from "react";

const SOURCES = [
  { key: "pv_kw", label: "Solar PV", color: "#fbbf24" },
  { key: "t2_kw", label: "Transformer T2", color: "#38bdf8" },
  { key: "bess1_kw", label: "BESS-1", color: "#34d399" },
  { key: "bess2_kw", label: "BESS-2", color: "#10b981" },
  { key: "dg1_kw", label: "Diesel DG-1", color: "#fb7185" },
  { key: "v2g_kw", label: "EV V2G", color: "#a78bfa" },
];

export default function PowerChart({ schedule = [] }) {
  if (!schedule || schedule.length === 0) {
    return (
      <div className="empty-box">
        Run an incident to compute the multi-period LP power dispatch curve.
      </div>
    );
  }

  const maxY = Math.max(
    900,
    ...schedule.map((s) => Math.max(s.total_supply_kw || 0, s.total_served_load_kw || 0))
  );
  const height = 190;
  const width = 460;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const barW = Math.min(38, (plotW / schedule.length) * 0.62);

  const yPos = (val) => padT + plotH - (val / maxY) * plotH;

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="power-svg">
        {[0, 250, 500, 750].map((tick) => (
          <g key={tick}>
            <line
              x1={padL}
              y1={yPos(tick)}
              x2={width - padR}
              y2={yPos(tick)}
              stroke="#1e2d4d"
              strokeDasharray="3 3"
            />
            <text x={padL - 6} y={yPos(tick) + 3} textAnchor="end" fill="#8fa3c8" fontSize="9">
              {tick}
            </text>
          </g>
        ))}

        {/* T2 Derated Limit line */}
        {schedule[0]?.t2_limit_kw > 0 && (
          <g>
            <line
              x1={padL}
              y1={yPos(schedule[0].t2_limit_kw)}
              x2={width - padR}
              y2={yPos(schedule[0].t2_limit_kw)}
              stroke="#f97316"
              strokeWidth="1.5"
              strokeDasharray="5 3"
            />
            <text
              x={width - padR - 2}
              y={yPos(schedule[0].t2_limit_kw) - 4}
              textAnchor="end"
              fill="#fb923c"
              fontSize="9"
              fontWeight="600"
            >
              T2 Limit ({schedule[0].t2_limit_kw} kW)
            </text>
          </g>
        )}

        {schedule.map((slot, i) => {
          const cx = padL + (i + 0.5) * (plotW / schedule.length);
          let acc = 0;
          return (
            <g key={slot.slot}>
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
                    rx="1.5"
                  >
                    <title>{`${src.label}: ${val} kW`}</title>
                  </rect>
                );
              })}
              <text x={cx} y={height - 10} textAnchor="middle" fill="#94a3b8" fontSize="9.5">
                H+{slot.slot}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="legend-row">
        {SOURCES.map((s) => (
          <span key={s.key} className="legend-item">
            <span className="legend-dot" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
