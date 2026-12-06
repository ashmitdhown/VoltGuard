import React from "react";

export default function MicrogridSchematic({ scada, plan }) {
  if (!scada) return null;

  const assets = Object.fromEntries((scada.assets || []).map((a) => [a.asset_id, a]));
  const feeders = scada.feeders || [];
  const slot0 = plan?.hourly_schedule?.[0];

  const srcVal = (id, slotKey) => {
    if (slot0 && slotKey && slot0[slotKey] !== undefined) return `${slot0[slotKey]} kW`;
    const a = assets[id];
    return a ? `${a.dispatched_kw} kW` : "0 kW";
  };

  const sources = [
    { id: "T2", label: "Substation Tie T2", val: srcVal("T2", "t2_kw"), status: assets.T2?.status || "ONLINE", y: 20 },
    { id: "PV-ARRAY-1", label: "Solar PV Array", val: srcVal("PV-ARRAY-1", "pv_kw"), status: assets["PV-ARRAY-1"]?.status || "ONLINE", y: 66 },
    { id: "BESS-1", label: "BESS-1 (400 kWh)", val: srcVal("BESS-1", "bess1_kw"), status: assets["BESS-1"]?.status || "ONLINE", y: 112 },
    { id: "BESS-2", label: "BESS-2 (300 kWh)", val: srcVal("BESS-2", "bess2_kw"), status: assets["BESS-2"]?.status || "ONLINE", y: 158 },
    { id: "DG-1", label: "Diesel Gen DG-1", val: srcVal("DG-1", "dg1_kw"), status: assets["DG-1"]?.status || "STANDBY", y: 204 },
    { id: "EV-V2G", label: "EV Fleet V2G", val: srcVal("EV-V2G", "v2g_kw"), status: assets["EV-V2G"]?.status || "STANDBY", y: 250 },
  ];

  const statusColor = (st) =>
    st === "FAULT" || st === "OPEN_SHED"
      ? "#be123c"
      : st === "DERATED" || st === "ECO_THROTTLED"
        ? "#d97706"
        : st === "V2G_EXPORT"
          ? "#4338ca"
          : st === "STANDBY"
            ? "#94a3b8"
            : "#059669";

  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 6, background: "var(--surface-sub)", padding: "10px 12px", overflowX: "auto" }}>
      <svg viewBox="0 0 820 296" style={{ width: "100%", minWidth: 680, height: "auto", display: "block" }}>
        {/* Main AC Microgrid Bus */}
        <line x1="410" y1="16" x2="410" y2="280" stroke="#0f172a" strokeWidth="5" strokeLinecap="round" />
        <rect x="358" y="128" width="104" height="36" rx="5" fill="#0f172a" />
        <text x="410" y="144" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="700">
          OAKRIDGE BUS
        </text>
        <text x="410" y="157" textAnchor="middle" fill="#cbd5e1" fontSize="8.5" fontFamily="monospace">
          {scada.telemetry?.ambient_temp_c ?? 41}°C · {scada.telemetry?.grid_tie_status || "ISLAND"}
        </text>

        {/* Left: Supply Assets */}
        {sources.map((s) => {
          const col = statusColor(s.status);
          return (
            <g key={s.id}>
              <line x1="226" y1={s.y + 16} x2="358" y2={s.y + 16} stroke={col} strokeWidth="2" strokeDasharray={s.status === "STANDBY" ? "4 3" : "none"} />
              <circle cx="292" cy={s.y + 16} r="4" fill={col} />
              <rect x="14" y={s.y} width="212" height="32" rx="5" fill="#ffffff" stroke={col} strokeWidth="1.2" />
              <text x="24" y={s.y + 14} fill="#0f172a" fontSize="10" fontWeight="600">
                {s.label}
              </text>
              <text x="24" y={s.y + 26} fill="#64748b" fontSize="8.5" fontFamily="monospace">
                {s.status}
              </text>
              <text x="216" y={s.y + 20} textAnchor="end" fill={col} fontSize="10.5" fontWeight="700" fontFamily="monospace">
                {s.val}
              </text>
            </g>
          );
        })}

        {/* Right: Load Feeders */}
        {feeders.slice(0, 7).map((f, idx) => {
          const y = 12 + idx * 39;
          const col = statusColor(f.breaker_status);
          return (
            <g key={f.feeder_id}>
              <line x1="462" y1={y + 15} x2="578" y2={y + 15} stroke={col} strokeWidth="2" strokeDasharray={f.breaker_status === "OPEN_SHED" ? "3 3" : "none"} />
              <rect x="514" y={y + 10} width="12" height="10" rx="2" fill="#ffffff" stroke={col} strokeWidth="1.5" />
              <rect x="578" y={y} width="228" height="30" rx="5" fill="#ffffff" stroke={col} strokeWidth="1.2" />
              <text x="588" y={y + 13} fill="#0f172a" fontSize="9.5" fontWeight="600">
                T{f.tier} · {f.feeder_id}
              </text>
              <text x="588" y={y + 24} fill="#64748b" fontSize="8.2">
                {f.name.length > 26 ? f.name.slice(0, 25) + "…" : f.name}
              </text>
              <text x="796" y={y + 14} textAnchor="end" fill="#0f172a" fontSize="9.8" fontWeight="700" fontFamily="monospace">
                {f.allocated_kw}/{f.base_load_kw} kW
              </text>
              <text x="796" y={y + 25} textAnchor="end" fill={col} fontSize="8" fontWeight="700" fontFamily="monospace">
                {f.breaker_status}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
