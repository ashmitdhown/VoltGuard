import React from "react";
import MicrogridPanel from "./MicrogridPanel.jsx";
import MicrogridSchematic from "./MicrogridSchematic.jsx";
import PowerChart from "./PowerChart.jsx";

export default function GridForecastPage({ scada, incident }) {
  const plan = incident?.dispatch_plan || {};
  const summary = plan.summary || {};
  const schedule = plan.hourly_schedule || [];

  return (
    <div className="stack">
      {/* Single-Line Bus Schematic */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">Oakridge Substation Single-Line Bus Topology</div>
            <div className="panel-sub">Real-time generation sources, bus coupling, and Tier 1–4 breaker status from SQLite SCADA.</div>
          </div>
          {scada?.telemetry && (
            <span className="tag tag-blue mono">
              {scada.telemetry.ambient_temp_c}°C · {scada.telemetry.grid_tie_status}
            </span>
          )}
        </div>
        <MicrogridSchematic scada={scada} plan={plan} />
      </div>

      {/* Middle 2-column: Forecast Chart + Feeder Matrix */}
      <div className="two-col-equal">
        <div className="panel">
          <div className="panel-head">
            <span className="panel-title">Hourly Supply & Battery SoC Forecast</span>
            {summary.slot0_served_kw !== undefined && (
              <span className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                H+0: {summary.slot0_served_kw}/{summary.total_base_demand_kw} kW
              </span>
            )}
          </div>
          <PowerChart schedule={schedule} baseDemandKw={summary.total_base_demand_kw || 820} />
        </div>

        <div className="panel">
          <div className="panel-head">
            <span className="panel-title">Feeder Breakers & Asset Telemetry</span>
            <span className="panel-sub">Live SCADA state</span>
          </div>
          <MicrogridPanel scada={scada} compact={false} />
        </div>
      </div>

      {/* Full-Width 10-Column Hourly Dispatch Matrix */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <div className="panel-title">Multi-Period Optimal Dispatch Matrix (HiGHS LP)</div>
            <div className="panel-sub">Hourly power balance, thermal limits, battery depletion, and load curtailment across the planning horizon.</div>
          </div>
          {schedule.length > 0 && (
            <span className="tag tag-green">{schedule.length}-hour horizon</span>
          )}
        </div>

        {schedule.length === 0 ? (
          <div className="empty-state">No optimization schedule computed yet. Run an incident in the Dispatch Console.</div>
        ) : (
          <div style={{ border: "1px solid var(--border)", borderRadius: 6, overflowX: "auto" }}>
            <table className="data-table mono" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th>Slot</th>
                  <th className="num-right">Temp</th>
                  <th className="num-right">Solar PV</th>
                  <th className="num-right">T2 / Cap (kW)</th>
                  <th className="num-right">BESS-1 (End SoC)</th>
                  <th className="num-right">BESS-2 (End SoC)</th>
                  <th className="num-right">DG-1 (kW)</th>
                  <th className="num-right">EV V2G</th>
                  <th className="num-right">Served (kW)</th>
                  <th className="num-right">Curtailed</th>
                </tr>
              </thead>
              <tbody>
                {schedule.map((s) => (
                  <tr key={s.slot}>
                    <td style={{ fontWeight: 600 }}>H+{s.slot} ({String(s.hour_of_day).padStart(2, "0")}:00)</td>
                    <td className="num-right">{s.ambient_temp_c}°C</td>
                    <td className="num-right">{s.pv_kw}</td>
                    <td className="num-right">{s.t2_kw} / {s.t2_limit_kw}</td>
                    <td className="num-right">{s.bess1_kw} ({s.bess1_soc_end_pct}%)</td>
                    <td className="num-right">{s.bess2_kw} ({s.bess2_soc_end_pct}%)</td>
                    <td className="num-right">{s.dg1_kw}</td>
                    <td className="num-right" style={{ color: s.v2g_kw > 0 ? "var(--indigo)" : "inherit", fontWeight: s.v2g_kw > 0 ? 600 : 400 }}>
                      {s.v2g_kw}
                    </td>
                    <td className="num-right" style={{ color: "var(--green)", fontWeight: 600 }}>
                      {s.total_served_load_kw}
                    </td>
                    <td className="num-right" style={{ color: s.total_shed_kw > 0 ? "var(--amber)" : "var(--muted)", fontWeight: s.total_shed_kw > 0 ? 600 : 400 }}>
                      {s.total_shed_kw}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
