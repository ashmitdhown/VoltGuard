import React from "react";

const BREAKER_TAG = {
  CLOSED: "tag-green",
  V2G_EXPORT: "tag-indigo",
  ECO_THROTTLED: "tag-amber",
  OPEN_SHED: "tag-red",
};

export default function MicrogridPanel({ scada, compact = false }) {
  if (!scada) {
    return <div className="empty-state">Loading Oakridge Microgrid SCADA telemetry...</div>;
  }

  const feeders = scada.feeders || [];
  const assets = scada.assets || [];
  const tel = scada.telemetry || {};
  const totalBase = feeders.reduce((s, f) => s + Number(f.base_load_kw || 0), 0);
  const totalAlloc = feeders.reduce((s, f) => s + Number(f.allocated_kw || 0), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="metric-row">
        <div className="metric-cell">
          <div className="metric-label">Ambient</div>
          <div className="metric-val mono" style={{ color: tel.ambient_temp_c >= 40 ? "#b45309" : "var(--ink)" }}>
            {tel.ambient_temp_c ?? "--"}°C
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Tie Status</div>
          <div className="metric-val mono" style={{ fontSize: 12 }}>
            {tel.grid_tie_status || "--"}
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Served / Demand</div>
          <div className="metric-val mono" style={{ fontSize: 13 }}>
            {totalAlloc.toFixed(0)}/{totalBase.toFixed(0)} kW
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Bus / Smart</div>
          <div className="metric-val mono" style={{ fontSize: 12.5 }}>
            {tel.bus_meter_kw ?? "--"}/{tel.smart_meter_sum_kw ?? "--"}
          </div>
        </div>
      </div>

      {/* Feeders Table */}
      <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Feeder</th>
              <th>Tier</th>
              <th>Load (kW)</th>
              <th>Breaker</th>
            </tr>
          </thead>
          <tbody>
            {feeders.map((f) => {
              const pct = f.base_load_kw > 0 ? Math.min(100, (f.allocated_kw / f.base_load_kw) * 100) : 0;
              const fill =
                f.breaker_status === "CLOSED"
                  ? "#059669"
                  : f.breaker_status === "V2G_EXPORT"
                    ? "#4338ca"
                    : f.breaker_status === "ECO_THROTTLED"
                      ? "#d97706"
                      : "#be123c";
              return (
                <tr key={f.feeder_id}>
                  <td>
                    <div className="mono" style={{ fontWeight: 600, fontSize: 11.5, color: "var(--ink)" }}>
                      {f.feeder_id}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>{f.name}</div>
                  </td>
                  <td>
                    <span className={`tag ${f.tier === 1 ? "tag-red" : f.tier === 2 ? "tag-amber" : f.tier === 3 ? "tag-blue" : ""}`}>
                      T{f.tier}
                    </span>
                  </td>
                  <td style={{ minWidth: 92 }}>
                    <div className="mono" style={{ fontSize: 11.5 }}>
                      {f.allocated_kw}/{f.base_load_kw}
                    </div>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${pct}%`, background: fill }} />
                    </div>
                  </td>
                  <td>
                    <span className={`tag ${BREAKER_TAG[f.breaker_status] || ""}`}>
                      {f.breaker_status}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Assets Grid (3x2 compact on console, 2x3 detailed on Grid tab) */}
      <div className={compact ? "asset-grid-3" : ""} style={compact ? {} : { display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
        {assets.map((a) => {
          const isFault = a.status === "FAULT";
          const levelPct =
            a.capacity_kwh > 0
              ? a.soc_pct
              : a.fuel_capacity_liters > 0
                ? (a.fuel_liters / a.fuel_capacity_liters) * 100
                : null;
          return (
            <div
              key={a.asset_id}
              className="metric-cell"
              style={{
                padding: compact ? "7px 9px" : "9px 11px",
                ...(isFault ? { background: "var(--red-bg)", borderColor: "var(--red-border)" } : {}),
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                <strong className="mono" style={{ fontSize: 11.5 }}>{a.asset_id}</strong>
                <span className={`tag ${isFault ? "tag-red" : a.status === "DERATED" ? "tag-amber" : a.status === "ONLINE" ? "tag-green" : ""}`} style={{ fontSize: 10, padding: "1px 5px" }}>
                  {a.status}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 11, color: "var(--ink-secondary)", marginTop: 3 }}>
                {a.dispatched_kw} kW
                {a.capacity_kwh > 0 ? ` · ${a.soc_pct}%` : ""}
                {a.fuel_capacity_liters > 0 ? ` · ${a.fuel_liters}L` : ""}
              </div>
              {levelPct !== null && (
                <div className="bar-track">
                  <div
                    className="bar-fill"
                    style={{
                      width: `${Math.min(100, Math.max(0, levelPct))}%`,
                      background: isFault ? "#be123c" : levelPct < 25 ? "#d97706" : "#059669",
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
