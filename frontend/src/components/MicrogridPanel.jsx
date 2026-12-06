import React from "react";
import { BatteryCharging, Flame, Sun, Zap } from "lucide-react";

const BREAKER_CLASS = {
  CLOSED: "badge-emerald",
  V2G_EXPORT: "badge-violet",
  ECO_THROTTLED: "badge-amber",
  OPEN_SHED: "badge-rose",
};

export default function MicrogridPanel({ scada }) {
  if (!scada) {
    return <div className="empty-box">Loading Oakridge Microgrid SCADA telemetry...</div>;
  }

  const feeders = scada.feeders || [];
  const assets = scada.assets || [];
  const tel = scada.telemetry || {};
  const totalBase = feeders.reduce((s, f) => s + Number(f.base_load_kw || 0), 0);
  const totalAlloc = feeders.reduce((s, f) => s + Number(f.allocated_kw || 0), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* Microgrid Telemetry Strip */}
      <div className="scada-strip">
        <div>
          <span className="kpi-label">Ambient Temp</span>
          <strong className="mono" style={{ color: tel.ambient_temp_c >= 40 ? "#fb923c" : "#f8fafc" }}>
            {tel.ambient_temp_c ?? "--"}°C
          </strong>
        </div>
        <div>
          <span className="kpi-label">Grid Tie</span>
          <strong className="mono">{tel.grid_tie_status || "--"}</strong>
        </div>
        <div>
          <span className="kpi-label">Load Served</span>
          <strong className="mono" style={{ color: "#34d399" }}>
            {totalAlloc.toFixed(0)}/{totalBase.toFixed(0)} kW
          </strong>
        </div>
        <div>
          <span className="kpi-label">Bus / Smart</span>
          <strong className="mono">
            {tel.bus_meter_kw ?? "--"}/{tel.smart_meter_sum_kw ?? "--"}
          </strong>
        </div>
      </div>

      {/* Feeders */}
      <div className="feeder-list">
        {feeders.map((f) => {
          const pct = f.base_load_kw > 0 ? Math.min(100, (f.allocated_kw / f.base_load_kw) * 100) : 0;
          const barColor =
            f.breaker_status === "CLOSED"
              ? "#10b981"
              : f.breaker_status === "V2G_EXPORT"
                ? "#a78bfa"
                : f.breaker_status === "ECO_THROTTLED"
                  ? "#f59e0b"
                  : "#f43f5e";
          return (
            <div key={f.feeder_id} className="feeder-card">
              <div className="feeder-top">
                <div style={{ minWidth: 0 }}>
                  <span className={`tier-pill tier-${f.tier}`}>T{f.tier}</span>{" "}
                  <strong className="mono">{f.feeder_id}</strong>{" "}
                  <span style={{ color: "#cbd5e1" }}>{f.name}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <span className="mono" style={{ fontSize: 11 }}>
                    {f.allocated_kw}/{f.base_load_kw} kW
                  </span>
                  <span className={`badge ${BREAKER_CLASS[f.breaker_status] || "badge-slate"}`}>
                    {f.breaker_status}
                  </span>
                </div>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${pct}%`, background: barColor }} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Assets */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {assets.map((a) => {
          const isFault = a.status === "FAULT";
          const Icon =
            a.asset_type === "BATTERY" || a.asset_type === "V2G"
              ? BatteryCharging
              : a.asset_type === "SOLAR"
                ? Sun
                : a.asset_type === "DIESEL"
                  ? Flame
                  : Zap;
          const levelPct =
            a.capacity_kwh > 0
              ? a.soc_pct
              : a.fuel_capacity_liters > 0
                ? (a.fuel_liters / a.fuel_capacity_liters) * 100
                : null;
          return (
            <div key={a.asset_id} className={`kpi-box ${isFault ? "asset-fault" : ""}`} style={{ padding: "7px 9px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Icon size={12} color={isFault ? "#fb7185" : "#38bdf8"} />
                  <strong className="mono">{a.asset_id}</strong>
                </span>
                <span
                  className={`badge ${
                    isFault ? "badge-rose" : a.status === "DERATED" ? "badge-amber" : a.status === "ONLINE" ? "badge-emerald" : "badge-slate"
                  }`}
                >
                  {a.status}
                </span>
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }} className="mono">
                {a.dispatched_kw} / {a.nameplate_kw} kW
                {a.capacity_kwh > 0 ? ` · ${a.soc_pct}% SoC` : ""}
                {a.fuel_capacity_liters > 0 ? ` · ${a.fuel_liters}L` : ""}
              </div>
              {levelPct !== null && (
                <div className="progress-track" style={{ marginTop: 4 }}>
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(100, Math.max(0, levelPct))}%`,
                      background: isFault ? "#f43f5e" : levelPct < 25 ? "#f59e0b" : "#22d3ee",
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
